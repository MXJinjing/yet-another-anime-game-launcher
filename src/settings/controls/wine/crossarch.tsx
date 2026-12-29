import { createEffect, createSignal, onMount, Show } from "solid-js";
import { Locale } from "@locale";
import { assertValueDefined } from "../../../runtime/assertions";
import { configEntries, type ConfigStore } from "@config";
import { SettingSwitch } from "../../../components/setting-switch";
import { Config, NOOP } from "../../../config/config-def";
import {
  detectCrossarchHost,
  isCrossarchHostSupported,
} from "../../../wine/crossarch";
import { requireD3DMetalLicense } from "../../../wine/d3dmetal";
import { bindRecommendedSetting } from "../../recommended-settings";

declare module "../../../config/config-def" {
  interface Config {
    useCrossarch?: boolean;
  }
}

export async function createCrossarchConfig({
  locale,
  config,
  store,
  isWineSupported,
}: {
  config: Partial<Config>;
  locale: Locale;
  store: ConfigStore;
  isWineSupported: () => boolean;
}) {
  try {
    config.useCrossarch =
      (await store.read(configEntries.useCrossarch)) ?? false;
  } catch {
    config.useCrossarch = false;
  }

  const [value, setValue] = createSignal(config.useCrossarch);
  bindRecommendedSetting(config, "crossarch", setValue);

  async function onSave(apply: boolean) {
    assertValueDefined(config.useCrossarch);
    if (!apply) {
      setValue(config.useCrossarch);
      return NOOP;
    }
    if (config.useCrossarch == value()) return NOOP;
    config.useCrossarch = value();
    await store.write(configEntries.useCrossarch, config.useCrossarch);
    return NOOP;
  }

  createEffect(() => {
    value();
    onSave(true);
  });

  return [
    function UI() {
      // Stays false until the host probe confirms Apple silicon + macOS >= 26.4,
      // so machines below the minimum never see the switch.
      const [hostSupported, setHostSupported] = createSignal(false);
      const [pending, setPending] = createSignal(false);
      onMount(() => {
        void detectCrossarchHost()
          .then(host => setHostSupported(isCrossarchHostSupported(host)))
          .catch(() => setHostSupported(false));
      });

      const wineSupported = () => isWineSupported();

      async function onChange(next: boolean) {
        if (!next) {
          setValue(false);
          return;
        }
        if (!wineSupported() || pending()) return;
        setPending(true);
        try {
          // CrossArchitecture is part of Apple's GPTK 4.0 toolkit and ships
          // the exact same Apple license (identical SHA-256), so its verified
          // license flow and acknowledgement can be reused as-is.
          await requireD3DMetalLicense();
          setValue(true);
        } catch {
          // License declined or prompt unavailable: stay off.
          setValue(false);
        } finally {
          setPending(false);
        }
      }

      return (
        <Show when={hostSupported()}>
          <SettingSwitch
            id="crossarch"
            label={locale.get("SETTING_CROSSARCH")}
            description={`${locale.get("SETTING_CROSSARCH_DESC")}${
              wineSupported()
                ? ""
                : ` ${locale.get("SETTING_CROSSARCH_WINE_HINT")}`
            }`}
            checked={value()}
            disabled={!wineSupported() || pending()}
            onChange={next => void onChange(next)}
          />
        </Show>
      );
    },
  ] as const;
}
