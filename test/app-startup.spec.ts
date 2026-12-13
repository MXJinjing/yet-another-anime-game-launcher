import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@src/logging/log-window-host", () => ({
  installLogWindowLifecycle: vi.fn(),
}));
vi.mock("@src/logging/logger", () => ({
  log: vi.fn().mockResolvedValue(null),
}));
vi.mock("@src/settings/theme/color", () => ({ getThemeColorHex: vi.fn() }));
vi.mock("@src/platform/neutralino/system", () => ({ closeApp: vi.fn() }));
vi.mock("@src/platform/neutralino/path", () => ({
  resolve: vi.fn((path: string) => path),
}));
vi.mock("@src/boot-progress", () => ({
  reportBootProgress: vi.fn(),
  setBootProgressLocale: vi.fn(),
}));
vi.mock("@src/modals/d3dmetal-license-modal", () => ({
  D3DMetalLicenseModal: vi.fn(),
}));
vi.mock("@src/modals/close-confirmation-modal", () => ({
  CloseConfirmationModal: vi.fn(),
}));
vi.mock("@src/modals/launcher-update-modal", () => ({
  LauncherUpdateModal: vi.fn(),
}));
vi.mock("@src/modals/hosts-helper-token-recovery-modal", () => ({
  HostsHelperTokenRecoveryModal: vi.fn(),
}));
vi.mock("@src/components/startup-notice-banner", () => ({
  StartupNoticeBanner: vi.fn(),
}));
vi.mock("@src/tasks/task-progress-screen", () => ({
  createTaskProgressScreen: vi.fn(),
}));
vi.mock("@src/system/hosts", () => ({ ensureHosts: vi.fn() }));
vi.mock("@src/locale", () => ({ createLocale: vi.fn() }));
vi.mock("@src/integrations/github", () => ({ createGithubEndpoint: vi.fn() }));
vi.mock("@src/boot/download-service", () => ({
  startDownloadService: vi.fn(),
}));
vi.mock("@src/boot/wine-status", () => ({ resolveWineStatus: vi.fn() }));
vi.mock("@src/wine/binary-root", () => ({ loadWineBinaryRoot: vi.fn() }));
vi.mock("@src/wine", () => ({
  createWine: vi.fn(),
  createWineEnvironmentService: vi.fn(),
}));
vi.mock("@src/wine/d3dmetal", () => ({ setD3DMetalLicensePrompt: vi.fn() }));
vi.mock("@src/clients", () => ({
  createClient: vi.fn(),
  DEFAULT_WINE_DISTRO_TAG: "test-wine",
  UPDATE_UI_IMAGE: "update.png",
}));
vi.mock("@src/launcher", () => ({
  createLauncher: vi.fn(),
  createMultiGameLauncher: vi.fn(),
  MULTI_GAME_ALL_GAME_SPECS: [],
  MULTI_GAME_CN_GAME_SPECS: [],
}));
vi.mock("@src/update/updater", () => ({
  createUpdater: vi.fn(),
  downloadProgram: vi.fn(),
  getReleaseAssetsForVersion: vi.fn(),
  isUpdateHalfApplied: vi.fn(),
  UPDATE_DOWNLOAD_KEY: "update",
}));
vi.mock("@src/services/window-close-controller", () => ({
  createWindowCloseController: vi.fn(() => ({
    requestClose: vi.fn(),
    resolvePrompt: vi.fn(),
  })),
}));
vi.mock("@src/download/control", () => ({
  cancelControlledDownload: vi.fn(),
  hasActiveDownloads: vi.fn(() => false),
}));
vi.mock("@src/download/stream-scheduler", () => ({
  cancelStream: vi.fn(),
  getStreamsByKey: vi.fn(() => []),
}));
vi.mock("@src/runtime", () => ({
  _safeRelaunch: vi.fn(),
  addTerminationHook: vi.fn(),
  GLOBAL_onClose: vi.fn(),
  getKeyOrDefault: vi.fn(),
  setKey: vi.fn(),
}));

import { createApp } from "@src/app";
import { startDownloadService } from "@src/boot/download-service";
import { resolveWineStatus } from "@src/boot/wine-status";
import { createClient } from "@src/clients";
import { createGithubEndpoint } from "@src/integrations/github";
import { createLauncher } from "@src/launcher";
import { createLocale } from "@src/locale";
import { getKeyOrDefault, setKey } from "@src/runtime";
import { ensureHosts } from "@src/system/hosts";
import { createUpdater, type Updater } from "@src/update/updater";
import { createWine, createWineEnvironmentService } from "@src/wine";
import { loadWineBinaryRoot } from "@src/wine/binary-root";

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(res => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flushStartup() {
  await new Promise(resolve => setTimeout(resolve, 0));
}

const latestUpdate: Updater = { latest: true, aheadOfLatest: false };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("Neutralino", {
    events: { on: vi.fn().mockResolvedValue(undefined) },
  });
  vi.mocked(setKey).mockResolvedValue(undefined);
  vi.mocked(getKeyOrDefault).mockResolvedValue("");
  vi.mocked(ensureHosts).mockResolvedValue(undefined);
  vi.mocked(createLocale).mockResolvedValue({} as never);
  vi.mocked(createGithubEndpoint).mockResolvedValue({
    api: vi.fn(),
    acceleratedPath: vi.fn(),
  });
  vi.mocked(startDownloadService).mockResolvedValue({} as never);
  vi.mocked(loadWineBinaryRoot).mockResolvedValue({} as never);
  vi.mocked(resolveWineStatus).mockResolvedValue({
    wineReady: true,
    wineDistribution: { id: "test-wine" },
  } as never);
  vi.mocked(createWine).mockResolvedValue({
    killAll: vi.fn(),
  } as never);
  vi.mocked(createWineEnvironmentService).mockReturnValue({
    reset: vi.fn(),
    initialize: vi.fn(),
    download: vi.fn(),
    enable: vi.fn(),
    uninstall: vi.fn(),
  } as never);
  vi.mocked(createClient).mockResolvedValue({} as never);
  vi.mocked(createLauncher).mockResolvedValue(() => null);
  vi.mocked(createUpdater).mockResolvedValue(latestUpdate);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createApp startup", () => {
  it("starts independent settings and service boots together", async () => {
    const locale = deferred<never>();
    const github = deferred<never>();
    const aria2 = deferred<never>();
    const wineRoot = deferred<never>();
    vi.mocked(createLocale).mockReturnValue(locale.promise);
    vi.mocked(createGithubEndpoint).mockReturnValue(github.promise);
    vi.mocked(startDownloadService).mockReturnValue(aria2.promise);
    vi.mocked(loadWineBinaryRoot).mockReturnValue(wineRoot.promise);

    const appPromise = createApp();
    await flushStartup();

    expect(createLocale).toHaveBeenCalledTimes(1);
    expect(createGithubEndpoint).toHaveBeenCalledTimes(1);
    expect(startDownloadService).toHaveBeenCalledTimes(1);
    expect(loadWineBinaryRoot).toHaveBeenCalledTimes(1);
    expect(resolveWineStatus).not.toHaveBeenCalled();

    locale.resolve({} as never);
    github.resolve({ api: vi.fn(), acceleratedPath: vi.fn() } as never);
    aria2.resolve({} as never);
    wineRoot.resolve({} as never);

    await expect(appPromise).resolves.toBeTypeOf("function");
  });

  it("returns the main UI while the automatic update check is pending", async () => {
    const update = deferred<Updater>();
    vi.mocked(createUpdater).mockReturnValue(update.promise);
    let appSettled = false;

    const appPromise = createApp().then(app => {
      appSettled = true;
      return app;
    });
    await flushStartup();

    expect(createUpdater).toHaveBeenCalledWith(
      expect.objectContaining({ automatic: true })
    );
    update.resolve(latestUpdate);

    expect(appSettled).toBe(true);
    await expect(appPromise).resolves.toBeTypeOf("function");
  });
});
