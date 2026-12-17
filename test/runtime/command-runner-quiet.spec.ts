import { afterEach, describe, expect, it, vi } from "vitest";

const logMock = vi.fn(async () => undefined);

vi.mock("@logging/logger", () => ({
  log: logMock,
}));

vi.mock("@platform/macos", () => ({
  runInSudo: (command: string) => command,
}));

vi.mock("@platform/neutralino", () => ({
  execCommand: vi.fn(),
  offSpawnedProcess: vi.fn(async () => undefined),
  onSpawnedProcess: vi.fn(async () => undefined),
  spawnProcess: vi.fn(async () => ({ id: 7, pid: 700 })),
  updateSpawnedProcess: vi.fn(async () => undefined),
}));

import * as processMocks from "@platform/neutralino";
import { CommandFailedError, execQuiet } from "@runtime/command-runner";

describe("quiet command execution", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("runs without writing the command to the launcher log", async () => {
    vi.mocked(processMocks.execCommand).mockResolvedValueOnce({
      pid: 1,
      exitCode: 0,
      stdOut: "ok",
      stdErr: "",
    });
    const result = await execQuiet([
      "curl",
      "https://example.test/uid/291714929",
    ]);
    expect(result.stdOut).toBe("ok");
    expect(logMock).not.toHaveBeenCalled();
  });

  it("redacts the command when a quiet execution fails", async () => {
    vi.mocked(processMocks.execCommand).mockResolvedValueOnce({
      pid: 1,
      exitCode: 6,
      stdOut: "sensitive stdout",
      stdErr: "sensitive stderr",
    });
    const caught = await execQuiet([
      "curl",
      "https://example.test/uid/291714929",
    ]).catch(error => error);
    expect(caught).toBeInstanceOf(CommandFailedError);
    expect(caught).toMatchObject({
      exitCode: 6,
      command: "[redacted]",
      stdOut: "",
      stdErr: "",
    });
    expect(String(caught)).not.toContain("291714929");
    expect(logMock).not.toHaveBeenCalled();
  });
});
