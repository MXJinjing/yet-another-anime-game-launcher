import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js";
import { AppModal, AppModalButton } from "@src/components/app-modal";
import { readCachedHk4ePortrait } from "../pull-analysis/hk4e-portrait-cache";
import {
  readCachedHkrpgPortrait,
  readCachedHkrpgRelicPortrait,
} from "../pull-analysis/hkrpg-portrait-cache";
import type { WikiArtifactSlot } from "../pull-analysis/wiki-catalog";
import { readGachaArchive } from "../pull-analysis/local";
import {
  readRosterConsent,
  rosterDataSources,
  writeRosterConsent,
} from "./privacy";
import { RosterDamagePanel } from "./damage-panel";
import { RosterElementBadge, RosterSlotIcon } from "./roster-icons";
import { readCachedNapPortrait } from "./nap-portrait-cache";
import {
  buildProfile,
  calculateArtifactScore,
  clamp,
  statWeightFor,
} from "./score";
import { getRoster, normalizeRosterUid } from "./service";
import {
  recordRosterSnapshot,
  type RosterArtifactChange,
  type RosterCharacterDiff,
  type RosterSnapshotDiff,
} from "./snapshots";
import {
  RosterError,
  type RosterArtifact,
  type RosterBuildRole,
  type RosterCharacter,
  type RosterErrorCode,
  type RosterGame,
  type RosterMainStatTarget,
  type RosterResult,
  type RosterStatKey,
  type RosterSuggestion,
} from "./types";
import "./roster.css";

function average(values: number[]) {
  if (!values.length) return 0;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function scoreTone(score: number): RosterCharacter["grade"] {
  if (score >= 85) return "graduate";
  if (score >= 70) return "near";
  if (score >= 50) return "forming";
  return "starter";
}

export function RosterDialog(props: {
  opened: boolean;
  game: RosterGame;
  onClose: () => void;
  onOpenPulls: () => void;
  chinese: boolean;
  accent: string;
  accentText: string;
}) {
  const t = (zh: string, en: string) => (props.chinese ? zh : en);
  const [accounts, setAccounts] = createSignal<string[]>([]);
  const [archiveLoaded, setArchiveLoaded] = createSignal(false);
  const [consentLoaded, setConsentLoaded] = createSignal(false);
  const [consent, setConsent] = createSignal(false);
  const [privacyOpen, setPrivacyOpen] = createSignal(false);
  const [uidInput, setUidInput] = createSignal("");
  const [selectedUid, setSelectedUid] = createSignal("");
  const [customUid, setCustomUid] = createSignal(false);
  const [result, setResult] = createSignal<RosterResult>();
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<RosterErrorCode>();
  const [selectedCharacterId, setSelectedCharacterId] = createSignal<string>();
  const [snapshotDiff, setSnapshotDiff] = createSignal<RosterSnapshotDiff>();
  const [snapshotMeta, setSnapshotMeta] = createSignal<{
    totalSnapshots: number;
    saved: boolean;
    capturedAt: number;
  }>();
  let requestId = 0;
  let uidInputElement: HTMLInputElement | undefined;
  const customUidOption = "__custom__";

  const panelTheme = () => ({
    "--miyo-accent": props.accent,
    "--miyo-accent-text": props.accentText,
  });

  const constellationLabel = () =>
    props.game === "hk4e"
      ? t("命座", "Const.")
      : props.game === "hkrpg"
      ? t("星魂", "Eidolon")
      : t("影画", "Mindscape");

  const itemNoun = () =>
    props.game === "hk4e"
      ? t("圣遗物", "Artifacts")
      : props.game === "hkrpg"
      ? t("遗器", "Relics")
      : t("驱动盘", "Drive discs");

  const uidDigits = () => (props.game === "nap" ? "8-10" : "9-10");

  const errorText = (code: RosterErrorCode) => {
    switch (code) {
      case "invalid-uid":
        return t(
          `UID 格式不正确，请输入 ${uidDigits()} 位数字 UID。`,
          `Invalid UID. Enter a ${uidDigits()}-digit UID.`
        );
      case "not-found":
        return t(
          "未找到这个 UID 的角色展柜。",
          "Showcase not found for this UID."
        );
      case "rate-limit":
        return t(
          "请求过于频繁，请稍后再试。",
          "Too many requests, try again later."
        );
      case "unavailable":
        return t(
          "角色展柜服务暂时不可用。",
          "Showcase service is temporarily unavailable."
        );
      case "network":
        return t("网络请求失败，请检查网络连接。", "Network request failed.");
      default:
        return t(
          "角色展柜返回的数据无法解析。",
          "Could not read the showcase response."
        );
    }
  };

  const gradeText = (grade: RosterCharacter["grade"]) => {
    if (grade === "graduate") return t("毕业", "Complete");
    if (grade === "near") return t("小毕业", "Strong");
    if (grade === "forming") return t("成型", "Developing");
    return t("起步", "Early");
  };

  async function load(uid: string, force = false) {
    const normalized = normalizeRosterUid(uid, props.game);
    if (!normalized) {
      setError("invalid-uid");
      setResult(undefined);
      setLoading(false);
      return;
    }
    if (!force) setSelectedCharacterId(undefined);
    const id = ++requestId;
    setLoading(true);
    setError(undefined);
    try {
      const value = await getRoster(props.game, normalized, { force });
      if (id !== requestId || !props.opened) return;
      setResult(value);
      setSnapshotDiff(undefined);
      setSnapshotMeta(undefined);
      void recordRosterSnapshot(value)
        .then(history => {
          if (id !== requestId || !props.opened) return;
          setSnapshotDiff(history.diff);
          setSnapshotMeta({
            totalSnapshots: history.totalSnapshots,
            saved: history.saved,
            capturedAt: history.snapshot.capturedAt,
          });
        })
        .catch(() => undefined);
    } catch (caught) {
      if (id !== requestId || !props.opened) return;
      setResult(undefined);
      setError(caught instanceof RosterError ? caught.code : "invalid");
    } finally {
      if (id === requestId) setLoading(false);
    }
  }

  function queryUid(uid = uidInput(), force = false) {
    const normalized = normalizeRosterUid(uid, props.game);
    if (!normalized) {
      setSelectedUid("");
      setSelectedCharacterId(undefined);
      setResult(undefined);
      setError("invalid-uid");
      return;
    }
    if (!consent()) {
      setPrivacyOpen(true);
      return;
    }
    if (selectedUid() !== normalized) {
      setSelectedCharacterId(undefined);
      setResult(undefined);
      setSnapshotDiff(undefined);
      setSnapshotMeta(undefined);
    }
    setCustomUid(!accounts().includes(normalized));
    setUidInput(normalized);
    setSelectedUid(normalized);
    void load(normalized, force);
  }

  function updateUid(value: string) {
    setUidInput(value);
    if (error() === "invalid-uid") setError(undefined);
  }

  function chooseUidOption(value: string) {
    if (value !== customUidOption) {
      setCustomUid(false);
      updateUid(value);
      queryUid(value);
      return;
    }
    setCustomUid(true);
    updateUid("");
    setSelectedUid("");
    setSelectedCharacterId(undefined);
    setResult(undefined);
    setError(undefined);
    queueMicrotask(() => uidInputElement?.focus());
  }

  function acceptPrivacy() {
    setConsent(true);
    setPrivacyOpen(false);
    void writeRosterConsent().catch(() => undefined);
    const normalized = normalizeRosterUid(uidInput(), props.game);
    if (normalized) {
      setCustomUid(!accounts().includes(normalized));
      setUidInput(normalized);
      setSelectedUid(normalized);
      void load(normalized);
    }
  }

  createEffect(
    on(
      () => [props.opened, props.game] as const,
      ([opened]) => {
        requestId += 1;
        setLoading(false);
        setResult(undefined);
        setError(undefined);
        setSnapshotDiff(undefined);
        setSnapshotMeta(undefined);
        setSelectedUid("");
        setUidInput("");
        setCustomUid(false);
        setSelectedCharacterId(undefined);
        setAccounts([]);
        setArchiveLoaded(false);
        setConsentLoaded(false);
        setConsent(false);
        setPrivacyOpen(false);
        if (!opened) return;
        let alive = true;
        onCleanup(() => {
          alive = false;
        });
        void (async () => {
          let allowed = false;
          let archive: Awaited<ReturnType<typeof readGachaArchive>> = {};
          await Promise.all([
            readRosterConsent()
              .then(value => {
                allowed = value;
              })
              .catch(() => undefined),
            readGachaArchive()
              .then(value => {
                archive = value;
              })
              .catch(() => undefined),
          ]);
          if (!alive || !props.opened) return;
          const entries = [...(archive[props.game] ?? [])].sort(
            (left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0)
          );
          const uids = [
            ...new Set(entries.map(entry => entry.uid).filter(Boolean)),
          ];
          const defaultUid = uids[0] ?? "";
          setAccounts(uids);
          setUidInput(defaultUid);
          setCustomUid(!defaultUid);
          setConsent(allowed);
          setArchiveLoaded(true);
          setConsentLoaded(true);
          if (allowed && defaultUid) {
            setSelectedUid(defaultUid);
            void load(defaultUid);
          }
        })();
      }
    )
  );

  const profile = () => result()?.profile;
  const characters = () => result()?.characters ?? [];
  const profileTitle = createMemo(
    () => profile()?.nickname || t("角色展柜", "Character showcase")
  );
  const selectedCharacter = createMemo(() =>
    characters().find(character => character.id === selectedCharacterId())
  );
  const headerUid = () =>
    profile()?.uid ||
    selectedUid() ||
    normalizeRosterUid(uidInput(), props.game) ||
    "-";
  const diffForCharacter = (id: string) =>
    snapshotDiff()?.characters.find(character => character.id === id);

  return (
    <AppModal
      opened={props.opened}
      onClose={props.onClose}
      contentClass="pull-analysis-modal roster-modal window-no-drag"
      bodyClass="pull-analysis-modal-body roster-modal-body"
      title={
        <strong class="roster-modal-title">
          {t("角色练度", "Character builds")}
        </strong>
      }
      maxWidth={1040}
    >
      <div class="roster-panel" style={panelTheme()}>
        <div class="roster-toolbar">
          <div class="roster-identity">
            <strong class="roster-identity-name">{profileTitle()}</strong>
            <span class="roster-identity-meta">
              UID {headerUid()}
              <Show when={profile()?.level}>
                {level => <span> · Lv.{level()}</span>}
              </Show>
            </span>
            <Show when={profile()?.signature}>
              {signature => <span class="roster-signature">{signature()}</span>}
            </Show>
          </div>
          <div class="roster-actions">
            <Show when={accounts().length > 0}>
              <select
                class="roster-uid-select"
                aria-label={t("选择 UID", "Choose UID")}
                value={
                  customUid()
                    ? customUidOption
                    : accounts().includes(uidInput())
                    ? uidInput()
                    : accounts().includes(selectedUid())
                    ? selectedUid()
                    : accounts()[0]
                }
                onChange={event => chooseUidOption(event.currentTarget.value)}
              >
                <For each={accounts()}>
                  {uid => <option value={uid}>{uid}</option>}
                </For>
                <option value={customUidOption}>
                  {t("输入其他 UID…", "Enter another UID…")}
                </option>
              </select>
            </Show>
            <Show when={customUid() || accounts().length === 0}>
              <div class="roster-uid-field">
                <input
                  ref={element => {
                    uidInputElement = element;
                  }}
                  class="roster-uid-input"
                  type="text"
                  inputMode="numeric"
                  autocomplete="off"
                  spellcheck={false}
                  maxLength={12}
                  aria-label={t("UID", "UID")}
                  placeholder={t(
                    `输入 ${uidDigits()} 位 UID`,
                    `${uidDigits()} digit UID`
                  )}
                  value={uidInput()}
                  onInput={event => updateUid(event.currentTarget.value)}
                  onKeyDown={event => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      queryUid();
                    }
                  }}
                />
                <button
                  class="roster-query"
                  type="button"
                  disabled={loading() || !uidInput().trim()}
                  onClick={() => queryUid()}
                >
                  {t("查询", "Check")}
                </button>
              </div>
            </Show>
            <Show when={selectedUid() && consent() && !privacyOpen()}>
              <button
                class="roster-refresh"
                type="button"
                disabled={loading()}
                onClick={() => queryUid(selectedUid(), true)}
              >
                {loading()
                  ? t("刷新中…", "Refreshing…")
                  : t("刷新练度", "Refresh builds")}
              </button>
            </Show>
            <Show when={consentLoaded() && consent() && !privacyOpen()}>
              <button
                class="roster-privacy-link"
                type="button"
                onClick={() => setPrivacyOpen(true)}
              >
                {t("隐私说明", "Privacy")}
              </button>
            </Show>
          </div>
        </div>

        <Show when={!archiveLoaded() || !consentLoaded()}>
          <div class="roster-state" role="status">
            <span class="roster-spinner" aria-hidden="true" />
            {t("正在读取角色展柜…", "Loading character showcase…")}
          </div>
        </Show>

        <Show
          when={
            archiveLoaded() && consentLoaded() && (!consent() || privacyOpen())
          }
        >
          <section
            class="roster-privacy"
            role="region"
            aria-label={t("隐私说明", "Privacy notice")}
          >
            <h3>{t("查询前请确认", "Before you continue")}</h3>
            <p>
              {t(
                "查询角色展柜会把 UID 发送给以下第三方站点，用于获取公开的角色、武器和装备展示数据；展示、评分和历史快照均只保存在本机：",
                "Checking a showcase sends your UID to these third-party sites to fetch public character, weapon, and gear data; display, scoring, and snapshot history stay on this device:"
              )}
            </p>
            <ul class="roster-privacy-list">
              <For each={rosterDataSources}>
                {source => (
                  <li>
                    <strong>{source.domain}</strong>
                    <span>{source.scope}</span>
                  </li>
                )}
              </For>
            </ul>
            <p class="roster-privacy-note">
              {t(
                "确认前不会发送任何请求；确认状态和练度历史快照只保存在本机，之后查询不再重复询问。",
                "No request is sent until you agree. Your choice and build snapshot history are stored only on this device and remembered for later checks."
              )}
            </p>
            <div class="roster-privacy-actions">
              <Show
                when={!consent()}
                fallback={
                  <AppModalButton
                    variant="primary"
                    onClick={() => setPrivacyOpen(false)}
                  >
                    {t("关闭", "Close")}
                  </AppModalButton>
                }
              >
                <AppModalButton variant="primary" onClick={acceptPrivacy}>
                  {normalizeRosterUid(uidInput(), props.game)
                    ? t("同意并查询", "Agree and check")
                    : t("同意", "Agree")}
                </AppModalButton>
                <AppModalButton variant="secondary" onClick={props.onClose}>
                  {t("暂不查询", "Not now")}
                </AppModalButton>
              </Show>
            </div>
          </section>
        </Show>

        <Show
          when={
            archiveLoaded() && consentLoaded() && consent() && !privacyOpen()
          }
        >
          <Show when={loading() && !result()}>
            <div class="roster-state" role="status">
              <span class="roster-spinner" aria-hidden="true" />
              {t("正在读取角色展柜…", "Loading character showcase…")}
            </div>
          </Show>

          <Show when={!loading() && !error() && !result()}>
            <div class="roster-state roster-state--empty">
              <p class="roster-empty-title">
                {accounts().length
                  ? t("输入 UID 查询", "Enter a UID")
                  : t("未找到 UID", "No UID found")}
              </p>
              <p class="roster-empty-detail">
                {accounts().length
                  ? t(
                      `在上方输入 ${uidDigits()} 位 UID 后点击查询。`,
                      `Enter a ${uidDigits()}-digit UID above and press Check.`
                    )
                  : t(
                      `抽卡记录中没有 UID。请在上方手动输入 ${uidDigits()} 位 UID，或先在抽卡分析中读取记录。`,
                      `No UID in pull history. Enter a ${uidDigits()}-digit UID above, or read pull history first.`
                    )}
              </p>
              <Show when={accounts().length === 0}>
                <AppModalButton variant="secondary" onClick={props.onOpenPulls}>
                  {t("打开抽卡分析", "Open pull analysis")}
                </AppModalButton>
              </Show>
            </div>
          </Show>

          <Show when={error()}>
            <div class="roster-state roster-state--empty">
              <p class="roster-empty-title">
                {error() === "invalid-uid"
                  ? t("UID 不正确", "Invalid UID")
                  : t("读取失败", "Could not load")}
              </p>
              <p class="roster-empty-detail">
                {errorText(error() ?? "invalid")}
              </p>
              <Show when={error() !== "invalid-uid"}>
                <AppModalButton
                  variant="secondary"
                  disabled={loading()}
                  onClick={() => queryUid(uidInput(), true)}
                >
                  {t("重试", "Retry")}
                </AppModalButton>
              </Show>
            </div>
          </Show>

          <Show when={!error() && result() && characters().length === 0}>
            <div class="roster-state roster-state--empty">
              <p class="roster-empty-title">
                {t("没有公开展示角色", "No public characters")}
              </p>
              <p class="roster-empty-detail">
                {t(
                  "该账号没有公开展示角色，或没有开启角色展柜。",
                  "This account has no public showcase characters."
                )}
              </p>
            </div>
          </Show>

          <Show when={!error() && result() && characters().length > 0}>
            <Show
              when={selectedCharacter()}
              fallback={
                <>
                  <Show when={snapshotDiff()}>
                    {diff => (
                      <RosterHistoryPanel
                        diff={diff()}
                        chinese={props.chinese}
                        totalSnapshots={snapshotMeta()?.totalSnapshots}
                        onOpenCharacter={id => setSelectedCharacterId(id)}
                      />
                    )}
                  </Show>
                  <Show when={!snapshotDiff() && snapshotMeta()}>
                    {meta => (
                      <div class="roster-history-card roster-history-card--empty">
                        <strong>
                          {props.chinese ? "历史快照" : "Snapshot history"}
                        </strong>
                        <span>
                          {props.chinese
                            ? `已记录当前练度快照${
                                meta().totalSnapshots > 1
                                  ? `（共 ${meta().totalSnapshots} 次）`
                                  : ""
                              }，刷新后可对比装备与评分变化。`
                            : `Current build snapshot saved${
                                meta().totalSnapshots > 1
                                  ? ` (${meta().totalSnapshots} total)`
                                  : ""
                              }. Refresh builds to compare gear and score changes.`}
                        </span>
                      </div>
                    )}
                  </Show>
                  <div class="roster-grid">
                    <For each={characters()}>
                      {character => (
                        <RosterCard
                          game={props.game}
                          character={character}
                          chinese={props.chinese}
                          constellationLabel={constellationLabel()}
                          itemNoun={itemNoun()}
                          gradeText={gradeText(character.grade)}
                          characterDiff={diffForCharacter(character.id)}
                          onOpen={() => setSelectedCharacterId(character.id)}
                        />
                      )}
                    </For>
                  </div>
                  <p class="roster-note">
                    {t(
                      "点击角色查看武器、技能、套装与装备评分。装备评分按有效词条、主词条权重和套装效果估算，仅供参考；刷新练度会在本机保存历史快照用于对比。",
                      "Select a character for weapon, skills, sets, and gear scoring. Gear scores estimate effective substats, main-stat weights, and set bonuses locally for reference; refreshing saves snapshots on this device for comparison."
                    )}
                  </p>
                </>
              }
            >
              {character => (
                <RosterDetail
                  game={props.game}
                  character={character()}
                  characterDiff={diffForCharacter(character().id)}
                  chinese={props.chinese}
                  constellationLabel={constellationLabel()}
                  itemNoun={itemNoun()}
                  gradeText={gradeText(character().grade)}
                  onBack={() => setSelectedCharacterId(undefined)}
                />
              )}
            </Show>
          </Show>
        </Show>
      </div>
    </AppModal>
  );
}

function RosterAvatar(props: {
  game: RosterGame;
  icon?: string;
  name: string;
  large?: boolean;
}) {
  const [portrait, setPortrait] = createSignal<string>();

  createEffect(() => {
    const icon = props.icon;
    if (!icon) {
      setPortrait(undefined);
      return;
    }
    const pending =
      props.game === "hk4e"
        ? readCachedHk4ePortrait(icon)
        : props.game === "hkrpg"
        ? readCachedHkrpgPortrait(icon)
        : readCachedNapPortrait(icon);
    setPortrait(undefined);
    if (!pending) return;
    let alive = true;
    onCleanup(() => {
      alive = false;
    });
    void pending
      .then(url => {
        if (alive) setPortrait(url);
      })
      .catch(() => undefined);
  });

  const initial = () => props.name.slice(0, 1) || "?";
  const classes = () =>
    `roster-avatar${props.large ? " roster-avatar--large" : ""}${
      portrait() ? " roster-avatar--image" : ""
    }`;

  return (
    <Show
      when={portrait()}
      fallback={
        <span class={classes()} aria-hidden="true">
          {initial()}
        </span>
      }
    >
      {url => <img class={classes()} src={url()} alt="" />}
    </Show>
  );
}

const hk4eArtifactSlots = new Set<string>([
  "flower",
  "plume",
  "sands",
  "goblet",
  "circlet",
]);

function RosterItemImage(props: {
  game: RosterGame;
  icon?: string;
  name: string;
  small?: boolean;
  large?: boolean;
  artifact?: RosterArtifact;
  fallbackIcon?: string;
}) {
  const [portrait, setPortrait] = createSignal<string>();

  createEffect(() => {
    const icon = props.icon;
    const artifact = props.artifact;
    if (!icon || props.game === "nap") {
      setPortrait(undefined);
      return;
    }
    let pending: Promise<string | undefined> | undefined;
    if (artifact) {
      if (props.game === "hk4e") {
        const artifactSlot = artifact.slotKey;
        pending = readCachedHk4ePortrait(icon, {
          ...(artifact.setId ? { artifactSetId: artifact.setId } : {}),
          ...(artifactSlot && hk4eArtifactSlots.has(artifactSlot)
            ? { artifactSlot: artifactSlot as WikiArtifactSlot }
            : {}),
        });
      } else {
        pending = readCachedHkrpgRelicPortrait(icon, {
          ...(artifact.setName ? { setName: artifact.setName } : {}),
          ...(artifact.slotNumber !== undefined
            ? { slotNumber: artifact.slotNumber }
            : {}),
        });
      }
    } else {
      pending =
        props.game === "hk4e"
          ? readCachedHk4ePortrait(icon)
          : readCachedHkrpgPortrait(icon);
    }
    setPortrait(undefined);
    if (!pending) return;
    let alive = true;
    onCleanup(() => {
      alive = false;
    });
    void pending
      .then(url => {
        if (alive) setPortrait(url);
      })
      .catch(() => undefined);
  });

  const classes = () =>
    `roster-item-icon${props.small ? " roster-item-icon--small" : ""}${
      props.large ? " roster-item-icon--large" : ""
    }`;

  return (
    <Show
      when={portrait()}
      fallback={
        <span class={`${classes()} roster-item-icon--fallback`}>
          <RosterSlotIcon
            icon={props.fallbackIcon || props.icon || "weapon"}
            label={props.name}
          />
        </span>
      }
    >
      {url => <img class={classes()} src={url()} alt="" title={props.name} />}
    </Show>
  );
}

function signed(value: number) {
  return value > 0 ? `+${value}` : String(value);
}

function formatSnapshotTime(value: number) {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function slotKeyLabel(slotKey: string | undefined, chinese: boolean) {
  if (!slotKey) return chinese ? "装备" : "Gear";
  const labels: Record<string, [string, string]> = {
    flower: ["生之花", "Flower"],
    plume: ["死之羽", "Plume"],
    sands: ["时之沙", "Sands"],
    goblet: ["空之杯", "Goblet"],
    circlet: ["理之冠", "Circlet"],
    head: ["头部", "Head"],
    hands: ["手部", "Hands"],
    body: ["躯干", "Body"],
    feet: ["脚部", "Feet"],
    sphere: ["位面球", "Sphere"],
    rope: ["连结绳", "Rope"],
    disc: ["驱动盘", "Disc"],
  };
  const pair = labels[slotKey];
  return pair ? pair[chinese ? 0 : 1] : slotKey;
}

function statKeyLabel(
  key: RosterStatKey | string | undefined,
  chinese: boolean
) {
  if (!key) return chinese ? "有效词条" : "effective stats";
  const labels: Record<string, [string, string]> = {
    critRate: ["暴击率", "CRIT Rate"],
    critDmg: ["暴击伤害", "CRIT DMG"],
    atkPercent: ["攻击力%", "ATK%"],
    atk: ["攻击力", "ATK"],
    hpPercent: ["生命值%", "HP%"],
    hp: ["生命值", "HP"],
    defPercent: ["防御力%", "DEF%"],
    def: ["防御力", "DEF"],
    speed: ["速度", "SPD"],
    energyRecharge: ["充能效率", "Energy Recharge"],
    elementalMastery: ["元素精通", "Elemental Mastery"],
    healingBonus: ["治疗加成", "Healing Bonus"],
    dmgBonus: ["属性伤害加成", "DMG Bonus"],
    breakEffect: ["击破特攻", "Break Effect"],
    effectHit: ["效果命中", "Effect Hit"],
    effectRes: ["效果抵抗", "Effect RES"],
    anomalyProficiency: ["异常精通", "Anomaly Proficiency"],
    anomalyMastery: ["异常掌控", "Anomaly Mastery"],
    impact: ["冲击力", "Impact"],
    penRatio: ["穿透率", "PEN Ratio"],
    other: ["其他", "Other"],
  };
  const pair = labels[key];
  return pair ? pair[chinese ? 0 : 1] : key;
}

function statListLabel(keys: RosterStatKey[], chinese: boolean) {
  return keys.map(key => statKeyLabel(key, chinese)).join(" / ");
}

function mainTargetLabel(target: RosterMainStatTarget, chinese: boolean) {
  if (target.slotKey === "disc" && target.slotNumber !== undefined) {
    return chinese
      ? `驱动盘 ${target.slotNumber}`
      : `Disc ${target.slotNumber}`;
  }
  return slotKeyLabel(target.slotKey, chinese);
}

function artifactSlotLabel(change: RosterArtifactChange, chinese: boolean) {
  const artifact = change.after ?? change.before;
  if (artifact?.slot) return artifact.slot;
  if (artifact?.slotNumber !== undefined) {
    return chinese
      ? `驱动盘 ${artifact.slotNumber}`
      : `Disc ${artifact.slotNumber}`;
  }
  return slotKeyLabel(artifact?.slotKey, chinese);
}

function artifactBrief(artifact: NonNullable<RosterArtifactChange["after"]>) {
  const name = artifact.name ?? artifact.setName;
  const level = artifact.level ? ` +${artifact.level}` : "";
  return `${name ?? "?"}${level}`;
}

function artifactChangeSummary(change: RosterArtifactChange, chinese: boolean) {
  const slot = artifactSlotLabel(change, chinese);
  const delta = `(${signed(change.scoreDelta)})`;
  if (change.kind === "added" && change.after) {
    return chinese
      ? `${slot}：新增 ${artifactBrief(change.after)} ${delta}`
      : `${slot}: new ${artifactBrief(change.after)} ${delta}`;
  }
  if (change.kind === "removed" && change.before) {
    return chinese
      ? `${slot}：移除 ${artifactBrief(change.before)} ${delta}`
      : `${slot}: removed ${artifactBrief(change.before)} ${delta}`;
  }
  if (change.before && change.after) {
    return chinese
      ? `${slot}：${artifactBrief(change.before)} → ${artifactBrief(
          change.after
        )} ${delta}`
      : `${slot}: ${artifactBrief(change.before)} → ${artifactBrief(
          change.after
        )} ${delta}`;
  }
  return `${slot} ${delta}`;
}

function roleText(role: RosterBuildRole, chinese: boolean) {
  const labels: Record<RosterBuildRole, [string, string]> = {
    dps: ["输出", "Damage"],
    hpDps: ["生命输出", "HP damage"],
    defDps: ["防御输出", "DEF damage"],
    elementalMastery: ["精通辅助", "EM support"],
    support: ["辅助", "Support"],
    healer: ["治疗", "Healer"],
    tank: ["生存", "Survivability"],
    anomaly: ["异常", "Anomaly"],
    break: ["击破", "Break"],
    rupture: ["命破", "Rupture"],
  };
  const pair = labels[role];
  return pair[chinese ? 0 : 1];
}

function suggestionText(suggestion: RosterSuggestion, chinese: boolean) {
  const amount = suggestion.amount ?? 0;
  const scoreNote = (zhUnit = "分", enUnit = "pts") =>
    suggestion.currentScore !== undefined
      ? chinese
        ? `（当前 ${suggestion.currentScore}${zhUnit}）`
        : ` (currently ${suggestion.currentScore} ${enUnit})`
      : "";
  switch (suggestion.code) {
    case "level":
      return chinese
        ? `角色等级还有 ${amount} 级可提升。`
        : `Character level can still be raised by ${amount}.`;
    case "weapon-level":
      return chinese
        ? `武器等级还有 ${amount} 级可提升。`
        : `Weapon level can still be raised by ${amount}.`;
    case "weapon-refine":
      return chinese
        ? `武器精炼还有提升空间（差 ${amount} 级）。`
        : `Weapon refinement can be improved (${amount} levels left).`;
    case "skill-level":
      if (suggestion.skillName) {
        return chinese
          ? `技能「${suggestion.skillName}」等级偏低，建议升到 10 级（还差 ${amount} 级）。`
          : `Skill "${suggestion.skillName}" is low; raise it to level 10 (${amount} levels left).`;
      }
      return chinese
        ? `技能等级偏低，建议继续升级（差 ${amount} 级）。`
        : `Skill levels are low; consider upgrading (${amount} levels left).`;
    case "artifact-level":
      return chinese
        ? `有装备尚未强化满（合计差 ${amount} 级）。`
        : `Some gear is not fully upgraded (${amount} levels total).`;
    case "main-stat": {
      const slot = slotKeyLabel(suggestion.target, chinese);
      const name = suggestion.artifactName
        ? chinese
          ? `（${suggestion.artifactName}）`
          : ` (${suggestion.artifactName})`
        : "";
      const mainText = suggestion.mainStats?.length
        ? statListLabel(suggestion.mainStats, chinese)
        : chinese
        ? "更契合当前流派的主词条"
        : "a better-matched main stat";
      const current =
        suggestion.currentScore !== undefined
          ? chinese
            ? `（当前契合度 ${suggestion.currentScore}%）`
            : ` (${suggestion.currentScore}% fit)`
          : "";
      return chinese
        ? `${slot}${name}主词条不契合${current}，建议换成 ${mainText}，可提升装备评分与总评。`
        : `${slot}${name} has a mismatched main stat${current}; switch to ${mainText} to improve gear and total score.`;
    }
    case "artifact-replace": {
      const slot = slotKeyLabel(suggestion.target, chinese);
      const name = suggestion.artifactName
        ? chinese
          ? `（${suggestion.artifactName}）`
          : ` (${suggestion.artifactName})`
        : "";
      const current = scoreNote();
      if (suggestion.stats?.length) {
        const statsText = statListLabel(suggestion.stats, chinese);
        return chinese
          ? `${slot}${name}有效副词条偏少${current}，建议换成带 ${statsText} 的装备，可提高有效词条评分。`
          : `${slot}${name} has too few effective substats${current}; replace it with gear carrying ${statsText} to raise the substat score.`;
      }
      return chinese
        ? `${slot}${name}有效副词条偏少${current}，建议换一件副词条更好的装备。`
        : `${slot}${name} has too few effective substats${current}; replace it with a better-substat piece.`;
    }
    case "substat": {
      const current = scoreNote();
      if (suggestion.stats?.length) {
        return chinese
          ? `整体有效副词条偏少${current}，优先堆叠：${statListLabel(
              suggestion.stats,
              true
            )}。`
          : `Overall effective substats are low${current}; prioritize ${statListLabel(
              suggestion.stats,
              false
            )}.`;
      }
      return chinese
        ? `整体有效副词条偏少${current}，建议继续刷取有效副词条。`
        : `Overall effective substats are low${current}; keep farming for useful substats.`;
    }
    case "set": {
      const current = scoreNote();
      return chinese
        ? `套装效果不完整${current}，建议凑齐 4 件套或 2+2 套装以提升套装评分。`
        : `Set bonuses are incomplete${current}; aim for a 4-piece or 2+2 combination to improve set score.`;
    }
    default:
      return "";
  }
}

function RosterDelta(props: { value: number }) {
  return (
    <Show when={props.value !== 0}>
      <span class="roster-delta" data-tone={props.value > 0 ? "up" : "down"}>
        {signed(props.value)}
      </span>
    </Show>
  );
}

function RosterHistoryPanel(props: {
  diff: RosterSnapshotDiff;
  chinese: boolean;
  totalSnapshots?: number;
  onOpenCharacter?: (id: string) => void;
}) {
  const t = (zh: string, en: string) => (props.chinese ? zh : en);
  const gearChanges = () =>
    props.diff.characters.reduce(
      (sum, character) => sum + character.artifactChanges.length,
      0
    );
  return (
    <section class="roster-history-card">
      <div class="roster-history-head">
        <div class="roster-history-title">
          <strong>{t("历史快照对比", "Snapshot comparison")}</strong>
          <span>
            {t(
              `对比 ${formatSnapshotTime(props.diff.previousCapturedAt)}`,
              `Compared with ${formatSnapshotTime(
                props.diff.previousCapturedAt
              )}`
            )}
          </span>
        </div>
        <div class="roster-history-summary">
          <span>
            {t("总评", "Total")}{" "}
            <RosterDelta value={props.diff.totalScoreDelta} />
          </span>
          <span>
            {t(
              `装备变化 ${gearChanges()} 件`,
              `${gearChanges()} gear change(s)`
            )}
          </span>
          <Show when={(props.totalSnapshots ?? 0) > 0}>
            <span>
              {t(
                `已保存 ${props.totalSnapshots} 次`,
                `${props.totalSnapshots} saved`
              )}
            </span>
          </Show>
        </div>
      </div>
      <Show
        when={props.diff.characters.length > 0}
        fallback={
          <p class="roster-history-empty">
            {t(
              "与上次记录相比没有变化。",
              "No changes since the previous snapshot."
            )}
          </p>
        }
      >
        <div class="roster-history-list">
          <For each={props.diff.characters.slice(0, 6)}>
            {change => (
              <button
                class="roster-history-row"
                type="button"
                disabled={!props.onOpenCharacter || change.status === "removed"}
                onClick={() => props.onOpenCharacter?.(change.id)}
              >
                <span class="roster-history-name">
                  <strong>{change.name}</strong>
                  <em>
                    {change.status === "new"
                      ? t("新记录", "New")
                      : change.status === "removed"
                      ? t("已移除", "Removed")
                      : t("有变化", "Changed")}
                  </em>
                </span>
                <span class="roster-history-deltas">
                  {t("总分", "Score")} <RosterDelta value={change.scoreDelta} />
                  <span class="roster-history-sep">·</span>
                  {t("练度", "Gear")} <RosterDelta value={change.gearDelta} />
                </span>
                <span class="roster-history-detail">
                  {change.artifactChanges.length
                    ? change.artifactChanges
                        .slice(0, 2)
                        .map(change =>
                          artifactChangeSummary(change, props.chinese)
                        )
                        .join(" · ") +
                      (change.artifactChanges.length > 2
                        ? ` ${t(
                            `等 ${change.artifactChanges.length} 件`,
                            `+${change.artifactChanges.length - 2} more`
                          )}`
                        : "")
                    : t("等级或评分发生变化", "Level or score changed")}
                </span>
              </button>
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}

function RosterCard(props: {
  game: RosterGame;
  character: RosterCharacter;
  characterDiff?: RosterCharacterDiff;
  chinese: boolean;
  constellationLabel: string;
  itemNoun: string;
  gradeText: string;
  onOpen: () => void;
}) {
  const t = (zh: string, en: string) => (props.chinese ? zh : en);
  const averageItemLevel = () =>
    Math.round(average(props.character.itemLevels));
  const rarityStars = () => {
    const rarity = clamp(props.character.rarity ?? 0, 0, 5);
    return rarity > 0 ? "★".repeat(rarity) : "";
  };

  return (
    <button
      class="roster-card"
      type="button"
      onClick={props.onOpen}
      aria-label={`${props.character.name} ${t("查看详情", "View details")}`}
    >
      <div class="roster-card-head">
        <RosterAvatar
          game={props.game}
          icon={props.character.icon}
          name={props.character.name}
        />
        <div class="roster-card-title">
          <strong>{props.character.name}</strong>
          <span class="roster-card-sub">
            <Show when={props.character.rarityLabel} fallback={rarityStars()}>
              <span class="roster-rarity-label">
                {props.character.rarityLabel}
              </span>
            </Show>
          </span>
        </div>
        <div class="roster-card-score-box">
          <Show when={props.characterDiff}>
            {diff => <RosterDelta value={diff().scoreDelta} />}
          </Show>
          <span class="roster-score" data-tone={props.character.grade}>
            {props.character.score}
          </span>
        </div>
      </div>

      <div class="roster-tags">
        <span>Lv.{props.character.level}</span>
        <span>
          {props.constellationLabel} {props.character.constellation}
        </span>
        <Show when={props.character.element}>
          <RosterElementBadge element={props.character.element} />
        </Show>
        <Show when={props.character.specialty}>
          <span>{props.character.specialty}</span>
        </Show>
        <Show when={props.character.build}>
          {build => <span>{roleText(build().role, props.chinese)}</span>}
        </Show>
      </div>

      <Show when={props.character.weapon}>
        {weapon => (
          <p class="roster-line roster-line--weapon">
            <span>{t("武器", "Weapon")}</span>
            <RosterItemImage
              game={props.game}
              icon={weapon().icon}
              name={weapon().name}
              small
            />
            <span class="roster-line-text">
              {weapon().name} · Lv.{weapon().level} · {t("精", "R")}
              {weapon().refinement}
            </span>
          </p>
        )}
      </Show>

      <Show when={props.character.skills.length > 0}>
        <p class="roster-line">
          <span>{t("技能", "Skills")}</span>
          {props.character.skills.join(" / ")}
        </p>
      </Show>

      <Show when={props.character.itemLevels.length > 0}>
        <p class="roster-line">
          <span>{props.itemNoun}</span>
          {props.character.itemLevels.length} {t("件", "pcs")} ·{" "}
          {t("平均 +", "Avg +")}
          {averageItemLevel()}
        </p>
      </Show>

      <Show when={props.character.itemSet}>
        <p class="roster-line roster-line--set">{props.character.itemSet}</p>
      </Show>

      <Show when={props.character.build}>
        {build => (
          <p class="roster-line roster-line--build">
            <span>{t("练度", "Build")}</span>
            {t("装备", "Gear")} {build().gearScore} ·{" "}
            {t("有效词条", "Effective")} {build().effectiveRolls.toFixed(1)} ·{" "}
            {t("套装", "Sets")} {build().setScore}
          </p>
        )}
      </Show>

      <Show when={props.characterDiff?.artifactChanges.length}>
        {count => (
          <p class="roster-line roster-line--diff">
            {t(
              `本次装备变化 ${count()} 件`,
              `${count()} gear change(s) this time`
            )}
          </p>
        )}
      </Show>

      <div class="roster-score-row">
        <div
          class="roster-score-track"
          data-tone={props.character.grade}
          aria-hidden="true"
        >
          <span style={{ width: `${props.character.score}%` }} />
        </div>
        <span class="roster-grade" data-tone={props.character.grade}>
          {props.gradeText}
        </span>
      </div>
      <span class="roster-card-more">{t("查看详情", "View details")} →</span>
    </button>
  );
}

function RosterDetail(props: {
  game: RosterGame;
  character: RosterCharacter;
  characterDiff?: RosterCharacterDiff;
  chinese: boolean;
  constellationLabel: string;
  itemNoun: string;
  gradeText: string;
  onBack: () => void;
}) {
  const t = (zh: string, en: string) => (props.chinese ? zh : en);
  const character = () => props.character;
  const profile = createMemo(() => buildProfile(props.game, character()));
  const averageItemLevel = () => Math.round(average(character().itemLevels));
  const rarityStars = () => {
    const rarity = clamp(character().rarity ?? 0, 0, 5);
    return rarity > 0 ? "★".repeat(rarity) : "";
  };
  const artifactLevel = (level: number) =>
    props.game === "nap" ? `Lv.${level}` : `+${level}`;
  const changeFor = (artifact: RosterArtifact) =>
    props.characterDiff?.artifactChanges.find(change => {
      const target = change.after ?? change.before;
      if (
        artifact.slotNumber !== undefined &&
        target?.slotNumber === artifact.slotNumber
      )
        return true;
      if (artifact.slotKey && target?.slotKey === artifact.slotKey) return true;
      if (artifact.slot && target?.slot === artifact.slot) return true;
      return false;
    });

  return (
    <section class="roster-detail">
      <div class="roster-detail-bar">
        <button class="roster-back" type="button" onClick={props.onBack}>
          ← {t("返回角色列表", "Back to roster")}
        </button>
        <span class="roster-grade" data-tone={character().grade}>
          {props.gradeText}
        </span>
      </div>

      <div class="roster-detail-head">
        <RosterAvatar
          game={props.game}
          icon={character().icon}
          name={character().name}
          large
        />
        <div class="roster-detail-title">
          <div class="roster-detail-name-row">
            <strong>{character().name}</strong>
            <Show
              when={character().rarityLabel}
              fallback={
                <span class="roster-detail-stars">{rarityStars()}</span>
              }
            >
              <span class="roster-rarity-label">{character().rarityLabel}</span>
            </Show>
          </div>
          <div class="roster-tags">
            <span>
              Lv.{character().level} / {character().maxLevel}
            </span>
            <span>
              {props.constellationLabel} {character().constellation} /{" "}
              {character().constellationMax}
            </span>
            <Show when={character().element}>
              <RosterElementBadge element={character().element} />
            </Show>
            <Show when={character().specialty}>
              <span>{character().specialty}</span>
            </Show>
          </div>
        </div>
        <div class="roster-detail-score">
          <div class="roster-detail-score-row">
            <Show when={props.characterDiff}>
              {diff => <RosterDelta value={diff().scoreDelta} />}
            </Show>
            <span class="roster-score" data-tone={character().grade}>
              {character().score}
            </span>
          </div>
          <div
            class="roster-score-track"
            data-tone={character().grade}
            aria-hidden="true"
          >
            <span style={{ width: `${character().score}%` }} />
          </div>
        </div>
      </div>

      <Show when={character().build}>
        {build => (
          <section class="roster-build-section">
            <div class="roster-detail-section-head">
              <h3>{t("练度评估", "Build evaluation")}</h3>
              <span>
                {roleText(build().role, props.chinese)} ·{" "}
                {t("角色总评", "Overall")} {character().score}
              </span>
            </div>
            <div class="roster-build-metrics">
              <div class="roster-build-metric">
                <span>{t("装备评分", "Gear score")}</span>
                <strong>{build().gearScore}</strong>
                <div class="roster-score-track" aria-hidden="true">
                  <span style={{ width: `${build().gearScore}%` }} />
                </div>
              </div>
              <div class="roster-build-metric">
                <span>{t("主词条契合", "Main stats")}</span>
                <strong>{build().mainStatScore}%</strong>
                <div class="roster-score-track" aria-hidden="true">
                  <span style={{ width: `${build().mainStatScore}%` }} />
                </div>
              </div>
              <div class="roster-build-metric">
                <span>{t("有效词条评分", "Substats")}</span>
                <strong>{build().substatScore}</strong>
                <div class="roster-score-track" aria-hidden="true">
                  <span style={{ width: `${build().substatScore}%` }} />
                </div>
              </div>
              <div class="roster-build-metric">
                <span>{t("套装契合", "Set bonuses")}</span>
                <strong>{build().setScore}</strong>
                <div class="roster-score-track" aria-hidden="true">
                  <span style={{ width: `${build().setScore}%` }} />
                </div>
              </div>
              <div class="roster-build-metric">
                <span>{t("有效词条数", "Effective rolls")}</span>
                <strong>{build().effectiveRolls.toFixed(1)}</strong>
                <span class="roster-build-metric-note">
                  {t(
                    `${build().pieceCount} 件装备`,
                    `${build().pieceCount} pieces`
                  )}
                </span>
              </div>
            </div>
            <div class="roster-build-columns">
              <div class="roster-build-box">
                <h4>
                  {t("提升建议（按优先级）", "Suggestions (by priority)")}
                </h4>
                <Show
                  when={
                    build().targetStats.length > 0 ||
                    build().targetMainStats.length > 0
                  }
                >
                  <div class="roster-build-targets">
                    <Show when={build().targetStats.length > 0}>
                      <div class="roster-build-target">
                        <span>{t("目标副词条", "Target substats")}</span>
                        <strong>
                          {statListLabel(build().targetStats, props.chinese)}
                        </strong>
                      </div>
                    </Show>
                    <Show when={build().targetMainStats.length > 0}>
                      <div class="roster-build-target">
                        <span>{t("目标主词条", "Target main stats")}</span>
                        <strong>
                          {build()
                            .targetMainStats.map(
                              target =>
                                `${mainTargetLabel(
                                  target,
                                  props.chinese
                                )} ${statListLabel(
                                  target.stats,
                                  props.chinese
                                )}`
                            )
                            .join(" · ")}
                        </strong>
                      </div>
                    </Show>
                  </div>
                </Show>
                <Show
                  when={build().suggestions.length > 0}
                  fallback={
                    <p class="roster-build-empty">
                      {t(
                        "当前练度没有明显短板。",
                        "No clear weak spots for this build."
                      )}
                    </p>
                  }
                >
                  <ul class="roster-suggestion-list">
                    <For each={build().suggestions}>
                      {suggestion => (
                        <li data-severity={suggestion.severity}>
                          {suggestionText(suggestion, props.chinese)}
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </div>
              <Show when={character().setBonuses?.length}>
                <div class="roster-build-box">
                  <h4>{t("套装效果", "Set bonuses")}</h4>
                  <div class="roster-set-bonus-list">
                    <For each={character().setBonuses}>
                      {bonus => (
                        <div class="roster-set-bonus">
                          <strong>
                            {bonus.name} ×{bonus.count}
                          </strong>
                          <span>
                            {bonus.activeDescription
                              ? bonus.activeDescription
                              : bonus.count >= 4
                              ? t("4 件套效果已激活", "4-piece bonus active")
                              : t("2 件套效果已激活", "2-piece bonus active")}
                          </span>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </section>
        )}
      </Show>

      <Show when={props.game === "hk4e"}>
        <RosterDamagePanel character={character()} chinese={props.chinese} />
      </Show>

      <div class="roster-detail-columns">
        <section class="roster-detail-section">
          <h3>{t("武器", "Weapon")}</h3>
          <Show
            when={character().weapon}
            fallback={
              <p class="roster-detail-empty">
                {t("未装备武器", "No weapon equipped")}
              </p>
            }
          >
            {weapon => (
              <div class="roster-detail-card roster-weapon-card">
                <RosterItemImage
                  game={props.game}
                  icon={weapon().icon}
                  name={weapon().name}
                  large
                />
                <div class="roster-weapon-body">
                  <div class="roster-detail-card-head">
                    <strong>{weapon().name}</strong>
                    <span>
                      Lv.{weapon().level}
                      <Show when={weapon().maxLevel}>
                        {max => <> / {max()}</>}
                      </Show>{" "}
                      · {t("精", "R")}
                      {weapon().refinement}
                    </span>
                  </div>
                  <Show when={weapon().stats?.length}>
                    <dl class="roster-stat-list">
                      <For each={weapon().stats}>
                        {stat => (
                          <div>
                            <dt>{stat.label}</dt>
                            <dd>{stat.value}</dd>
                          </div>
                        )}
                      </For>
                    </dl>
                  </Show>
                </div>
              </div>
            )}
          </Show>
        </section>

        <section class="roster-detail-section">
          <h3>{t("技能", "Skills")}</h3>
          <Show
            when={character().skillDetails?.length || character().skills.length}
            fallback={
              <p class="roster-detail-empty">
                {t("暂无技能数据", "No skill data")}
              </p>
            }
          >
            <div class="roster-skill-list">
              <Show
                when={character().skillDetails?.length}
                fallback={
                  <For each={character().skills}>
                    {(levelValue, index) => (
                      <div class="roster-skill-row">
                        <span>
                          {t("技能", "Skill")} {index() + 1}
                        </span>
                        <strong>Lv.{levelValue}</strong>
                      </div>
                    )}
                  </For>
                }
              >
                <For each={character().skillDetails}>
                  {(skill, index) => (
                    <div class="roster-skill-row">
                      <span>
                        {skill.name ?? `${t("技能", "Skill")} ${index() + 1}`}
                        <Show when={skill.kind}>
                          <em>{skill.kind}</em>
                        </Show>
                      </span>
                      <strong>
                        Lv.{skill.level}
                        <Show when={skill.maxLevel}>
                          {max => <> / {max()}</>}
                        </Show>
                      </strong>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Show>
        </section>
      </div>

      <section class="roster-detail-section">
        <div class="roster-detail-section-head">
          <h3>{props.itemNoun}</h3>
          <Show when={character().itemLevels.length > 0}>
            <span>
              {character().itemLevels.length} {t("件", "pcs")} ·{" "}
              {t("平均 +", "Avg +")}
              {averageItemLevel()}
            </span>
          </Show>
        </div>
        <Show
          when={character().artifacts?.length}
          fallback={
            <p class="roster-detail-empty">
              {t("暂无装备详情", "No gear details")}
            </p>
          }
        >
          <div class="roster-artifact-grid">
            <For each={character().artifacts}>
              {artifact => {
                const change = () => changeFor(artifact);
                const score = () =>
                  artifact.score ??
                  calculateArtifactScore(artifact, {
                    game: props.game,
                    profile: profile(),
                    element: character().element,
                  });
                const title = () =>
                  artifact.name || artifact.slot || t("装备", "Gear");
                return (
                  <article class="roster-artifact">
                    <div class="roster-artifact-head">
                      <span class="roster-artifact-title">
                        <RosterItemImage
                          game={props.game}
                          icon={artifact.icon}
                          name={title()}
                          artifact={artifact}
                          fallbackIcon={artifact.slotKey ?? "disc"}
                          small
                        />
                        <span class="roster-artifact-title-text">
                          <strong>{artifact.slot ?? t("装备", "Gear")}</strong>
                          <Show when={artifact.name}>
                            <em>{artifact.name}</em>
                          </Show>
                        </span>
                      </span>
                      <span class="roster-artifact-head-meta">
                        <span>{artifactLevel(artifact.level)}</span>
                        <span
                          class="roster-artifact-score"
                          data-tone={scoreTone(score())}
                          title={t(
                            "按有效词条、主词条权重和等级计算的单件评分",
                            "Piece score based on effective substats, main-stat weight, and level"
                          )}
                        >
                          {t("评分", "Score")} {score()}
                        </span>
                        <Show when={change()}>
                          {item => <RosterDelta value={item().scoreDelta} />}
                        </Show>
                      </span>
                    </div>
                    <Show when={artifact.setName}>
                      <p class="roster-artifact-set">{artifact.setName}</p>
                    </Show>
                    <Show when={artifact.mainStat}>
                      {main => (
                        <div class="roster-artifact-main">
                          <span>
                            {main().label}
                            <Show when={(artifact.mainStatScore ?? 100) < 65}>
                              <em class="roster-main-warn">
                                {t("不契合", "mismatch")}
                              </em>
                            </Show>
                          </span>
                          <strong>{main().value}</strong>
                        </div>
                      )}
                    </Show>
                    <div class="roster-artifact-meta">
                      <span>
                        {t("主词条", "Main")} {artifact.mainStatScore ?? 0}%
                      </span>
                      <span>
                        {t("有效词条", "Effective")}{" "}
                        {(artifact.effectiveRolls ?? 0).toFixed(1)}
                      </span>
                    </div>
                    <Show when={artifact.subStats?.length}>
                      <ul class="roster-artifact-subs">
                        <For each={artifact.subStats}>
                          {sub => (
                            <li
                              classList={{
                                "is-useful":
                                  statWeightFor(profile(), sub) >= 0.65,
                              }}
                            >
                              <span>{sub.label}</span>
                              <span>{sub.value}</span>
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                    <Show when={change()}>
                      {item => (
                        <div
                          class="roster-artifact-change"
                          data-kind={item().kind}
                        >
                          <Show
                            when={item().before}
                            fallback={
                              <span>
                                {t("新增装备记录", "New gear in snapshot")}
                              </span>
                            }
                          >
                            {before => (
                              <span>
                                {t("原装备：", "Before: ")}
                                {artifactBrief(before())}
                              </span>
                            )}
                          </Show>
                          <RosterDelta value={item().scoreDelta} />
                        </div>
                      )}
                    </Show>
                  </article>
                );
              }}
            </For>
          </div>
        </Show>
      </section>
    </section>
  );
}
