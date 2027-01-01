import { describe, expect, it, vi } from "vitest";
import {
  copyFilesToClipboard,
  copyLogsToClipboard,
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

  it("never falls back to shared logs directory when no game log is recorded", async () => {
    run.mockClear();
    const readDir = vi.fn(async () => [
      { entry: "game_100.log", type: "FILE" },
      { entry: "game_200.log", type: "FILE" },
    ]);
    // No storage passed at all, or storage has no record yet (fresh upgrade).
    await expect(
      copyLogsToClipboard("game", {
        readDir,
        fileExists: async () => true,
        resolvePath,
        run,
      })
    ).resolves.toEqual({ status: "empty", fileNames: [] });
    await expect(
      copyLogsToClipboard("game", {
        gameLogStorage: { getKey: async () => "" },
        readDir,
        fileExists: async () => true,
        resolvePath,
        run,
      })
    ).resolves.toEqual({ status: "empty", fileNames: [] });
    expect(readDir).not.toHaveBeenCalled();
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

  it("returns empty instead of another game's log when recorded file is missing or invalid", async () => {
    const readDir = vi.fn(async () => [{ entry: "game_50.log", type: "FILE" }]);
    const cases: Array<{
      storage: { getKey: () => Promise<string> };
      exists: (p: string) => Promise<boolean>;
    }> = [
      // Recorded file was already cleaned up.
      {
        storage: { getKey: async () => "/app/logs/game_1.log" },
        exists: async () => false,
      },
      // Recorded path escapes the logs directory.
      {
        storage: { getKey: async () => "/etc/game_1.log" },
        exists: async () => true,
      },
      // Recorded file is not a game_*.log file.
      {
        storage: { getKey: async () => "/app/logs/yaaglm.log" },
        exists: async () => true,
      },
      // Storage read throws.
      {
        storage: {
          getKey: async () => {
            throw new Error("ENOENT");
          },
        },
        exists: async () => true,
      },
    ];
    for (const item of cases) {
      run.mockClear();
      await expect(
        copyLogsToClipboard("game", {
          gameLogStorage: item.storage,
          fileExists: item.exists,
          readDir,
          resolvePath,
          run,
        })
      ).resolves.toEqual({ status: "empty", fileNames: [] });
      expect(run).not.toHaveBeenCalled();
    }
    expect(readDir).not.toHaveBeenCalled();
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
    "SETTING_COPY_LOGS_SANDBOX",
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
    expect(zh_CN.SETTING_COPY_LOGS_SANDBOX).toBe("千星沙箱");
    expect(en.SETTING_COPY_LOGS_SANDBOX).toBe("Miliastra Sandbox");
  });
});
