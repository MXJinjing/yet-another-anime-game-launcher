import { createSignal } from "solid-js";
import { log } from "../logging/logger";
import { TaskFailedError } from "@tasks/task-program";
import {
  fileOrDirExists,
  getCPUInfo,
  removeFileIfExists,
  resolve,
  stats,
  writeFile,
} from "@platform/neutralino";
import { build } from "@platform/shell";
import { arrayFind } from "@runtime/assertions";
import { generateRandomString } from "@runtime/binary";
import { exec as unixExec, exec2 as unixExec2 } from "@runtime/command-runner";
import { rmrf_dangerously } from "@runtime/macos-filesystem";
import { getKey, setKey } from "@runtime/storage";
import { dirname, join } from "path-browserify";
import { currentWineBinaryRoot } from "./binary-root";
import { buildWinePropsScript, type WineProps } from "./wine-props";
import { prepareCrossarchForWine } from "./crossarch";
import type { WineDistribution, WineDistributionAttributes } from "./distro";
import { getD3DMetalRuntime, isD3DMetalRuntimePrepared } from "./d3dmetal";
import { getRegisteredSystemWineRoot, GPTK_WINE_ID } from "./system-wine";
import {
  createGameProcessMonitor,
  parseMacWineProcesses,
  parseTasklistCsv,
  parseWinedbgProcesses,
  type GameProcessMonitor,
  type WineProcess,
} from "./game-process-monitor";
import { createNativeGameWindowState } from "./native-window-state";

export function getWineInstallDir(distroId: string) {
  return join(currentWineBinaryRoot(), distroId);
}

export function getWineDistroRoot(distroId: string) {
  return getRegisteredSystemWineRoot(distroId) ?? getWineInstallDir(distroId);
}

export function getActiveWineDir(distroId: string) {
  return getWineDistroRoot(distroId);
}

export function isWineserverUnavailableError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("Command return non-zero code (127)") ||
    message.includes("Command return non-zero code (126)") ||
    message.includes("No such file or directory") ||
    message.toLowerCase().includes("enoent")
  );
}

export async function isWineDistroInstalled(distroId: string) {
  const wineRoot = getWineDistroRoot(distroId);
  const hasLoader =
    (await fileOrDirExists(join(wineRoot, "bin", "wine"))) ||
    (await fileOrDirExists(join(wineRoot, "bin", "wine64")));
  const d3dMetalRuntime = getD3DMetalRuntime(distroId);
  return (
    hasLoader &&
    (!d3dMetalRuntime ||
      (await isD3DMetalRuntimePrepared(
        wineRoot,
        d3dMetalRuntime.bundledFramework
      )))
  );
}

export async function uninstallWineDistro(distroId: string) {
  if (getRegisteredSystemWineRoot(distroId) || distroId == GPTK_WINE_ID) {
    throw new TaskFailedError(
      "System Wine is managed outside the launcher and cannot be uninstalled here"
    );
  }
  let activeDistroId: string | undefined;
  try {
    activeDistroId = await getKey("wine_tag");
  } catch {
    activeDistroId = undefined;
  }
  if (activeDistroId == distroId) {
    throw new TaskFailedError(
      `Cannot uninstall active Wine distribution: ${distroId}`
    );
  }

  const wineBinaryDir = getWineInstallDir(distroId);
  await rmrf_dangerously(wineBinaryDir);
  await rmrf_dangerously(`${wineBinaryDir}.installing`);
  for (const ext of ["xz", "gz"]) {
    await removeFileIfExists(`./wine-${distroId}.tar.${ext}`);
    await removeFileIfExists(`./wine-${distroId}.tar.${ext}.aria2`);
  }
}

export async function ensureActiveWineCompatLink(distroId: string) {
  const activeWineDir = getActiveWineDir(distroId);
  await unixExec(["mkdir", "-p", resolve("./wines")]);
  await unixExec(["rm", "-rf", resolve("./wine")]);
  await unixExec(["ln", "-s", activeWineDir, resolve("./wine")]);
}

export type StaleWineProcess = {
  pid: string;
  name: string;
  command: string;
};

/**
 * User decision required before the launcher touches processes it did not
 * spawn or destroys an existing Wine prefix. Injectable so task code stays
 * testable without a Neutralino runtime.
 */
export type WineProcessCleanupRequest = {
  kind: "kill-stale" | "force-kill";
  processes: StaleWineProcess[];
  error?: unknown;
};

export type WineProcessCleanupConfirmation = (
  request: WineProcessCleanupRequest
) => Promise<boolean>;

export async function createWine(options: {
  prefix: string;
  distro: WineDistribution;
  confirmProcessCleanup?: WineProcessCleanupConfirmation;
}) {
  let loaderBin = await getCorrectWineBinary(options.distro.id);
  let wineRoot = getWineDistroRoot(options.distro.id);

  async function cmd(command: string, args: string[]) {
    return await exec("cmd", [command, ...args]);
  }

  async function exec(
    program: string,
    args: string[],
    env?: { [key: string]: string },
    log_file: string | undefined = undefined
  ) {
    return await unixExec(
      program == "copy"
        ? [loaderBin, "cmd", "/c", program, ...args]
        : [loaderBin, program, ...args],
      {
        ...getEnvironmentVariables(),
        ...(env ?? {}),
      },
      false,
      log_file
    );
  }

  async function exec2(
    program: string,
    args: string[],
    env?: { [key: string]: string },
    log_file: string | undefined = undefined,
    options: { timeoutMs?: number } = {}
  ) {
    return await unixExec2(
      program == "copy"
        ? [loaderBin, "cmd", "/c", program, ...args]
        : [loaderBin, program, ...args],
      {
        ...getEnvironmentVariables(),
        ...(env ?? {}),
      },
      false,
      log_file,
      options
    );
  }

  /**
   * Ask the prefix's Wine server to shut down, escalating only with the user's
   * consent. Declining is a decision about this task, not about the launcher,
   * so it fails the task instead of terminating the process.
   */
  async function waitUntilServerOff(timeoutMs = 15_000) {
    try {
      await waitForServerExit(timeoutMs);
      return;
    } catch {
      // Fall through to the stale-process cleanup flow below.
    }
    await log(
      "wineserver wait timed out; asking before killing stale wine processes"
    );
    const staleProcesses = await listStaleWineProcesses();
    const confirmed = await confirmProcessCleanup({
      kind: "kill-stale",
      processes: staleProcesses,
    });
    if (!confirmed) {
      await log("User declined to kill stale wine processes");
      throw new TaskFailedError("User declined to kill stale wine processes");
    }
    await log("User confirmed killing stale wine processes");
    await killAll();
    try {
      await waitForServerExit(timeoutMs);
      return;
    } catch (error) {
      await log(`Wine server is still running after cleanup: ${String(error)}`);
      const forced = await confirmProcessCleanup({
        kind: "force-kill",
        processes: staleProcesses,
        error,
      });
      if (!forced) {
        await log("User declined to force-kill stale wine processes");
        throw new TaskFailedError(
          "User declined to force-kill stale wine processes"
        );
      }
      await log("User confirmed force-killing stale wine processes");
      // killAll already sends SIGKILL (`wineserver -k -9`); running it again
      // after the explicit confirmation gives the force path its own attempt.
      await killAll();
      try {
        await waitForServerExit(timeoutMs);
      } catch (forceError) {
        throw new TaskFailedError(
          `Wine server did not exit after force kill: ${String(forceError)}`
        );
      }
    }
  }

  /** One bounded `wineserver -w` wait; a timeout rejects. */
  async function waitForServerExit(timeoutMs: number) {
    const waitPromise = unixExec2(
      [join(dirname(loaderBin), "wineserver"), "-w"],
      {
        ...getEnvironmentVariables(),
      }
    );
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        waitPromise,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () =>
              reject(new Error(`wineserver -w timed out after ${timeoutMs}ms`)),
            timeoutMs
          );
        }),
      ]);
    } catch (error) {
      await log(String(error));
      waitPromise.catch(() => undefined);
      throw error;
    } finally {
      if (timeout != undefined) {
        clearTimeout(timeout);
      }
    }
  }

  /**
   * Wait for this prefix's Wine server to finish its normal shutdown without
   * showing the stale-process confirmation dialog or killing anything.
   * timeoutMs=0 intentionally means wait indefinitely for unknown monitor
   * state; a positive timeout is best-effort cleanup after game exit.
   */
  async function waitForWineServerExit({
    timeoutMs = 5_000,
  }: { timeoutMs?: number } = {}) {
    const wineserverBin = join(dirname(loaderBin), "wineserver");
    const waitPromise = unixExec2([wineserverBin, "-w"], {
      ...getEnvironmentVariables(),
    });
    if (timeoutMs <= 0) {
      await waitPromise;
      return true;
    }
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        waitPromise,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () =>
              reject(
                new Error(`wineserver cleanup timed out after ${timeoutMs}ms`)
              ),
            timeoutMs
          );
        }),
      ]);
      return true;
    } catch (error) {
      if (isWineserverUnavailableError(error)) {
        await log(
          `Wine server binary is unavailable; treating the server as stopped: ${String(
            error
          )}`
        );
        waitPromise.catch(() => undefined);
        return true;
      }
      await log(
        `Wine server cleanup did not finish within the grace period: ${String(
          error
        )}`
      );
      waitPromise.catch(() => undefined);
      return false;
    } finally {
      if (timeout != undefined) clearTimeout(timeout);
    }
  }

  function processName(command: string) {
    const executable = command.trim().split(/\s+/)[0] ?? "";
    return executable.split("/").pop() || executable || "unknown";
  }

  function summarizeCommand(command: string) {
    return command.length > 180 ? `${command.slice(0, 177)}...` : command;
  }

  async function listStaleWineProcesses(): Promise<StaleWineProcess[]> {
    try {
      const ret = await unixExec(["ps", "-axo", "pid=,command="]);
      const wineBinDir = dirname(loaderBin);
      const candidates = ret.stdOut
        .split("\n")
        .map(line => {
          const match = line.match(/^\s*(\d+)\s+(.+)$/);
          if (!match) return null;
          const [, pid, command] = match;
          return {
            pid,
            name: processName(command),
            command,
          };
        })
        .filter((process): process is StaleWineProcess => {
          if (!process) return false;
          const command = process.command.toLowerCase();
          return (
            process.command.includes(options.prefix) ||
            process.command.includes(wineBinDir) ||
            command.includes("wine") ||
            command.includes("wineserver")
          );
        });

      return candidates;
    } catch (e) {
      await log(`Failed to list stale wine processes: ${String(e)}`);
      return [];
    }
  }

  async function confirmProcessCleanup({
    kind,
    processes,
    error,
  }: WineProcessCleanupRequest): Promise<boolean> {
    if (options.confirmProcessCleanup) {
      return await options.confirmProcessCleanup({
        kind,
        processes,
        error,
      });
    }
    const processList =
      processes.length > 0
        ? processes
            .map(
              process =>
                `PID ${process.pid} - ${process.name}\n${summarizeCommand(
                  process.command
                )}`
            )
            .join("\n\n")
        : "未能找到明确的 Wine 相关进程，但当前 Wine prefix 仍在等待退出。";

    const force = kind === "force-kill";
    const out = await Neutralino.os.showMessageBox(
      force ? "Wine 进程仍然未退出" : "Wine 进程未退出",
      [
        force
          ? "结束残留进程后 Wine 仍未退出。"
          : "启动器等待 Wine 退出已超过 15 秒。",
        force
          ? "可以强制结束该 Wine prefix 的进程并继续，或取消本次任务。"
          : "继续启动前需要结束当前 Wine prefix 下的残留进程。",
        ``,
        force ? `仍未退出的进程候选：` : `将处理的进程候选：`,
        processList,
        ...(force && error ? [``, `最近一次等待错误：${String(error)}`] : []),
        ``,
        force
          ? "强制结束进程并继续？选择“否”将取消本次任务。"
          : "是否继续并结束这些 Wine 进程？",
      ].join("\n"),
      "YES_NO",
      "WARNING"
    );

    return out == "YES";
  }

  // Kill every wine process attached to this prefix. This is invoked on
  // launcher close to guarantee no leftover services.exe / winedevice.exe /
  // rpcss.exe processes outlive the launcher — otherwise the next launch
  // hangs at 'PATCHING' because wineserver refuses to enter the prefix
  // while these ghosts are still attached.
  //
  // Implementation notes:
  //  - `wineserver -k` sends SIGKILL to every wine process in the prefix;
  //    this is the canonical way to tear down a wine tree cleanly. We add
  //    `|| true` so the call never throws on the cleanup path.
  //  - The preceding `wineserver -w` (with a 0-timeout-ish pragma) is not
  //    required; `wineserver -k` is itself synchronous enough for our purpose.
  //  - We deliberately do NOT pkill by name (`services.exe`, `winedevice.exe`)
  //    because other wine applications on the host (e.g. Parallels,
  //    com.tencent.yybmac) would be caught by such a broad pattern.
  //    Scoping by WINEPREFIX is the safe way.
  async function killAll() {
    const wineserver = join(dirname(loaderBin), "wineserver");
    try {
      await unixExec(
        [wineserver, "-k", "-9"],
        { ...getEnvironmentVariables() },
        false,
        "/dev/null"
      );
    } catch {
      // ignore — best-effort cleanup; wineserver may be gone already
    }
  }

  function toWinePath(absPath: string) {
    return "Z:" + `${absPath}`.replaceAll("/", "\\");
  }

  function getEnvironmentVariables() {
    return {
      WINEDEBUG: "fixme-all,err-unwind,+timestamp",
      WINEPREFIX: options.prefix,
    };
  }

  function createGameProcessMonitorFor(
    executable: string,
    { exitOnWindowClose = false }: { exitOnWindowClose?: boolean } = {}
  ): GameProcessMonitor {
    // Pin the Wine loader that owns this game session. The active
    // distribution may still be switched later (e.g. before the next
    // launch), but process enumeration for this game must keep using the
    // loader it was started with, otherwise the monitor can miss the game
    // or query a Wine server that no longer belongs to this prefix.
    const pinnedLoaderBin = loaderBin;
    const pinnedEnv = () => ({
      WINEDEBUG: "fixme-all,err-unwind,+timestamp",
      WINEPREFIX: options.prefix,
    });

    // Retained for diagnostics, but never invoked by the game monitor.
    // Restarting Wine just to run tasklist after a force quit is slow.
    async function listWineProcessesViaWine(): Promise<WineProcess[]> {
      try {
        const result = await unixExec2(
          [pinnedLoaderBin, "tasklist", "/fo", "csv", "/nh"],
          pinnedEnv(),
          false,
          undefined,
          { timeoutMs: 10_000 }
        );
        const processes = parseTasklistCsv(result.stdOut);
        if (processes.length > 0) return processes;
        throw new Error("tasklist returned no parseable process rows");
      } catch (tasklistError) {
        await log(
          `tasklist process enumeration failed: ${String(tasklistError)}`
        );
        const result = await unixExec2(
          [pinnedLoaderBin, "winedbg", "--command", "info proc"],
          pinnedEnv(),
          false,
          undefined,
          { timeoutMs: 10_000 }
        );
        const processes = parseWinedbgProcesses(result.stdOut);
        if (processes.length > 0) return processes;
        throw new Error("winedbg returned no parseable process rows");
      }
    }

    async function listWineProcesses(): Promise<WineProcess[]> {
      // A ps failure must never abort the launch or be reported as a game
      // exit. Returning an empty list leaves the monitor without process
      // identity, which its existing cleanup path reports as "unknown".
      try {
        const result = await unixExec2(
          ["ps", "-axww", "-o", "pid=,command="],
          undefined,
          false,
          undefined,
          { timeoutMs: 3_000 }
        );
        return parseMacWineProcesses(
          result.stdOut,
          pinnedLoaderBin,
          executable
        );
      } catch (error) {
        await log(
          `Wine process enumeration failed; treating game state as unknown: ${String(
            error
          )}`
        );
        return [];
      }
    }

    return createGameProcessMonitor({
      executable,
      listProcesses: listWineProcesses,
      pinProcessIdsOnStart: true,
      exitOnWindowClose,
      getWindowState: exitOnWindowClose
        ? createNativeGameWindowState(executable)
        : undefined,
      onWindowClosed: exitOnWindowClose ? killAll : undefined,
    });
  }

  async function openCmdWindow({ gameDir }: { gameDir: string }) {
    return await unixExec2(
      [
        `osascript`,
        "-e",
        [
          "tell",
          "app",
          '"Terminal"',
          "to",
          "do",
          "script",
          `"${build([loaderBin, "cmd"], {
            ...getEnvironmentVariables(),
            WINEPATH: toWinePath(gameDir),
          })
            .replaceAll("\\", "\\\\")
            .replaceAll('"', '\\"')}"`,
        ].join(" "),
        "-e",
        ["tell", "app", '"Terminal"', "to", "activate"].join(" "),
      ],
      {},
      false,
      "/dev/null"
    );
  }

  let netbiosname: string;
  try {
    netbiosname = await getKey("wine_netbiosname");
  } catch {
    netbiosname = `DESKTOP-${generateRandomString(7)}`; // exactly 15 chars
    await setKey("wine_netbiosname", netbiosname);
  }

  async function setProps(props: WineProps) {
    const crossarch = await prepareCrossarchForWine({
      wineRoot,
      prefix: options.prefix,
      wineAttributes: attributes(),
      useCrossarch: props.useCrossarch,
    });
    const cmd = buildWinePropsScript({
      ...props,
      useCrossarch: crossarch.enabled,
      crossarchManaged: crossarch.managed,
    });
    await writeFile(resolve("winedrv_config.bat"), cmd);
    await exec(
      "cmd",
      ["/c", toWinePath(resolve("./winedrv_config.bat"))],
      {},
      "/dev/null"
    );
    await waitUntilServerOff();
  }

  async function setNVExtension() {
    const cmd = `@echo off
cd "%~dp0"
reg add "HKEY_LOCAL_MACHINE\\SOFTWARE\\NVIDIA Corporation\\Global" /v "{41FCC608-8496-4DEF-B43E-7D9BD675A6FF}" /t REG_BINARY /d 1 /f
reg add "HKEY_LOCAL_MACHINE\\SYSTEM\\ControlSet001\\Services\\nvlddmkm" /v "{41FCC608-8496-4DEF-B43E-7D9BD675A6FF}" /t REG_BINARY /d 1 /f
reg add "HKEY_LOCAL_MACHINE\\SOFTWARE\\NVIDIA Corporation\\Global\\NGXCore" /v FullPath /t REG_SZ /d "C:\\Windows\\System32" /f
exit /b 0
`;
    await writeFile(resolve("winedrv_config.bat"), cmd);
    await exec(
      "cmd",
      ["/c", toWinePath(resolve("./winedrv_config.bat"))],
      {},
      "/dev/null"
    );
    await waitUntilServerOff();
  }

  async function clearNVExtension() {
    const cmd = `@echo off
cd "%~dp0"
reg delete "HKEY_LOCAL_MACHINE\\SOFTWARE\\NVIDIA Corporation\\Global" /v "{41FCC608-8496-4DEF-B43E-7D9BD675A6FF}" /f >nul 2>nul
reg delete "HKEY_LOCAL_MACHINE\\SYSTEM\\ControlSet001\\Services\\nvlddmkm" /v "{41FCC608-8496-4DEF-B43E-7D9BD675A6FF}" /f >nul 2>nul
reg delete "HKEY_LOCAL_MACHINE\\SOFTWARE\\NVIDIA Corporation\\Global\\NGXCore" /v FullPath /f >nul 2>nul
exit /b 0
`;
    await writeFile(resolve("winedrv_config.bat"), cmd);
    await exec(
      "cmd",
      ["/c", toWinePath(resolve("./winedrv_config.bat"))],
      {},
      "/dev/null"
    );
    await waitUntilServerOff();
  }

  const [attributes, setAttributes] = createSignal<
    Partial<WineDistributionAttributes>
  >({ ...options.distro.attributes });

  async function setDistribution(distro: WineDistribution) {
    const nextRoot = getWineDistroRoot(distro.id);
    // Selecting a distribution whose files vanished (for example a system
    // Wine that was moved) is a task-level problem: report it and let the
    // launcher offer another distribution instead of exiting.
    if (!(await fileOrDirExists(nextRoot))) {
      throw new TaskFailedError(`Wine root cannot be resolved: ${distro.id}`);
    }
    const nextLoader = await getCorrectWineBinary(distro.id);
    await ensureActiveWineCompatLink(distro.id);
    loaderBin = nextLoader;
    wineRoot = nextRoot;
    setAttributes({ ...distro.attributes });
  }

  return {
    exec,
    exec2,
    waitUntilServerOff,
    waitForWineServerExit,
    createGameProcessMonitor: createGameProcessMonitorFor,
    killAll,
    cmd,
    toWinePath,
    prefix: options.prefix,
    get wineRoot() {
      return wineRoot;
    },
    openCmdWindow,
    setProps,
    setNVExtension,
    clearNVExtension,
    setDistribution,
    get attributes() {
      return attributes();
    },
  };
}

export async function getCorrectWineBinary(distroId: string) {
  const wineDir = getWineDistroRoot(distroId);
  try {
    // use wine64 if it is presented
    // in newer version of wine (esp. WoW64 mode), only one binary `bin/wine` exists
    await stats(join(wineDir, "bin", "wine64"));
    return join(wineDir, "bin", "wine64");
  } catch {
    return join(wineDir, "bin", "wine");
  }
}

export type Wine = ReturnType<typeof createWine> extends Promise<infer T>
  ? T
  : never;
