import { join } from "path-browserify";
import { readDirectory, removeFile } from "@platform/neutralino/filesystem";
import { resolve } from "../platform/neutralino/path";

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
