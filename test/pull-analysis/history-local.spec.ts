import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getGameUserDataFolder } from "@src/clients/game-data-paths";
import { readDirectory, resolveSidecarPath } from "@platform/neutralino";
import { exec2 } from "@runtime/command-runner";
import {
  archiveFromHistoryReply,
  historyAccountLanguage,
  historyOnlineStatusDetail,
  historyReadFailureMessage,
  readGameHistory,
} from "../../src/pull-analysis/history-local";
import { exportUigf, parseUigf } from "../../src/pull-analysis/uigf";

vi.mock("@src/clients/game-data-paths", () => ({
  getGameUserDataFolder: vi.fn(() => "Company/Client"),
}));
vi.mock("@platform/neutralino", () => ({
  readDirectory: vi.fn(),
  resolve: (path: string) => path,
  resolveSidecarPath: vi.fn(),
}));

vi.mock("@runtime/command-runner", () => ({ exec2: vi.fn() }));

const run = vi.mocked(exec2);
beforeEach(() => {
  vi.mocked(getGameUserDataFolder).mockReturnValue("Company/Client");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("uses the record language and falls back to zh-cn", () => {
  expect(historyAccountLanguage("en-us")).toBe("en-us");
  expect(historyAccountLanguage(" ja-jp ")).toBe("ja-jp");
  expect(historyAccountLanguage(undefined)).toBe("zh-cn");
  expect(historyAccountLanguage("")).toBe("zh-cn");
});

it("keeps game history records whose item is missing from the local catalog", () => {
  const reply = {
    state: "ok" as const,
    accounts: [
      {
        uid: "100000001",
        lang: "zh-cn",
        list: [
          {
            id: "15",
            gacha_type: "301",
            uigf_gacha_type: "301",
            time: "2026-11-22 11:00:00",
            rank_type: "5",
            name: "未来角色",
            item_type: "角色",
            count: "1",
          },
        ],
      },
    ],
  };
  const unknown = archiveFromHistoryReply(
    "hk4e",
    reply,
    new Map([["已有角色", "10000116"]])
  );
  expect(unknown.hk4e?.[0].list[0].item_id).toBe("");
  expect(
    parseUigf(exportUigf(unknown, true), true).hk4e?.[0].list[0].name
  ).toBe("未来角色");

  const known = archiveFromHistoryReply(
    "hk4e",
    {
      ...reply,
      accounts: [
        {
          ...reply.accounts[0],
          list: [{ ...reply.accounts[0].list[0], name: "已有角色" }],
        },
      ],
    },
    new Map([["已有角色", "10000116"]])
  );
  expect(known.hk4e?.[0].list[0].item_id).toBe("10000116");
});

it("passes only the configured local cache locations to the offline helper", async () => {
  vi.mocked(resolveSidecarPath).mockResolvedValue(
    "/sidecar/arm64/wish-history"
  );
  vi.mocked(readDirectory).mockResolvedValue([
    { entry: "runner", type: "DIRECTORY" },
    { entry: "Public", type: "DIRECTORY" },
    { entry: "note.txt", type: "FILE" },
  ]);
  run.mockResolvedValue({
    pid: 1,
    stdErr: "",
    exitCode: 0,
    stdOut: JSON.stringify({ state: "no-history" }),
  });

  expect(await readGameHistory("/Game Files", "Client.exe", "/wine")).toEqual({
    state: "no-history",
  });
  expect(resolveSidecarPath).toHaveBeenCalledWith("wish-history");
  const stdIn = run.mock.calls[0][4]?.stdIn;
  expect(JSON.parse(stdIn ?? "")).toEqual({
    installCache: "/Game Files/Client_Data/webCaches",
    directories: ["/wine/drive_c/users/runner/AppData/LocalLow/Company/Client"],
    game: "hk4e",
  });
});

it("returns unavailable when the native helper fails", async () => {
  vi.mocked(resolveSidecarPath).mockResolvedValue(
    "/sidecar/arm64/wish-history"
  );
  run.mockRejectedValue(new Error("Could not start"));
  expect(await readGameHistory(undefined, undefined, undefined)).toEqual({
    state: "unavailable",
  });
});

it("enables game authorization only for an explicit online read", async () => {
  vi.mocked(resolveSidecarPath).mockResolvedValue("/sidecar/wish-history");
  run.mockResolvedValue({
    pid: 1,
    stdErr: "",
    exitCode: 0,
    stdOut: '{"state":"no-history","onlineStatus":"expired"}',
  });

  await expect(
    readGameHistory(undefined, undefined, undefined, true)
  ).resolves.toEqual({ state: "no-history", onlineStatus: "expired" });
  expect(JSON.parse(run.mock.calls[0][4]?.stdIn ?? "")).toEqual({
    directories: [],
    fetchOnline: true,
    game: "hk4e",
  });
});

it("scans both regional folders when reading HSR history", async () => {
  vi.mocked(resolveSidecarPath).mockResolvedValue("/sidecar/wish-history");
  vi.mocked(getGameUserDataFolder).mockImplementation(
    (server: string) => `Company/${server}`
  );
  vi.mocked(readDirectory).mockResolvedValue([
    { entry: "runner", type: "DIRECTORY" },
  ]);
  run.mockResolvedValue({
    pid: 1,
    stdErr: "",
    exitCode: 0,
    stdOut: JSON.stringify({ state: "no-history" }),
  });

  await readGameHistory(
    "/Game Files",
    "StarRail.exe",
    "/wine",
    false,
    undefined,
    "hkrpg"
  );
  expect(JSON.parse(run.mock.calls[0][4]?.stdIn ?? "")).toEqual({
    installCache: "/Game Files/StarRail_Data/webCaches",
    fetchOnline: false,
    directories: [
      "/wine/drive_c/users/runner/AppData/LocalLow/Company/hkrpg_cn",
      "/wine/drive_c/users/runner/AppData/LocalLow/Company/hkrpg_global",
    ],
    game: "hkrpg",
  });
});

it("streams complete progress events including collaboration pools", async () => {
  const progress = vi.fn();
  vi.mocked(resolveSidecarPath).mockResolvedValue("/sidecar/wish-history");
  run.mockImplementation(async (_, __, ___, ____, options) => {
    options?.onStdErr?.('log line\n{"phase":"online","pool":"301",');
    options?.onStdErr?.(
      '"pages":3,"records":60}\n{"phase":"online","pool":"21","pages":1,"records":5}\n{"phase":"cache"}\n'
    );
    return {
      pid: 1,
      stdErr: "",
      exitCode: 0,
      stdOut: '{"state":"no-history"}',
    };
  });
  await readGameHistory(undefined, undefined, undefined, true, progress);
  expect(progress.mock.calls).toEqual([
    [{ phase: "online", pool: "301", pages: 3, records: 60 }],
    [{ phase: "online", pool: "21", pages: 1, records: 5 }],
    [{ phase: "cache" }],
  ]);
  expect(JSON.parse(run.mock.calls[0][4]?.stdIn ?? "")).toHaveProperty(
    "reportProgress",
    true
  );
});

it("explains online statuses and prioritizes them over generic states", () => {
  expect(historyOnlineStatusDetail(undefined, true)).toBeUndefined();
  for (const status of [
    "no-link",
    "expired",
    "rate-limited",
    "needs-attention",
    "unavailable",
    "incomplete",
  ] as const) {
    expect(historyOnlineStatusDetail(status, true)).toBeTruthy();
    expect(historyOnlineStatusDetail(status, false)).toBeTruthy();
  }
  expect(
    historyReadFailureMessage(
      { state: "no-history", onlineStatus: "expired" },
      "online",
      true,
      "hkrpg"
    )
  ).toBe("请在游戏内重新打开历史记录以更新临时授权。");
});

it("distinguishes unavailable reader, invalid reply, and empty cache states", () => {
  const unavailable = historyReadFailureMessage(
    { state: "unavailable" },
    "cache",
    true,
    "hkrpg"
  );
  expect(unavailable).toContain("读取组件不可用");
  expect(unavailable).not.toContain("本地游戏缓存");

  expect(
    historyReadFailureMessage({ state: "unavailable" }, "online", false, "hk4e")
  ).toContain("reader component is unavailable");

  expect(
    historyReadFailureMessage({ state: "invalid" }, "cache", true, "hkrpg")
  ).toContain("无法识别的数据");
  expect(
    historyReadFailureMessage({ state: "invalid" }, "online", false, "hk4e")
  ).toContain("unreadable history data");

  expect(
    historyReadFailureMessage({ state: "no-history" }, "cache", true, "hkrpg")
  ).toContain("本地缓存中还没有读到跃迁历史");
  expect(
    historyReadFailureMessage({ state: "no-history" }, "online", true, "hkrpg")
  ).toContain("或改为只读本地缓存");
  expect(
    historyReadFailureMessage({ state: "no-history" }, "cache", false, "hk4e")
  ).toContain("Wish History was found in local cache");
  expect(
    historyReadFailureMessage({ state: "no-history" }, "online", false, "hk4e")
  ).toContain("or read the local cache instead");
});

it("stages the wish-history helper for standalone hkrpgcn packages and dev runs", () => {
  const pkg = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8")
  ) as { scripts: Record<string, string> };
  expect(pkg.scripts["start-hkrpgcn"]).toContain(
    "bash scripts/stage-wish-history.sh dev/hkrpgcn"
  );

  const buildScript = readFileSync(
    new URL("../../build-app.js", import.meta.url),
    "utf8"
  );
  expect(buildScript).toMatch(
    /channel === "mhycn"\s*\|\|\s*channel === "hk4ecn"\s*\|\|\s*channel === "hkrpgcn"/
  );
});
