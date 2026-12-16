import { createEffect, createSignal } from "solid-js";
import { Locale } from "@locale";
import { assertValueDefined } from "../../../runtime/assertions";
import { configEntries, type ConfigStore } from "@config";
import { SettingSwitch } from "../../../components/setting-switch";
import { Config, NOOP } from "../../../config/config-def";

declare module "../../../config/config-def" {
  interface Config {
    gameAssistantEnabled: boolean;
  }
}

export const GAME_ASSISTANT_ENABLED_KEY =
  configEntries.gameAssistantEnabled.key;

export async function createGameAssistantConfig({
  locale,
  config,
  store,
}: {
  config: Partial<Config>;
  locale: Locale;
  store: ConfigStore;
}) {
  try {
    config.gameAssistantEnabled =
      (await store.read(configEntries.gameAssistantEnabled)) ?? false;
  } catch {
    config.gameAssistantEnabled = false; // default: game assistant off
  }

  const [value, setValue] = createSignal(config.gameAssistantEnabled);

  async function onSave(apply: boolean) {
    assertValueDefined(config.gameAssistantEnabled);
    if (!apply) {
      setValue(config.gameAssistantEnabled);
      return NOOP;
    }
    if (config.gameAssistantEnabled == value()) return NOOP;
    config.gameAssistantEnabled = value();
    await store.write(
      configEntries.gameAssistantEnabled,
      config.gameAssistantEnabled
    );
    return NOOP;
  }

  createEffect(() => {
    value();
    onSave(true);
  });

  return [
    function UI() {
      const zh = locale.currentLanguage.startsWith("zh");
      return (
        <SettingSwitch
          id="gameAssistantEnabled"
          label={zh ? "游戏助手（实验性）" : "Game Assistant (experimental)"}
          description={
            zh
              ? "在启动器内查看角色练度、实时便笺和每日签到。需要登录米游社，默认关闭。"
              : "Show character builds, real-time notes and daily check-in inside the launcher. Requires a miHoYo BBS login; off by default."
          }
          checked={value()}
          onChange={setValue}
        />
      );
    },
    () => value(),
  ] as const;
}
