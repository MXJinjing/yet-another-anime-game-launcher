import { basename, dirname, join, relative } from "path-browserify";
import {
  fileOrDirExists,
  readDirectory,
} from "@platform/neutralino/filesystem";
import { resolve } from "@platform/neutralino/path";
import { exec2 } from "@runtime/command-runner";
import type { Storage } from "@runtime/storage";
import { LAST_GAME_LOG_STORAGE_KEY } from "@logging/log-retention";

export type LogCopyKind = "launcher" | "game" | "sandbox";

export interface LogDirectoryEntry {
  entry: string;
  type: string;
}

export interface LogCopyDependencies {
  fileExists?: (path: string) => Promise<boolean>;
  readDir?: (path: string) => Promise<LogDirectoryEntry[]>;
  resolvePath?: (relative: string) => string;
  run?: (command: string[]) => Promise<unknown>;
  /** Per-game storage namespace holding last_game_log for the game button. */
  gameLogStorage?: Pick<Storage, "getKey">;
  /** Game install root for the sandbox button's BeyondAssets/.../Log lookup. */
  sandboxGameDir?: string;
}

export interface CopyLogsResult {
  status: "copied" | "empty";
  fileNames: string[];
}

const NUMBERED_GAME_LOG = /^game_(\d+)\.log$/;
const ANY_GAME_LOG = /^game_.+\.log$/;

export const SANDBOX_LOG_COPY_MAX_FILES = 16;

// Single-line JXA program; copies file references so ⌘V pastes the log files
// themselves into Finder, chat windows, or issue forms.
const COPY_FILES_SCRIPT =
  'ObjC.import("AppKit"); function run(argv) { const pb = $.NSPasteboard.generalPasteboard; pb.clearContents; const urls = $.NSMutableArray.alloc.init; for (const p of argv) { urls.addObject($.NSURL.fileURLWithPath($(p))); } if (pb.writeObjects(urls) === false) { throw new Error("Failed to write files to pasteboard"); } pb.setPropertyListForType(argv, $.NSFilenamesPboardType); }';

/**
 * Picks the most recent numbered game log (`game_<n>.log`), falling back to
 * the lexicographically last `.log` file in `logs/`.
 */
export function findLatestGameLogName(
  entries: readonly LogDirectoryEntry[]
): string | undefined {
  const files = entries.filter(
    entry => entry.type === "FILE" && entry.entry.endsWith(".log")
  );
  const numbered = files
    .map(entry => ({
      name: entry.entry,
      match: NUMBERED_GAME_LOG.exec(entry.entry),
    }))
    .filter(
      (item): item is { name: string; match: RegExpExecArray } =>
        item.match !== null
    )
    .sort((left, right) => Number(right.match[1]) - Number(left.match[1]));
  return (
    numbered[0]?.name ??
    files
      .map(entry => entry.entry)
      .sort()
      .reverse()[0]
  );
}

async function findGameLogPath(
  logsDir: string,
  fileExists: (path: string) => Promise<boolean>,
  readDir: (path: string) => Promise<LogDirectoryEntry[]>,
  storage: Pick<Storage, "getKey"> | undefined
): Promise<string | undefined> {
  if (storage) {
    try {
      const recorded = (await storage.getKey(LAST_GAME_LOG_STORAGE_KEY)).trim();
      // Only trust game_*.log files directly inside this logs/ directory.
      if (
        recorded &&
        ANY_GAME_LOG.test(basename(recorded)) &&
        dirname(recorded) === logsDir &&
        (await fileExists(recorded))
      ) {
        return recorded;
      }
    } catch {
      // Fall back to latest overall log below.
    }
  }
  let latest: string | undefined;
  try {
    latest = findLatestGameLogName(await readDir(logsDir));
  } catch {
    latest = undefined;
  }
  return latest ? join(logsDir, latest) : undefined;
}

function isSandboxLogFileName(name: string): boolean {
  if (!name || name.startsWith("._") || name === ".DS_Store") return false;
  const lower = name.toLowerCase();
  return (
    lower.endsWith(".txt") || lower.endsWith(".log") || lower.endsWith(".json")
  );
}

function sandboxLogRank(path: string): number {
  const name = basename(path).toLowerCase();
  if (name === "log.txt") return 0;
  if (name === "logpre.txt") return 1;
  return 2;
}

async function findSandboxLogPaths(
  logDir: string,
  fileExists: (path: string) => Promise<boolean>,
  readDir: (path: string) => Promise<LogDirectoryEntry[]>
): Promise<string[]> {
  if (!(await fileExists(logDir))) return [];
  const found: string[] = [];
  let visited = 0;

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 3 || visited > 1000) return;
    let entries: LogDirectoryEntry[] = [];
    try {
      entries = await readDir(dir);
    } catch {
      return;
    }
    for (const item of entries) {
      visited += 1;
      if (visited > 1000) return;
      if (!item?.entry) continue;
      const fullPath = join(dir, item.entry);
      if (item.type === "FILE" && isSandboxLogFileName(item.entry)) {
        found.push(fullPath);
      } else if (item.type === "DIRECTORY" && !item.entry.startsWith(".")) {
        await walk(fullPath, depth + 1);
      }
    }
  }

  await walk(logDir, 1);
  found.sort((left, right) => {
    const byRank = sandboxLogRank(left) - sandboxLogRank(right);
    return byRank !== 0 ? byRank : left.localeCompare(right);
  });
  return found.slice(0, SANDBOX_LOG_COPY_MAX_FILES);
}

export async function copyFilesToClipboard(
  paths: readonly string[],
  run: (command: string[]) => Promise<unknown> = command =>
    exec2(command, undefined, false)
): Promise<void> {
  if (paths.length === 0) {
    throw new Error("No log files to copy to clipboard");
  }
  await run([
    "/usr/bin/osascript",
    "-l",
    "JavaScript",
    "-e",
    COPY_FILES_SCRIPT,
    ...paths,
  ]);
}

/**
 * Resolves the log files for the selected button and copies them to the
 * system pasteboard. Returns `{ status: "empty" }` without touching the
 * pasteboard when no log file exists yet.
 */
export async function copyLogsToClipboard(
  kind: LogCopyKind,
  dependencies: LogCopyDependencies = {}
): Promise<CopyLogsResult> {
  const fileExists = dependencies.fileExists ?? fileOrDirExists;
  const readDir = dependencies.readDir ?? readDirectory;
  const resolvePath = dependencies.resolvePath ?? resolve;

  let paths: string[] = [];
  let relativeBase = "";
  if (kind === "launcher") {
    // yaaglm.log is the launcher's structured runtime log (log-file.ts);
    // neutralinojs.log also exists from Neutralino's built-in file logging.
    for (const candidate of [
      resolvePath("./yaaglm.log"),
      resolvePath("./neutralinojs.log"),
    ]) {
      if (await fileExists(candidate)) paths.push(candidate);
    }
  } else if (kind === "game") {
    const logsDir = resolvePath("./logs");
    const found = await findGameLogPath(
      logsDir,
      fileExists,
      readDir,
      dependencies.gameLogStorage
    );
    if (found) paths.push(found);
  } else {
    const gameDir = dependencies.sandboxGameDir ?? "";
    const logDir = gameDir
      ? join(gameDir, "BeyondAssets", "BeyondAssistEditor", "Log")
      : "";
    if (logDir) {
      relativeBase = logDir;
      paths = await findSandboxLogPaths(logDir, fileExists, readDir);
    }
  }

  if (!paths.length) return { status: "empty", fileNames: [] };

  await copyFilesToClipboard(paths, dependencies.run);
  return {
    status: "copied",
    fileNames: relativeBase
      ? paths.map(path => relative(relativeBase, path))
      : paths.map(name => basename(name)),
  };
}
