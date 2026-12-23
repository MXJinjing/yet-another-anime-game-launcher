import {
  readFile,
  removeFileIfExists,
  resolve,
  writeFile,
} from "@platform/neutralino";
import { exec } from "@runtime/command-runner";
import { wikiCatalog } from "@src/constants/yaaglm-config.secret.json";
import { CURRENT_YAAGL_VERSION } from "../constants/version";

export type WikiGame = "hk4e" | "hkrpg";
export type WikiIconKind = "character" | "weapon" | "light_cone" | "artifact";
export type WikiArtifactSlot =
  | "flower"
  | "plume"
  | "sands"
  | "goblet"
  | "circlet";

export type WikiEntry = {
  name: string;
  icon: string;
  slotIcons?: Partial<Record<WikiArtifactSlot, string>>;
  listIcons?: string[];
};

type WikiPage = {
  retcode?: unknown;
  message?: unknown;
  data?: {
    list?: unknown;
    total?: unknown;
  } | null;
};

type StoredWikiEntry = {
  icon: string;
  kind?: WikiIconKind;
};

type StoredWikiLookup = {
  version: 1;
  launcherVersion: string;
  entries: Record<string, StoredWikiEntry>;
};

type LookupRequest = {
  game: WikiGame;
  kind: WikiIconKind;
  itemId: string;
  name?: string;
  lang?: string;
};

const pageSize = 50;
const maxPages = 20;
const requestTimeoutSeconds = 12;
const catalogCache = new Map<string, Promise<WikiEntry[] | undefined>>();
const lookupCache = new Map<WikiGame, Promise<StoredWikiLookup>>();
const lookupWrites = new Map<WikiGame, Promise<void>>();
const pendingLookups = new Map<string, Promise<string | undefined>>();
const artifactSetCache = new Map<string, Promise<WikiEntry | undefined>>();

const hkrpgCharacterAliases: Record<string, string> = {
  "1001": "三月七 - 存护",
  "1224": "三月七•巡猎",
  "8001": "开拓者 - 毁灭",
  "8002": "开拓者 - 毁灭",
  "8003": "开拓者 - 存护",
  "8004": "开拓者 - 存护",
  "8005": "开拓者 - 同谐",
  "8006": "开拓者 - 同谐",
  "8007": "开拓者•记忆",
  "8008": "开拓者•记忆",
  "8009": "开拓者•欢愉",
  "8010": "开拓者•欢愉",
};

export function hk4eWikiKind(
  itemId: string
): "character" | "weapon" | undefined {
  if (/^100\d{5}$/.test(itemId)) return "character";
  if (/^\d{5}$/.test(itemId)) return "weapon";
}

export function normalizeWikiName(name: string) {
  return name
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export function normalizeWikiLanguage(lang?: string) {
  if (!lang) return;
  const value = lang.trim().toLocaleLowerCase().replace(/_/g, "-");
  if (!value) return;
  const aliases: Record<string, string> = {
    zh: "zh-cn",
    "zh-hans": "zh-cn",
    "zh-hant": "zh-tw",
    en: "en-us",
    ja: "ja-jp",
    ko: "ko-kr",
  };
  if (aliases[value]) return aliases[value];
  return /^[a-z]{2}-[a-z]{2}$/.test(value) ? value : undefined;
}

function languageCandidates(lang?: string) {
  const normalized = normalizeWikiLanguage(lang);
  return normalized ? [normalized] : ["zh-cn", "en-us"];
}

export function isOfficialIconUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLocaleLowerCase();
    return (wikiCatalog.iconHosts as string[]).some(
      suffix => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

const artifactSlotFields: Record<WikiArtifactSlot, string> = {
  flower: "flower_of_life_icon_url",
  plume: "plume_of_death_icon_url",
  sands: "sands_of_eon_icon_url",
  goblet: "goblet_of_eonothem_icon_url",
  circlet: "circlet_of_logos_icon_url",
};

function normalizeEntry(value: unknown): WikiEntry | undefined {
  if (!value || typeof value !== "object") return;
  const raw = value as Record<string, unknown>;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const icon = typeof raw.icon_url === "string" ? raw.icon_url.trim() : "";
  if (!name || !icon || !isOfficialIconUrl(icon)) return;
  const display = raw.display_field;
  const fields =
    display && typeof display === "object" && !Array.isArray(display)
      ? (display as Record<string, unknown>)
      : undefined;
  const slotIcons: Partial<Record<WikiArtifactSlot, string>> = {};
  if (fields) {
    for (const [slot, field] of Object.entries(artifactSlotFields)) {
      const url = typeof fields[field] === "string" ? fields[field].trim() : "";
      if (isOfficialIconUrl(url)) slotIcons[slot as WikiArtifactSlot] = url;
    }
  }
  let listIcons: string[] | undefined;
  const rawList = fields?.set_icon_url_list;
  if (typeof rawList === "string" || Array.isArray(rawList)) {
    try {
      const parsed =
        typeof rawList === "string" ? JSON.parse(rawList) : rawList;
      if (Array.isArray(parsed)) {
        const valid = parsed
          .filter(
            (entry): entry is string =>
              typeof entry === "string" && isOfficialIconUrl(entry.trim())
          )
          .map(entry => entry.trim());
        if (valid.length) listIcons = valid;
      }
    } catch {
      // Ignore malformed optional icon lists.
    }
  }
  return {
    name,
    icon,
    ...(Object.keys(slotIcons).length ? { slotIcons } : {}),
    ...(listIcons ? { listIcons } : {}),
  };
}

export function matchWikiEntry(
  entries: readonly WikiEntry[],
  game: WikiGame,
  itemId: string,
  name?: string
) {
  const find = (wanted: string) => {
    const trimmed = wanted.trim();
    if (!trimmed) return;
    const exact = entries.find(entry => entry.name === trimmed);
    if (exact) return exact;
    const normalized = normalizeWikiName(trimmed);
    if (!normalized) return;
    const matches = entries.filter(
      entry => normalizeWikiName(entry.name) === normalized
    );
    return matches.length === 1 ? matches[0] : undefined;
  };

  if (game === "hkrpg") {
    const alias = hkrpgCharacterAliases[itemId];
    if (alias) {
      const aliased = find(alias);
      if (aliased) return aliased;
    }
  }

  const trimmed = name?.trim();
  if (!trimmed || trimmed === itemId || /^\d+$/.test(trimmed)) return;
  return find(trimmed);
}

function parseResponse(stdout: string): WikiPage {
  const separator = stdout.lastIndexOf("\n");
  if (separator < 0) throw new Error("Invalid wiki response");
  const status = Number(stdout.slice(separator + 1).trim());
  if (!Number.isFinite(status) || status < 200 || status >= 300)
    throw new Error(`Wiki request failed with ${status}`);
  const body = stdout.slice(0, separator).trim();
  if (!body) throw new Error("Empty wiki response");
  return JSON.parse(body) as WikiPage;
}

async function requestPage(
  game: WikiGame,
  kind: WikiIconKind,
  lang: string,
  page: number
) {
  const gameConfig = (
    wikiCatalog.games as Record<
      string,
      { api: string; app: string; menus: Record<string, string> }
    >
  )[game];
  const menuId = gameConfig?.menus[kind];
  if (!gameConfig || !menuId) throw new Error("Unsupported wiki catalog");
  const payload = JSON.stringify({
    filters: [],
    menu_id: menuId,
    page_num: page,
    page_size: pageSize,
    use_es: true,
  });
  const result = await exec([
    "/usr/bin/curl",
    "--disable",
    "--silent",
    "--show-error",
    "--globoff",
    "--proto",
    "=https",
    "--proto-redir",
    "=https",
    "--max-time",
    String(requestTimeoutSeconds),
    "--max-filesize",
    "8000000",
    "--header",
    "Content-Type: application/json",
    "--header",
    "Accept: application/json",
    "--header",
    `Referer: ${wikiCatalog.referer}`,
    "--header",
    `x-rpc-language: ${lang}`,
    "--header",
    `x-rpc-wiki_app: ${gameConfig.app}`,
    "--user-agent",
    `Yaaglm/${CURRENT_YAAGL_VERSION}`,
    "--request",
    "POST",
    "--data-binary",
    payload,
    "--write-out",
    "\n%{http_code}",
    gameConfig.api,
  ]);
  const response = parseResponse(result.stdOut);
  if (response.retcode !== 0 || !response.data)
    throw new Error("Wiki API returned an error");
  const list = Array.isArray(response.data.list) ? response.data.list : [];
  const entries = list
    .map(normalizeEntry)
    .filter((entry): entry is WikiEntry => Boolean(entry));
  const total = Number(response.data.total);
  return { entries, total: Number.isFinite(total) ? total : undefined };
}

function wait(ms: number) {
  return new Promise<void>(done => setTimeout(done, ms));
}

async function requestPageWithRetry(
  game: WikiGame,
  kind: WikiIconKind,
  lang: string,
  page: number
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await requestPage(game, kind, lang, page);
    } catch (error) {
      lastError = error;
      if (attempt < 2) await wait(500 * 2 ** attempt + attempt * 150);
    }
  }
  throw lastError;
}

async function fetchCatalog(game: WikiGame, kind: WikiIconKind, lang: string) {
  const first = await requestPageWithRetry(game, kind, lang, 1);
  const entries = [...first.entries];
  const total = first.total ?? entries.length;
  const pages = Math.min(maxPages, Math.max(1, Math.ceil(total / pageSize)));
  for (let page = 2; page <= pages; page++) {
    await wait(150);
    const next = await requestPageWithRetry(game, kind, lang, page);
    entries.push(...next.entries);
  }
  if (entries.length === 0) throw new Error("Wiki returned no entries");
  const unique = new Map<string, WikiEntry>();
  for (const entry of entries)
    unique.set(`${entry.name}\0${entry.icon}`, entry);
  return [...unique.values()];
}

function catalogFor(game: WikiGame, kind: WikiIconKind, lang: string) {
  const key = `${game}\0${kind}\0${lang}`;
  const existing = catalogCache.get(key);
  if (existing) return existing;
  const pending = fetchCatalog(game, kind, lang).catch(() => undefined);
  catalogCache.set(key, pending);
  return pending;
}

function lookupPath(game: WikiGame) {
  return `pull-analysis-${game}-wiki-icons.json`;
}

function emptyLookup(): StoredWikiLookup {
  return {
    version: 1,
    launcherVersion: CURRENT_YAAGL_VERSION,
    entries: {},
  };
}

async function loadLookup(game: WikiGame) {
  const existing = lookupCache.get(game);
  if (existing) return existing;
  const pending = (async () => {
    try {
      const raw = await readFile(lookupPath(game));
      const parsed = JSON.parse(raw) as Partial<StoredWikiLookup>;
      if (
        parsed.version !== 1 ||
        parsed.launcherVersion !== CURRENT_YAAGL_VERSION ||
        !parsed.entries ||
        typeof parsed.entries !== "object" ||
        Array.isArray(parsed.entries)
      ) {
        await removeFileIfExists(lookupPath(game)).catch(() => undefined);
        return emptyLookup();
      }
      const entries: Record<string, StoredWikiEntry> = {};
      for (const [itemId, value] of Object.entries(parsed.entries)) {
        if (
          !/^[1-9]\d{0,9}$/.test(itemId) ||
          !value ||
          typeof value !== "object" ||
          Array.isArray(value)
        )
          continue;
        const rawEntry = value as Record<string, unknown>;
        const icon =
          typeof rawEntry.icon === "string" ? rawEntry.icon.trim() : "";
        if (!icon || !isOfficialIconUrl(icon)) continue;
        const kind =
          rawEntry.kind === "character" ||
          rawEntry.kind === "weapon" ||
          rawEntry.kind === "light_cone" ||
          rawEntry.kind === "artifact"
            ? rawEntry.kind
            : undefined;
        entries[itemId] = { icon, ...(kind ? { kind } : {}) };
      }
      return {
        version: 1 as const,
        launcherVersion: CURRENT_YAAGL_VERSION,
        entries,
      };
    } catch {
      return emptyLookup();
    }
  })();
  lookupCache.set(game, pending);
  return pending;
}

async function saveLookup(
  game: WikiGame,
  itemId: string,
  kind: WikiIconKind,
  icon: string
) {
  const lookup = await loadLookup(game);
  if (lookup.entries[itemId]?.icon === icon) return;
  lookup.entries[itemId] = { icon, kind };
  const previous = lookupWrites.get(game) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      const path = lookupPath(game);
      const pending = `${path}.${crypto.randomUUID()}.tmp`;
      try {
        await writeFile(pending, JSON.stringify(lookup));
        await Neutralino.filesystem.moveFile(resolve(pending), resolve(path));
      } catch {
        await removeFileIfExists(pending).catch(() => undefined);
      }
    });
  lookupWrites.set(game, next);
  await next;
}

export async function resolveWikiIconByName(request: {
  game: WikiGame;
  kind: WikiIconKind;
  name: string;
  lang?: string;
}) {
  const name = request.name.trim();
  if (!name) return;
  for (const lang of languageCandidates(request.lang)) {
    const entries = await catalogFor(request.game, request.kind, lang);
    if (!entries) continue;
    const match = matchWikiEntry(entries, request.game, "", name);
    if (match && isOfficialIconUrl(match.icon)) return match.icon;
  }
  return undefined;
}

export async function resolveWikiIcon(request: LookupRequest) {
  const { game, kind, itemId } = request;
  const gameConfig = (
    wikiCatalog.games as Record<string, { menus: Record<string, string> }>
  )[game];
  if (!gameConfig?.menus[kind] || !/^[1-9]\d{0,9}$/.test(itemId)) return;
  const lookup = await loadLookup(game);
  const stored = lookup.entries[itemId];
  if (
    stored &&
    (!stored.kind || stored.kind === kind) &&
    isOfficialIconUrl(stored.icon)
  )
    return stored.icon;

  const language = normalizeWikiLanguage(request.lang) ?? "";
  const key = [game, kind, itemId, request.name ?? "", language].join("\0");
  const existing = pendingLookups.get(key);
  if (existing) return existing;
  const pending = (async () => {
    for (const lang of languageCandidates(request.lang)) {
      const entries = await catalogFor(game, kind, lang);
      if (!entries) continue;
      const match = matchWikiEntry(entries, game, itemId, request.name);
      if (!match || !isOfficialIconUrl(match.icon)) continue;
      await saveLookup(game, itemId, kind, match.icon);
      return match.icon;
    }
    return undefined;
  })().catch(() => undefined);
  pendingLookups.set(key, pending);
  return pending;
}

export async function resolveWikiArtifactSet(
  game: WikiGame,
  setName: string,
  lang?: string
) {
  const wanted = setName.trim();
  if (!wanted) return;
  const language = normalizeWikiLanguage(lang) ?? "";
  const key = [game, wanted, language].join("\0");
  const existing = artifactSetCache.get(key);
  if (existing) return existing;
  const pending = (async () => {
    for (const candidate of languageCandidates(lang)) {
      const entries = await catalogFor(game, "artifact", candidate);
      if (!entries) continue;
      const match = matchWikiEntry(entries, game, "", wanted);
      if (match) return match;
    }
    return undefined;
  })().catch(() => undefined);
  artifactSetCache.set(key, pending);
  return pending;
}

export function clearWikiCatalogCache() {
  catalogCache.clear();
  lookupCache.clear();
  lookupWrites.clear();
  pendingLookups.clear();
  artifactSetCache.clear();
}
