import { execQuiet, isCommandFailedError } from "@runtime/command-runner";
import { loadHk4eCatalog } from "../pull-analysis/hk4e-catalog-refresh";
import { parseRoster } from "./parse";
import {
  RosterError,
  type RosterErrorCode,
  type RosterGame,
  type RosterResult,
} from "./types";

type UrlBuilder = (uid: string) => string;

const endpoints: Record<RosterGame, UrlBuilder[]> = {
  hk4e: [
    uid => `https://enka.network/api/uid/${uid}`,
    uid => `https://profile.microgg.cn/api/uid/${uid}`,
  ],
  hkrpg: [uid => `https://api.mihomo.me/sr_info_parsed/${uid}`],
  nap: [
    uid => `https://enka.network/api/zzz/uid/${uid}`,
    uid => `https://profile.microgg.cn/api/zzz/uid/${uid}`,
  ],
};

type CacheEntry = {
  value: RosterResult;
  expiresAt: number;
};

const cache = new Map<string, CacheEntry>();
const UID_PATTERN = /^[1-9]\d{8,9}$/;
const NAP_UID_PATTERN = /^[1-9]\d{7,9}$/;

export function clearRosterCache() {
  cache.clear();
}

export function normalizeRosterUid(uid: string, game?: RosterGame) {
  const normalized = uid.trim();
  const pattern = game === "nap" ? NAP_UID_PATTERN : UID_PATTERN;
  return pattern.test(normalized) ? normalized : null;
}

function statusError(status: number): RosterError {
  if (status === 404) return new RosterError("not-found");
  if (status === 429) return new RosterError("rate-limit");
  if (status === 400) return new RosterError("invalid");
  if (status === 403 || status === 424 || status >= 500)
    return new RosterError("unavailable");
  return new RosterError("network");
}

async function requestJson(url: string): Promise<unknown> {
  let stdout = "";
  try {
    const result = await execQuiet([
      "/usr/bin/curl",
      "--disable",
      "--silent",
      "--show-error",
      "--location",
      "--globoff",
      "--proto",
      "=https",
      "--proto-redir",
      "=https",
      "--max-time",
      "20",
      "--max-filesize",
      "8000000",
      "--header",
      "Accept: application/json",
      "--user-agent",
      "Yaaglm/1.0 (roster)",
      "--write-out",
      "\n%{http_code}",
      url,
    ]);
    stdout = result.stdOut;
  } catch (error) {
    if (isCommandFailedError(error)) throw new RosterError("network");
    throw new RosterError("network");
  }

  const separator = stdout.lastIndexOf("\n");
  if (separator < 0) throw new RosterError("invalid");
  const status = Number(stdout.slice(separator + 1).trim());
  if (!Number.isFinite(status) || status <= 0) throw new RosterError("invalid");
  if (status < 200 || status >= 300) throw statusError(status);

  const body = stdout.slice(0, separator).trim();
  if (!body) throw new RosterError("invalid");
  try {
    return JSON.parse(body);
  } catch {
    throw new RosterError("invalid");
  }
}

function cacheKey(game: RosterGame, uid: string) {
  return `${game}:${uid}`;
}

export async function getRoster(
  game: RosterGame,
  uidInput: string,
  options: { force?: boolean; now?: number } = {}
): Promise<RosterResult> {
  const uid = normalizeRosterUid(uidInput, game);
  if (!uid) throw new RosterError("invalid-uid");
  const now = options.now ?? Date.now();
  const key = cacheKey(game, uid);
  const cached = cache.get(key);
  if (!options.force && cached && cached.expiresAt > now) return cached.value;
  if (game === "hk4e") await loadHk4eCatalog().catch(() => undefined);

  let lastError: RosterError | undefined;
  for (const buildUrl of endpoints[game]) {
    try {
      const raw = await requestJson(buildUrl(uid));
      const parsed = parseRoster(game, uid, raw);
      const ttlSeconds =
        parsed.ttl > 0 ? Math.min(Math.max(parsed.ttl, 15), 3600) : 60;
      cache.set(key, {
        value: parsed,
        expiresAt: now + ttlSeconds * 1000,
      });
      return parsed;
    } catch (error) {
      const rosterError =
        error instanceof RosterError ? error : new RosterError("invalid");
      lastError = rosterError;
      if (rosterError.code === "not-found" || rosterError.code === "rate-limit")
        break;
    }
  }
  throw lastError ?? new RosterError("unavailable");
}

export type RosterErrorKey = RosterErrorCode;
