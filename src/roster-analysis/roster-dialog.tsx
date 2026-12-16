import {
  createEffect,
  createSignal,
  For,
  on,
  Show,
  createMemo,
} from "solid-js";
import { AppModal, AppModalButton } from "@src/components/app-modal";
import { readCachedHk4ePortrait } from "../pull-analysis/hk4e-portrait-cache";
import { readGachaArchive } from "../pull-analysis/local";
import { clamp } from "./score";
import { getRoster, normalizeRosterUid } from "./service";
import {
  RosterError,
  type RosterCharacter,
  type RosterErrorCode,
  type RosterGame,
  type RosterResult,
} from "./types";
import "./roster.css";

function average(values: number[]) {
  if (!values.length) return 0;
  return values.reduce((total, value) => total + value, 0) / values.length;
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
  const [selectedUid, setSelectedUid] = createSignal("");
  const [result, setResult] = createSignal<RosterResult>();
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<RosterErrorCode>();
  let requestId = 0;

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

  const errorText = (code: RosterErrorCode) => {
    switch (code) {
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
    const normalized = normalizeRosterUid(uid);
    if (!normalized) {
      setError("invalid");
      setResult(undefined);
      setLoading(false);
      return;
    }
    const id = ++requestId;
    setLoading(true);
    setError(undefined);
    try {
      const value = await getRoster(props.game, normalized, { force });
      if (id !== requestId || !props.opened) return;
      setResult(value);
    } catch (caught) {
      if (id !== requestId || !props.opened) return;
      setResult(undefined);
      setError(caught instanceof RosterError ? caught.code : "invalid");
    } finally {
      if (id === requestId) setLoading(false);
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
        setSelectedUid("");
        setAccounts([]);
        setArchiveLoaded(false);
        if (!opened) return;
        void readGachaArchive()
          .then(archive => {
            if (!props.opened) return;
            const entries = [...(archive[props.game] ?? [])].sort(
              (left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0)
            );
            const uids = [
              ...new Set(entries.map(entry => entry.uid).filter(Boolean)),
            ];
            setAccounts(uids);
            setSelectedUid(uids[0] ?? "");
            setArchiveLoaded(true);
          })
          .catch(() => {
            if (!props.opened) return;
            setAccounts([]);
            setArchiveLoaded(true);
          });
      }
    )
  );

  createEffect(
    on(
      () => [props.opened, archiveLoaded(), selectedUid()] as const,
      ([opened, loaded, uid]) => {
        if (!opened || !loaded || !uid) return;
        void load(uid);
      }
    )
  );

  const profile = () => result()?.profile;
  const characters = () => result()?.characters ?? [];
  const profileTitle = createMemo(
    () => profile()?.nickname || t("角色展柜", "Character showcase")
  );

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
              UID {selectedUid() || profile()?.uid || "-"}
              <Show when={profile()?.level}>
                {level => <span> · Lv.{level()}</span>}
              </Show>
            </span>
            <Show when={profile()?.signature}>
              {signature => <span class="roster-signature">{signature()}</span>}
            </Show>
          </div>
          <div class="roster-actions">
            <Show when={accounts().length > 1}>
              <select
                class="roster-uid-select"
                aria-label={t("选择 UID", "Select UID")}
                value={selectedUid()}
                onChange={event => setSelectedUid(event.currentTarget.value)}
              >
                <For each={accounts()}>
                  {uid => <option value={uid}>{uid}</option>}
                </For>
              </select>
            </Show>
            <Show when={selectedUid()}>
              <button
                class="roster-refresh"
                type="button"
                disabled={loading()}
                onClick={() => void load(selectedUid(), true)}
              >
                {t("刷新", "Refresh")}
              </button>
            </Show>
          </div>
        </div>

        <Show when={!archiveLoaded() || (loading() && !result())}>
          <div class="roster-state" role="status">
            <span class="roster-spinner" aria-hidden="true" />
            {t("正在读取角色展柜…", "Loading character showcase…")}
          </div>
        </Show>

        <Show when={archiveLoaded() && !error() && accounts().length === 0}>
          <div class="roster-state roster-state--empty">
            <p class="roster-empty-title">{t("未找到 UID", "No UID found")}</p>
            <p class="roster-empty-detail">
              {t(
                "先在抽卡分析中读取或导入记录，再回来查看角色练度。",
                "Read or import pull history first, then come back for character builds."
              )}
            </p>
            <AppModalButton variant="primary" onClick={props.onOpenPulls}>
              {t("打开抽卡分析", "Open pull analysis")}
            </AppModalButton>
          </div>
        </Show>

        <Show when={archiveLoaded() && error()}>
          <div class="roster-state roster-state--empty">
            <p class="roster-empty-title">{t("读取失败", "Could not load")}</p>
            <p class="roster-empty-detail">{errorText(error() ?? "invalid")}</p>
            <AppModalButton
              variant="secondary"
              disabled={loading()}
              onClick={() => void load(selectedUid(), true)}
            >
              {t("重试", "Retry")}
            </AppModalButton>
          </div>
        </Show>

        <Show
          when={
            archiveLoaded() &&
            !error() &&
            selectedUid() &&
            result() &&
            characters().length === 0
          }
        >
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

        <Show when={archiveLoaded() && result() && characters().length > 0}>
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
                />
              )}
            </For>
          </div>
          <p class="roster-note">
            {t(
              "评分按等级、阶数、武器、技能和装备等级估算，仅供参考。",
              "Score is a local estimate based on level, upgrades, weapon, skills, and gear."
            )}
          </p>
        </Show>
      </div>
    </AppModal>
  );
}

function RosterCard(props: {
  game: RosterGame;
  character: RosterCharacter;
  chinese: boolean;
  constellationLabel: string;
  itemNoun: string;
  gradeText: string;
}) {
  const t = (zh: string, en: string) => (props.chinese ? zh : en);
  const [portrait, setPortrait] = createSignal<string>();

  createEffect(() => {
    const icon = props.character.icon;
    if (!icon || props.game !== "hk4e") {
      setPortrait(undefined);
      return;
    }
    let alive = true;
    const pending = readCachedHk4ePortrait(icon);
    if (!pending) {
      setPortrait(undefined);
      return;
    }
    void pending
      .then(url => {
        if (alive) setPortrait(url);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  });

  const initial = () => props.character.name.slice(0, 1) || "?";
  const averageItemLevel = () =>
    Math.round(average(props.character.itemLevels));
  const rarityStars = () => {
    const rarity = clamp(props.character.rarity ?? 0, 0, 5);
    return rarity > 0 ? "★".repeat(rarity) : "";
  };

  return (
    <article class="roster-card">
      <div class="roster-card-head">
        <Show
          when={portrait()}
          fallback={
            <span class="roster-avatar" aria-hidden="true">
              {initial()}
            </span>
          }
        >
          {url => (
            <img
              class="roster-avatar roster-avatar--image"
              src={url()}
              alt=""
            />
          )}
        </Show>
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
        <span class="roster-score">{props.character.score}</span>
      </div>

      <div class="roster-tags">
        <span>Lv.{props.character.level}</span>
        <span>
          {props.constellationLabel} {props.character.constellation}
        </span>
        <Show when={props.character.element}>
          <span>{props.character.element}</span>
        </Show>
        <Show when={props.character.specialty}>
          <span>{props.character.specialty}</span>
        </Show>
      </div>

      <Show when={props.character.weapon}>
        {weapon => (
          <p class="roster-line">
            <span>{t("武器", "Weapon")}</span>
            {weapon().name} · Lv.{weapon().level} · {t("精", "R")}
            {weapon().refinement}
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

      <div class="roster-score-row">
        <div class="roster-score-track" aria-hidden="true">
          <span style={{ width: `${props.character.score}%` }} />
        </div>
        <span class="roster-grade">{props.gradeText}</span>
      </div>
    </article>
  );
}
