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
import { readCachedHkrpgPortrait } from "../pull-analysis/hkrpg-portrait-cache";
import { readGachaArchive } from "../pull-analysis/local";
import { calculateArtifactScore, clamp } from "./score";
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
  const [selectedCharacterId, setSelectedCharacterId] = createSignal<string>();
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
    if (!force) setSelectedCharacterId(undefined);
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
        setSelectedCharacterId(undefined);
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
  const selectedCharacter = createMemo(() =>
    characters().find(character => character.id === selectedCharacterId())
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
          <Show
            when={selectedCharacter()}
            fallback={
              <>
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
                        onOpen={() => setSelectedCharacterId(character.id)}
                      />
                    )}
                  </For>
                </div>
                <p class="roster-note">
                  {t(
                    "点击角色查看武器、技能和装备详情。评分按等级、阶数、武器、技能和装备等级估算，仅供参考。",
                    "Select a character for weapon, skill, and gear details. Score is a local estimate based on level, upgrades, weapon, skills, and gear."
                  )}
                </p>
              </>
            }
          >
            {character => (
              <RosterDetail
                game={props.game}
                character={character()}
                chinese={props.chinese}
                constellationLabel={constellationLabel()}
                itemNoun={itemNoun()}
                gradeText={gradeText(character().grade)}
                onBack={() => setSelectedCharacterId(undefined)}
              />
            )}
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
        : undefined;
    setPortrait(undefined);
    if (!pending) return;
    let alive = true;
    void pending
      .then(url => {
        if (alive) setPortrait(url);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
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

function RosterCard(props: {
  game: RosterGame;
  character: RosterCharacter;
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
      <span class="roster-card-more">{t("查看详情", "View details")} →</span>
    </button>
  );
}

function RosterDetail(props: {
  game: RosterGame;
  character: RosterCharacter;
  chinese: boolean;
  constellationLabel: string;
  itemNoun: string;
  gradeText: string;
  onBack: () => void;
}) {
  const t = (zh: string, en: string) => (props.chinese ? zh : en);
  const character = () => props.character;
  const averageItemLevel = () => Math.round(average(character().itemLevels));
  const rarityStars = () => {
    const rarity = clamp(character().rarity ?? 0, 0, 5);
    return rarity > 0 ? "★".repeat(rarity) : "";
  };
  const artifactLevel = (level: number) =>
    props.game === "nap" ? `Lv.${level}` : `+${level}`;

  return (
    <section class="roster-detail">
      <div class="roster-detail-bar">
        <button class="roster-back" type="button" onClick={props.onBack}>
          ← {t("返回角色列表", "Back to roster")}
        </button>
        <span class="roster-grade">{props.gradeText}</span>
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
              <span>{character().element}</span>
            </Show>
            <Show when={character().specialty}>
              <span>{character().specialty}</span>
            </Show>
          </div>
        </div>
        <div class="roster-detail-score">
          <span class="roster-score">{character().score}</span>
          <div class="roster-score-track" aria-hidden="true">
            <span style={{ width: `${character().score}%` }} />
          </div>
        </div>
      </div>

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
              <div class="roster-detail-card">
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
              {artifact => (
                <article class="roster-artifact">
                  <div class="roster-artifact-head">
                    <strong>{artifact.slot ?? t("装备", "Gear")}</strong>
                    <span class="roster-artifact-head-meta">
                      <span>{artifactLevel(artifact.level)}</span>
                      <span
                        class="roster-artifact-score"
                        title={t("单件评分", "Piece score")}
                      >
                        {t("评分", "Score")}{" "}
                        {artifact.score ?? calculateArtifactScore(artifact)}
                      </span>
                    </span>
                  </div>
                  <Show when={artifact.setName}>
                    <p class="roster-artifact-set">{artifact.setName}</p>
                  </Show>
                  <Show when={artifact.name}>
                    <p class="roster-artifact-name">{artifact.name}</p>
                  </Show>
                  <Show when={artifact.mainStat}>
                    {main => (
                      <div class="roster-artifact-main">
                        <span>{main().label}</span>
                        <strong>{main().value}</strong>
                      </div>
                    )}
                  </Show>
                  <Show when={artifact.subStats?.length}>
                    <ul class="roster-artifact-subs">
                      <For each={artifact.subStats}>
                        {sub => (
                          <li>
                            <span>{sub.label}</span>
                            <span>{sub.value}</span>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </article>
              )}
            </For>
          </div>
        </Show>
      </section>
    </section>
  );
}
