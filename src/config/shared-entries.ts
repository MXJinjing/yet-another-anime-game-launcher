import {
  booleanCodec,
  finiteNumberCodec,
  stringCodec,
  withDefault,
} from "./config-codecs";
import type { ConfigEntry } from "./config-entry";

export const configEntries = {
  autoUpdateEnabled: withDefault(
    "config_auto_update_enabled",
    true,
    booleanCodec
  ),
  advancedEnable: withDefault("config_advanced_enable", false, booleanCodec),
  debugMode: withDefault("config_debug_mode", false, booleanCodec),
  disableVideoBackground: withDefault(
    "config_disable_video_background",
    false,
    booleanCodec
  ),
  exitOnWindowClose: withDefault(
    "config_exit_on_window_close",
    false,
    booleanCodec
  ),
  downloadProxyEnabled: withDefault(
    "config_downloadProxyEnabled",
    false,
    booleanCodec
  ),
  downloadProxyHost: withDefault(
    "config_downloadProxyHost",
    "127.0.0.1:7890",
    stringCodec
  ),
  downloadSpeedLimitEnabled: withDefault(
    "config_downloadSpeedLimitEnabled",
    false,
    booleanCodec
  ),
  downloadSpeedLimitValue: withDefault(
    "config_downloadSpeedLimitValue",
    1024,
    finiteNumberCodec
  ),
  downloadSpeedLimitUnit: withDefault(
    "config_downloadSpeedLimitUnit",
    "K",
    stringCodec
  ),
  githubAcceleratedPrefixEnabled: withDefault(
    "config_github_accelerated_prefix_enabled",
    false,
    booleanCodec
  ),
  githubAcceleratedPrefix: withDefault(
    "config_github_accelerated_prefix",
    "",
    stringCodec
  ),
  metalFxEnable: withDefault("config_metalfx_enable", false, booleanCodec),
  metalFxFactor: withDefault("config_metalfx_factor", 2, finiteNumberCodec),
  metalHud: withDefault("config_metalHud", false, booleanCodec),
  proxyEnabled: withDefault("config_proxyEnabled", false, booleanCodec),
  proxyHost: withDefault("config_proxyHost", "127.0.0.1:8080", stringCodec),
  reshade: withDefault("config_reshade", false, booleanCodec),
  retina: withDefault("config_retina", false, booleanCodec),
  themeColor: withDefault("config_theme_color", "amber", stringCodec),
  vsyncDisable: withDefault("config_vsync_disable", false, booleanCodec),
  leftCmd: withDefault("left_cmd", false, booleanCodec),
  // Launcher-wide Wine input compatibility switch. Not namespaced: every game
  // prefix receives the same value when it launches.
  gameControllerFix: withDefault(
    "config_game_controller_fix",
    false,
    booleanCodec
  ),
  // Experimental CrossArchitecture x64 emulator for Wine 12 ARM64. Stored
  // per game and read on each game's launch; defaults to off.
  useCrossarch: withDefault("config_use_crossarch", false, booleanCodec),
  uiLocale: {
    key: "config_uiLocale",
    ...stringCodec,
  } satisfies ConfigEntry<string>,
  gameInstallDir: {
    key: "game_install_dir",
    ...stringCodec,
  } satisfies ConfigEntry<string>,
  preferredMaxFps: {
    key: "config_preferred_max_fps",
    ...stringCodec,
  } satisfies ConfigEntry<string>,
} as const;

export type SharedConfigEntry =
  (typeof configEntries)[keyof typeof configEntries];
