import type { Aria2 } from "@aria2";
import {
  fileOrDirExists,
  readFile,
  resolve,
  writeFile,
} from "@platform/neutralino";
import {
  exec,
  formatDownloadSpeed,
  humanFileSize,
  mkdirp,
  rmrf_dangerously,
} from "@runtime";
import { downloadPercent } from "@runtime/format";
import { md5 } from "@runtime/patching";
import { TaskFailedError, type TaskProgram } from "@tasks/task-program";
import { isDownloadCancelledError } from "@download/control";
import { join } from "path-browserify";
import {
  buildWpfPackagesUrl,
  isValidSandboxVersion,
  parseSandboxManifest,
  parseWpfPackagesResponse,
  parseWpfVersionFromConfig,
  SANDBOX_EXE_RELATIVE_PATH,
  SANDBOX_FOLDER_NAME,
  SANDBOX_STAGE_FOLDER_NAME,
  SANDBOX_VERSION_FILENAME,
  updateWpfVersionInConfig,
  type OfficialSandboxPackage,
  type SandboxRegion,
} from "./sandbox-package";

export type SandboxFs = {
  exists(path: string): Promise<boolean>;
  fileSize(path: string): Promise<number>;
  mkdirp(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
};

const defaultFs: SandboxFs = {
  exists: fileOrDirExists,
  fileSize: async path => {
    const { stdOut } = await exec(["/usr/bin/stat", "-f", "%z", resolve(path)]);
    const size = Number(stdOut.trim());
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new Error(`Invalid file size for ${path}`);
    }
    return size;
  },
  mkdirp: async path => {
    await mkdirp(path);
  },
  remove: async path => {
    await rmrf_dangerously(path);
  },
  // Uses `mv` only for paths that are guaranteed to have no existing target
  // directory (backups or freshly vacated destinations), so nothing nests.
  move: async (from, to) => {
    await exec(["/bin/mv", "-f", resolve(from), resolve(to)]);
  },
  readText: readFile,
  writeText: writeFile,
};

export type LocalSandboxInfo = {
  installed: boolean;
  version?: string;
};

export async function detectLocalSandbox(
  gameDir: string,
  fs: SandboxFs = defaultFs
): Promise<LocalSandboxInfo> {
  if (!gameDir) return { installed: false };
  const hasVersionFile = await fs.exists(
    join(gameDir, SANDBOX_VERSION_FILENAME)
  );
  const hasExe = await fs.exists(join(gameDir, SANDBOX_EXE_RELATIVE_PATH));
  const installed = hasVersionFile && hasExe;
  if (!installed) return { installed: false };
  const configPath = join(gameDir, "config.ini");
  const config = (await fs.exists(configPath))
    ? await fs.readText(configPath).catch(() => undefined)
    : undefined;
  return {
    installed: true,
    version: parseWpfVersionFromConfig(config),
  };
}

export async function fetchOfficialSandboxPackage(
  region: SandboxRegion,
  execCommand: typeof exec = exec
): Promise<OfficialSandboxPackage> {
  const { stdOut } = await execCommand([
    "curl",
    "-fsSL",
    "--max-time",
    "30",
    buildWpfPackagesUrl(region),
  ]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdOut);
  } catch {
    throw new Error("getWPFPackages returned non-JSON response");
  }
  return parseWpfPackagesResponse(parsed, region);
}

async function isProcessMatchingRunning(pattern: string): Promise<boolean> {
  try {
    const { stdOut } = await exec(["/usr/bin/pgrep", "-f", pattern]);
    return stdOut.trim().length > 0;
  } catch {
    return false;
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function bracketFirst(value: string): string {
  return value.length > 0 ? `[${value[0]}]${value.slice(1)}` : value;
}

export async function isSandboxEditorRunning(): Promise<boolean> {
  return isProcessMatchingRunning(bracketFirst("BeyondEditor\\.exe"));
}

/** Startup auto-check updates only sandboxes that already exist locally. */
export function shouldAutoUpdateSandbox(
  local: LocalSandboxInfo,
  pkg: OfficialSandboxPackage
): boolean {
  return local.installed && local.version !== pkg.version;
}

export const SANDBOX_AUTO_UPDATE_STORAGE_KEY = "sandbox_auto_update";

/** Auto-update is opt-out: unset or any value other than "false" enables it. */
export function parseSandboxAutoUpdateSetting(
  value: string | undefined | null
): boolean {
  return value !== "false";
}

export type SandboxProgramDeps = {
  fetchPackage: (region: SandboxRegion) => Promise<OfficialSandboxPackage>;
  fs: SandboxFs;
  computeMd5: (path: string) => Promise<string>;
  extractZip: (archive: string, destination: string) => Promise<void>;
  isProcessRunning: (pattern: string) => Promise<boolean>;
};

const defaultDeps: SandboxProgramDeps = {
  fetchPackage: region => fetchOfficialSandboxPackage(region),
  fs: defaultFs,
  computeMd5: md5,
  extractZip: async (archive, destination) => {
    await mkdirp(destination);
    await exec([
      "/usr/bin/unzip",
      "-q",
      "-o",
      resolve(archive),
      "-d",
      resolve(destination),
    ]);
  },
  isProcessRunning: isProcessMatchingRunning,
};

/**
 * Validates extracted payload and swaps BeyondAssets + beyond_pkg_version into
 * the game directory, writing `wpf_version` into config.ini. Any failure rolls
 * back the moved directories/files so the previous sandbox stays usable.
 */
export async function installStagedSandbox(options: {
  stageDir: string;
  gameDir: string;
  version: string;
  fs?: SandboxFs;
  zh?: boolean;
}): Promise<void> {
  const { stageDir, gameDir, version, fs = defaultFs, zh = true } = options;
  if (
    !gameDir ||
    dirnameOf(stageDir) !== gameDir ||
    !isValidSandboxVersion(version)
  ) {
    throw new Error("Invalid sandbox staging paths");
  }
  const extractDir = join(stageDir, "extract");
  const stagedExe = join(extractDir, SANDBOX_EXE_RELATIVE_PATH);
  const stagedVersionFile = join(extractDir, SANDBOX_VERSION_FILENAME);
  if (!(await fs.exists(stagedExe)) || !(await fs.exists(stagedVersionFile))) {
    throw new Error(
      zh
        ? "千星沙箱安装包内容不完整（缺少编辑器或版本清单），已取消替换。"
        : "Sandbox archive is incomplete (missing editor or manifest); nothing was replaced."
    );
  }

  const backupDir = join(stageDir, "backup");
  const oldAssets = join(gameDir, SANDBOX_FOLDER_NAME);
  const oldVersionFile = join(gameDir, SANDBOX_VERSION_FILENAME);
  const backupAssets = join(backupDir, SANDBOX_FOLDER_NAME);
  const backupVersionFile = join(backupDir, SANDBOX_VERSION_FILENAME);
  const configPath = join(gameDir, "config.ini");

  await fs.mkdirp(backupDir);
  const hadOldAssets = await fs.exists(oldAssets);
  const hadOldVersionFile = await fs.exists(oldVersionFile);
  const originalConfig = (await fs.exists(configPath))
    ? await fs.readText(configPath)
    : undefined;

  let movedOldAssets = false;
  let movedOldVersionFile = false;
  let placedNewAssets = false;
  let placedNewVersionFile = false;
  let configTouched = false;

  try {
    if (hadOldAssets) {
      await fs.move(oldAssets, backupAssets);
      movedOldAssets = true;
    }
    if (hadOldVersionFile) {
      await fs.move(oldVersionFile, backupVersionFile);
      movedOldVersionFile = true;
    }
    await fs.move(join(extractDir, SANDBOX_FOLDER_NAME), oldAssets);
    placedNewAssets = true;
    await fs.move(stagedVersionFile, oldVersionFile);
    placedNewVersionFile = true;
    configTouched = true;
    await fs.writeText(
      configPath,
      updateWpfVersionInConfig(originalConfig, version)
    );
  } catch (error) {
    const ignore = (p: Promise<unknown>) => p.catch(() => undefined);
    if (configTouched && originalConfig !== undefined) {
      await ignore(fs.writeText(configPath, originalConfig));
    } else if (configTouched && originalConfig === undefined) {
      await ignore(fs.remove(configPath));
    }
    if (placedNewAssets) await ignore(fs.remove(oldAssets));
    if (placedNewVersionFile) await ignore(fs.remove(oldVersionFile));
    if (movedOldAssets) await ignore(fs.move(backupAssets, oldAssets));
    if (movedOldVersionFile)
      await ignore(fs.move(backupVersionFile, oldVersionFile));
    throw error;
  }
}

export type SandboxVerifySummary = {
  ok: boolean;
  totalFiles: number;
  checkedFiles: number;
  badPaths: string[];
};

export function formatSandboxVerifyResult(
  summary: SandboxVerifySummary,
  zh: boolean
): string {
  if (summary.ok) {
    return zh
      ? `共 ${summary.totalFiles} 个沙箱文件校验通过`
      : `All ${summary.totalFiles} sandbox files passed verification`;
  }
  return zh
    ? `发现 ${summary.badPaths.length} 个文件缺失或损坏（共 ${summary.totalFiles} 个）`
    : `${summary.badPaths.length} of ${summary.totalFiles} sandbox files are missing or corrupted`;
}

/**
 * Verifies installed BeyondAssets files against the `beyond_pkg_version`
 * JSON-Lines manifest using file size first and MD5 for size-matching files.
 * With `failFast: true` (default) hashing stops after the first broken batch;
 * pass `failFast: false` for manual checks that report the exact total count.
 */
export async function* verifySandboxManifest(options: {
  gameDir: string;
  fs?: SandboxFs;
  computeMd5?: (path: string) => Promise<string>;
  zh?: boolean;
  failFast?: boolean;
}): TaskProgram<SandboxVerifySummary> {
  const {
    gameDir,
    fs = defaultFs,
    computeMd5 = md5,
    zh = true,
    failFast = true,
  } = options;
  yield [
    "setRawStateText",
    zh
      ? "正在读取千星沙箱清单并核验本地资源文件…"
      : "Reading sandbox manifest and verifying local files…",
  ];
  let manifestText: string;
  try {
    manifestText = await fs.readText(join(gameDir, SANDBOX_VERSION_FILENAME));
  } catch {
    throw new Error(
      zh
        ? "找不到安装后的 beyond_pkg_version 清单文件"
        : "Installed beyond_pkg_version manifest is missing"
    );
  }
  const entries = parseSandboxManifest(manifestText);
  const totalFiles = entries.length;
  const badPaths: string[] = [];
  let checkedFiles = 0;
  let lastPercent = -1;
  const concurrency = 8;

  for (let i = 0; i < entries.length; i += concurrency) {
    // In fail-fast mode, stop hashing more batches once broken files are found.
    // Manual checks (failFast: false) hash every batch to count all bad files.
    if (!failFast || badPaths.length === 0) {
      const batch = entries.slice(i, i + concurrency);
      await Promise.all(
        batch.map(async entry => {
          const fullPath = join(gameDir, entry.path);
          try {
            if (!(await fs.exists(fullPath))) {
              badPaths.push(entry.path);
              return;
            }
            const size = await fs.fileSize(fullPath);
            if (size !== entry.fileSize) {
              badPaths.push(entry.path);
              return;
            }
            const digest = (await computeMd5(fullPath)).trim().toLowerCase();
            if (digest !== entry.md5) {
              badPaths.push(entry.path);
            }
          } catch {
            badPaths.push(entry.path);
          } finally {
            checkedFiles++;
          }
        })
      );
    }
    const processed = Math.min(totalFiles, i + concurrency);
    const percent =
      totalFiles > 0 ? Math.floor((processed / totalFiles) * 100) : 100;
    if (percent !== lastPercent) {
      lastPercent = percent;
      yield ["setProgress", percent];
      yield [
        "setRawStateText",
        zh
          ? `正在核验千星沙箱本地资源文件（${processed}/${totalFiles}）…`
          : `Verifying sandbox files (${processed}/${totalFiles})…`,
      ];
    }
  }

  return { ok: badPaths.length === 0, totalFiles, checkedFiles, badPaths };
}

async function restoreReplacedSandbox(options: {
  gameDir: string;
  stageDir: string;
  originalConfig: string | undefined;
  fs: SandboxFs;
}): Promise<void> {
  const { gameDir, stageDir, originalConfig, fs } = options;
  const backupDir = join(stageDir, "backup");
  const oldAssets = join(gameDir, SANDBOX_FOLDER_NAME);
  const oldVersionFile = join(gameDir, SANDBOX_VERSION_FILENAME);
  const backupAssets = join(backupDir, SANDBOX_FOLDER_NAME);
  const backupVersionFile = join(backupDir, SANDBOX_VERSION_FILENAME);
  const configPath = join(gameDir, "config.ini");
  const ignore = (p: Promise<unknown>) => p.catch(() => undefined);

  const hasBackupAssets = await fs.exists(backupAssets);
  const hasBackupVersionFile = await fs.exists(backupVersionFile);

  await ignore(fs.remove(oldAssets));
  await ignore(fs.remove(oldVersionFile));
  if (hasBackupAssets) await ignore(fs.move(backupAssets, oldAssets));
  if (hasBackupVersionFile) {
    await ignore(fs.move(backupVersionFile, oldVersionFile));
  }
  if (originalConfig !== undefined) {
    await ignore(fs.writeText(configPath, originalConfig));
  } else {
    await ignore(fs.remove(configPath));
  }
}

function dirnameOf(path: string): string {
  const normalized = path.replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? "/" : normalized.slice(0, index);
}

export type SandboxUpdateResult = {
  updated: boolean;
  version: string;
};

export async function* programUpdateSandbox(options: {
  aria2: Pick<Aria2, "doStreamingDownload">;
  gameDir: string;
  region: SandboxRegion;
  zh?: boolean;
  gameExecutable?: string;
  downloadKey?: string;
  force?: boolean;
  deps?: Partial<SandboxProgramDeps>;
}): TaskProgram<SandboxUpdateResult> {
  const {
    aria2,
    gameDir,
    region,
    zh = true,
    gameExecutable,
    downloadKey,
    force = false,
    deps: partialDeps,
  } = options;
  const deps: SandboxProgramDeps = { ...defaultDeps, ...partialDeps };

  yield ["setProgress", 0];
  yield [
    "setRawStateText",
    zh ? "正在检查千星沙箱最新版本…" : "Checking latest sandbox version…",
  ];

  if (!gameDir) {
    throw new TaskFailedError(
      zh ? "游戏安装目录为空，无法更新千星沙箱。" : "Game directory is empty."
    );
  }

  let pkg: OfficialSandboxPackage;
  try {
    pkg = await deps.fetchPackage(region);
  } catch (error) {
    if (isDownloadCancelledError(error)) throw error;
    throw new TaskFailedError(
      `${
        zh ? "获取千星沙箱最新版本信息失败" : "Failed to query sandbox package"
      }: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const local = await detectLocalSandbox(gameDir, deps.fs);
  if (!force && local.installed && local.version === pkg.version) {
    return { updated: false, version: pkg.version };
  }

  // Refuse to replace files while the sandbox editor (or the game itself, which
  // hosts the in-game sandbox) is running.
  if (await deps.isProcessRunning(bracketFirst("BeyondEditor\\.exe"))) {
    throw new TaskFailedError(
      zh
        ? "千星沙箱正在运行，请先关闭沙箱（和已打开它的游戏）再更新。"
        : "The sandbox editor is running. Close it (and the game hosting it) before updating."
    );
  }
  if (gameExecutable) {
    const exeName = gameExecutable.split(/[\\/]/).pop() || gameExecutable;
    const gamePattern = bracketFirst(escapeRegExp(exeName));
    if (await deps.isProcessRunning(gamePattern)) {
      throw new TaskFailedError(
        zh
          ? "游戏正在运行，请先退出游戏再更新千星沙箱。"
          : "The game is running. Quit the game before updating the sandbox."
      );
    }
  }

  const stageDir = join(gameDir, SANDBOX_STAGE_FOLDER_NAME);
  const archivePath = join(stageDir, "sandbox.zip");
  const extractDir = join(stageDir, "extract");

  try {
    await deps.fs.remove(stageDir);
    await deps.fs.mkdirp(extractDir);

    yield ["setProgress", 0];
    yield [
      "setRawStateText",
      zh
        ? `正在下载千星沙箱 ${pkg.version}…`
        : `Downloading sandbox ${pkg.version}…`,
    ];
    for await (const progress of aria2.doStreamingDownload({
      uri: pkg.url,
      absDst: archivePath,
      checksum: `md5=${pkg.md5}`,
      runtimeName: `BeyondAssets_${pkg.version}.zip`,
      ...(downloadKey ? { downloadKey } : {}),
    })) {
      const percent =
        progress.totalLength > BigInt(0)
          ? Number(
              (progress.completedLength * BigInt(100)) / progress.totalLength
            )
          : 0;
      yield ["setProgress", percent];
      yield [
        "setStateText",
        "DOWNLOADING_FILE_PROGRESS",
        `BeyondAssets_${pkg.version}.zip`,
        formatDownloadSpeed(Number(progress.downloadSpeed)),
        `${humanFileSize(Number(progress.completedLength))}`,
        `${humanFileSize(Number(progress.totalLength))}`,
        downloadPercent(progress.completedLength, progress.totalLength),
      ];
      yield [
        "setDownloadStats",
        {
          speed: Number(progress.downloadSpeed),
          downloaded: Number(progress.completedLength),
          total: Number(progress.totalLength),
          fileName: `BeyondAssets_${pkg.version}.zip`,
        },
      ];
    }

    if (!(await deps.fs.exists(archivePath))) {
      throw new Error(
        zh ? "下载完成后未找到安装包文件" : "Downloaded archive is missing"
      );
    }
    const actualMd5 = (await deps.computeMd5(archivePath)).trim().toLowerCase();
    if (actualMd5 !== pkg.md5.toLowerCase()) {
      throw new Error(
        zh
          ? `安装包 MD5 校验不一致（期望 ${pkg.md5}，实际 ${actualMd5}），已中止安装。`
          : `Archive MD5 mismatch (expected ${pkg.md5}, got ${actualMd5}); install aborted.`
      );
    }

    yield ["setUndeterminedProgress"];
    yield [
      "setRawStateText",
      zh
        ? "正在解压并安装千星沙箱文件…"
        : "Extracting and installing sandbox files…",
    ];
    await deps.extractZip(archivePath, extractDir);
    const configPath = join(gameDir, "config.ini");
    const originalConfig = (await deps.fs.exists(configPath))
      ? await deps.fs.readText(configPath)
      : undefined;
    await installStagedSandbox({
      stageDir,
      gameDir,
      version: pkg.version,
      fs: deps.fs,
      zh,
    });

    // Post-replacement verification against beyond_pkg_version: if any local
    // resource is missing/corrupt (or the manifest is unreadable), restore the
    // previous sandbox from backup before reporting failure.
    let verification: SandboxVerifySummary;
    try {
      verification = yield* verifySandboxManifest({
        gameDir,
        fs: deps.fs,
        computeMd5: deps.computeMd5,
        zh,
      });
    } catch (verifyError) {
      await restoreReplacedSandbox({
        gameDir,
        stageDir,
        originalConfig,
        fs: deps.fs,
      });
      if (isDownloadCancelledError(verifyError)) throw verifyError;
      throw new TaskFailedError(
        `${
          zh
            ? "千星沙箱文件核验失败，已回滚到更新前版本"
            : "Sandbox file verification failed; rolled back"
        }: ${
          verifyError instanceof Error
            ? verifyError.message
            : String(verifyError)
        }`
      );
    }
    if (!verification.ok) {
      await restoreReplacedSandbox({
        gameDir,
        stageDir,
        originalConfig,
        fs: deps.fs,
      });
      throw new TaskFailedError(
        zh
          ? `千星沙箱本地资源核验未通过（如 ${
              verification.badPaths[0] ?? "文件缺失或损坏"
            }），已自动回滚到更新前的沙箱版本。`
          : `Sandbox files failed verification after install (${
              verification.badPaths[0] ?? "missing/corrupt file"
            }); rolled back to the previous sandbox.`
      );
    }
    yield ["setProgress", 100];
    return { updated: true, version: pkg.version };
  } catch (error) {
    if (isDownloadCancelledError(error)) throw error;
    if (error instanceof TaskFailedError) throw error;
    throw new TaskFailedError(
      `${zh ? "千星沙箱安装/更新失败" : "Sandbox update failed"}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  } finally {
    await deps.fs.remove(stageDir).catch(() => undefined);
  }
}
