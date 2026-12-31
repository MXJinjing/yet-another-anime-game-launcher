import { describe, expect, it, vi } from "vitest";
import {
  inspectStagingLeftovers,
  removeStagingLeftovers,
  stagingCandidatePaths,
  type StagingCleanupDependencies,
} from "@src/services/download-staging-cleanup";

function fakeDeps(options?: {
  missing?: string[];
  symlinks?: Record<string, string>;
}): StagingCleanupDependencies & { removed: string[] } {
  const removed: string[] = [];
  const sizes: Record<string, number> = {
    "/Users/me/GameA/.tmp": 2048,
    "/Users/me/GameA/.ariatmp": 1024,
  };
  const tree: Record<string, { entry: string; type: string }[]> = {
    "/Users/me/GameA/.tmp": [
      { entry: "chunk.bin", type: "FILE" },
      { entry: "sub", type: "DIRECTORY" },
    ],
    "/Users/me/GameA/.tmp/sub": [{ entry: "meta.json", type: "FILE" }],
  };
  return {
    removed,
    pathExists: async path => !(options?.missing ?? []).includes(path),
    getSize: async path => sizes[path] ?? 0,
    realPath: async path => options?.symlinks?.[path] ?? path,
    listEntries: async path => tree[path] ?? [],
    removeFile: async path => {
      removed.push(path);
    },
    removeDirectory: async path => {
      removed.push(path);
    },
  };
}

describe("stagingCandidatePaths", () => {
  it("builds .tmp/.ariatmp paths only for safe absolute directories", () => {
    expect(
      stagingCandidatePaths([
        "/Users/me/GameA/",
        "/Users/me/GameA",
        "/",
        "/Users",
        "relative/path",
        "",
      ])
    ).toEqual(["/Users/me/GameA/.ariatmp", "/Users/me/GameA/.tmp"]);
  });
});

describe("inspectStagingLeftovers & removeStagingLeftovers", () => {
  it("measures existing plain directories and skips missing ones", async () => {
    const deps = fakeDeps({ missing: ["/Users/me/GameA/.ariatmp"] });
    const result = await inspectStagingLeftovers(["/Users/me/GameA"], deps);
    expect(result.totalBytes).toBe(2048);
    expect(result.items.map(i => i.path)).toEqual(["/Users/me/GameA/.tmp"]);
  });

  it("skips symlinked staging folders pointing outside their parent", async () => {
    const deps = fakeDeps({
      symlinks: { "/Users/me/GameA/.tmp": "/etc" },
    });
    const result = await inspectStagingLeftovers(["/Users/me/GameA"], deps);
    expect(result.items.map(i => i.path)).toEqual(["/Users/me/GameA/.ariatmp"]);
  });

  it("removes only allow-listed paths and nested contents", async () => {
    const deps = fakeDeps();
    const result = await removeStagingLeftovers(
      {
        paths: ["/Users/me/GameA/.tmp", "/Users/me/GameA/.ariatmp"],
        gameDirectories: ["/Users/me/GameA"],
        isBusy: () => false,
      },
      deps
    );
    expect(result.removedPaths).toEqual([
      "/Users/me/GameA/.tmp",
      "/Users/me/GameA/.ariatmp",
    ]);
    expect(result.totalBytes).toBe(3072);
    expect(deps.removed).toContain("/Users/me/GameA/.tmp/sub/meta.json");
    expect(deps.removed).toContain("/Users/me/GameA/.tmp/sub");
  });

  it("refuses paths outside the allow-list even if passed explicitly", async () => {
    const deps = fakeDeps();
    await expect(
      removeStagingLeftovers(
        {
          paths: ["/Users/me/OtherGame/.tmp", "/etc"],
          gameDirectories: ["/Users/me/GameA"],
          isBusy: () => false,
        },
        deps
      )
    ).rejects.toThrow("Path is not an allowed staging directory");
    expect(deps.removed).toEqual([]);
  });

  it("refuses to start or continue while busy", async () => {
    const deps = fakeDeps();
    await expect(
      removeStagingLeftovers(
        {
          paths: ["/Users/me/GameA/.tmp"],
          gameDirectories: ["/Users/me/GameA"],
          isBusy: () => true,
        },
        deps
      )
    ).rejects.toThrow("Busy");
    expect(deps.removed).toEqual([]);
  });
});
