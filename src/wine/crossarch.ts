import { join } from "path-browserify";
import { coerce, gte } from "semver";
import { fileOrDirExists, resolve } from "@platform/neutralino";
import { exec } from "@runtime/command-runner";
import {
  cp,
  forceMove,
  mkdirp,
  rmrf_dangerously,
} from "@runtime/macos-filesystem";
import { getKeyOrDefault, setKey } from "@runtime/storage";
import type { WineDistributionAttributes } from "./distro";

export const CROSSARCH_TOOLKIT_VERSION = "4.0 beta 4";
export const MINIMUM_CROSSARCH_MACOS_VERSION = "26.4.0";

const CROSSARCH_VERSION = "crossarchitecture-4-0-beta-4";
const CROSSARCH_ARCHIVE_NAME = `${CROSSARCH_VERSION}.tar.xz`;
const CROSSARCH_URL = `https://github.com/yaagl/anime-game-wine/releases/download/wine-12-0-rc3-alpha1/${CROSSARCH_ARCHIVE_NAME}`;
const CROSSARCH_SHA256 =
  "85194b87ea4f58e4396402bfed2fd889703b09aba97b5a7af199ebfd168533df";

const CROSSARCH_EMULATOR = "libcrossarchitecture.dll";
const DEFAULT_EMULATOR = "xtajit64.dll";
const STORAGE_VERSION_KEY = "installed_crossarch";
const SO_NAME = "libcrossarchitecture.so";

export type CrossarchHost = {
  architecture?: "arm64" | "x64";
  macOSVersion?: string;
};

export function getX64Emulator(useCrossarch: boolean) {
  return useCrossarch ? CROSSARCH_EMULATOR : DEFAULT_EMULATOR;
}

/**
 * CrossArchitecture ships arm64 Wine x64 emulation libraries for macOS 26.4+.
 * Unknown host facts are treated as unsupported: the experiment must never
 * silently turn itself on where the Apple toolkit cannot run.
 */
export function isCrossarchHostSupported(host: CrossarchHost): boolean {
  if (host.architecture !== "arm64" || !host.macOSVersion) return false;
  const version = coerce(host.macOSVersion);
  if (!version) return false;
  try {
    return gte(version, MINIMUM_CROSSARCH_MACOS_VERSION);
  } catch {
    return false;
  }
}

export async function detectCrossarchHost(): Promise<CrossarchHost> {
  const [machine, version] = await Promise.all([
    exec(["/usr/bin/uname", "-m"]).catch(() => undefined),
    exec(["/usr/bin/sw_vers", "-productVersion"]).catch(() => undefined),
  ]);
  const host: CrossarchHost = {};
  const arch = machine?.stdOut.trim().toLowerCase();
  if (arch === "arm64" || arch === "aarch64") host.architecture = "arm64";
  else if (arch === "x86_64" || arch === "amd64") host.architecture = "x64";
  const parsed = version ? coerce(version.stdOut.trim()) : null;
  if (parsed) host.macOSVersion = parsed.version;
  return host;
}

async function toolkitFilesPresent(directory: string): Promise<boolean> {
  return (
    (await fileOrDirExists(
      join(directory, "wine", "aarch64-windows", CROSSARCH_EMULATOR)
    )) &&
    (await fileOrDirExists(join(directory, "wine", "aarch64-unix", SO_NAME))) &&
    (await fileOrDirExists(
      join(
        directory,
        "external",
        "CrossArchitecture.framework",
        "Versions",
        "A",
        "CrossArchitecture"
      )
    ))
  );
}

async function ensureCrossarchToolkit(): Promise<string> {
  const directory = resolve("./crossarch");
  if (
    (await getKeyOrDefault(STORAGE_VERSION_KEY, "")) === CROSSARCH_VERSION &&
    (await toolkitFilesPresent(directory))
  ) {
    return directory;
  }

  const staging = resolve("./crossarch-staging");
  const archive = join(staging, CROSSARCH_ARCHIVE_NAME);
  const extracted = join(staging, "extracted");
  await rmrf_dangerously(staging);
  try {
    await mkdirp(extracted);
    await exec([
      "/usr/bin/curl",
      "--fail",
      "--silent",
      "--show-error",
      "--location",
      "--proto",
      "=https",
      "--proto-redir",
      "=https",
      "--retry",
      "2",
      "--max-time",
      "120",
      "--output",
      archive,
      CROSSARCH_URL,
    ]);
    const { stdOut } = await exec(["/usr/bin/shasum", "-a", "256", archive]);
    if (stdOut.trim().split(/\s+/)[0]?.toLowerCase() !== CROSSARCH_SHA256) {
      throw new Error("CrossArchitecture toolkit checksum mismatch");
    }
    await exec([
      "/usr/bin/tar",
      "-xf",
      archive,
      "--strip-components=1",
      "-C",
      extracted,
    ]);
    await rmrf_dangerously(directory);
    await forceMove(extracted, directory);
    if (!(await toolkitFilesPresent(directory))) {
      throw new Error("CrossArchitecture toolkit archive is incomplete");
    }
    await setKey(STORAGE_VERSION_KEY, CROSSARCH_VERSION);
    return directory;
  } finally {
    await rmrf_dangerously(staging);
  }
}

export type CrossarchWineState = {
  /** Effective on/off decision for this launch, after the host gate. */
  enabled: boolean;
  /** Whether winedrv_config should write the Wow64 amd64 emulator key. */
  managed: boolean;
};

/**
 * Deploys CrossArchitecture into the active Wine root and prefix when the user
 * enabled it on a supported runtime and host, and reports the emulator state
 * for `buildWinePropsScript`. The files are inert until the registry selects
 * the emulator, so nothing is deleted when the switch is turned off; instead
 * the registry value is restored to Wine's default `xtajit64.dll`.
 */
export async function prepareCrossarchForWine(
  options: {
    wineRoot: string;
    prefix: string;
    wineAttributes: Partial<WineDistributionAttributes>;
    useCrossarch?: boolean;
  },
  deps: {
    detectHost?: () => Promise<CrossarchHost>;
    ensureToolkit?: () => Promise<string>;
  } = {}
): Promise<CrossarchWineState> {
  const managed =
    options.wineAttributes.supportsCrossarch === true ||
    options.wineAttributes.architecture === "arm64";
  if (
    options.useCrossarch !== true ||
    options.wineAttributes.supportsCrossarch !== true
  ) {
    return { enabled: false, managed };
  }

  const detectHost = deps.detectHost ?? detectCrossarchHost;
  const host = await detectHost().catch((): CrossarchHost => ({}));
  if (!isCrossarchHostSupported(host)) {
    return { enabled: false, managed };
  }

  const ensureToolkit = deps.ensureToolkit ?? ensureCrossarchToolkit;
  const toolkitDir = await ensureToolkit();
  const dllSource = join(
    toolkitDir,
    "wine",
    "aarch64-windows",
    CROSSARCH_EMULATOR
  );
  const soPath = resolve(join(toolkitDir, "wine", "aarch64-unix", SO_NAME));
  const soLink = resolve(
    join(options.wineRoot, "lib", "wine", "aarch64-unix", SO_NAME)
  );

  // Wine only loads a builtin DLL that also has a file in the prefix.
  await cp(
    dllSource,
    join(options.wineRoot, "lib", "wine", "aarch64-windows", CROSSARCH_EMULATOR)
  );
  await cp(
    dllSource,
    join(options.prefix, "drive_c", "windows", "system32", CROSSARCH_EMULATOR)
  );
  // Must be a symlink, not a copy: the library finds Apple's
  // CrossArchitecture.framework relative to its own real path.
  await exec(["/bin/ln", "-sfn", soPath, soLink]);

  return { enabled: true, managed };
}
