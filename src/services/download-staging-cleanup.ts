import {
  basename,
  dirname,
  isAbsolute,
  join,
  normalize,
} from "path-browserify";
import {
  fileOrDirExists,
  readDirectory,
  removeDirectory,
  removeFile,
} from "@platform/neutralino";
import { exec } from "@runtime/command-runner";
import { getDirectorySize } from "./directory-size";

/** In-game-directory staging folders used by aria2 and Sophon downloads. */
export const STAGING_DIRECTORY_NAMES = [".tmp", ".ariatmp"] as const;

export interface StagingCleanupDependencies {
  getSize?: (path: string) => Promise<number | null>;
  realPath?: (path: string) => Promise<string>;
  listEntries?: (
    path: string
  ) => Promise<readonly { entry: string; type: string }[]>;
  removeFile?: (path: string) => Promise<unknown>;
  removeDirectory?: (path: string) => Promise<unknown>;
  pathExists?: (path: string) => Promise<boolean>;
}

async function defaultRealPath(path: string): Promise<string> {
  const { stdOut } = await exec(
    [
      "/usr/bin/perl",
      "-MCwd=realpath",
      "-e",
      "print realpath($ARGV[0]) // ''",
      `'${path.replaceAll("'", "'\\''")}'`,
    ],
    {},
    false
  );
  return (stdOut as string).trim();
}

/**
 * Pure allow-list of staging paths derived strictly from configured game
 * install directories. Requires at least 3 path segments (e.g. /Users/a/Game
 * or /Volumes/disk/Game) so roots like / or /Users can never be targeted.
 */
export function stagingCandidatePaths(
  gameDirectories: readonly string[]
): string[] {
  const result = new Set<string>();
  for (const raw of gameDirectories) {
    if (!raw || !isAbsolute(raw)) continue;
    const normalized = normalize(raw).replace(/\/+$/, "");
    const segments = normalized.split("/").filter(Boolean);
    if (segments.length < 3 || normalized.includes("\0")) continue;
    for (const name of STAGING_DIRECTORY_NAMES) {
      result.add(join(normalized, name));
    }
  }
  return [...result].sort();
}

function normalizeDir(path: string): string {
  return normalize(path).replace(/\/+$/, "");
}

async function isPlainChildDirectory(
  path: string,
  deps: Required<StagingCleanupDependencies>
): Promise<boolean> {
  const expectedParent = await deps.realPath(dirname(path));
  const physicalPath = await deps.realPath(path);
  return (
    expectedParent.length > 0 &&
    physicalPath === join(expectedParent, basename(path))
  );
}

async function removeTree(
  path: string,
  deps: Required<StagingCleanupDependencies>
): Promise<void> {
  for (const entry of await deps.listEntries(path)) {
    const child = join(path, entry.entry);
    if (entry.type === "DIRECTORY") {
      await removeTree(child, deps);
    } else {
      await deps.removeFile(child);
    }
  }
  await deps.removeDirectory(path);
}

function resolveDeps(
  deps: StagingCleanupDependencies
): Required<StagingCleanupDependencies> {
  return {
    getSize: deps.getSize ?? getDirectorySize,
    realPath: deps.realPath ?? defaultRealPath,
    listEntries: deps.listEntries ?? (path => readDirectory(path)),
    removeFile: deps.removeFile ?? (path => removeFile(path)),
    removeDirectory: deps.removeDirectory ?? (path => removeDirectory(path)),
    pathExists: deps.pathExists ?? (path => fileOrDirExists(path)),
  };
}

/**
 * Measures existing staging folders. Skips missing folders, unreadable folders
 * and symlinks that resolve outside their literal parent path.
 */
export async function inspectStagingLeftovers(
  gameDirectories: readonly string[],
  dependencies: StagingCleanupDependencies = {}
): Promise<{ items: { path: string; size: number }[]; totalBytes: number }> {
  const deps = resolveDeps(dependencies);
  const items: { path: string; size: number }[] = [];
  for (const path of stagingCandidatePaths(gameDirectories)) {
    try {
      if (!(await deps.pathExists(path))) continue;
      if (!(await isPlainChildDirectory(path, deps))) continue;
      items.push({ path, size: (await deps.getSize(path)) ?? 0 });
    } catch {
      // Skip inaccessible directories rather than failing the whole scan.
    }
  }
  return { items, totalBytes: items.reduce((sum, item) => sum + item.size, 0) };
}

/**
 * Deletes only the exact staging paths requested by the user, each of which
 * must belong to stagingCandidatePaths(gameDirectories). Refuses to run while
 * isBusy() reports active downloads or tasks.
 */
export async function removeStagingLeftovers(
  input: {
    paths: readonly string[];
    gameDirectories: readonly string[];
    isBusy: () => boolean;
  },
  dependencies: StagingCleanupDependencies = {}
): Promise<{ removedPaths: string[]; totalBytes: number }> {
  if (input.isBusy()) throw new Error("Busy");
  const deps = resolveDeps(dependencies);
  const allowed = new Set(stagingCandidatePaths(input.gameDirectories));
  for (const path of input.paths) {
    if (!allowed.has(normalizeDir(path))) {
      throw new Error(`Path is not an allowed staging directory: ${path}`);
    }
  }

  const removedPaths: string[] = [];
  let totalBytes = 0;
  for (const rawPath of input.paths) {
    const path = normalizeDir(rawPath);
    if (input.isBusy()) throw new Error("Busy");
    try {
      if (!(await deps.pathExists(path))) continue;
      if (!(await isPlainChildDirectory(path, deps))) continue;
      const size = (await deps.getSize(path)) ?? 0;
      await removeTree(path, deps);
      removedPaths.push(path);
      totalBytes += size;
    } catch (error) {
      if (error instanceof Error && error.message === "Busy") throw error;
      throw new Error(
        `Could not remove ${path}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
  return { removedPaths, totalBytes };
}
