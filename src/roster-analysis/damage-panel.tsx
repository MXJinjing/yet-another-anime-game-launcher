import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js";
import {
  calculateHk4eDamage,
  chooseDefaultHk4eSkillOption,
  hk4eSkillOptions,
  resolveHk4ePanel,
  type Hk4eReaction,
  type Hk4eSkillOption,
  type RosterDamageType,
} from "./damage";
import type { Hk4eTalentKind, Hk4eTalentScaling } from "./damage-data";
import {
  loadHk4eCharacterData,
  needsHk4eCharacterRefresh,
} from "./hk4e-character-refresh";
import type { RosterCharacter } from "./types";

const manualKey = "__manual__";

function parseField(value: string, fallback = 0) {
  if (value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatNumber(value: number) {
  return Math.round(value).toLocaleString("en-US");
}

function formatDecimal(value: number, digits = 1) {
  const rounded = Number(value.toFixed(digits));
  return Number.isFinite(rounded) ? String(rounded) : "0";
}

export function RosterDamagePanel(props: {
  character: RosterCharacter;
  chinese: boolean;
}) {
  const t = (zh: string, en: string) => (props.chinese ? zh : en);
  const [selectedKey, setSelectedKey] = createSignal("");
  const [manualScaling, setManualScaling] =
    createSignal<Hk4eTalentScaling>("atk");
  const [manualMultiplier, setManualMultiplier] = createSignal("100");
  const [damageType, setDamageType] = createSignal<RosterDamageType>("element");
  const [reaction, setReaction] = createSignal<Hk4eReaction>("none");
  const [enemyLevel, setEnemyLevel] = createSignal("90");
  const [enemyResistance, setEnemyResistance] = createSignal("10");
  const [defenseReduction, setDefenseReduction] = createSignal("0");
  const [extraDmgBonus, setExtraDmgBonus] = createSignal("0");
  const [extraCritRate, setExtraCritRate] = createSignal("0");
  const [extraCritDmg, setExtraCritDmg] = createSignal("0");
  const [refreshVersion, setRefreshVersion] = createSignal(0);
  const [loadingTalents, setLoadingTalents] = createSignal(
    needsHk4eCharacterRefresh(props.character.id)
  );

  createEffect(
    on(
      () => props.character.id,
      characterId => {
        setSelectedKey("");
        let active = true;
        onCleanup(() => {
          active = false;
        });
        if (!needsHk4eCharacterRefresh(characterId)) {
          setLoadingTalents(false);
          return;
        }
        setLoadingTalents(true);
        loadHk4eCharacterData(characterId)
          .then(updated => {
            if (active && updated) setRefreshVersion(value => value + 1);
          })
          .catch(() => undefined)
          .finally(() => {
            if (active) setLoadingTalents(false);
          });
      }
    )
  );

  const resolved = createMemo(() => {
    refreshVersion();
    return resolveHk4ePanel(props.character);
  });
  const options = createMemo(() => {
    refreshVersion();
    return hk4eSkillOptions(props.character);
  });
  const defaultOption = createMemo(() => {
    const panel = resolved()?.panel;
    if (!panel) return options()[0];
    return chooseDefaultHk4eSkillOption(options(), panel) ?? options()[0];
  });
  const recognizing = () => loadingTalents() && options().length === 0;
  const manualMode = () =>
    options().length === 0 || selectedKey() === manualKey;
  const selectedOption = createMemo(() =>
    manualMode()
      ? undefined
      : options().find(option => option.key === selectedKey()) ??
        defaultOption()
  );

  const kindLabel = (kind: Hk4eTalentKind) => {
    if (kind === "normal") return t("普通攻击", "Normal attack");
    if (kind === "skill") return t("元素战技", "Elemental skill");
    return t("元素爆发", "Elemental burst");
  };

  const optionGroups = createMemo(() => {
    const groups: {
      kind: Hk4eTalentKind;
      label: string;
      items: Hk4eSkillOption[];
    }[] = [];
    for (const kind of ["normal", "skill", "burst"] as const) {
      const items = options().filter(option => option.kind === kind);
      if (items.length) groups.push({ kind, label: kindLabel(kind), items });
    }
    return groups;
  });

  const scaling = () =>
    manualMode()
      ? manualScaling()
      : selectedOption()?.scaling ?? manualScaling();
  const multiplier = () =>
    manualMode()
      ? Math.max(0, parseField(manualMultiplier(), 100))
      : selectedOption()?.multiplier ?? 0;

  const result = createMemo(() => {
    if (!resolved()) return undefined;
    return calculateHk4eDamage(props.character, {
      scaling: scaling(),
      multiplier: multiplier(),
      damageType: damageType(),
      reaction: reaction(),
      enemyLevel: parseField(enemyLevel(), 90),
      enemyResistance: parseField(enemyResistance(), 10),
      defenseReduction: parseField(defenseReduction(), 0),
      extraDmgBonus: parseField(extraDmgBonus(), 0),
      extraCritRate: parseField(extraCritRate(), 0),
      extraCritDmg: parseField(extraCritDmg(), 0),
    });
  });

  const panelChips = createMemo(() => {
    const panel = result()?.panel;
    if (!panel) return [];
    return [
      { label: t("生命", "HP"), value: formatNumber(panel.hp) },
      { label: t("攻击", "ATK"), value: formatNumber(panel.atk) },
      { label: t("防御", "DEF"), value: formatNumber(panel.def) },
      {
        label: t("暴击率", "CR"),
        value: `${formatDecimal(panel.critRate, 1)}%`,
      },
      {
        label: t("暴击伤害", "CD"),
        value: `${formatDecimal(panel.critDmg, 1)}%`,
      },
      {
        label: t("元素增伤", "Elem. DMG"),
        value: `${formatDecimal(panel.elementDmgBonus, 1)}%`,
      },
      {
        label: t("物理增伤", "Phys. DMG"),
        value: `${formatDecimal(panel.physicalDmgBonus, 1)}%`,
      },
      {
        label: t("元素精通", "EM"),
        value: formatDecimal(panel.elementalMastery, 0),
      },
      {
        label: t("元素充能", "ER"),
        value: `${formatDecimal(panel.energyRecharge, 1)}%`,
      },
    ];
  });

  return (
    <section class="roster-damage-section">
      <div class="roster-detail-section-head">
        <h3>{t("伤害估算", "Damage estimate")}</h3>
        <Show when={result()}>
          {value => (
            <span
              class="roster-damage-source"
              data-source={value().panelSource}
            >
              {value().panelSource === "showcase"
                ? t("展柜实时面板", "Showcase panel")
                : t("按装备估算面板", "Panel estimated from gear")}
            </span>
          )}
        </Show>
      </div>

      <Show
        when={resolved()}
        fallback={
          <p class="roster-detail-empty">
            {t(
              "暂无该角色的基础属性数据，暂时无法估算伤害。",
              "No base stats are available for this character yet."
            )}
          </p>
        }
      >
        <p class="roster-damage-note">
          {t(
            "单技能期望伤害，可调敌人与额外增益；不含队友增益、技能额外段数和条件触发的武器/套装效果。",
            "Single-hit expected damage with adjustable enemy and buff conditions. Team buffs, extra hits, and conditional weapon or set effects are not included."
          )}
        </p>

        <div class="roster-damage-controls">
          <label class="roster-damage-field roster-damage-field--skill">
            <span>{t("技能", "Skill")}</span>
            <select
              value={
                recognizing()
                  ? "__loading__"
                  : manualMode()
                  ? manualKey
                  : selectedOption()?.key ?? manualKey
              }
              disabled={recognizing()}
              onChange={event => setSelectedKey(event.currentTarget.value)}
            >
              <Show when={recognizing()}>
                <option value="__loading__">
                  {t("正在识别技能模板…", "Detecting skill templates…")}
                </option>
              </Show>
              <For each={optionGroups()}>
                {group => (
                  <optgroup label={group.label}>
                    <For each={group.items}>
                      {option => (
                        <option value={option.key}>
                          {option.talentName} · {option.label} · Lv.
                          {option.level} · {formatDecimal(option.multiplier, 2)}
                          %
                        </option>
                      )}
                    </For>
                  </optgroup>
                )}
              </For>
              <option value={manualKey}>
                {t("手动输入倍率…", "Manual multiplier…")}
              </option>
            </select>
          </label>

          <Show when={manualMode() && !recognizing()}>
            <div class="roster-damage-manual">
              <label class="roster-damage-field">
                <span>{t("倍率属性", "Scaling stat")}</span>
                <select
                  value={manualScaling()}
                  onChange={event =>
                    setManualScaling(
                      event.currentTarget.value as Hk4eTalentScaling
                    )
                  }
                >
                  <option value="atk">{t("攻击力", "ATK")}</option>
                  <option value="hp">{t("生命值", "HP")}</option>
                  <option value="def">{t("防御力", "DEF")}</option>
                </select>
              </label>
              <label class="roster-damage-field">
                <span>{t("技能倍率 %", "Multiplier %")}</span>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  inputMode="decimal"
                  value={manualMultiplier()}
                  onInput={event =>
                    setManualMultiplier(event.currentTarget.value)
                  }
                />
              </label>
            </div>
          </Show>

          <div class="roster-damage-conditions">
            <label class="roster-damage-field">
              <span>{t("伤害类型", "Damage type")}</span>
              <select
                value={damageType()}
                onChange={event =>
                  setDamageType(event.currentTarget.value as RosterDamageType)
                }
              >
                <option value="element">{t("元素伤害", "Elemental")}</option>
                <option value="physical">{t("物理伤害", "Physical")}</option>
              </select>
            </label>
            <label class="roster-damage-field">
              <span>{t("元素反应", "Reaction")}</span>
              <select
                value={reaction()}
                onChange={event =>
                  setReaction(event.currentTarget.value as Hk4eReaction)
                }
              >
                <option value="none">{t("无", "None")}</option>
                <option value="amplify1_5">
                  {t("增幅反应 ×1.5", "Amplify ×1.5")}
                </option>
                <option value="amplify2">
                  {t("增幅反应 ×2.0", "Amplify ×2.0")}
                </option>
              </select>
            </label>
            <label class="roster-damage-field">
              <span>{t("敌人等级", "Enemy level")}</span>
              <input
                type="number"
                min="1"
                max="200"
                step="1"
                inputMode="numeric"
                value={enemyLevel()}
                onInput={event => setEnemyLevel(event.currentTarget.value)}
              />
            </label>
            <label class="roster-damage-field">
              <span>{t("敌人抗性 %", "Enemy RES %")}</span>
              <input
                type="number"
                min="-100"
                max="500"
                step="1"
                inputMode="decimal"
                value={enemyResistance()}
                onInput={event => setEnemyResistance(event.currentTarget.value)}
              />
            </label>
            <label class="roster-damage-field">
              <span>{t("防御削减 %", "DEF reduction %")}</span>
              <input
                type="number"
                min="0"
                max="100"
                step="1"
                inputMode="decimal"
                value={defenseReduction()}
                onInput={event =>
                  setDefenseReduction(event.currentTarget.value)
                }
              />
            </label>
            <label class="roster-damage-field">
              <span>{t("额外增伤 %", "Extra DMG bonus %")}</span>
              <input
                type="number"
                step="1"
                inputMode="decimal"
                value={extraDmgBonus()}
                onInput={event => setExtraDmgBonus(event.currentTarget.value)}
              />
            </label>
            <label class="roster-damage-field">
              <span>{t("额外暴击率 %", "Extra CR %")}</span>
              <input
                type="number"
                step="1"
                inputMode="decimal"
                value={extraCritRate()}
                onInput={event => setExtraCritRate(event.currentTarget.value)}
              />
            </label>
            <label class="roster-damage-field">
              <span>{t("额外暴击伤害 %", "Extra CD %")}</span>
              <input
                type="number"
                step="1"
                inputMode="decimal"
                value={extraCritDmg()}
                onInput={event => setExtraCritDmg(event.currentTarget.value)}
              />
            </label>
          </div>
        </div>

        <Show when={result()}>
          {value => (
            <>
              <div class="roster-damage-results">
                <div class="roster-damage-result roster-damage-result--primary">
                  <span>{t("期望伤害", "Expected damage")}</span>
                  <strong>{formatNumber(value().expectedDamage)}</strong>
                </div>
                <div class="roster-damage-result">
                  <span>{t("暴击伤害", "Critical damage")}</span>
                  <strong>{formatNumber(value().critDamage)}</strong>
                </div>
                <div class="roster-damage-result">
                  <span>{t("非暴击伤害", "Non-critical damage")}</span>
                  <strong>{formatNumber(value().nonCritDamage)}</strong>
                </div>
              </div>

              <div class="roster-damage-meta">
                <span>
                  {t("技能倍率", "Multiplier")}{" "}
                  {formatDecimal(value().multiplier, 2)}%
                </span>
                <span>
                  {t("有效增伤", "Effective DMG bonus")}{" "}
                  {formatDecimal(value().dmgBonus, 1)}%
                </span>
                <span>
                  {t("暴击", "Crit")} {formatDecimal(value().critRate, 1)}% /{" "}
                  {formatDecimal(value().critDmg, 1)}%
                </span>
                <span>
                  {t("防御系数", "DEF factor")}{" "}
                  {formatDecimal(value().defenseMultiplier, 3)}
                </span>
                <span>
                  {t("抗性系数", "RES factor")}{" "}
                  {formatDecimal(value().resistanceMultiplier, 3)}
                </span>
                <Show when={value().reactionMultiplier > 1}>
                  <span>
                    {t("反应系数", "Reaction factor")}{" "}
                    {formatDecimal(value().reactionMultiplier, 3)}
                  </span>
                </Show>
              </div>

              <div class="roster-damage-panel">
                <For each={panelChips()}>
                  {chip => (
                    <div>
                      <span>{chip.label}</span>
                      <strong>{chip.value}</strong>
                    </div>
                  )}
                </For>
              </div>

              <Show when={value().pieces.length > 0}>
                <div class="roster-damage-pieces">
                  <h4>
                    {t(
                      "单件装备对期望伤害的贡献",
                      "Piece contribution to expected damage"
                    )}
                  </h4>
                  <p>
                    {t(
                      "按当前主副词条从面板扣除后估算：换下该件时期望伤害下降比例，不含套装触发条件。",
                      "Estimated drop in expected damage if the piece is removed (main and sub stats only; conditional set effects excluded)."
                    )}
                  </p>
                  <ul>
                    <For each={value().pieces}>
                      {piece => (
                        <li>
                          <span class="roster-damage-piece-name">
                            <em>
                              {piece.kind === "weapon"
                                ? t("武器", "Weapon")
                                : piece.slot ?? t("装备", "Gear")}
                            </em>
                            {piece.label}
                          </span>
                          <span
                            class="roster-damage-piece-loss"
                            data-zero={piece.lossPercent < 0.05}
                          >
                            {piece.lossPercent < 0.05
                              ? "—"
                              : `-${formatDecimal(piece.lossPercent, 1)}%`}
                          </span>
                        </li>
                      )}
                    </For>
                  </ul>
                </div>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </section>
  );
}
