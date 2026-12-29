import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "solid-js";

vi.mock("solid-js", async importOriginal => {
  const actual = await importOriginal<typeof import("solid-js")>();
  return {
    ...actual,
    onMount: (fn: () => void) => fn(),
  };
});
vi.mock("@src/components/setting-switch", () => ({
  SettingSwitch: vi.fn((props: Record<string, unknown>) => props),
}));
vi.mock("@src/wine/crossarch", () => ({
  detectCrossarchHost: vi.fn(async () => ({
    architecture: "arm64",
    macOSVersion: "27.0.1",
  })),
  isCrossarchHostSupported: vi.fn(() => true),
}));
vi.mock("@src/wine/d3dmetal", () => ({
  requireD3DMetalLicense: vi.fn(async () => undefined),
}));

import { SettingSwitch } from "@src/components/setting-switch";
import { requireD3DMetalLicense } from "@src/wine/d3dmetal";
import { configEntries, type Config, type ConfigStore } from "@config";
import type { Locale } from "@locale";
import { createCrossarchConfig } from "@src/settings/controls/wine/crossarch";
import { applyRecommendedCrossarch } from "@src/settings/recommended-settings";
import type { WineDistribution } from "@src/wine/distro";

function makeStore(initial: boolean) {
  let current = initial;
  return {
    read: vi.fn(async () => current),
    write: vi.fn(async (_entry: unknown, value: boolean) => {
      current = value;
    }),
  } as unknown as ConfigStore;
}

const locale = { currentLanguage: "zh_cn" } as unknown as Locale;
const tick = () => new Promise(resolve => setTimeout(resolve, 20));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("per-game CrossArch config control", () => {
  it("reads each game's own saved value and writes back only to that game store", async () => {
    const giStore = makeStore(true);
    const hsrStore = makeStore(false);
    const giConfig: Partial<Config> = {};
    const hsrConfig: Partial<Config> = {};

    const [giUI] = await createCrossarchConfig({
      locale,
      config: giConfig,
      store: giStore,
      isWineSupported: () => true,
    });
    const [hsrUI] = await createCrossarchConfig({
      locale,
      config: hsrConfig,
      store: hsrStore,
      isWineSupported: () => true,
    });

    expect(giConfig.useCrossarch).toBe(true);
    expect(hsrConfig.useCrossarch).toBe(false);

    await new Promise<void>(resolve => {
      createRoot(async dispose => {
        await tick();
        giUI();
        hsrUI();
        await tick();
        const calls = vi
          .mocked(SettingSwitch)
          .mock.calls.map(call => call[0] as Record<string, unknown>);
        const giSwitch = calls.find(p => p.checked === true);
        const hsrSwitch = calls.find(p => p.checked === false);
        expect(giSwitch).toBeTruthy();
        expect(hsrSwitch).toBeTruthy();

        vi.mocked(SettingSwitch).mockClear();
        (hsrSwitch!.onChange as (next: boolean) => void)(true);
        await tick();
        expect(hsrStore.write).toHaveBeenCalledWith(
          configEntries.useCrossarch,
          true
        );
        expect(giStore.write).not.toHaveBeenCalled();
        expect(requireD3DMetalLicense).toHaveBeenCalledTimes(1);
        dispose();
        resolve();
      });
    });
  });

  it("disables the switch and blocks enabling when game Wine lacks CrossArch support", async () => {
    const config: Partial<Config> = {};
    const store = makeStore(false);
    const [UI] = await createCrossarchConfig({
      locale,
      config,
      store,
      isWineSupported: () => false,
    });

    await new Promise<void>(resolve => {
      createRoot(async dispose => {
        await tick();
        UI();
        await tick();
        const props = vi.mocked(SettingSwitch).mock.lastCall?.[0] as Record<
          string,
          unknown
        >;
        expect(props).toBeTruthy();
        expect(props.disabled).toBe(true);
        (props.onChange as (next: boolean) => void)(true);
        await tick();
        expect(store.write).not.toHaveBeenCalled();
        expect(requireD3DMetalLicense).not.toHaveBeenCalled();
        dispose();
        resolve();
      });
    });
  });
});

describe("CrossArch recommended sync", () => {
  it("updates an open switch when recommended CrossArch is applied", async () => {
    const config: Partial<Config> = {};
    const store = makeStore(false);
    const [UI] = await createCrossarchConfig({
      locale,
      config,
      store,
      isWineSupported: () => true,
    });
    const wine12 = {
      id: "wine-12-0-rc3-arm64-v0-8-0-alpha-1",
      attributes: { supportsCrossarch: true },
    } as unknown as WineDistribution;

    await new Promise<void>(resolve => {
      createRoot(async dispose => {
        await tick();
        UI();
        await tick();

        await applyRecommendedCrossarch(store, "hk4ecn", wine12, config, {
          ensureLicense: async () => undefined,
        });
        await tick();
        expect(config.useCrossarch).toBe(true);
        expect(
          (
            vi.mocked(SettingSwitch).mock.lastCall?.[0] as Record<
              string,
              unknown
            >
          ).checked
        ).toBe(true);

        await applyRecommendedCrossarch(store, "hkrpgcn", wine12, config, {
          ensureLicense: async () => undefined,
        });
        await tick();
        expect(config.useCrossarch).toBe(false);
        expect(
          (
            vi.mocked(SettingSwitch).mock.lastCall?.[0] as Record<
              string,
              unknown
            >
          ).checked
        ).toBe(false);

        dispose();
        resolve();
      });
    });
  });
});
