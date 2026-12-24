import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  appendRuntimeLogFile,
  getRuntimeLogFilePath,
  LAUNCHER_LOG_MAX_BACKUPS,
  LAUNCHER_LOG_MAX_BYTES,
} from "@logging/log-file";

const files = new Map<string, string>();

function fileSize(path: string) {
  return new TextEncoder().encode(files.get(path) ?? "").byteLength;
}

beforeEach(() => {
  files.clear();
  vi.stubGlobal("window", { NL_CWD: "/app", NL_PATH: "/" });
  vi.stubGlobal("Neutralino", {
    filesystem: {
      appendFile: vi.fn(async (path: string, content: string) => {
        files.set(path, (files.get(path) ?? "") + content);
      }),
      getStats: vi.fn(async (path: string) => {
        if (!files.has(path)) throw new Error("missing file");
        return { isFile: true, size: fileSize(path) };
      }),
      removeFile: vi.fn(async (path: string) => {
        if (!files.has(path)) throw new Error("missing file");
        files.delete(path);
      }),
      moveFile: vi.fn(async (source: string, target: string) => {
        if (!files.has(source)) throw new Error("missing file");
        files.set(target, files.get(source)!);
        files.delete(source);
      }),
    },
  });
});

describe("runtime launcher log rotation", () => {
  it("appends normally while the log is below the size limit", async () => {
    files.set(getRuntimeLogFilePath(), "existing\n");
    await appendRuntimeLogFile("INFO", "hello");
    expect(files.get(getRuntimeLogFilePath())).toContain("existing\n");
    expect(files.get(getRuntimeLogFilePath())).toContain("[INFO] hello");
    expect(files.size).toBe(1);
  });

  it("rotates the log and shifts backups when the limit is reached", async () => {
    const path = getRuntimeLogFilePath();
    files.set(path, "a".repeat(LAUNCHER_LOG_MAX_BYTES - 10));
    files.set(`${path}.1`, "backup-1");
    files.set(`${path}.2`, "backup-2");
    files.set(`${path}.3`, "backup-3");

    await appendRuntimeLogFile("INFO", "hello");

    expect(files.get(`${path}.1`)).toBe(
      "a".repeat(LAUNCHER_LOG_MAX_BYTES - 10)
    );
    expect(files.get(`${path}.2`)).toBe("backup-1");
    expect(files.get(`${path}.3`)).toBe("backup-2");
    expect(files.has(`${path}.${LAUNCHER_LOG_MAX_BACKUPS + 1}`)).toBe(false);
    expect(files.get(path)).toContain("[INFO] hello");
    expect(fileSize(path)).toBeLessThan(LAUNCHER_LOG_MAX_BYTES);
  });

  it("drops a legacy log that already exceeds the limit instead of keeping it", async () => {
    const path = getRuntimeLogFilePath();
    files.set(path, "x".repeat(LAUNCHER_LOG_MAX_BYTES + 1));
    files.set(`${path}.1`, "older");

    await appendRuntimeLogFile("INFO", "fresh");

    expect(files.get(path)).toContain("[INFO] fresh");
    expect(fileSize(path)).toBeLessThan(LAUNCHER_LOG_MAX_BYTES);
    expect(files.get(`${path}.1`)).toBe("older");
  });

  it("serializes concurrent writes in call order", async () => {
    const messages = Array.from(
      { length: 20 },
      (_, index) => `message-${index}`
    );
    await Promise.all(
      messages.map(message => appendRuntimeLogFile("INFO", message))
    );
    const content = files.get(getRuntimeLogFilePath()) ?? "";
    const positions = messages.map(message => content.indexOf(message));
    expect(positions.every(position => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });
});
