import {
  readFile,
  removeFileIfExists,
  resolve,
  writeFile,
} from "@platform/neutralino";
import { exec } from "@runtime/command-runner";
import { hkrpgWiki } from "@src/constants/yaaglm-config.secret.json";
import { hkrpgIconKind, type HkrpgIconKind } from "./hkrpg-icons";

export type HkrpgWikiEntry = {
  name: string;
  icon: string;
};

type StoredCatalog = {
  version: 1;
  fetchedAt: number;
  entries: HkrpgWikiEntry[];
};

type WikiPage = {
  retcode?: unknown;
  message?: unknown;
  data?: {
    list?: unknown;
    total?: unknown;
  } | null;
};

const wikiApi = hkrpgWiki.api;
const pageSize = 50;
const maxPages = 20;
const catalogTtl = 7 * 24 * 60 * 60 * 1000;
const requestTimeoutSeconds = 12;
const userAgent =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Safari/537.36 Edg/112.0.1722.46";
const menuIds: Record<HkrpgIconKind, string> = {
  character: "104",
  light_cone: "107",
};
const cachedCatalogs = new Map<
  HkrpgIconKind,
  Promise<HkrpgWikiEntry[] | undefined>
>();
const officialIconHosts: string[] = hkrpgWiki.iconHosts;
const characterAliases: Record<string, string> = {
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

function catalogPath(kind: HkrpgIconKind) {
  return `pull-analysis-hkrpg-wiki-${kind}.json`;
}

function isOfficialIconUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    return officialIconHosts.some(
      suffix => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

function normalizeEntry(value: unknown): HkrpgWikiEntry | undefined {
  if (!value || typeof value !== "object") return;
  const raw = value as Record<string, unknown>;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const icon = typeof raw.icon_url === "string" ? raw.icon_url.trim() : "";
  if (!name || !icon || !isOfficialIconUrl(icon)) return;
  return { name, icon };
}

export function normalizeHkrpgName(name: string) {
  return name
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export function matchHkrpgWikiEntry(
  entries: readonly HkrpgWikiEntry[],
  kind: HkrpgIconKind,
  itemId: string,
  name?: string
) {
  const find = (wanted: string) => {
    const trimmed = wanted.trim();
    if (!trimmed) return;
    const exact = entries.find(entry => entry.name === trimmed);
    if (exact) return exact;
    const normalized = normalizeHkrpgName(trimmed);
    if (!normalized) return;
    const matches = entries.filter(
      entry => normalizeHkrpgName(entry.name) === normalized
    );
    return matches.length === 1 ? matches[0] : undefined;
  };

  if (kind === "character") {
    const alias = characterAliases[itemId];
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

async function requestPage(kind: HkrpgIconKind, page: number) {
  const payload = JSON.stringify({
    filters: [],
    menu_id: menuIds[kind],
    page_num: page,
    page_size: pageSize,
    use_es: true,
  });
  const result = await exec([
    "/usr/bin/curl",
    "--silent",
    "--show-error",
    "--location",
    "--globoff",
    "--proto",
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
    `Referer: ${hkrpgWiki.referer}`,
    "--header",
    `Origin: ${hkrpgWiki.origin}`,
    "--header",
    "x-rpc-language: zh-cn",
    "--header",
    "x-rpc-wiki_app: hsr",
    "--header",
    "x-rpc-app_version: 1.5.0",
    "--header",
    "x-rpc-client_type: 5",
    "--user-agent",
    userAgent,
    "--request",
    "POST",
    "--data-binary",
    payload,
    "--write-out",
    "\n%{http_code}",
    wikiApi,
  ]);
  const response = parseResponse(result.stdOut);
  if (response.retcode !== 0 || !response.data)
    throw new Error("Wiki API returned an error");
  const list = Array.isArray(response.data.list) ? response.data.list : [];
  const entries = list
    .map(normalizeEntry)
    .filter((entry): entry is HkrpgWikiEntry => Boolean(entry));
  const total = Number(response.data.total);
  return { entries, total: Number.isFinite(total) ? total : undefined };
}

function wait(ms: number) {
  return new Promise<void>(done => setTimeout(done, ms));
}

async function requestPageWithRetry(kind: HkrpgIconKind, page: number) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await requestPage(kind, page);
    } catch (error) {
      lastError = error;
      if (attempt < 4) await wait(500 * 2 ** attempt + attempt * 150);
    }
  }
  throw lastError;
}

async function fetchMenu(kind: HkrpgIconKind) {
  const first = await requestPageWithRetry(kind, 1);
  const entries = [...first.entries];
  const total = first.total ?? entries.length;
  const pages = Math.min(maxPages, Math.max(1, Math.ceil(total / pageSize)));
  for (let page = 2; page <= pages; page++) {
    await wait(150);
    const next = await requestPageWithRetry(kind, page);
    entries.push(...next.entries);
  }
  if (entries.length === 0) throw new Error("Wiki returned no entries");
  const unique = new Map<string, HkrpgWikiEntry>();
  for (const entry of entries)
    unique.set(`${entry.name}\0${entry.icon}`, entry);
  return [...unique.values()];
}

async function readStoredCatalog(kind: HkrpgIconKind) {
  try {
    const raw = await readFile(catalogPath(kind));
    const parsed = JSON.parse(raw) as Partial<StoredCatalog>;
    if (
      parsed.version !== 1 ||
      typeof parsed.fetchedAt !== "number" ||
      !Array.isArray(parsed.entries)
    )
      throw new Error("Invalid stored catalog");
    const entries = parsed.entries
      .map(normalizeEntry)
      .filter((entry): entry is HkrpgWikiEntry => Boolean(entry));
    if (entries.length === 0) throw new Error("Empty stored catalog");
    return { fetchedAt: parsed.fetchedAt, entries };
  } catch {
    return undefined;
  }
}

async function saveCatalog(kind: HkrpgIconKind, entries: HkrpgWikiEntry[]) {
  const path = catalogPath(kind);
  const pending = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(
      pending,
      JSON.stringify({
        version: 1,
        fetchedAt: Date.now(),
        entries,
      } satisfies StoredCatalog)
    );
    await Neutralino.filesystem.moveFile(resolve(pending), resolve(path));
  } catch {
    await removeFileIfExists(pending).catch(() => undefined);
  }
}

async function loadCatalog(kind: HkrpgIconKind) {
  const existing = cachedCatalogs.get(kind);
  if (existing) return existing;
  const pending = (async () => {
    const stored = await readStoredCatalog(kind);
    if (stored && Date.now() - stored.fetchedAt < catalogTtl)
      return stored.entries;
    try {
      const entries = await fetchMenu(kind);
      await saveCatalog(kind, entries);
      return entries;
    } catch {
      return stored?.entries;
    }
  })();
  cachedCatalogs.set(kind, pending);
  return pending;
}

export async function resolveHkrpgWikiIcon(itemId: string, name?: string) {
  const kind = hkrpgIconKind(itemId);
  if (!kind) return;
  const entries = await loadCatalog(kind).catch(() => undefined);
  if (!entries) return;
  return matchHkrpgWikiEntry(entries, kind, itemId, name)?.icon;
}
