import { basename, join } from "path-browserify";
import {
  fileOrDirExists,
  readDirectory,
} from "@platform/neutralino/filesystem";
import { resolve } from "@platform/neutralino/path";
import { exec2 } from "@runtime/command-runner";

export type LogCopyKind = "launcher" | "game";

export interface LogDirectoryEntry {
  entry: string;
  type: string;
}

export interface LogCopyDependencies {
  fileExists?: (path: string) => Promise<boolean>;
  readDir?: (path: string) => Promise<LogDirectoryEntry[]>;
  resolvePath?: (relative: string) => string;
  run?: (command: string[]) => Promise<unknown>;
}

export interface CopyLogsResult {
  status: "copied" | "empty";
  fileNames: string[];
}

const NUMBERED_GAME_LOG = /^game_(\d+)\.log$/;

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

  const paths: string[] = [];
  if (kind === "launcher") {
    // yaaglm.log is the launcher's structured runtime log (log-file.ts);
    // neutralinojs.log also exists from Neutralino's built-in file logging.
    for (const candidate of [
      resolvePath("./yaaglm.log"),
      resolvePath("./neutralinojs.log"),
    ]) {
      if (await fileExists(candidate)) paths.push(candidate);
    }
  } else {
    const logsDir = resolvePath("./logs");
    let latest: string | undefined;
    try {
      latest = findLatestGameLogName(await readDir(logsDir));
    } catch {
      latest = undefined;
    }
    if (latest) paths.push(join(logsDir, latest));
  }

  if (!paths.length) return { status: "empty", fileNames: [] };

  await copyFilesToClipboard(paths, dependencies.run);
  return { status: "copied", fileNames: paths.map(name => basename(name)) };
}
