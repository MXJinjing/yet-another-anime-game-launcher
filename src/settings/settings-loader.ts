import { Locale } from "../locale";
import { Wine, WineDistribution } from "../wine";
import { ChannelClientConfigUI } from "../channel-client";
import { configEntries, Config, ConfigStore, createConfigStore } from "@config";
import { createMetalHUDConfig } from "./controls/game/metal-hud";
import { createExitOnWindowCloseConfig } from "./controls/game/exit-on-window-close";
import { createGameInstallDirConfig } from "./controls/game/game-install-dir";
import { createProxyEnabledConfig } from "./controls/game/proxy-enabled";
import { createProxyHostConfig } from "./controls/game/proxy-host";
import { createRetinaConfig } from "./controls/video/retina";
import createVSyncDisable from "./controls/video/vsync";
import createDxmtRefreshRate from "./controls/video/dxmt-refresh-rate";
import createMetalFxUpscale from "./controls/video/metal-fx-upscale";
import createReShade from "./controls/video/reshade";
import { createLeftCmdConfig } from "./controls/general/left-cmd";
import { createGameControllerFixConfig } from "./controls/general/game-controller-fix";
import { createCrossarchConfig } from "./controls/wine/crossarch";
import { createAutoUpdateConfig } from "./controls/general/auto-update";
import createLocaleConfig from "./controls/general/ui-locale";
import createThemeColorConfig from "./controls/general/theme-color";
import { createDisableVideoBackgroundConfig } from "./controls/general/disable-video-background";
import { createDownloadServerConfig } from "./controls/download/download-server";
import { createGithubAcceleratedPrefixConfig } from "./controls/download/github-accelerated-prefix";
import {
  createWineDistroConfig,
  type WineDistroUsage,
} from "./controls/wine/wine-distribution";
import { createDebugModeConfig } from "./controls/launch/debug-mode";
import createCustomEnvironmentVariables from "./controls/launch/custom-environment-variables";
import { GlobalSettings } from "./global-settings";
import { GameSettings } from "./game-settings";
import { resolveChannelClientConfig } from "./channel-client-config";
import {
  GameLoadedSettings,
  GlobalLoadedSettings,
  SettingsUI,
} from "./settings-types";
import type { Storage } from "@runtime/storage";

export type GlobalSettingsOptions = {
  locale: Locale;
  wine: Wine;
  wineDistroId: string;
  wineInstalled: () => boolean;
  actionDisabled?: () => boolean;
  launcherDataBusy: () => boolean;
  gameDirectories: () => readonly string[];
  configStore?: ConfigStore;
  onEnableWineDistro?: (
    distro: WineDistribution,
    onDone: (distro: WineDistribution) => void
  ) => void;
  onDownloadWineDistro?: (
    distro: WineDistribution,
    onDone: (distro: WineDistribution) => void,
    onProgress: (progress: number | undefined, phase?: "extracting") => void,
    onFinished: () => void
  ) => void;
  onUninstallWineDistro?: (
    distro: WineDistribution,
    onDone: (distro: WineDistribution) => void
  ) => void;
  onWineDistroInitialized?: (
    onDone: (distro: WineDistribution) => void
  ) => void;
  onResetWineEnv?: () => Promise<void>;
  wineDistroUsages?: () => WineDistroUsage[];
  modalTitle?: () => string;
};

export type GameSettingsOptions = {
  locale: Locale;
  gameInstallDir: () => string;
  gameVersion?: () => string;
  onGameInstallDirChange?: (path: string) => Promise<void>;
  configForChannelClient: (
    locale: Locale,
    config: Partial<Config>
  ) => Promise<ChannelClientConfigUI>;
  configStore?: ConfigStore;
  storage?: Storage;
  sophonPredownloadStorage?: Storage;
  sandboxLogsSupported?: boolean;
  wineTag?: () => string;
  wineOptions?: { tag: string; displayName: string }[];
  onWineTagChange?: (
    tag: string,
    options: { migrate: boolean }
  ) => void | Promise<void>;
  wineEnabled?: () => boolean;
  /** Name of the global Wine that the "automatic" choice resolves to. */
  autoWineLabel?: string;
  /** False when this client has no Wine user-data migration mapping. */
  wineDataSupported?: boolean;
  /** True when this client's MetalFX only works on a DXMT Wine. */
  metalFxDxmtOnly?: boolean;
  /** Render backend of the Wine selected for this client. */
  metalFxRenderBackend?: () => string | undefined;
  /** Whether the effective Wine for this game supports CrossArch. */
  crossarchWineSupported?: () => boolean;
  onWineEnabledChange?: (
    enabled: boolean,
    options: { migrate: boolean; overwrite?: boolean }
  ) => void | Promise<void>;
  onOpenWineCmd?: () => void | Promise<void>;
  onOpenWineCfg?: () => void | Promise<void>;
  winePrefix?: () => string;
  wineInstalled?: () => boolean;
  wineSavePending?: () => boolean;
  wineActionDisabled?: () => boolean;
  onResetWineEnv?: () => Promise<void>;
  gameWinePrefixExists?: () => boolean;
  onRemoveGameWinePrefix?: () => Promise<void>;
  modalTitle?: () => string;
};

export type GlobalSettingsHandle = {
  UI: SettingsUI;
  config: Config;
  disableVideoBackground: () => boolean;
};

export type GameSettingsHandle = {
  UI: SettingsUI;
  config: Config;
  disableVideoBackground: () => boolean;
};

/** @deprecated Use GlobalSettingsHandle or GameSettingsHandle. */
export type SettingsHandle = GlobalSettingsHandle | GameSettingsHandle;

async function loadGlobalSettings(
  options: GlobalSettingsOptions
): Promise<GlobalLoadedSettings> {
  const config: Partial<Config> = {};
  const configStore = options.configStore ?? createConfigStore();
  const actionDisabled = options.actionDisabled ?? (() => false);
  const [wineDistro, globalWineDistro, wineDistroController] =
    await createWineDistroConfig({
      locale: options.locale,
      config,
      wineInstalled: options.wineInstalled,
      wineDistroId: options.wineDistroId,
      wineActionDisabled: actionDisabled,
      onEnableWineDistro: options.onEnableWineDistro ?? (() => undefined),
      onDownloadWineDistro: options.onDownloadWineDistro ?? (() => undefined),
      onUninstallWineDistro: options.onUninstallWineDistro ?? (() => undefined),
      wineDistroUsages: options.wineDistroUsages,
    });
  const [leftCmd] = await createLeftCmdConfig({
    locale: options.locale,
    config,
    store: configStore,
  });
  const [gameControllerFix] = await createGameControllerFixConfig({
    locale: options.locale,
    config,
    store: configStore,
  });
  const [autoUpdate] = await createAutoUpdateConfig({
    locale: options.locale,
    config,
    store: configStore,
  });
  const [locale] = await createLocaleConfig({
    locale: options.locale,
    config,
    store: configStore,
  });
  const [downloadServer] = await createDownloadServerConfig({
    locale: options.locale,
    config,
    store: configStore,
  });
  const [githubAcceleratedPrefix] = await createGithubAcceleratedPrefixConfig({
    locale: options.locale,
    config,
    store: configStore,
  });
  const [themeColor] = await createThemeColorConfig({
    locale: options.locale,
    config,
    store: configStore,
  });
  const [disableVideoBackground, isVideoBackgroundDisabled] =
    await createDisableVideoBackgroundConfig({
      locale: options.locale,
      config,
      store: configStore,
    });

  return {
    config,
    configStore,
    globalWineDistro,
    wineDistro,
    wineDistroController,
    leftCmd,
    gameControllerFix,
    autoUpdate,
    locale,
    downloadServer,
    githubAcceleratedPrefix,
    themeColor,
    disableVideoBackground,
    isVideoBackgroundDisabled,
  };
}

async function loadGameSettings(
  options: GameSettingsOptions
): Promise<GameLoadedSettings> {
  const { locale, configForChannelClient, gameInstallDir } = options;
  const config: Partial<Config> = {};
  const configStore = options.configStore ?? createConfigStore(options.storage);
  const [metalHUD] = await createMetalHUDConfig({
    locale,
    config,
    store: configStore,
  });
  const exitOnWindowClose = await createExitOnWindowCloseConfig({
    locale,
    config,
    store: configStore,
  });
  const [gameInstallDirConfig] = await createGameInstallDirConfig({
    locale,
    config,
    gameInstallDir,
    gameVersion: options.gameVersion ?? (() => ""),
    onGameInstallDirChange: options.onGameInstallDirChange,
    store: configStore,
  });
  const [retina] = await createRetinaConfig({
    locale,
    config,
    store: configStore,
  });
  const [crossarch] = await createCrossarchConfig({
    locale,
    config,
    store: configStore,
    isWineSupported: () => options.crossarchWineSupported?.() ?? false,
  });

  config.advancedEnable =
    (await configStore.read(configEntries.advancedEnable)) ?? false;

  const [vsync] = await createVSyncDisable({
    locale,
    config,
    store: configStore,
  });
  const [dxmtRefreshRate] = await createDxmtRefreshRate({
    locale,
    config,
    store: configStore,
  });
  const [metalFxUpscale] = await createMetalFxUpscale({
    locale,
    config,
    store: configStore,
    dxmtOnly: options.metalFxDxmtOnly,
    renderBackend: options.metalFxRenderBackend,
  });
  const [reShade] = await createReShade({ locale, config, store: configStore });
  const [proxyEnabled, gameProxyEnabled] = await createProxyEnabledConfig({
    locale,
    config,
    store: configStore,
  });
  const [proxyHost] = await createProxyHostConfig({
    locale,
    config,
    store: configStore,
  });
  const [debugMode] = await createDebugModeConfig({
    locale,
    store: configStore,
  });
  const [customEnvironmentVariables] = await createCustomEnvironmentVariables({
    locale,
    config,
    storage: options.storage,
  });

  const { channelClientGame, channelClientVideo, enableMetalFxUpscale } =
    resolveChannelClientConfig(await configForChannelClient(locale, config));

  return {
    config,
    configStore,
    metalHUD,
    exitOnWindowClose,
    gameInstallDir: gameInstallDirConfig,
    retina,
    crossarch,
    vsync,
    dxmtRefreshRate,
    metalFxUpscale,
    reShade,
    proxyEnabled,
    proxyHost,
    debugMode,
    customEnvironmentVariables,
    gameProxyEnabled,
    channelClientGame,
    channelClientVideo,
    enableMetalFxUpscale,
  };
}

export async function createGlobalSettings(
  options: GlobalSettingsOptions
): Promise<GlobalSettingsHandle> {
  const settings = await loadGlobalSettings(options);
  const controller = new GlobalSettings({
    locale: options.locale,
    settings,
    wine: options.wine,
    wineInstalled: options.wineInstalled,
    actionDisabled: options.actionDisabled ?? (() => false),
    launcherDataBusy: options.launcherDataBusy,
    gameDirectories: options.gameDirectories,
    onResetWineEnv: options.onResetWineEnv ?? (async () => undefined),
    modalTitle: options.modalTitle,
  });
  options.onWineDistroInitialized?.(
    settings.wineDistroController?.markEnabled ?? (() => undefined)
  );
  return {
    UI: controller.UI,
    config: controller.config,
    disableVideoBackground: controller.disableVideoBackground,
  };
}

export async function createGameSettings(
  options: GameSettingsOptions
): Promise<GameSettingsHandle> {
  const settings = await loadGameSettings(options);
  const controller = new GameSettings({
    locale: options.locale,
    settings,
    sophonPredownloadStorage: options.sophonPredownloadStorage,
    gameInstallDir: options.gameInstallDir,
    storage: options.storage,
    sandboxLogsSupported: options.sandboxLogsSupported,
    wineTag: options.wineTag,
    get wineOptions() {
      return options.wineOptions;
    },
    onWineTagChange: options.onWineTagChange,
    wineEnabled: options.wineEnabled,
    get autoWineLabel() {
      return options.autoWineLabel;
    },
    wineDataSupported: options.wineDataSupported,
    onWineEnabledChange: options.onWineEnabledChange,
    onOpenWineCmd: options.onOpenWineCmd,
    onOpenWineCfg: options.onOpenWineCfg,
    winePrefix: options.winePrefix,
    wineInstalled: options.wineInstalled,
    wineSavePending: options.wineSavePending,
    wineActionDisabled: options.wineActionDisabled,
    onResetWineEnv: options.onResetWineEnv,
    gameWinePrefixExists: options.gameWinePrefixExists,
    onRemoveGameWinePrefix: options.onRemoveGameWinePrefix,
    modalTitle: options.modalTitle,
  });
  return {
    UI: controller.UI,
    config: controller.config,
    // Game settings do not own this global preference. Keep the historical
    // handle shape for callers until application composition is updated.
    disableVideoBackground: () => false,
  };
}
