import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGameLaunchProgram } from "@src/launcher/controller/hyp-controller";
import { getKeyOrDefault } from "@runtime/storage";

vi.mock("@runtime/storage", () => ({
  getKeyOrDefault: vi.fn(),
}));

vi.mock("@wine/multi-game", () => ({
  ensureMultiGameGameWine: vi.fn(),
}));

function gameWithCrossarch(useCrossarch: boolean) {
  return {
    config: { advancedEnable: true, useCrossarch },
    client: {
      installState: () => "INSTALLED" as const,
      installDir: () => "/game",
      launch: vi.fn(async function* () {}),
    },
  };
}

async function runLaunch(game: ReturnType<typeof gameWithCrossarch>) {
  const program = createGameLaunchProgram({
    game: game as never,
    baseWine: { prefix: "/base" } as never,
  });
  for (
    let step = await program.next();
    !step.done;
    step = await program.next()
  ) {
    // drive generator to completion
  }
}

describe("per-game CrossArch launch config", () => {
  beforeEach(() => {
    vi.mocked(getKeyOrDefault).mockReset();
    // Legacy global CrossArch key still says "true" on disk from 1.4.2.
    vi.mocked(getKeyOrDefault).mockImplementation(async (key, fallback) => {
      if (key === "config_use_crossarch") return "true";
      return fallback ?? "true";
    });
  });

  it("keeps CrossArch enabled for hk4e and disabled for HSR simultaneously", async () => {
    const gi = gameWithCrossarch(true);
    const hsr = gameWithCrossarch(false);

    await runLaunch(gi);
    await runLaunch(hsr);

    expect(gi.client.launch).toHaveBeenCalledWith(
      expect.objectContaining({ useCrossarch: true })
    );
    expect(hsr.client.launch).toHaveBeenCalledWith(
      expect.objectContaining({ useCrossarch: false })
    );
  });

  it("never reads the legacy global CrossArch key during launch", async () => {
    const hsr = gameWithCrossarch(false);
    await runLaunch(hsr);

    const keysRead = vi.mocked(getKeyOrDefault).mock.calls.map(([k]) => k);
    expect(keysRead).not.toContain("config_use_crossarch");
  });
});
