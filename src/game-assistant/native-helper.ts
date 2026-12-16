import { build } from "@platform/shell";
import {
  offSpawnedProcess,
  onSpawnedProcess,
  spawnProcess,
  updateSpawnedProcess,
} from "../platform/neutralino";

export type HelperResult = {
  exitCode: number;
  stdOut: string;
  stdErr: string;
};

let helperBinaryPromise: Promise<string | null> | undefined;

/** Resolves the packaged `yaaglm-record` helper, or null when it is absent. */
export function recordHelperBinary(): Promise<string | null> {
  if (!helperBinaryPromise) {
    helperBinaryPromise = (async () => {
      try {
        const { resolveSidecarPath } = await import(
          "../platform/neutralino/sidecar"
        );
        const path = await resolveSidecarPath("yaaglm-record");
        await Neutralino.filesystem.getStats(path);
        return path;
      } catch {
        return null;
      }
    })();
  }
  return helperBinaryPromise;
}

/**
 * Runs the native helper and feeds `input` over stdin. Secrets never enter
 * argv or the filesystem: the helper reads them from the pipe.
 */
export async function runRecordHelper(
  args: string[],
  input?: string,
  timeoutMs = 30_000
): Promise<HelperResult> {
  const binary = await recordHelperBinary();
  if (!binary) {
    throw new Error("record helper unavailable");
  }

  return new Promise<HelperResult>(resolve => {
    let procId: number | undefined;
    let stdOut = "";
    let stdErr = "";
    let settled = false;
    let timer: number | undefined = undefined;
    const buffered: Neutralino.os.SpawnProcessResult[] = [];

    const cleanup = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      void offSpawnedProcess(handler);
    };

    const finish = (result: HelperResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const consume = (detail: Neutralino.os.SpawnProcessResult) => {
      if (detail.action === "stdOut") {
        stdOut += detail.data ?? "";
      } else if (detail.action === "stdErr") {
        stdErr += detail.data ?? "";
      } else if (detail.action === "exit") {
        const parsed = Number.parseInt(String(detail.data ?? "0"), 10);
        finish({
          exitCode: Number.isFinite(parsed) ? parsed : 1,
          stdOut,
          stdErr,
        });
      }
    };

    const handler: Neutralino.events.Handler<
      Neutralino.os.SpawnProcessResult
    > = event => {
      const detail = event?.detail;
      if (!detail) return;
      if (procId === undefined) {
        buffered.push(detail);
        return;
      }
      if (detail.id !== procId) return;
      consume(detail);
    };

    void onSpawnedProcess(handler);

    timer = window.setTimeout(() => {
      if (procId !== undefined) {
        void updateSpawnedProcess(procId, "exit").catch(() => undefined);
      }
      finish({ exitCode: 124, stdOut, stdErr: "helper timeout" });
    }, timeoutMs);

    void spawnProcess(build([binary, ...args]))
      .then(async proc => {
        procId = proc.id;
        for (const detail of buffered) {
          if (detail.id === procId) consume(detail);
        }
        try {
          if (input !== undefined) {
            await updateSpawnedProcess(procId, "stdIn", input);
          }
          await updateSpawnedProcess(procId, "stdInEnd");
        } catch (error) {
          finish({
            exitCode: -1,
            stdOut,
            stdErr: error instanceof Error ? error.message : String(error),
          });
        }
      })
      .catch(error => {
        finish({
          exitCode: -1,
          stdOut,
          stdErr: error instanceof Error ? error.message : String(error),
        });
      });
  });
}
