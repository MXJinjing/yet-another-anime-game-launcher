import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  on,
  Show,
} from "solid-js";
import { AppModal, AppModalButton } from "@src/components/app-modal";
import settingsIcon from "@src/assets/icons/settings.svg";
import { chooseSavePath } from "@platform/macos/save-dialog";
import { open, readFile, writeFile } from "@platform/neutralino";
import { pullPoolTabs, uidTimezone, type PullGame } from "./games";
import { PullDashboard, pullPoolLabel } from "./pull-dashboard";
import { PullSettings } from "./pull-settings";
import { pullAnalysisProgress, notifyPullAnalysis } from "./notifications";
import { initialCatalog, type CatalogItem } from "./hk4e-catalog";
import { loadHk4eCatalog } from "./hk4e-catalog-refresh";
import {
  historyAccountLanguage,
  readGameHistory,
  type HistoryProgress,
  type HistoryReply,
  type OnlineHistoryStatus,
} from "./history-local";
import {
  mergeLocalArchive,
  readGachaArchive,
  removeLocalPullAccount,
} from "./local";
import {
  exportLegacyUigf,
  exportUigf,
  parseUigf,
  selectGamePullArchive,
  summarizePulls,
  type GachaArchive,
  type UigfVersion,
} from "./uigf";
import "./panel.css";

export type PullArchiveStatus = number | "loading" | "unavailable";

type ReadSource = "online" | "cache" | "file";
type ReadDialog =
  | { step: "choose" }
  | { step: "reading"; mode: "online" | "cache" }
  | {
      step: "confirm";
      incoming: GachaArchive;
      count: number;
      source: ReadSource;
      detail?: string;
    }
  | { step: "problem"; detail: string };

export function PullAnalysisDialog(props: {
  opened: boolean;
  gameInstalled: boolean;
  installDir?: string;
  executable?: string;
  winePrefix?: string;
  onClose: () => void;
  onArchiveStatusChange?: (status: PullArchiveStatus) => void;
  game: PullGame;
  title: string;
  chinese: boolean;
  accent: string;
  accentText: string;
}) {
  const t = (zh: string, en: string) => (props.chinese ? zh : en);
  const panelTheme = () => ({
    "--miyo-accent": props.accent,
    "--miyo-accent-text": props.accentText,
  });
  const [archive, setArchive] = createSignal<GachaArchive>({});
  const [archiveLoaded, setArchiveLoaded] = createSignal(false);
  const [storageError, setStorageError] = createSignal(false);
  const [pullSettings, setPullSettings] = createSignal(false);
  const [importBusy, setImportBusy] = createSignal(false);
  const [syncing, setSyncing] = createSignal(false);
  const [syncProgress, setSyncProgress] = createSignal<
    HistoryProgress | "saving"
  >();
  const [readDialog, setReadDialog] = createSignal<ReadDialog>();
  const [lastRead, setLastRead] = createSignal<{
    label: string;
    detail?: string;
  }>();
  const [catalogItemsList, setCatalogItemsList] = createSignal<
    readonly CatalogItem[]
  >(initialCatalog.items);
  const catalogItems = createMemo(
    () => new Map(catalogItemsList().map(item => [item.id, item] as const))
  );
  const catalogByName = createMemo(
    () => new Map(catalogItemsList().map(item => [item.name, item.id] as const))
  );
  const catalogByNameItems = createMemo(
    () => new Map(catalogItemsList().map(item => [item.name, item] as const))
  );
  const [selectedUid, setSelectedUid] = createSignal("");
  const [poolType, setPoolType] = createSignal("");
  const [visiblePulls, setVisiblePulls] = createSignal(50);
  let archiveRead = 0;
  const historyAvailable = () =>
    props.game === "hk4e" || props.game === "hkrpg";
  const accounts = () => archive()[props.game] ?? [];
  const active = createMemo(
    () =>
      accounts().find(account => account.uid === selectedUid()) ?? accounts()[0]
  );
  const activeReport = createMemo(() => {
    const account = active();
    return account && { account, summary: summarizePulls(account, props.game) };
  });
  const poolTabs = createMemo(() =>
    pullPoolTabs(
      props.game,
      activeReport()?.summary.pools.map(pool => pool.type) ?? []
    )
  );
  const currentPool = () =>
    poolType() || activeReport()?.summary.pools[0]?.type || poolTabs()[0];

  function showArchive(records: GachaArchive) {
    archiveRead++;
    batch(() => {
      setArchive(records);
      setArchiveLoaded(true);
      setStorageError(false);
    });
  }

  function loadArchive() {
    const read = ++archiveRead;
    void readGachaArchive().then(
      value => {
        if (read !== archiveRead || importBusy()) return;
        showArchive(value);
      },
      () => {
        if (read !== archiveRead || importBusy()) return;
        setArchiveLoaded(true);
        setStorageError(true);
        if (props.opened)
          notifyPullAnalysis(
            "danger",
            t("无法读取本地抽卡档案", "Could not read the local pull archive")
          );
      }
    );
  }

  createEffect(
    on(
      () => props.opened,
      opened => {
        if (!importBusy() && (opened || !archiveLoaded())) loadArchive();
      }
    )
  );

  createEffect(
    on(
      () => [props.opened, props.game] as const,
      ([opened]) => {
        setPullSettings(false);
        if (!syncing()) setReadDialog(undefined);
        if (opened) {
          setPoolType("");
          setVisiblePulls(50);
          if (props.game === "hk4e")
            void loadHk4eCatalog()
              .then(items => setCatalogItemsList(items))
              .catch(() => undefined);
        }
      }
    )
  );
  createEffect(
    on(
      () => props.game,
      () => setLastRead(undefined),
      { defer: true }
    )
  );
  createEffect(() => {
    props.onArchiveStatusChange?.(
      storageError()
        ? "unavailable"
        : archiveLoaded()
        ? accounts().reduce((total, account) => total + account.list.length, 0)
        : "loading"
    );
  });

  async function mergeIncoming(incoming: GachaArchive) {
    showArchive(await mergeLocalArchive(incoming));
    setVisiblePulls(50);
  }

  function historySyncDetail(status?: OnlineHistoryStatus) {
    switch (status) {
      case "no-link":
      case "expired":
        return t(
          "请在游戏内重新打开祈愿历史以更新临时授权。",
          "Reopen Wish History in the game to renew access."
        );
      case "rate-limited":
        return t(
          "祈愿服务限制了请求频率。",
          "The Wish History service rate-limited the request."
        );
      case "needs-attention":
        return t(
          "请在游戏内处理祈愿服务的验证提示。",
          "Complete the verification in the game."
        );
      case "unavailable":
        return t(
          "暂时无法连接祈愿服务。",
          "The Wish History service is temporarily unavailable."
        );
      case "incomplete":
        return t(
          "祈愿服务的分页读取未完成。",
          "The Wish History sync did not finish."
        );
      default:
        return undefined;
    }
  }

  function historyNoun() {
    return props.game === "hkrpg"
      ? t("跃迁历史", "Warp History")
      : t("祈愿历史", "Wish History");
  }

  function openReadDialog() {
    if (importBusy() || !historyAvailable()) return;
    if (!props.gameInstalled) {
      notifyPullAnalysis(
        "warning",
        t("游戏尚未安装", "Game is not installed"),
        t(
          "请先安装游戏，或导入 UIGF 文件。",
          "Install the game first, or import a UIGF file."
        )
      );
      return;
    }
    setReadDialog({ step: "choose" });
  }

  function closeReadDialog() {
    if (!syncing()) setReadDialog(undefined);
  }

  function confirmRead() {
    const dialog = readDialog();
    return dialog?.step === "confirm" ? dialog : undefined;
  }

  function problemRead() {
    const dialog = readDialog();
    return dialog?.step === "problem" ? dialog : undefined;
  }

  function readingMode() {
    const dialog = readDialog();
    return dialog?.step === "reading" ? dialog.mode : undefined;
  }

  function archiveFromReply(
    reply: Extract<HistoryReply, { state: "ok" }>
  ): GachaArchive {
    const accounts = reply.accounts.map(account => ({
      uid: account.uid,
      timezone: uidTimezone(account.uid),
      lang: historyAccountLanguage(account.lang),
      sources: ["game"] as ("file" | "game")[],
      list: account.list.map(pull => ({
        ...pull,
        item_id:
          pull.item_id || catalogByName().get((pull.name ?? "").trim()) || "",
      })),
    }));
    return parseUigf(
      exportUigf({ [props.game]: accounts } as GachaArchive, true),
      true
    );
  }

  async function readGame(mode: "online" | "cache") {
    if (importBusy() || !historyAvailable()) return;
    if (!props.gameInstalled) {
      notifyPullAnalysis(
        "warning",
        t("游戏尚未安装", "Game is not installed"),
        t(
          "请先安装游戏，或导入 UIGF 文件。",
          "Install the game first, or import a UIGF file."
        )
      );
      return;
    }
    setImportBusy(true);
    setSyncing(true);
    setSyncProgress(undefined);
    setReadDialog({ step: "reading", mode });
    try {
      const reply = await readGameHistory(
        props.installDir,
        props.executable,
        props.winePrefix,
        mode === "online",
        setSyncProgress,
        props.game
      );
      const detail = historySyncDetail(reply.onlineStatus);
      if (reply.state !== "ok") {
        setReadDialog({
          step: "problem",
          detail:
            detail ??
            (reply.state === "no-history"
              ? t(
                  `没有读到${historyNoun()}。请先在游戏内打开${historyNoun()}，或改为只读本地缓存。`,
                  `No ${historyNoun()} was found. Open it in the game first, or read the local cache instead.`
                )
              : t(
                  "无法读取本地游戏缓存。",
                  "Could not read the local game cache."
                )),
        });
        return;
      }
      if (props.game === "hk4e") {
        const items = await loadHk4eCatalog();
        setCatalogItemsList(items);
      }
      const incoming = archiveFromReply(reply);
      const count = reply.accounts.reduce(
        (total, account) => total + account.list.length,
        0
      );
      if (!count) {
        setReadDialog({
          step: "problem",
          detail: t(
            `没有读到${historyNoun()}。请先在游戏内打开${historyNoun()}，或改为只读本地缓存。`,
            `No ${historyNoun()} was found. Open it in the game first, or read the local cache instead.`
          ),
        });
        return;
      }
      const source: ReadSource = reply.source === "online" ? "online" : "cache";
      setReadDialog({
        step: "confirm",
        incoming,
        count,
        source,
        detail:
          source === "cache"
            ? detail ??
              t(
                "读取的是本地缓存，记录可能不完整。",
                "This reads the local cache and may be incomplete."
              )
            : undefined,
      });
    } catch {
      setReadDialog({
        step: "problem",
        detail: t(
          "读取抽卡记录失败，原有档案已保留。",
          "Could not read pull history. Your archive is intact."
        ),
      });
    } finally {
      setSyncing(false);
      setSyncProgress(undefined);
      setImportBusy(false);
      if (!archiveLoaded()) loadArchive();
    }
  }

  async function mergeRead(dialog: Extract<ReadDialog, { step: "confirm" }>) {
    if (importBusy()) return;
    setImportBusy(true);
    setSyncProgress("saving");
    try {
      await mergeIncoming(dialog.incoming);
      if (
        dialog.source !== "file" &&
        (props.game === "hk4e" || props.game === "hkrpg")
      ) {
        const uids = (dialog.incoming[props.game] ?? []).map(
          account => account.uid
        );
        setSelectedUid(uid => (uids.includes(uid) ? uid : uids[0] ?? ""));
        setPoolType("");
      }
      const label =
        dialog.source === "online"
          ? t("在线读取完成", "Online read complete")
          : dialog.source === "cache"
          ? t("已合并本地缓存", "Merged local cache")
          : t("已合并文件记录", "Merged file records");
      setLastRead({
        label,
        detail: t(`${dialog.count} 条`, `${dialog.count} records`),
      });
      const title =
        dialog.source === "online"
          ? t("已同步祈愿记录", "Synced wish records")
          : dialog.source === "cache"
          ? t("已合并游戏缓存", "Merged game cache")
          : t("导入完成", "Import complete");
      notifyPullAnalysis(
        dialog.source === "cache" ? "warning" : "success",
        title,
        dialog.detail
      );
      setReadDialog(undefined);
    } catch {
      notifyPullAnalysis(
        "danger",
        t(
          "游戏记录无法导入，原有档案已保留。",
          "Game history import failed. Your archive is intact."
        )
      );
      setReadDialog({
        step: "problem",
        detail: t(
          "合并抽卡记录失败，原有档案已保留。",
          "Could not merge pull history. Your archive is intact."
        ),
      });
    } finally {
      setImportBusy(false);
      setSyncProgress(undefined);
    }
  }

  async function importFile(file?: File) {
    if (importBusy()) return;
    setImportBusy(true);
    const progressNotice = pullAnalysisProgress(
      t("导入抽卡记录", "Import pull history")
    );
    try {
      let contents: string;
      if (file) {
        progressNotice.update(t("正在读取 UIGF 文件…", "Reading UIGF file…"));
        contents = await file.text();
      } else {
        const [path] = await Neutralino.os.showOpenDialog(
          t("导入抽卡记录", "Import pull history")
        );
        if (!path) return;
        progressNotice.update(t("正在读取 UIGF 文件…", "Reading UIGF file…"));
        contents = await readFile(path);
      }
      progressNotice.update(
        t("正在校验 UIGF 记录…", "Validating UIGF records…")
      );
      const incoming = parseUigf(contents);
      let count = 0;
      for (const accounts of Object.values(incoming))
        for (const account of accounts) {
          account.sources = ["file"];
          count += account.list.length;
        }
      progressNotice.close();
      setPullSettings(false);
      if (!count) {
        notifyPullAnalysis(
          "warning",
          t("文件中没有记录", "No records in file"),
          t(
            "请选择包含抽卡记录的 UIGF 文件。",
            "Choose a UIGF file with pull records."
          )
        );
        return;
      }
      setReadDialog({
        step: "confirm",
        incoming,
        count,
        source: "file",
      });
    } catch {
      progressNotice.close();
      notifyPullAnalysis(
        "danger",
        t("导入失败", "Import failed"),
        t(
          "请检查文件格式和本地存储权限。",
          "Check the file format and local storage access."
        )
      );
    } finally {
      progressNotice.close();
      setImportBusy(false);
    }
  }

  async function exportFile(version: UigfVersion, uid?: string) {
    const game = props.game;
    const snapshot = selectGamePullArchive(archive(), game, uid);
    if (importBusy() || !snapshot) return;
    const legacyAccount =
      version === "v3.0" && uid !== undefined ? snapshot.hk4e?.[0] : undefined;
    if (version === "v3.0" && !legacyAccount) return;
    setImportBusy(true);
    try {
      const path = await chooseSavePath(
        t("导出抽卡记录", "Export pull history"),
        [game, uid, `uigf-${version}.json`].filter(Boolean).join("-")
      );
      if (path) {
        const data = legacyAccount
          ? exportLegacyUigf(legacyAccount)
          : exportUigf(snapshot);
        await writeFile(path, data);
        notifyPullAnalysis("success", t("导出完成", "Export complete"));
      }
    } catch {
      notifyPullAnalysis(
        "danger",
        t("无法导出抽卡记录", "Could not export pull history")
      );
    } finally {
      setImportBusy(false);
    }
  }

  async function clearPulls(uid: string) {
    if (
      importBusy() ||
      storageError() ||
      !accounts().some(account => account.uid === uid)
    )
      return false;
    const game = props.game;
    const removingActive = active()?.uid === uid;
    setImportBusy(true);
    try {
      const updated = await removeLocalPullAccount(game, uid);
      batch(() => {
        showArchive(updated);
        if (props.game === game && removingActive) {
          setSelectedUid("");
          setPoolType("");
          setVisiblePulls(50);
        }
      });
      notifyPullAnalysis(
        "success",
        t(
          `已清除 UID ${uid} 的本地抽卡记录`,
          `Cleared local pull records for UID ${uid}`
        )
      );
      return true;
    } catch {
      notifyPullAnalysis(
        "danger",
        t("无法清除记录", "Could not clear records"),
        t("请检查本地存储权限。", "Check local storage access.")
      );
      return false;
    } finally {
      setImportBusy(false);
    }
  }

  function openLink(url: string) {
    const dialog = props.opened;
    void open(url).catch(() => {
      if (props.opened === dialog)
        notifyPullAnalysis(
          "warning",
          t("无法打开系统浏览器", "Could not open the system browser")
        );
    });
  }

  function syncProgressText() {
    const progress = syncProgress();
    if (!progress)
      return t("正在检查游戏授权…", "Checking game authorization…");
    if (progress === "saving") return t("正在合并记录…", "Merging records…");
    if (progress.phase === "cache")
      return t("正在读取游戏缓存…", "Reading the game cache…");
    const pool = pullPoolLabel(props.game, progress.pool, t);
    return t(
      `${pool} · 已读 ${progress.pages} 页 · 累计 ${progress.records} 条`,
      `${pool} · ${progress.pages} pages read · ${progress.records} records total`
    );
  }

  function HistoryRefresh(buttonProps: { primary?: boolean }) {
    return (
      <Show when={historyAvailable()}>
        <button
          class="app-modal-button pull-analysis-refresh-button"
          classList={{
            "app-modal-button--primary": buttonProps.primary,
            "app-modal-button--secondary": !buttonProps.primary,
          }}
          type="button"
          aria-busy={syncing()}
          disabled={importBusy()}
          onClick={openReadDialog}
        >
          <svg
            class="pull-analysis-refresh-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M20 5v5h-5M4 19v-5h5" />
            <path d="M4.9 9a8 8 0 0 1 13-3l2.1 4M4 14l2.1 4a8 8 0 0 0 13-3" />
          </svg>
          <span class="pull-analysis-refresh-label">
            <span aria-hidden={syncing()}>{t("读取记录", "Read records")}</span>
            <span aria-hidden={!syncing()}>{t("读取中…", "Reading…")}</span>
          </span>
        </button>
      </Show>
    );
  }

  function SettingsButton(buttonProps: { iconOnly?: boolean }) {
    return (
      <button
        class="app-modal-button app-modal-button--secondary pull-analysis-settings-button"
        classList={{ "pull-analysis-empty-settings": buttonProps.iconOnly }}
        type="button"
        aria-label={t("抽卡设置", "Pull settings")}
        title={
          buttonProps.iconOnly ? t("抽卡设置", "Pull settings") : undefined
        }
        aria-haspopup="dialog"
        onClick={() => setPullSettings(true)}
      >
        <img src={settingsIcon} alt="" width="14" height="14" />
        <Show when={!buttonProps.iconOnly}>{t("设置", "Settings")}</Show>
      </button>
    );
  }

  return (
    <>
      <AppModal
        opened={props.opened}
        onClose={() => {
          if (!pullSettings() && !readDialog()) props.onClose();
        }}
        contentClass="pull-analysis-modal pull-analysis-pull-modal window-no-drag"
        bodyClass="pull-analysis-modal-body"
        title={
          <strong class="pull-analysis-pull-title">
            {historyAvailable()
              ? t("抽卡分析", "Pull analysis")
              : t("抽卡记录", "Pull history")}
          </strong>
        }
        maxWidth={1040}
      >
        <div class="pull-analysis-panel" style={panelTheme()}>
          <Show
            when={activeReport()}
            fallback={
              <section
                class="pull-analysis-empty"
                onDragOver={event => event.preventDefault()}
                onDrop={event => {
                  event.preventDefault();
                  const file = event.dataTransfer?.files[0];
                  if (file) void importFile(file);
                }}
              >
                <span class="pull-analysis-empty-icon" aria-hidden="true">
                  ✦
                </span>
                <h3>{t("暂无抽卡记录", "No pull records yet")}</h3>
                <p>
                  {t(
                    "也可以将 UIGF 文件拖到这里。",
                    "You can also drop a UIGF file here."
                  )}
                </p>
                <div class="pull-analysis-empty-actions">
                  <HistoryRefresh primary />
                  <AppModalButton
                    variant={historyAvailable() ? "secondary" : "primary"}
                    disabled={importBusy()}
                    onClick={() => void importFile()}
                  >
                    <span class="pull-analysis-file-icon" aria-hidden="true" />
                    {t("导入 UIGF", "Import UIGF")}
                  </AppModalButton>
                </div>
                <Show when={syncing()}>
                  <span class="pull-analysis-sync-progress" role="status">
                    {syncProgressText()}
                  </span>
                </Show>
                <SettingsButton iconOnly />
              </section>
            }
          >
            {report => (
              <>
                <Show when={lastRead()}>
                  {status => (
                    <p class="pull-analysis-read-status">
                      {status().label}
                      {status().detail ? ` · ${status().detail}` : ""}
                    </p>
                  )}
                </Show>
                <PullDashboard
                  t={t}
                  game={props.game}
                  catalog={props.game === "hk4e" ? catalogItems() : undefined}
                  catalogByName={
                    props.game === "hk4e" ? catalogByNameItems() : undefined
                  }
                  accounts={accounts()}
                  account={report().account}
                  historyProgress={syncing() ? syncProgressText() : undefined}
                  historyControls={
                    <>
                      <HistoryRefresh />
                      <SettingsButton />
                    </>
                  }
                  summary={report().summary}
                  poolType={currentPool()}
                  poolTabs={poolTabs()}
                  visiblePulls={visiblePulls()}
                  onAccountChange={uid => {
                    setSelectedUid(uid);
                    setPoolType("");
                    setVisiblePulls(50);
                  }}
                  onPoolChange={type => {
                    setPoolType(type);
                    setVisiblePulls(50);
                  }}
                  onShowMore={() => setVisiblePulls(count => count + 50)}
                />
              </>
            )}
          </Show>
        </div>
      </AppModal>
      <AppModal
        opened={props.opened && !!readDialog()}
        onClose={closeReadDialog}
        overlayClass="app-modal-overlay--nested pull-analysis-settings-overlay"
        contentClass="app-modal-content--nested pull-analysis-modal pull-analysis-read-modal window-no-drag"
        bodyClass="pull-analysis-modal-body"
        title={
          <strong class="pull-analysis-pull-title">
            {t("读取抽卡记录", "Read pull history")}
          </strong>
        }
        maxWidth={520}
      >
        <div class="pull-analysis-panel" style={panelTheme()}>
          <Show when={readDialog()?.step === "choose"}>
            <div class="pull-analysis-read-dialog">
              <h3>
                {t(
                  "要从游戏读取抽卡记录吗？",
                  "Read pull history from the game?"
                )}
              </h3>
              <p class="pull-analysis-muted">
                {t(
                  "在线读取更完整，但可能需要在游戏内打开一次历史页面。",
                  "Online reading is more complete, but may require opening the in-game history page once."
                )}
              </p>
              <div class="pull-analysis-read-actions">
                <AppModalButton onClick={() => void readGame("online")}>
                  {t("在线读取", "Read online")}
                </AppModalButton>
                <AppModalButton
                  variant="secondary"
                  onClick={() => void readGame("cache")}
                >
                  {t("只读本地缓存", "Read local cache only")}
                </AppModalButton>
                <AppModalButton variant="secondary" onClick={closeReadDialog}>
                  {t("取消", "Cancel")}
                </AppModalButton>
              </div>
            </div>
          </Show>

          <Show when={readDialog()?.step === "reading"}>
            <div
              class="pull-analysis-read-dialog"
              role="status"
              aria-live="polite"
            >
              <h3>
                {readingMode() === "online"
                  ? t("正在在线读取…", "Reading online…")
                  : t("正在读取本地缓存…", "Reading local cache…")}
              </h3>
              <p class="pull-analysis-muted">{syncProgressText()}</p>
            </div>
          </Show>

          <Show when={confirmRead()}>
            {dialog => (
              <div class="pull-analysis-read-dialog">
                <h3>
                  {dialog().source === "online"
                    ? t("在线读取完成", "Online read complete")
                    : dialog().source === "cache"
                    ? t("已读取本地缓存", "Local cache read")
                    : t("文件读取完成", "File read complete")}
                </h3>
                <p>
                  {t(
                    `读取到 ${
                      dialog().count
                    } 条记录。是否合并到本地档案？已有记录不会被删除。`,
                    `Read ${
                      dialog().count
                    } records. Merge them into the local archive? Existing records will not be deleted.`
                  )}
                </p>
                <Show when={dialog().detail}>
                  <p class="pull-analysis-muted">{dialog().detail}</p>
                </Show>
                <div class="pull-analysis-read-actions">
                  <AppModalButton
                    disabled={importBusy()}
                    onClick={() => void mergeRead(dialog())}
                  >
                    {t("合并", "Merge")}
                  </AppModalButton>
                  <Show when={dialog().source === "cache"}>
                    <AppModalButton
                      variant="secondary"
                      onClick={() => void readGame("online")}
                    >
                      {t("重试在线读取", "Retry online read")}
                    </AppModalButton>
                  </Show>
                  <AppModalButton variant="secondary" onClick={closeReadDialog}>
                    {t("取消", "Cancel")}
                  </AppModalButton>
                </div>
              </div>
            )}
          </Show>

          <Show when={problemRead()}>
            {dialog => (
              <div class="pull-analysis-read-dialog">
                <h3>{t("没有读入记录", "No records imported")}</h3>
                <p>{dialog().detail}</p>
                <div class="pull-analysis-read-actions">
                  <AppModalButton onClick={() => void readGame("online")}>
                    {t("在线读取", "Read online")}
                  </AppModalButton>
                  <AppModalButton
                    variant="secondary"
                    onClick={() => void readGame("cache")}
                  >
                    {t("只读本地缓存", "Read local cache only")}
                  </AppModalButton>
                  <AppModalButton variant="secondary" onClick={closeReadDialog}>
                    {t("取消", "Cancel")}
                  </AppModalButton>
                </div>
              </div>
            )}
          </Show>
        </div>
      </AppModal>
      <AppModal
        opened={props.opened && pullSettings()}
        onClose={() => setPullSettings(false)}
        overlayClass="app-modal-overlay--nested pull-analysis-settings-overlay"
        contentClass="app-modal-content--nested pull-analysis-modal pull-analysis-pull-settings-modal window-no-drag"
        bodyClass="pull-analysis-modal-body"
        title={
          <strong class="pull-analysis-pull-title">
            {t("抽卡设置", "Pull settings")}
          </strong>
        }
        maxWidth={560}
      >
        <div class="pull-analysis-panel" style={panelTheme()}>
          <PullSettings
            t={t}
            game={props.game}
            gameTitle={props.title}
            accounts={accounts()}
            busy={importBusy()}
            loaded={archiveLoaded()}
            storageError={storageError()}
            onGuide={version =>
              openLink(
                version === "v3.0"
                  ? "https://uigf.org/zh/standards/uigf-legacy-v3.0.html"
                  : "https://uigf.org/zh/standards/uigf.html"
              )
            }
            onImport={() => void importFile()}
            onExport={(version, uid) => void exportFile(version, uid)}
            onClear={clearPulls}
          />
        </div>
      </AppModal>
    </>
  );
}
