import { describe, expect, it, vi } from "vitest";
import {
  copyFilesToClipboard,
  copyLogsToClipboard,
  findLatestGameLogName,
  SANDBOX_LOG_COPY_MAX_FILES,
} from "@services/log-copy";
import { zh_CN } from "../../src/locale/zh_CN";
import { en } from "../../src/locale/en";
import { de_DE } from "../../src/locale/de_DE";
import { es_ES } from "../../src/locale/es_ES";
import { fr_FR } from "../../src/locale/fr_FR";
import { ja_JP } from "../../src/locale/ja_JP";
import { ko_KR } from "../../src/locale/ko_KR";
import { ru_RU } from "../../src/locale/ru_RU";
import { th_TH } from "../../src/locale/th_TH";
import { vi_VN } from "../../src/locale/vi_VN";

const resolvePath = (rel: string) =>
  "/app/" + rel.replace(/^\.\//, "").replace(/\/+/g, "/");

describe("findLatestGameLogName", () => {
  it("prefers numbered game logs sorted by numeric value, ignoring directories", () => {
    expect(
      findLatestGameLogName([
        { entry: "game_9.log", type: "FILE" },
        { entry: "game_12.log", type: "FILE" },
        { entry: "game_15.log", type: "DIRECTORY" },
        { entry: "notes.txt", type: "FILE" },
      ])
    ).toBe("game_12.log");
  });

  it("falls back to the last .log file and returns undefined when empty", () => {
    expect(
      findLatestGameLogName([
        { entry: "game_alpha.log", type: "FILE" },
        { entry: "launch.log", type: "FILE" },
      ])
    ).toBe("launch.log");
    expect(
      findLatestGameLogName([{ entry: "readme.txt", type: "FILE" }])
    ).toBeUndefined();
    expect(findLatestGameLogName([])).toBeUndefined();
  });
});

describe("copyFilesToClipboard", () => {
  it("rejects an empty path list", async () => {
    const run = vi.fn();
    await expect(copyFilesToClipboard([], run)).rejects.toThrow("No log files");
    expect(run).not.toHaveBeenCalled();
  });

  it("invokes osascript JXA with the script and paths in order", async () => {
    const run = vi.fn(async (..._args: [string[]]) => ({}));
    await copyFilesToClipboard(["/a/1.log", "/b/2.log"], run);
    expect(run).toHaveBeenCalledTimes(1);
    const command = run.mock.calls[0][0];
    expect(command.slice(0, 4)).toEqual([
      "/usr/bin/osascript",
      "-l",
      "JavaScript",
      "-e",
    ]);
    expect(command[4]).toContain("NSPasteboard.generalPasteboard");
    expect(command.slice(5)).toEqual(["/a/1.log", "/b/2.log"]);
  });
});

describe("copyLogsToClipboard", () => {
  const run = vi.fn(async (..._args: [string[]]) => ({}));

  it("copies existing launcher logs and skips missing ones", async () => {
    run.mockClear();
    const fileExists = vi.fn(async (p: string) => p.endsWith("yaaglm.log"));
    await expect(
      copyLogsToClipboard("launcher", { fileExists, resolvePath, run })
    ).resolves.toEqual({
      status: "copied",
      fileNames: ["yaaglm.log"],
    });
    expect(run.mock.calls[0][0].slice(5)).toEqual(["/app/yaaglm.log"]);

    const both = vi.fn(async () => true);
    await expect(
      copyLogsToClipboard("launcher", { fileExists: both, resolvePath, run })
    ).resolves.toEqual({
      status: "copied",
      fileNames: ["yaaglm.log", "neutralinojs.log"],
    });
  });

  it("returns empty for launcher logs without running osascript", async () => {
    run.mockClear();
    await expect(
      copyLogsToClipboard("launcher", {
        fileExists: async () => false,
        resolvePath,
        run,
      })
    ).resolves.toEqual({ status: "empty", fileNames: [] });
    expect(run).not.toHaveBeenCalled();
  });

  it("copies the latest game log from logs directory", async () => {
    run.mockClear();
    const readDir = vi.fn(async () => [
      { entry: "game_100.log", type: "FILE" },
      { entry: "game_200.log", type: "FILE" },
    ]);
    await expect(
      copyLogsToClipboard("game", { readDir, resolvePath, run })
    ).resolves.toEqual({
      status: "copied",
      fileNames: ["game_200.log"],
    });
    expect(run.mock.calls[0][0].slice(5)).toEqual(["/app/logs/game_200.log"]);
  });

  it("returns empty when game log directory is missing or has no logs", async () => {
    run.mockClear();
    await expect(
      copyLogsToClipboard("game", {
        readDir: async () => {
          throw new Error("ENOENT");
        },
        resolvePath,
        run,
      })
    ).resolves.toEqual({ status: "empty", fileNames: [] });
    await expect(
      copyLogsToClipboard("game", {
        readDir: async () => [],
        resolvePath,
        run,
      })
    ).resolves.toEqual({ status: "empty", fileNames: [] });
    expect(run).not.toHaveBeenCalled();
  });

  it("propagates osascript failures", async () => {
    const run = vi.fn(async () => {
      throw new Error("osascript failed");
    });
    await expect(
      copyLogsToClipboard("launcher", {
        fileExists: async () => true,
        resolvePath,
        run,
      })
    ).rejects.toThrow("osascript failed");
  });
  it("copies the recorded last_game_log for that game storage scope", async () => {
    run.mockClear();
    const gameLogStorage = {
      getKey: vi.fn(async () => "/app/logs/game_123.log"),
    };
    const fileExists = vi.fn(
      async (p: string) => p === "/app/logs/game_123.log"
    );
    await expect(
      copyLogsToClipboard("game", {
        gameLogStorage,
        fileExists,
        readDir: async () => [{ entry: "game_999.log", type: "FILE" }],
        resolvePath,
        run,
      })
    ).resolves.toEqual({ status: "copied", fileNames: ["game_123.log"] });
    expect(run.mock.calls[0][0].slice(5)).toEqual(["/app/logs/game_123.log"]);
  });

  it("rejects out-of-directory pointers and falls back to latest log", async () => {
    run.mockClear();
    const gameLogStorage = {
      getKey: vi.fn(async () => "/etc/game_1.log"),
    };
    await expect(
      copyLogsToClipboard("game", {
        gameLogStorage,
        fileExists: async () => true,
        readDir: async () => [{ entry: "game_50.log", type: "FILE" }],
        resolvePath,
        run,
      })
    ).resolves.toEqual({ status: "copied", fileNames: ["game_50.log"] });
    expect(run.mock.calls[0][0].slice(5)).toEqual(["/app/logs/game_50.log"]);
  });

  it("falls back to latest log when recorded file no longer exists", async () => {
    run.mockClear();
    const gameLogStorage = {
      getKey: vi.fn(async () => "/app/logs/game_1.log"),
    };
    await expect(
      copyLogsToClipboard("game", {
        gameLogStorage,
        fileExists: async () => false,
        readDir: async () => [{ entry: "game_88.log", type: "FILE" }],
        resolvePath,
        run,
      })
    ).resolves.toEqual({ status: "copied", fileNames: ["game_88.log"] });
  });

  it("copies sandbox Log files with relative display names and priority order", async () => {
    run.mockClear();
    const logDir = "/games/hk4e/BeyondAssets/BeyondAssistEditor/Log";
    await expect(
      copyLogsToClipboard("sandbox", {
        sandboxGameDir: "/games/hk4e",
        fileExists: async (p: string) => p === logDir,
        readDir: async (dir: string) => {
          if (dir === logDir) {
            return [
              { entry: "Apm", type: "DIRECTORY" },
              { entry: "logPre.txt", type: "FILE" },
              { entry: "log.txt", type: "FILE" },
              { entry: "._log.txt", type: "FILE" },
              { entry: ".DS_Store", type: "FILE" },
              { entry: "zip.zip", type: "FILE" },
            ];
          }
          if (dir === `${logDir}/Apm`) {
            return [{ entry: "apm.json", type: "FILE" }];
          }
          throw new Error("ENOENT");
        },
        resolvePath,
        run,
      })
    ).resolves.toEqual({
      status: "copied",
      fileNames: ["log.txt", "logPre.txt", "Apm/apm.json"],
    });
    expect(run.mock.calls[0][0].slice(5)).toEqual([
      `${logDir}/log.txt`,
      `${logDir}/logPre.txt`,
      `${logDir}/Apm/apm.json`,
    ]);
  });

  it("returns empty for sandbox without Log directory or gameDir", async () => {
    run.mockClear();
    await expect(
      copyLogsToClipboard("sandbox", { sandboxGameDir: "", run })
    ).resolves.toEqual({ status: "empty", fileNames: [] });
    await expect(
      copyLogsToClipboard("sandbox", {
        sandboxGameDir: "/games/hk4e",
        fileExists: async () => false,
        run,
      })
    ).resolves.toEqual({ status: "empty", fileNames: [] });
    expect(run).not.toHaveBeenCalled();
  });

  it("caps sandbox log files at SANDBOX_LOG_COPY_MAX_FILES", async () => {
    run.mockClear();
    const entries = Array.from({ length: 30 }, (_, i) => ({
      entry: `extra_${i}.log`,
      type: "FILE",
    }));
    await copyLogsToClipboard("sandbox", {
      sandboxGameDir: "/games/hk4e",
      fileExists: async () => true,
      readDir: async () => entries,
      resolvePath,
      run,
    });
    expect(run.mock.calls[0][0].slice(5)).toHaveLength(
      SANDBOX_LOG_COPY_MAX_FILES
    );
  });
});

describe("copy logs locale strings", () => {
  const keys = [
    "SETTING_COPY_LOGS",
    "SETTING_COPY_LOGS_LAUNCHER",
    "SETTING_COPY_LOGS_GAME",
    "SETTING_COPY_LOGS_SUCCESS",
    "SETTING_COPY_LOGS_SUCCESS_DESC",
    "SETTING_COPY_LOGS_EMPTY",
    "SETTING_COPY_LOGS_FAILED",
  ] as const;

  it("are defined in all ten locales", () => {
    for (const locale of [
      zh_CN,
      en,
      de_DE,
      es_ES,
      fr_FR,
      ja_JP,
      ko_KR,
      ru_RU,
      th_TH,
      vi_VN,
    ]) {
      for (const key of keys) {
        expect(locale[key].length).toBeGreaterThan(0);
      }
    }
  });
});
