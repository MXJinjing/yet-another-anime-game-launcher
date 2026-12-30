import { booleanCodec, type Config, type ConfigStore } from "@config";
import type { ConfigEntry } from "@config/config-entry";
import { requireD3DMetalLicense } from "@wine/d3dmetal";
import {
  ARM64_RECOMMENDED_WINE_DISTRO_ID,
  resolveRecommendedWineDistro,
  type WineDistribution,
} from "@wine/distro";

const entries = {
  steamPatch: { key: "config_steam_patch", ...booleanCodec },
  timeoutFix: { key: "config_timeout_fix", ...booleanCodec },
  blockNet: { key: "config_block_net", ...booleanCodec },
} satisfies Record<string, ConfigEntry<boolean>>;
const crossarchEntry: ConfigEntry<boolean> = {
  key: "config_use_crossarch",
  ...booleanCodec,
};

type Setting = keyof typeof entries;
type BindableSetting = Setting | "crossarch";
type GameSettings = Partial<Record<Setting, boolean>>;
const controls = new WeakMap<
  Partial<Config>,
  Partial<Record<BindableSetting, (value: boolean) => void>>
>();

export function bindRecommendedSetting(
  config: Partial<Config>,
  setting: BindableSetting,
  syncControl: (value: boolean) => void
) {
  const bound = controls.get(config) ?? {};
  bound[setting] = syncControl;
  controls.set(config, bound);
}

/**
 * Upstream disables host blocking for hkrpg when paired with the recommended
 * ARM64 Wine 12, and keeps it enabled on the Wine 11 Crossover fallback.
 */
export function recommendedHkrpgBlockNet(
  wineDistro?: WineDistribution
): boolean {
  const target = wineDistro ?? resolveRecommendedWineDistro();
  return target.id !== ARM64_RECOMMENDED_WINE_DISTRO_ID;
}

export function getRecommendedGameSettings(
  channelId: string,
  wineDistro?: WineDistribution
): GameSettings {
  if (channelId.startsWith("hk4e") || channelId.startsWith("nap")) {
    return { steamPatch: true, timeoutFix: true, blockNet: false };
  }
  if (channelId.startsWith("hkrpg"))
    return { blockNet: recommendedHkrpgBlockNet(wineDistro) };
  return {};
}

export async function applyRecommendedGameSettings(
  store: ConfigStore,
  channelId: string,
  config?: Partial<Config>,
  wineDistro?: WineDistribution
) {
  const preset = getRecommendedGameSettings(channelId, wineDistro);
  for (const setting of Object.keys(preset) as Setting[]) {
    const value = preset[setting];
    if (value === undefined) continue;
    const entry = entries[setting];
    if ((await store.read(entry)) !== value) await store.write(entry, value);
    if (config) {
      config[setting] = value;
      controls.get(config)?.[setting]?.(value);
    }
  }
}

export function recommendedUsesCrossarch(
  channelId: string,
  wineDistro?: WineDistribution
): boolean {
  return (
    wineDistro?.attributes.supportsCrossarch === true &&
    (channelId.startsWith("hk4e") || channelId.startsWith("nap"))
  );
}

/**
 * Applies the CrossArch half of the recommendation for a game's selected Wine:
 * enabled for hk4e and nap on CrossArch-capable Wine 12, disabled elsewhere
 * (including hkrpg, older macOS releases and Intel hosts on the Crossover build).
 * Enabling never bypasses the Apple license review; declining keeps it off.
 */
export async function applyRecommendedCrossarch(
  store: ConfigStore,
  channelId: string,
  wineDistro: WineDistribution | undefined,
  config?: Partial<Config>,
  deps: { ensureLicense?: () => Promise<void> } = {}
): Promise<boolean> {
  let value = recommendedUsesCrossarch(channelId, wineDistro);
  const current = (await store.read(crossarchEntry)) ?? false;
  if (value && !current) {
    const ensureLicense = deps.ensureLicense ?? requireD3DMetalLicense;
    try {
      await ensureLicense();
    } catch {
      value = false;
    }
  }
  if (current !== value) {
    await store.write(crossarchEntry, value);
  }
  if (config) {
    config.useCrossarch = value;
    controls.get(config)?.crossarch?.(value);
  }
  return value;
}
