import { describe, expect, it, vi } from "vitest";
import { createConfigStore, type Config } from "@config";
import type { Storage } from "@runtime/storage";
import {
  applyRecommendedCrossarch,
  applyRecommendedGameSettings,
  bindRecommendedSetting,
  getRecommendedGameSettings,
  recommendedUsesCrossarch,
} from "@settings/recommended-settings";
import type { WineDistribution } from "@wine/distro";

describe("recommended game settings", () => {
  it.each(["hk4ecn", "hk4euniversal", "napcn", "napos"])(
    "applies the launch fixes and disables host blocking for %s",
    channel => {
      expect(getRecommendedGameSettings(channel)).toEqual({
        steamPatch: true,
        timeoutFix: true,
        blockNet: false,
      });
    }
  );

  it("applies host blocking for hkrpg according to the target Wine", () => {
    const wine12 = makeWine("wine-12-0-rc3-arm64-v0-8-0-alpha-1", true);
    const crossover = makeWine("11.0-1-crossover-signed-experimental");
    const otherArm64Wine = makeWine("wine-11-22-alpha-1-arm64");

    expect(getRecommendedGameSettings("hkrpgos", wine12)).toEqual({
      blockNet: false,
    });
    expect(getRecommendedGameSettings("hkrpgcn", crossover)).toEqual({
      blockNet: true,
    });
    expect(getRecommendedGameSettings("hkrpgcn", otherArm64Wine)).toEqual({
      blockNet: true,
    });
    // Without a selected distro, host blocking stays enabled conservatively.
    expect(getRecommendedGameSettings("hkrpgos")).toEqual({ blockNet: true });
    expect(getRecommendedGameSettings("bh3glb")).toEqual({});
  });

  it("updates hkrpg blockNet to match Wine 12 without redundant writes", async () => {
    const wine12 = makeWine("wine-12-0-rc3-arm64-v0-8-0-alpha-1", true);
    const crossover = makeWine("11.0-1-crossover-signed-experimental");
    const values = new Map<string, string>([["config_block_net", "true"]]);
    const storage: Storage = {
      getKey: async key => values.get(key)!,
      getKeyOrDefault: async (key, fallback) => values.get(key) ?? fallback,
      setKey: vi.fn(async (key, value) => {
        if (value === null) values.delete(key);
        else values.set(key, value);
      }),
    };
    const store = createConfigStore(storage);
    const config: Partial<Config> = { blockNet: true };
    const syncBlockNet = vi.fn();
    bindRecommendedSetting(config, "blockNet", syncBlockNet);

    await applyRecommendedGameSettings(store, "hkrpgcn", config, wine12);
    await applyRecommendedGameSettings(store, "hkrpgcn", config, wine12);

    expect(values.get("config_block_net")).toBe("false");
    expect(config.blockNet).toBe(false);
    expect(syncBlockNet).toHaveBeenLastCalledWith(false);
    expect(storage.setKey).toHaveBeenCalledTimes(1);

    await applyRecommendedGameSettings(store, "hkrpgcn", config, crossover);
    expect(values.get("config_block_net")).toBe("true");
    expect(config.blockNet).toBe(true);
    expect(storage.setKey).toHaveBeenCalledTimes(2);
  });

  it("updates scoped persistence and open controls without redundant writes", async () => {
    const values = new Map([
      ["config_steam_patch", "true"],
      ["config_block_net", "true"],
      ["config_block_net_duration", "30"],
    ]);
    const storage: Storage = {
      getKey: async key => values.get(key)!,
      getKeyOrDefault: async (key, fallback) => values.get(key) ?? fallback,
      setKey: vi.fn(async (key, value) => {
        if (value === null) values.delete(key);
        else values.set(key, value);
      }),
    };
    const config: Partial<Config> = { blockNet: true, timeoutFix: false };
    const otherConfig: Partial<Config> = {};
    const syncBlockNet = vi.fn();
    const syncOtherBlockNet = vi.fn();
    bindRecommendedSetting(config, "blockNet", syncBlockNet);
    bindRecommendedSetting(otherConfig, "blockNet", syncOtherBlockNet);

    await applyRecommendedGameSettings(
      createConfigStore(storage),
      "napos",
      config
    );
    await applyRecommendedGameSettings(
      createConfigStore(storage),
      "napos",
      config
    );

    expect(storage.setKey).toHaveBeenCalledTimes(2);
    expect(storage.setKey).toHaveBeenCalledWith("config_timeout_fix", "true");
    expect(storage.setKey).toHaveBeenCalledWith("config_block_net", "false");
    expect(values.get("config_block_net_duration")).toBe("30");
    expect(config).toEqual({
      steamPatch: true,
      timeoutFix: true,
      blockNet: false,
    });
    expect(syncBlockNet).toHaveBeenLastCalledWith(false);
    expect(syncOtherBlockNet).not.toHaveBeenCalled();
  });
});

function makeWine(id: string, supportsCrossarch?: boolean): WineDistribution {
  return {
    id,
    displayName: id,
    remoteUrl: "https://example.invalid/wine.tar.xz",
    attributes: {
      architecture: supportsCrossarch ? "arm64" : "x86_64",
      renderBackend: "dxmt",
      supportsD3d12: true,
      supportsCrossarch,
      winePath: "wine",
    },
  } as unknown as WineDistribution;
}

describe("recommended CrossArch settings", () => {
  const wine12 = makeWine("wine-12-0-rc3-arm64-v0-8-0-alpha-1", true);
  const crossover = makeWine("11.0-1-crossover-signed-experimental");

  function harness(initial?: boolean) {
    const values = new Map<string, string>();
    if (initial !== undefined) {
      values.set("config_use_crossarch", String(initial));
    }
    const storage: Storage = {
      getKey: async key => values.get(key)!,
      getKeyOrDefault: async (key, fallback) => values.get(key) ?? fallback,
      setKey: vi.fn(async (key, value) => {
        if (value === null) values.delete(key);
        else values.set(key, value);
      }),
    };
    return { storage, values, store: createConfigStore(storage) };
  }

  it("matches CrossArch to hk4e and nap only when Wine supports it", () => {
    expect(recommendedUsesCrossarch("hk4ecn", wine12)).toBe(true);
    expect(recommendedUsesCrossarch("napos", wine12)).toBe(true);
    expect(recommendedUsesCrossarch("hkrpgcn", wine12)).toBe(false);
    expect(recommendedUsesCrossarch("hk4ecn", crossover)).toBe(false);
    expect(recommendedUsesCrossarch("napcn", undefined)).toBe(false);
  });

  it("turns CrossArch on for hk4e and nap on Wine 12 after license acceptance", async () => {
    for (const channel of ["hk4ecn", "napcn"]) {
      const { store, storage, values } = harness(false);
      const config: Partial<Config> = {};
      const sync = vi.fn();
      bindRecommendedSetting(config, "crossarch", sync);
      const ensureLicense = vi.fn(async () => undefined);

      await expect(
        applyRecommendedCrossarch(store, channel, wine12, config, {
          ensureLicense,
        })
      ).resolves.toBe(true);
      await expect(
        applyRecommendedCrossarch(store, channel, wine12, config, {
          ensureLicense,
        })
      ).resolves.toBe(true);

      expect(values.get("config_use_crossarch")).toBe("true");
      expect(storage.setKey).toHaveBeenCalledTimes(1);
      expect(ensureLicense).toHaveBeenCalledTimes(1);
      expect(config.useCrossarch).toBe(true);
      expect(sync).toHaveBeenLastCalledWith(true);
    }
  });

  it("turns CrossArch off for hkrpg on Wine 12 and writes false when previously on", async () => {
    const { store, values } = harness(true);
    const config: Partial<Config> = { useCrossarch: true };
    const ensureLicense = vi.fn(async () => undefined);

    await expect(
      applyRecommendedCrossarch(store, "hkrpgcn", wine12, config, {
        ensureLicense,
      })
    ).resolves.toBe(false);

    expect(values.get("config_use_crossarch")).toBe("false");
    expect(config.useCrossarch).toBe(false);
    expect(ensureLicense).not.toHaveBeenCalled();
  });

  it("turns CrossArch off when falling back to Crossover Wine below macOS 26.4 or on Intel", async () => {
    const { store, values } = harness(true);
    const ensureLicense = vi.fn(async () => undefined);

    await expect(
      applyRecommendedCrossarch(store, "hk4ecn", crossover, undefined, {
        ensureLicense,
      })
    ).resolves.toBe(false);
    expect(values.get("config_use_crossarch")).toBe("false");
    expect(ensureLicense).not.toHaveBeenCalled();
  });

  it("keeps CrossArch off without failing when the license review is declined", async () => {
    const { store, values } = harness(false);
    const config: Partial<Config> = {};
    const ensureLicense = vi.fn(async () => {
      throw new Error("declined");
    });

    await expect(
      applyRecommendedCrossarch(store, "napcn", wine12, config, {
        ensureLicense,
      })
    ).resolves.toBe(false);
    expect(values.get("config_use_crossarch")).toBe("false");
    expect(config.useCrossarch).toBe(false);
  });

  it("handles missing stored value and missing Wine without crashing", async () => {
    const { store, storage } = harness();
    await expect(
      applyRecommendedCrossarch(store, "hk4ecn", undefined)
    ).resolves.toBe(false);
    expect(storage.setKey).not.toHaveBeenCalled();
  });
});
