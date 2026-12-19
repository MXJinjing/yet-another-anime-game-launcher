import {
  hk4eCharacterStats,
  hk4eCharacterTalents,
  type Hk4ePromoteBonus,
  type Hk4eTalentKind,
  type Hk4eTalentScaling,
} from "./damage-data";
import { clamp, inferStatKey } from "./score";
import type {
  RosterArtifact,
  RosterCharacter,
  RosterPanel,
  RosterStat,
  RosterWeapon,
} from "./types";

export type RosterDamageType = "element" | "physical";
export type Hk4eReaction = "none" | "amplify1_5" | "amplify2";

export type Hk4eDamageOptions = {
  scaling: Hk4eTalentScaling;
  multiplier: number;
  damageType?: RosterDamageType;
  enemyLevel?: number;
  enemyResistance?: number;
  defenseReduction?: number;
  extraDmgBonus?: number;
  extraCritRate?: number;
  extraCritDmg?: number;
  reaction?: Hk4eReaction;
};

export type Hk4eDamagePiece = {
  id: string;
  kind: "weapon" | "artifact";
  label: string;
  slot?: string;
  expectedWithout: number;
  loss: number;
  lossPercent: number;
};

export type Hk4eDamageResult = {
  panel: RosterPanel;
  panelSource: "showcase" | "estimated";
  scaling: Hk4eTalentScaling;
  scalingValue: number;
  multiplier: number;
  baseDamage: number;
  dmgBonus: number;
  critRate: number;
  critDmg: number;
  reactionMultiplier: number;
  defenseMultiplier: number;
  resistanceMultiplier: number;
  expectedDamage: number;
  critDamage: number;
  nonCritDamage: number;
  pieces: Hk4eDamagePiece[];
};

export type Hk4eSkillOption = {
  key: string;
  skillId: string;
  kind: Hk4eTalentKind;
  talentName: string;
  label: string;
  scaling: Hk4eTalentScaling;
  multiplier: number;
  level: number;
};

type ResolvedPanel = {
  panel: RosterPanel;
  source: "showcase" | "estimated";
};

type BaseStats = {
  baseHp: number;
  baseAtk: number;
  baseDef: number;
  bonus: Hk4ePromoteBonus;
};

type PanelAccumulator = {
  baseHp: number;
  baseAtk: number;
  baseDef: number;
  hpFlat: number;
  hpPercent: number;
  atkFlat: number;
  atkPercent: number;
  defFlat: number;
  defPercent: number;
  critRate: number;
  critDmg: number;
  energyRecharge: number;
  elementalMastery: number;
  healingBonus: number;
  elementDmgBonus: number;
  physicalDmgBonus: number;
};

const elementNames = ["火", "水", "冰", "雷", "风", "岩", "草"];

function finite(value: number | undefined, fallback = 0) {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function inferAscension(level: number) {
  if (level > 80) return 6;
  if (level > 70) return 5;
  if (level > 60) return 4;
  if (level > 50) return 3;
  if (level > 40) return 2;
  if (level > 20) return 1;
  return 0;
}

function curveMultiplier(curve: "S4" | "S5", levelValue: number) {
  const level = clamp(levelValue, 1, 90) / 100;
  if (curve === "S4") return (9 * level + 1) / 1.09;
  return (9 * level * level + 172 * level + 19) / 20.7209;
}

function baseStatsFor(character: RosterCharacter): BaseStats | undefined {
  const stats = hk4eCharacterStats(character.id);
  if (!stats) return undefined;
  const level = clamp(Math.round(character.level), 1, 90);
  const phase = clamp(
    Math.trunc(character.ascension ?? inferAscension(level)),
    0,
    6
  );
  const promote = stats.promote[phase] ?? {};
  const curve = curveMultiplier(stats.curve, level);
  return {
    baseHp: stats.initHp * curve + (promote.baseHp ?? 0),
    baseAtk: stats.initAtk * curve + (promote.baseAtk ?? 0),
    baseDef: stats.initDef * curve + (promote.baseDef ?? 0),
    bonus: promote,
  };
}

function statValue(stat: RosterStat) {
  if (stat.rawValue !== undefined && Number.isFinite(stat.rawValue))
    return Math.abs(stat.rawValue);
  const parsed = Number(stat.value.replace(/[%％,，\s]/g, ""));
  return Number.isFinite(parsed) ? Math.abs(parsed) : 0;
}

function statKey(stat: RosterStat) {
  return stat.key ?? inferStatKey(stat.label, Boolean(stat.percent));
}

function isBaseAttackStat(stat: RosterStat) {
  return /基础攻击/.test(stat.label) || /base\s*atk/i.test(stat.label);
}

function isPhysicalDamageLabel(label: string) {
  return /物理/.test(label);
}

function elementMatchesLabel(label: string, element?: string) {
  if (isPhysicalDamageLabel(label)) return false;
  const mentioned = elementNames.find(name => label.includes(name));
  if (!mentioned) return true;
  return !element || element.includes(mentioned);
}

function addAccumStat(
  acc: PanelAccumulator,
  stat: RosterStat,
  element?: string
) {
  const value = statValue(stat);
  if (!value) return;
  switch (statKey(stat)) {
    case "hp":
      acc.hpFlat += value;
      break;
    case "hpPercent":
      acc.hpPercent += value;
      break;
    case "atk":
      acc.atkFlat += value;
      break;
    case "atkPercent":
      acc.atkPercent += value;
      break;
    case "def":
      acc.defFlat += value;
      break;
    case "defPercent":
      acc.defPercent += value;
      break;
    case "critRate":
      acc.critRate += value;
      break;
    case "critDmg":
      acc.critDmg += value;
      break;
    case "energyRecharge":
      acc.energyRecharge += value;
      break;
    case "elementalMastery":
      acc.elementalMastery += value;
      break;
    case "healingBonus":
      acc.healingBonus += value;
      break;
    case "dmgBonus":
      if (isPhysicalDamageLabel(stat.label)) acc.physicalDmgBonus += value;
      else if (elementMatchesLabel(stat.label, element))
        acc.elementDmgBonus += value;
      break;
  }
}

function applySimpleSetBonus(
  description: string | undefined,
  acc: PanelAccumulator,
  element?: string
) {
  if (!description) return;
  const text = description
    .trim()
    .replace(/[。.]+$/g, "")
    .trim();
  if (!text) return;
  if (
    /[，,；;]|后|时|每|受到|命中|触发|低于|高于|超过|持续|队伍|附近|角色|装备|造成|状态下|存在|释放|施放/.test(
      text
    )
  )
    return;
  const match = /^(.+?)(?:提高|提升|增加)(\d+(?:\.\d+)?)(%|点)?$/.exec(text);
  if (!match) return;
  const [, label, amountText, unit] = match;
  const amount = Number(amountText);
  if (!Number.isFinite(amount)) return;
  if (unit === "%") {
    switch (label) {
      case "攻击力":
        acc.atkPercent += amount;
        return;
      case "生命值":
      case "生命值上限":
        acc.hpPercent += amount;
        return;
      case "防御力":
        acc.defPercent += amount;
        return;
      case "暴击率":
        acc.critRate += amount;
        return;
      case "暴击伤害":
        acc.critDmg += amount;
        return;
      case "元素充能效率":
        acc.energyRecharge += amount;
        return;
      case "治疗加成":
        acc.healingBonus += amount;
        return;
      case "物理伤害加成":
        acc.physicalDmgBonus += amount;
        return;
    }
    const elemental = /^(火|水|冰|雷|风|岩|草)元素伤害加成$/.exec(label);
    if (
      elemental &&
      (!element || element.includes(elemental[1])) &&
      !isPhysicalDamageLabel(label)
    ) {
      acc.elementDmgBonus += amount;
    }
    return;
  }
  if (unit === "点" && label === "元素精通") {
    acc.elementalMastery += amount;
  }
}

export function buildHk4eEstimatedPanel(
  character: RosterCharacter
): RosterPanel | undefined {
  const base = baseStatsFor(character);
  if (!base) return undefined;
  const { bonus } = base;
  const acc: PanelAccumulator = {
    baseHp: base.baseHp,
    baseAtk: base.baseAtk,
    baseDef: base.baseDef,
    hpFlat: 0,
    hpPercent: bonus.hpPercent ?? 0,
    atkFlat: 0,
    atkPercent: bonus.atkPercent ?? 0,
    defFlat: 0,
    defPercent: bonus.defPercent ?? 0,
    critRate: 5 + (bonus.critRate ?? 0),
    critDmg: 50 + (bonus.critDmg ?? 0),
    energyRecharge: 100 + (bonus.energyRecharge ?? 0),
    elementalMastery: bonus.elementalMastery ?? 0,
    healingBonus: bonus.healingBonus ?? 0,
    elementDmgBonus: bonus.dmgBonus ?? 0,
    physicalDmgBonus: bonus.physicalBonus ?? 0,
  };

  if (character.weapon?.stats?.length) {
    let weaponBaseAtk = 0;
    const secondary: RosterStat[] = [];
    for (const stat of character.weapon.stats) {
      if (isBaseAttackStat(stat)) weaponBaseAtk += statValue(stat);
      else secondary.push(stat);
    }
    acc.baseAtk += weaponBaseAtk;
    for (const stat of secondary) addAccumStat(acc, stat, character.element);
  }

  for (const artifact of character.artifacts ?? []) {
    if (artifact.mainStat)
      addAccumStat(acc, artifact.mainStat, character.element);
    for (const stat of artifact.subStats ?? [])
      addAccumStat(acc, stat, character.element);
  }

  for (const bonus of character.setBonuses ?? []) {
    if (bonus.count >= 2)
      applySimpleSetBonus(bonus.twoPiece, acc, character.element);
    if (bonus.count >= 4)
      applySimpleSetBonus(bonus.fourPiece, acc, character.element);
  }

  const hp = acc.baseHp * (1 + acc.hpPercent / 100) + acc.hpFlat;
  const atk = acc.baseAtk * (1 + acc.atkPercent / 100) + acc.atkFlat;
  const def = acc.baseDef * (1 + acc.defPercent / 100) + acc.defFlat;
  return {
    hp: Math.max(0, hp),
    atk: Math.max(0, atk),
    def: Math.max(0, def),
    baseHp: acc.baseHp,
    baseAtk: acc.baseAtk,
    baseDef: acc.baseDef,
    critRate: acc.critRate,
    critDmg: acc.critDmg,
    energyRecharge: acc.energyRecharge,
    elementalMastery: acc.elementalMastery,
    elementDmgBonus: acc.elementDmgBonus,
    physicalDmgBonus: acc.physicalDmgBonus,
    healingBonus: acc.healingBonus,
  };
}

export function resolveHk4ePanel(
  character: RosterCharacter
): ResolvedPanel | undefined {
  if (character.panel) {
    const base = baseStatsFor(character);
    const panel: RosterPanel = { ...character.panel };
    if (panel.baseHp === undefined && base) panel.baseHp = base.baseHp;
    if (panel.baseAtk === undefined && base) panel.baseAtk = base.baseAtk;
    if (panel.baseDef === undefined && base) panel.baseDef = base.baseDef;
    return { panel, source: "showcase" };
  }
  const panel = buildHk4eEstimatedPanel(character);
  return panel ? { panel, source: "estimated" } : undefined;
}

function subtractPanelStat(
  panel: RosterPanel,
  stat: RosterStat,
  element?: string,
  baseAtkOverride?: number
) {
  const value = statValue(stat);
  if (!value) return;
  switch (statKey(stat)) {
    case "hp":
      panel.hp = Math.max(0, panel.hp - value);
      break;
    case "hpPercent":
      panel.hp = Math.max(0, panel.hp - (panel.baseHp ?? 0) * value * 0.01);
      break;
    case "atk":
      panel.atk = Math.max(0, panel.atk - value);
      break;
    case "atkPercent": {
      const base = baseAtkOverride ?? panel.baseAtk ?? 0;
      panel.atk = Math.max(0, panel.atk - base * value * 0.01);
      break;
    }
    case "def":
      panel.def = Math.max(0, panel.def - value);
      break;
    case "defPercent":
      panel.def = Math.max(0, panel.def - (panel.baseDef ?? 0) * value * 0.01);
      break;
    case "critRate":
      panel.critRate = Math.max(0, panel.critRate - value);
      break;
    case "critDmg":
      panel.critDmg = Math.max(0, panel.critDmg - value);
      break;
    case "energyRecharge":
      panel.energyRecharge = Math.max(0, panel.energyRecharge - value);
      break;
    case "elementalMastery":
      panel.elementalMastery = Math.max(0, panel.elementalMastery - value);
      break;
    case "healingBonus":
      panel.healingBonus = Math.max(0, (panel.healingBonus ?? 0) - value);
      break;
    case "dmgBonus":
      if (isPhysicalDamageLabel(stat.label))
        panel.physicalDmgBonus = Math.max(0, panel.physicalDmgBonus - value);
      else if (elementMatchesLabel(stat.label, element))
        panel.elementDmgBonus = Math.max(0, panel.elementDmgBonus - value);
      break;
  }
}

function panelWithoutArtifact(
  panel: RosterPanel,
  artifact: RosterArtifact,
  element?: string
) {
  const next: RosterPanel = { ...panel };
  if (artifact.mainStat) subtractPanelStat(next, artifact.mainStat, element);
  for (const stat of artifact.subStats ?? [])
    subtractPanelStat(next, stat, element);
  return next;
}

function panelWithoutWeapon(
  panel: RosterPanel,
  weapon: RosterWeapon,
  element?: string
) {
  const next: RosterPanel = { ...panel };
  const originalBaseAtk = panel.baseAtk ?? 0;
  let weaponBaseAtk = 0;
  const secondary: RosterStat[] = [];
  for (const stat of weapon.stats ?? []) {
    if (isBaseAttackStat(stat)) weaponBaseAtk += statValue(stat);
    else secondary.push(stat);
  }
  for (const stat of secondary)
    subtractPanelStat(next, stat, element, originalBaseAtk);
  if (weaponBaseAtk > 0) {
    next.atk = Math.max(0, next.atk - weaponBaseAtk);
    next.baseAtk = Math.max(0, originalBaseAtk - weaponBaseAtk);
  }
  return next;
}

function damageBonusBase(panel: RosterPanel, type: RosterDamageType) {
  return type === "physical" ? panel.physicalDmgBonus : panel.elementDmgBonus;
}

function reactionMultiplier(
  reaction: Hk4eReaction | undefined,
  elementalMastery: number
) {
  if (!reaction || reaction === "none") return 1;
  const base = reaction === "amplify2" ? 2 : 1.5;
  const mastery = Math.max(0, elementalMastery);
  return base * (1 + (2.78 * mastery) / (mastery + 1400));
}

function defenseMultiplier(
  characterLevel: number,
  enemyLevel: number,
  defenseReduction: number
) {
  const level = clamp(characterLevel, 1, 90);
  const enemy = clamp(enemyLevel, 1, 200);
  const reduction = clamp(defenseReduction, 0, 100) / 100;
  return (level + 100) / (level + 100 + (enemy + 100) * (1 - reduction));
}

function resistanceMultiplier(resistance: number) {
  const value = clamp(resistance, -100, 500) / 100;
  if (value < 0) return 1 - value / 2;
  if (value < 0.75) return 1 - value;
  return 1 / (4 * value + 1);
}

function calculatePanelDamage(
  panel: RosterPanel,
  characterLevel: number,
  options: Hk4eDamageOptions
) {
  const scalingValue = Math.max(0, finite(panel[options.scaling]));
  const multiplier = Math.max(0, finite(options.multiplier));
  const baseDamage = scalingValue * (multiplier / 100);
  const dmgBonus = Math.max(
    0,
    damageBonusBase(panel, options.damageType ?? "element") +
      finite(options.extraDmgBonus)
  );
  const critRate = clamp(
    finite(panel.critRate) + finite(options.extraCritRate),
    0,
    100
  );
  const critDmg = Math.max(
    0,
    finite(panel.critDmg) + finite(options.extraCritDmg)
  );
  const reaction = reactionMultiplier(
    options.reaction,
    finite(panel.elementalMastery)
  );
  const defense = defenseMultiplier(
    characterLevel,
    finite(options.enemyLevel, 90),
    finite(options.defenseReduction)
  );
  const resistance = resistanceMultiplier(finite(options.enemyResistance, 10));
  const damageMultiplier = Math.max(0, 1 + dmgBonus / 100);
  const critExpected = 1 + (critRate / 100) * (critDmg / 100);
  const common = damageMultiplier * reaction * defense * resistance;
  const expectedDamage = baseDamage * critExpected * common;
  const critDamage = baseDamage * (1 + critDmg / 100) * common;
  const nonCritDamage = baseDamage * common;
  return {
    scalingValue,
    multiplier,
    baseDamage,
    dmgBonus,
    critRate,
    critDmg,
    reactionMultiplier: reaction,
    defenseMultiplier: defense,
    resistanceMultiplier: resistance,
    expectedDamage: finite(expectedDamage),
    critDamage: finite(critDamage),
    nonCritDamage: finite(nonCritDamage),
  };
}

export function calculateHk4eDamage(
  character: RosterCharacter,
  options: Hk4eDamageOptions
): Hk4eDamageResult | undefined {
  const resolved = resolveHk4ePanel(character);
  if (!resolved) return undefined;
  const { panel, source } = resolved;
  const core = calculatePanelDamage(panel, character.level, options);

  const pieces: Hk4eDamagePiece[] = [];
  if (character.weapon?.stats?.length) {
    const without = panelWithoutWeapon(
      panel,
      character.weapon,
      character.element
    );
    const pieceResult = calculatePanelDamage(without, character.level, options);
    const loss = core.expectedDamage - pieceResult.expectedDamage;
    pieces.push({
      id: "weapon",
      kind: "weapon",
      label: character.weapon.name,
      expectedWithout: pieceResult.expectedDamage,
      loss,
      lossPercent:
        core.expectedDamage > 0 ? (loss / core.expectedDamage) * 100 : 0,
    });
  }
  for (const artifact of character.artifacts ?? []) {
    const without = panelWithoutArtifact(panel, artifact, character.element);
    const pieceResult = calculatePanelDamage(without, character.level, options);
    const loss = core.expectedDamage - pieceResult.expectedDamage;
    pieces.push({
      id: `artifact:${
        artifact.slotKey ??
        artifact.slotNumber ??
        artifact.slot ??
        artifact.name ??
        pieces.length
      }`,
      kind: "artifact",
      label: artifact.name || artifact.slot || "装备",
      ...(artifact.slot ? { slot: artifact.slot } : {}),
      expectedWithout: pieceResult.expectedDamage,
      loss,
      lossPercent:
        core.expectedDamage > 0 ? (loss / core.expectedDamage) * 100 : 0,
    });
  }
  pieces.sort((left, right) => right.loss - left.loss);

  return {
    panel,
    panelSource: source,
    scaling: options.scaling,
    ...core,
    pieces,
  };
}

export function hk4eSkillOptions(character: RosterCharacter) {
  const rows = hk4eCharacterTalents(character.id);
  const levelsBySkill = new Map<string, number>();
  for (const detail of character.skillDetails ?? []) {
    if (detail.skillId && detail.level > 0)
      levelsBySkill.set(detail.skillId, detail.level);
  }
  const skillIds = [...new Set(rows.map(row => row.skillId))];
  const options: Hk4eSkillOption[] = [];
  for (const row of rows) {
    let level = levelsBySkill.get(row.skillId);
    if (level === undefined) {
      const index = skillIds.indexOf(row.skillId);
      if (index >= 0 && index < character.skills.length)
        level = character.skills[index];
    }
    if (level === undefined) continue;
    const clampedLevel = clamp(Math.trunc(level), 1, 15);
    const multiplier =
      row.multipliers[clampedLevel - 1] ?? row.multipliers[0] ?? 0;
    if (!(multiplier > 0)) continue;
    options.push({
      key: `${row.skillId}:${row.label}:${row.scaling}:${options.length}`,
      skillId: row.skillId,
      kind: row.kind,
      talentName: row.talentName,
      label: row.label,
      scaling: row.scaling,
      multiplier,
      level: clampedLevel,
    });
  }
  return options;
}

export function chooseDefaultHk4eSkillOption(
  options: Hk4eSkillOption[],
  panel: RosterPanel
) {
  let best: Hk4eSkillOption | undefined;
  let bestBase = -1;
  for (const option of options) {
    const base = finite(panel[option.scaling]) * option.multiplier;
    if (base > bestBase) {
      best = option;
      bestBase = base;
    }
  }
  return best;
}
