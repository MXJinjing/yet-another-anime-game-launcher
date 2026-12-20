import {
  readFile,
  removeFileIfExists,
  resolve,
  writeFile,
} from "@platform/neutralino";
import { napAgents } from "@src/roster-analysis/nap-catalog";
import { bannerSchedule, type BannerScheduleEntry } from "./banner-schedule";
import { pullGames, type PullGame } from "./games";
import {
  currentHk4eCatalogItems,
  loadHk4eCatalog,
} from "./hk4e-catalog-refresh";
import { resolveWikiIconByName } from "./wiki-catalog";

const genshinGachaURL =
  "https://raw.githubusercontent.com/SnapHutaoRemasteringProject/Snap.Metadata/main/Genshin/CHS/GachaEvent.json";
const hsrGachaURL =
  "https://api-takumi-static.mihoyo.com/content_v2_user/app/1963de8dc19e461c/getContentList?iPage=1&iPageSize=200&sLangKey=zh-cn&isPreview=0&iChanId=257";
const zzzGachaURL =
  "https://api-takumi-static.mihoyo.com/content_v2_user/app/706fd13a87294881/getContentList?iChanId=279&iPageSize=50&iPage=1&sLangKey=zh-cn";

const scheduleCachePath = "pull-analysis-banner-schedule.json";
const scheduleRefreshTtlMs = 30 * 60 * 1000;
const scheduleRetryTtlMs = 2 * 60 * 1000;
const requestTimeoutMs = 12000;
const maxResponseLength = 6_000_000;

type StoredSchedule = {
  version: 1;
  fetchedAt: number;
  entries: readonly BannerScheduleEntry[];
};

type RemoteGroups = Partial<Record<PullGame, BannerScheduleEntry[]>>;

let currentEntries: readonly BannerScheduleEntry[] = bannerSchedule;
let storedLoaded = false;
let loading: Promise<readonly BannerScheduleEntry[]> | undefined;
let lastAttemptAt = 0;
let lastFetchedAt = 0;
const listeners = new Set<(entries: readonly BannerScheduleEntry[]) => void>();

export function currentBannerSchedule() {
  return currentEntries;
}

export function subscribeBannerSchedule(
  listener: (entries: readonly BannerScheduleEntry[]) => void
) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  return value as Record<string, unknown>;
}

function stripHtml(value: unknown) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function stripAttributes(name: string) {
  return name.replace(/[（(][^）)]*[）)]/g, "").trim();
}

function parseChinaDateTimeText(text: string) {
  const match = /(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s+(\d{1,2}):(\d{2})/.exec(
    text
  );
  if (!match) return undefined;
  const iso = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(
    2,
    "0"
  )}T${match[4].padStart(2, "0")}:${match[5]}:00+08:00`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseChinaDateText(text: string, hour: number, minute = 0) {
  const match = /(\d{4})[/-](\d{1,2})[/-](\d{1,2})/.exec(text);
  if (!match) return undefined;
  const iso = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(
    2,
    "0"
  )}T${String(hour).padStart(2, "0")}:${String(minute).padStart(
    2,
    "0"
  )}:00+08:00`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function validEntry(value: unknown): BannerScheduleEntry | undefined {
  const raw = record(value);
  if (!raw) return undefined;
  if (
    typeof raw.game !== "string" ||
    !pullGames.includes(raw.game as PullGame) ||
    typeof raw.start !== "number" ||
    !Number.isFinite(raw.start) ||
    typeof raw.end !== "number" ||
    !Number.isFinite(raw.end) ||
    raw.end <= raw.start ||
    typeof raw.banner !== "string" ||
    !raw.banner.trim() ||
    raw.banner.length > 80 ||
    typeof raw.character !== "string" ||
    !raw.character.trim() ||
    raw.character.length > 40 ||
    typeof raw.portrait !== "string" ||
    raw.portrait.length > 500
  )
    return undefined;
  return {
    game: raw.game as PullGame,
    start: raw.start,
    end: raw.end,
    banner: raw.banner.trim(),
    character: raw.character.trim(),
    portrait: raw.portrait.trim(),
  };
}

function dedupeEntries(entries: readonly BannerScheduleEntry[]) {
  const result: BannerScheduleEntry[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = `${entry.game}|${entry.character}|${entry.start}|${entry.end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(entry);
  }
  return result;
}

export function parseGenshinBannerEvents(
  payload: unknown,
  catalog: readonly { id: string; name: string; icon?: string }[],
  now = Date.now()
) {
  if (!Array.isArray(payload))
    throw new Error("Invalid Genshin banner payload");
  const byId = new Map(catalog.map(item => [item.id, item] as const));
  const entries: BannerScheduleEntry[] = [];
  for (const value of payload) {
    const item = record(value);
    if (!item) continue;
    if (item.Type !== 301 && item.Type !== 400) continue;
    const start = typeof item.From === "string" ? Date.parse(item.From) : NaN;
    const end = typeof item.To === "string" ? Date.parse(item.To) : NaN;
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (end <= start || end <= now) continue;
    const banner = typeof item.Name === "string" ? item.Name.trim() : "";
    if (!banner) continue;
    const ids = Array.isArray(item.UpOrangeList) ? item.UpOrangeList : [];
    for (const rawId of ids) {
      if (typeof rawId !== "number" && typeof rawId !== "string") continue;
      const character = byId.get(String(rawId));
      if (!character) continue;
      const entry = validEntry({
        game: "hk4e",
        start,
        end,
        banner,
        character: character.name,
        portrait: character.icon ?? "",
      });
      if (entry) entries.push(entry);
    }
  }
  return dedupeEntries(entries);
}

function parseHsrStart(text: string) {
  if (/版本更新后/.test(text)) return parseChinaDateText(text, 10);
  return parseChinaDateTimeText(text);
}

export function parseHsrBannerAnnouncements(
  payload: unknown,
  now = Date.now()
) {
  const root = record(payload);
  const data = record(root?.data);
  const list = data?.list;
  if (!Array.isArray(list)) throw new Error("Invalid HSR banner payload");
  const texts: { title: string; text: string }[] = [];
  for (const value of list) {
    const item = record(value);
    if (!item) continue;
    texts.push({
      title: stripHtml(item.sTitle),
      text: `${stripHtml(item.sIntro)}，${stripHtml(item.sContent)}`,
    });
  }

  const poolOf = new Map<string, string>();
  const poolPattern =
    /「([^」]{1,24})」角色活动跃迁期间[，,]?\s*限定5星角色\s*「([^」]{1,30})」/g;
  for (const item of texts) {
    poolPattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = poolPattern.exec(item.text))) {
      const base = stripAttributes(match[2]);
      const pool = match[1].trim();
      if (base && pool && !poolOf.has(base)) poolOf.set(base, pool);
    }
  }

  const entries: BannerScheduleEntry[] = [];
  const seen = new Set<string>();
  const timePattern =
    /跃迁时间为\s*([^，。；]{2,60}?)\s*[-~～—–]\s*(\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})/g;
  const roleGroupPattern = /限定5星角色\s*((?:「[^」]{1,30}」\s*)+)/g;
  const rolePattern = /「([^」]{1,30})」/g;
  const titlePattern =
    /(\d+\.\d+)\s*版本活动跃迁\s*(?:[（(]\s*其([一二三四五六七八九十]{1,3})\s*[）)])?/;
  for (const item of texts) {
    if (!item.text.includes("跃迁时间为")) continue;
    const titleMatch = item.title.match(titlePattern);
    const version = titleMatch?.[1] ?? "";
    const part = titleMatch?.[2] ?? "";
    timePattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = timePattern.exec(item.text))) {
      const start = parseHsrStart(match[1]);
      const end = parseChinaDateTimeText(match[2]);
      if (start === undefined || end === undefined) continue;
      if (end <= start || end <= now) continue;
      const before = item.text.slice(0, match.index);
      const cut = Math.max(before.lastIndexOf("。"), before.lastIndexOf("；"));
      const segment = before.slice(cut + 1);
      roleGroupPattern.lastIndex = 0;
      const groups = [...segment.matchAll(roleGroupPattern)];
      if (!groups.length) continue;
      const names = [...groups[groups.length - 1][1].matchAll(rolePattern)]
        .map(role => role[1].trim())
        .filter(Boolean);
      const fallbackBanner = version
        ? `${version}版本活动跃迁${part ? `（其${part}）` : ""}`
        : "角色活动跃迁";
      for (const name of names) {
        const character = stripAttributes(name);
        if (!character) continue;
        const key = `${character}|${start}|${end}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const entry = validEntry({
          game: "hkrpg",
          start,
          end,
          banner: poolOf.get(character) ?? fallbackBanner,
          character,
          portrait: "",
        });
        if (entry) entries.push(entry);
      }
    }
  }
  return entries;
}

function findNapAgentId(name: string) {
  const exact = Object.entries(napAgents).find(
    ([, agent]) => agent.name === name
  );
  if (exact) return exact[0];
  const normalized = name.replace(/[「」『』\s]/g, "");
  const matches = Object.entries(napAgents).filter(
    ([, agent]) => agent.name.replace(/[「」『』\s]/g, "") === normalized
  );
  return matches.length === 1 ? matches[0][0] : undefined;
}

export function parseZzzBannerAnnouncements(
  payload: unknown,
  now = Date.now()
) {
  const root = record(payload);
  const data = record(root?.data);
  const list = data?.list;
  if (!Array.isArray(list)) throw new Error("Invalid ZZZ banner payload");
  const texts: { title: string; text: string }[] = [];
  for (const value of list) {
    const item = record(value);
    if (!item) continue;
    texts.push({
      title: stripHtml(item.sTitle),
      text: `${stripHtml(item.sIntro)} ${stripHtml(item.sContent)}`,
    });
  }

  const versionStarts = new Map<string, number>();
  for (const item of texts) {
    if (/预下载/.test(item.title)) continue;
    if (!/更新公告|更新通知|更新说明/.test(item.title)) continue;
    const versionMatch = /^\s*([0-9]+\.[0-9]+)\s*版本/.exec(item.title);
    if (!versionMatch) continue;
    const startMatch =
      /【更新开始时间】\s*(\d{4}[/-]\d{1,2}[/-]\d{1,2}\s+\d{1,2}:\d{2})/.exec(
        item.text
      );
    if (!startMatch) continue;
    const start = parseChinaDateTimeText(startMatch[1]);
    if (start !== undefined && !versionStarts.has(versionMatch[1]))
      versionStarts.set(versionMatch[1], start);
  }

  const poolOf = new Map<string, string>();
  const updatePoolPattern =
    /S级代理人\s*[[【]([^\]】]{1,40})[\]】][^。！\n]{0,40}?可通过「([^」]{1,24})」频段调频获得/g;
  const bannerPoolPattern =
    /「([^」]{1,24})」调频活动[\s\S]{0,140}?限定S级代理人\s*[[【]([^\]】]{1,40})[\]】]/g;
  for (const item of texts) {
    updatePoolPattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = updatePoolPattern.exec(item.text))) {
      const base = stripAttributes(match[1]);
      const pool = match[2].trim();
      if (base && pool && !poolOf.has(base)) poolOf.set(base, pool);
    }
    bannerPoolPattern.lastIndex = 0;
    while ((match = bannerPoolPattern.exec(item.text))) {
      const base = stripAttributes(match[2]);
      const pool = match[1].trim();
      if (base && pool && !poolOf.has(base)) poolOf.set(base, pool);
    }
  }

  const entries: BannerScheduleEntry[] = [];
  const seen = new Set<string>();
  const titlePattern =
    /^\s*(\d+\.\d+)\s*版本限时频段\s*(?:[（(]\s*([上下])期\s*[）)])?/;
  const timePattern =
    /调频活动时间为[：:]?\s*([^，。；]{2,40}?)\s*[-~～—–]\s*(\d{4}[/-]\d{1,2}[/-]\d{1,2}\s+\d{1,2}:\d{2})/g;
  const agentGroupPattern =
    /限定S级代理人\s*((?:[[【][^\]】]{1,40}[\]】]\s*[、及和]?\s*)+)/g;
  const agentPattern = /[[【]([^\]】]{1,40})[\]】]/g;
  for (const item of texts) {
    const titleMatch = item.title.match(titlePattern);
    if (!titleMatch) continue;
    const version = titleMatch[1];
    const part = titleMatch[2] ?? "";
    const agentGroups = [...item.text.matchAll(agentGroupPattern)];
    const names: string[] = [];
    for (const group of agentGroups)
      for (const agent of group[1].matchAll(agentPattern))
        names.push(agent[1].trim());
    if (!names.length) continue;
    timePattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = timePattern.exec(item.text))) {
      const versionMatch = /(\d+\.\d+)\s*版本更新后/.exec(match[1]);
      const start = versionMatch
        ? versionStarts.get(versionMatch[1])
        : parseChinaDateTimeText(match[1]);
      const end = parseChinaDateTimeText(match[2]);
      if (start === undefined || end === undefined) continue;
      if (end <= start || end <= now) continue;
      const fallbackBanner = `${version}版本限时频段${
        part ? `（${part}期）` : ""
      }`;
      for (const name of names) {
        const character = stripAttributes(name);
        if (!character) continue;
        const key = `${character}|${start}|${end}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const entry = validEntry({
          game: "nap",
          start,
          end,
          banner: poolOf.get(character) ?? fallbackBanner,
          character,
          portrait: findNapAgentId(character) ?? "",
        });
        if (entry) entries.push(entry);
      }
    }
  }
  return entries;
}

function mergeBannerSchedule(
  previous: readonly BannerScheduleEntry[],
  updates: RemoteGroups
) {
  const merged: BannerScheduleEntry[] = [];
  for (const game of pullGames) {
    const incoming =
      updates[game] ?? previous.filter(entry => entry.game === game);
    const ordered = incoming
      .map((entry, index) => ({ entry, index }))
      .sort(
        (left, right) =>
          left.entry.start - right.entry.start || left.index - right.index
      )
      .map(({ entry }) => entry);
    merged.push(...dedupeEntries(ordered));
  }
  return merged;
}

function knownPortraits(previous: readonly BannerScheduleEntry[]) {
  const portraits = new Map<string, string>();
  for (const entry of previous)
    if (entry.portrait)
      portraits.set(`${entry.game}|${entry.character}`, entry.portrait);
  return portraits;
}

function timeout<T>(promise: Promise<T>, ms: number) {
  return new Promise<T | undefined>(done => {
    const timer = setTimeout(() => done(undefined), ms);
    promise
      .then(value => {
        clearTimeout(timer);
        done(value);
      })
      .catch(() => {
        clearTimeout(timer);
        done(undefined);
      });
  });
}

async function fetchJson(url: string) {
  if (typeof fetch === "undefined") throw new Error("Fetch is unavailable");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await fetch(url, {
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Request failed with ${response.status}`);
    const body = await response.text();
    if (body.length > maxResponseLength) throw new Error("Response too large");
    return JSON.parse(body) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGenshin(now: number) {
  const [payload, catalog] = await Promise.all([
    fetchJson(genshinGachaURL),
    loadHk4eCatalog(),
  ]);
  return parseGenshinBannerEvents(
    payload,
    catalog ?? currentHk4eCatalogItems(),
    now
  );
}

async function resolveHsrPortraits(
  entries: BannerScheduleEntry[],
  previous: readonly BannerScheduleEntry[]
) {
  const portraits = knownPortraits(previous);
  return Promise.all(
    entries.map(async entry => {
      if (entry.portrait) return entry;
      const previousPortrait = portraits.get(`hkrpg|${entry.character}`);
      if (previousPortrait) return { ...entry, portrait: previousPortrait };
      const icon = await timeout(
        resolveWikiIconByName({
          game: "hkrpg",
          kind: "character",
          name: entry.character,
          lang: "zh-cn",
        }),
        8000
      );
      return { ...entry, portrait: icon ?? "" };
    })
  );
}

async function fetchHsr(now: number, previous: readonly BannerScheduleEntry[]) {
  const payload = await fetchJson(hsrGachaURL);
  const entries = parseHsrBannerAnnouncements(payload, now);
  return resolveHsrPortraits(entries, previous);
}

async function fetchZzz(now: number, previous: readonly BannerScheduleEntry[]) {
  const payload = await fetchJson(zzzGachaURL);
  const entries = parseZzzBannerAnnouncements(payload, now);
  const portraits = knownPortraits(previous);
  return entries.map(entry =>
    entry.portrait
      ? entry
      : {
          ...entry,
          portrait: portraits.get(`nap|${entry.character}`) ?? "",
        }
  );
}

async function fetchRemoteSchedule(
  now: number,
  previous: readonly BannerScheduleEntry[]
) {
  const tasks: [PullGame, Promise<BannerScheduleEntry[]>][] = [
    ["hk4e", fetchGenshin(now)],
    ["hkrpg", fetchHsr(now, previous)],
    ["nap", fetchZzz(now, previous)],
  ];
  const results = await Promise.allSettled(tasks.map(([, promise]) => promise));
  const groups: RemoteGroups = {};
  let anySuccess = false;
  results.forEach((result, index) => {
    const game = tasks[index][0];
    if (result.status !== "fulfilled") return;
    anySuccess = true;
    groups[game] = dedupeEntries(result.value);
  });
  return { groups, anySuccess };
}

function reportEntries(entries: readonly BannerScheduleEntry[]) {
  currentEntries = entries;
  for (const listener of listeners) {
    try {
      listener(entries);
    } catch {
      // A broken listener should not stop other views from refreshing.
    }
  }
}

async function readStoredSchedule() {
  if (storedLoaded) return;
  storedLoaded = true;
  if (typeof Neutralino === "undefined") return;
  try {
    const parsed = JSON.parse(
      await readFile(scheduleCachePath)
    ) as Partial<StoredSchedule>;
    if (
      parsed.version !== 1 ||
      typeof parsed.fetchedAt !== "number" ||
      !Number.isFinite(parsed.fetchedAt) ||
      !Array.isArray(parsed.entries)
    )
      return;
    const entries = parsed.entries
      .map(validEntry)
      .filter((entry): entry is BannerScheduleEntry => Boolean(entry));
    if (!entries.length && parsed.entries.length) return;
    lastFetchedAt = parsed.fetchedAt;
    reportEntries(entries);
  } catch {
    // Keep the bundled schedule until a remote refresh succeeds.
  }
}

async function writeStoredSchedule(
  entries: readonly BannerScheduleEntry[],
  fetchedAt: number
) {
  if (typeof Neutralino === "undefined") return;
  const pending = `${scheduleCachePath}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(
      pending,
      JSON.stringify({
        version: 1,
        fetchedAt,
        entries,
      } satisfies StoredSchedule)
    );
    await Neutralino.filesystem.moveFile(
      resolve(pending),
      resolve(scheduleCachePath)
    );
  } catch {
    await removeFileIfExists(pending).catch(() => undefined);
  }
}

export function loadBannerSchedule(
  options: { force?: boolean; now?: number } = {}
) {
  if (loading) return loading;
  const now = options.now ?? Date.now();
  const pending = (async () => {
    await readStoredSchedule();
    const fresh =
      lastFetchedAt > 0 && now - lastFetchedAt < scheduleRefreshTtlMs;
    const throttled =
      lastAttemptAt > 0 && now - lastAttemptAt < scheduleRetryTtlMs;
    if (!options.force && fresh) return currentEntries;
    if (throttled) return currentEntries;
    lastAttemptAt = Date.now();
    const { groups, anySuccess } = await fetchRemoteSchedule(
      now,
      currentEntries
    );
    if (anySuccess) {
      const merged = mergeBannerSchedule(currentEntries, groups);
      lastFetchedAt = now;
      reportEntries(merged);
      await writeStoredSchedule(merged, now);
    }
    return currentEntries;
  })();
  loading = pending;
  pending.finally(() => {
    if (loading === pending) loading = undefined;
  });
  return pending;
}
