import { describe, expect, it, vi } from "vitest";
import {
  copyFilesToClipboard,
  copyLogsToClipboard,
  findLatestGameLogName,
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
