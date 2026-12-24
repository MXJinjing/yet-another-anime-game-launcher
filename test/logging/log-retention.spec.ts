import { beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_LOG_KEEP, pruneGameLogHistory } from "@logging/log-retention";

type DirectoryEntry = { entry: string; type: "FILE" | "DIRECTORY" };

const files = new Map<string, string>();
let directoryEntries: DirectoryEntry[] = [];

beforeEach(() => {
  files.clear();
  directoryEntries = [];
  vi.stubGlobal("window", { NL_CWD: "/app", NL_PATH: "/" });
  vi.stubGlobal("Neutralino", {
    filesystem: {
      readDirectory: vi.fn(async () => directoryEntries),
      removeFile: vi.fn(async (path: string) => {
        files.delete(path);
      }),
    },
  });
});

function seedLogs(names: string[]) {
  for (const name of names) {
    const path = `/app/logs/${name}`;
    directoryEntries.push({ entry: name, type: "FILE" });
    files.set(path, name);
  }
}

describe("game log retention", () => {
  it("keeps only the newest game logs and leaves unrelated files alone", async () => {
    const names = Array.from(
      { length: 8 },
      (_, index) => `game_${1_700_000_000_000 + index * 1000}.log`
    );
    seedLogs(names);
    directoryEntries.push({ entry: "notes.txt", type: "FILE" });
    directoryEntries.push({ entry: "game_old.log.bak", type: "FILE" });
    directoryEntries.push({ entry: "game_directory.log", type: "DIRECTORY" });
    files.set("/app/logs/notes.txt", "keep");

    const removed = await pruneGameLogHistory("/app/logs");

    expect(removed).toBe(3);
    expect([...files.keys()].sort()).toEqual(
      [
        ...names.slice(-GAME_LOG_KEEP).map(name => `/app/logs/${name}`),
        "/app/logs/notes.txt",
      ].sort()
    );
  });

  it("sorts mixed game log names such as hyg runs by timestamp", async () => {
    seedLogs([
      "game_1700000001000.log",
      "game_hygcn-1700000003000.log",
      "game_1700000002000.log",
      "game_hygcn-1700000000000.log",
    ]);

    const removed = await pruneGameLogHistory("/app/logs", 2);

    expect(removed).toBe(2);
    expect([...files.keys()].sort()).toEqual([
      "/app/logs/game_1700000002000.log",
      "/app/logs/game_hygcn-1700000003000.log",
    ]);
  });

  it("supports reserving a slot for the log file about to be created", async () => {
    seedLogs(
      Array.from(
        { length: GAME_LOG_KEEP },
        (_, index) => `game_${1_700_000_000_000 + index}.log`
      )
    );

    const removed = await pruneGameLogHistory("/app/logs", GAME_LOG_KEEP - 1);

    expect(removed).toBe(1);
    expect(files.has("/app/logs/game_1700000000000.log")).toBe(false);
  });

  it("does nothing when the logs directory does not exist", async () => {
    vi.stubGlobal("Neutralino", {
      filesystem: {
        readDirectory: vi.fn(async () => {
          throw new Error("missing directory");
        }),
        removeFile: vi.fn(async () => undefined),
      },
    });

    await expect(pruneGameLogHistory("/app/logs")).resolves.toBe(0);
  });
});
