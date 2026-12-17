import { log } from "../logging/logger";
import { runInSudo } from "../platform/macos";
import {
  execCommand,
  offSpawnedProcess,
  onSpawnedProcess,
  spawnProcess,
  updateSpawnedProcess,
} from "../platform/neutralino";
import { build, CommandSegments, rawString } from "../platform/shell";

/**
 * A spawned process exited with a non-zero status (or could not be started).
 *
 * Callers classify the failure themselves: a game or Wine command that fails
 * is a task failure, never a reason to terminate the launcher. The message
 * keeps the historical wording because diagnostic helpers already match it.
 */
export class CommandFailedError extends Error {
  constructor(
    readonly exitCode: number,
    readonly command: string,
    readonly stdOut: string,
    readonly stdErr: string
  ) {
    super(
      `Command return non-zero code (${exitCode}) \n${command}\nStdOut:\n${stdOut}\nStdErr:\n${stdErr}`
    );
    this.name = "CommandFailedError";
  }
}

export function isCommandFailedError(
  error: unknown
): error is CommandFailedError {
  return error instanceof CommandFailedError;
}

function authorizationPrompt(sudoPrompt: string | boolean) {
  if (typeof sudoPrompt == "string") return sudoPrompt;
  if (sudoPrompt) {
    return "Yaaglm needs administrator privileges to complete a requested launcher operation.";
  }
  return undefined;
}

export async function exec(
  segments: CommandSegments,
  env?: { [key: string]: string },
  sudoPrompt: string | boolean = false,
  log_redirect: string | undefined = undefined
): Promise<Neutralino.os.ExecCommandResult> {
  const cmd = build(
    [...segments, ...(log_redirect ? [rawString("&>"), log_redirect] : [])],
    env
  );
  const prompt = authorizationPrompt(sudoPrompt);
  const command = prompt ? runInSudo(cmd, prompt) : cmd;
  await log(command);
  const ret = await execCommand(command, {});
  if (ret.exitCode != 0) {
    throw new CommandFailedError(ret.exitCode, cmd, ret.stdOut, ret.stdErr);
  }
  return ret;
}

/**
 * Run a command without writing it to the launcher log.
 * Used for privacy-sensitive requests whose arguments contain a user ID.
 * Failure details are redacted for the same reason.
 */
export async function execQuiet(
  segments: CommandSegments,
  env?: { [key: string]: string }
): Promise<Neutralino.os.ExecCommandResult> {
  const cmd = build(segments, env);
  const ret = await execCommand(cmd, {});
  if (ret.exitCode != 0) {
    throw new CommandFailedError(ret.exitCode, "[redacted]", "", "");
  }
  return ret;
}

export async function exec2(
  segments: CommandSegments,
  env?: { [key: string]: string },
  sudoPrompt: string | boolean = false,
  log_redirect: string | undefined = undefined,
  options: {
    timeoutMs?: number;
    stdIn?: string;
    onStdErr?: (chunk: string) => void;
  } = {}
): Promise<Neutralino.os.ExecCommandResult> {
  const cmd = build(
    [...segments, ...(log_redirect ? [rawString("&>"), log_redirect] : [])],
    env
  );
  const prompt = authorizationPrompt(sudoPrompt);
  const command = prompt ? runInSudo(cmd, prompt) : cmd;
  await log(command);

  let id: number | undefined;
  let pid = 0;
  let stdErr = "";
  let stdOut = "";
  const pendingEvents: Neutralino.os.SpawnProcessResult[] = [];
  let handler!: Neutralino.events.Handler<Neutralino.os.SpawnProcessResult>;
  let finish: (exit: number) => void = () => undefined;
  let fail: (error: unknown) => void = () => undefined;
  let settled = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    if (timeout != undefined) clearTimeout(timeout);
    void offSpawnedProcess(handler);
  };

  const handleDetail = (detail: Neutralino.os.SpawnProcessResult) => {
    if (detail.id != id || settled) return;
    if (detail.action == "exit") finish(Number(detail.data));
    else if (detail.action == "stdOut") stdOut += detail.data;
    else if (detail.action == "stdErr") {
      stdErr += detail.data;
      try {
        options.onStdErr?.(detail.data);
      } catch (error) {
        fail(error);
        void updateSpawnedProcess(detail.id, "exit").catch(() => undefined);
      }
    }
  };

  const result = new Promise<Neutralino.os.ExecCommandResult>((res, rej) => {
    finish = (exit: number) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (exit == 0) res({ pid, exitCode: exit, stdErr, stdOut });
      else {
        rej(new CommandFailedError(exit, command, stdOut, stdErr));
      }
    };
    fail = error => {
      if (settled) return;
      settled = true;
      cleanup();
      rej(error);
    };
    handler = event => {
      if (!event) return;
      if (id == undefined) pendingEvents.push(event.detail);
      else handleDetail(event.detail);
    };
  });

  await onSpawnedProcess(handler);
  try {
    const spawned = await spawnProcess(command);
    id = spawned.id;
    pid = spawned.pid;
    for (const detail of pendingEvents) handleDetail(detail);
    if (!settled && options.stdIn !== undefined) {
      void updateSpawnedProcess(spawned.id, "stdIn", options.stdIn)
        .then(() => {
          if (!settled) return updateSpawnedProcess(spawned.id, "stdInEnd");
        })
        .catch(error => {
          if (settled) return;
          fail(error);
          void updateSpawnedProcess(spawned.id, "exit").catch(() => undefined);
        });
    }
    if (!settled && options.timeoutMs != undefined && options.timeoutMs > 0) {
      timeout = setTimeout(() => {
        if (settled || id == undefined) return;
        const timedOutId = id;
        fail(
          new Error(`Command timed out after ${options.timeoutMs}ms: ${cmd}`)
        );
        void updateSpawnedProcess(timedOutId, "exit").catch(() => undefined);
      }, options.timeoutMs);
    }
  } catch (error) {
    fail(error);
  }
  return result;
}

export async function spawn(
  segments: CommandSegments,
  env?: { [key: string]: string }
) {
  const cmd = build(segments, env);
  await log(cmd);
  const { pid, id } = await spawnProcess(cmd);
  await log(pid + "");
  await log(cmd);
  return { pid, id };
}
