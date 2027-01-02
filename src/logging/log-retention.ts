import { join } from "path-browserify";
import { readDirectory, removeFile } from "@platform/neutralino/filesystem";
import { resolve } from "../platform/neutralino/path";
import type { Storage } from "@runtime/storage";

type DirectoryEntry = Awaited<ReturnType<typeof readDirectory>>[number];

export const GAME_LOG_KEEP = 5;
const GAME_LOG_NAME = /^game_.+\.log$/;

function gameLogTimestamp(name: string) {
  const match = name.match(/(\d+)\.log$/);
  return match ? Number(match[1]) : 0;
}

/**
 * Keep only the newest game logs in `logs/`. Called at startup and before a
 * launch creates a new log file, so old runs do not grow without bound.
 */
export async function pruneGameLogHistory(
  logDir = resolve("./logs"),
  keep = GAME_LOG_KEEP
): Promise<number> {
  let entries: DirectoryEntry[];
  try {
    entries = await readDirectory(logDir);
  } catch {
    return 0;
  }
  const names = entries
    .filter(entry => entry.type === "FILE" && GAME_LOG_NAME.test(entry.entry))
    .map(entry => entry.entry)
    .sort(
      (left, right) =>
        gameLogTimestamp(right) - gameLogTimestamp(left) ||
        right.localeCompare(left)
    );
  const stale = names.slice(Math.max(0, keep));
  await Promise.all(
    stale.map(name => removeFile(join(logDir, name)).catch(() => undefined))
  );
  return stale.length;
}

export const LAST_GAME_LOG_STORAGE_KEY = "last_game_log";

/**
 * Records which game_<...>.log belongs to this launch in the caller's storage
 * scope. In multi-game launchers each game has its own storage namespace, so
 * per-game settings can copy that game's own log rather than whichever game
 * launched last.
 */
export async function recordLastGameLog(
  storage: Pick<Storage, "setKey"> | undefined,
  logfile: string
): Promise<void> {
  if (typeof storage?.setKey !== "function") return;
  try {
    await storage.setKey(LAST_GAME_LOG_STORAGE_KEY, logfile);
  } catch {
    // Never block game launch on bookkeeping.
  }
}
