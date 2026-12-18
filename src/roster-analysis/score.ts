import type {
  RosterArtifact,
  RosterArtifactSlotKey,
  RosterBuildEvaluation,
  RosterBuildRole,
  RosterCharacter,
  RosterGame,
  RosterGrade,
  RosterMainStatTarget,
  RosterSetBonus,
  RosterStat,
  RosterStatKey,
  RosterSuggestion,
} from "./types";

export type ScoreInput = {
  level: number;
  maxLevel: number;
  constellation: number;
  constellationMax: number;
  weapon?: { level: number; maxLevel: number; refinement: number };
  skills: number[];
  itemLevels: number[];
  itemMax: number;
  gearScore?: number;
};

export type RosterBuildProfile = {
  role: RosterBuildRole;
  weights: Partial<Record<RosterStatKey, number>>;
  setKeywords: string[];
};

export function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function gradeFor(score: number): RosterGrade {
  if (score >= 90) return "graduate";
  if (score >= 75) return "near";
  if (score >= 55) return "forming";
  return "starter";
}

export function calculateScore(input: ScoreInput) {
  const levelPart =
    input.maxLevel > 0 ? clamp(input.level / input.maxLevel, 0, 1) * 22 : 0;
  const constellationPart =
    input.constellationMax > 0
      ? clamp(input.constellation / input.constellationMax, 0, 1) * 8
      : 0;
  let weaponPart = 0;
  if (input.weapon) {
    const level = clamp(
      input.weapon.level / Math.max(1, input.weapon.maxLevel),
      0,
      1
    );
    const refinement = clamp((input.weapon.refinement - 1) / 4, 0, 1);
    weaponPart = level * 9 + refinement * 4;
  }
  const skillAvg = input.skills.length
    ? input.skills.reduce((sum, value) => sum + value, 0) / input.skills.length
    : 0;
  const skillPart = clamp(skillAvg / 10, 0, 1) * 14;
  const itemPart =
    input.itemLevels.length && input.itemMax > 0
      ? clamp(
          input.itemLevels.reduce(
            (sum, value) => sum + value / Math.max(1, input.itemMax),
            0
          ) / input.itemLevels.length,
          0,
          1
        ) * 8
      : 0;
  const gearPart = clamp(input.gearScore ?? 0, 0, 100) * 0.35;
  return Math.round(
    clamp(
      levelPart +
        constellationPart +
        weaponPart +
        skillPart +
        itemPart +
        gearPart,
      0,
      100
    )
  );
}

export function inferStatKey(label: string, percent = false): RosterStatKey {
  const text = label.trim().toLowerCase();
  const has = (...values: string[]) =>
    values.some(value => text.includes(value));
  if (has("暴击率", "crit rate", "critrate")) return "critRate";
  if (has("暴击伤害", "暴伤", "crit dmg", "crit dmg%", "critdmg"))
    return "critDmg";
  if (has("速度", "speed")) return "speed";
  if (has("元素充能", "充能效率", "能量恢复", "energy recharge"))
    return "energyRecharge";
  if (has("元素精通", "elemental mastery")) return "elementalMastery";
  if (has("异常精通", "anomaly proficiency")) return "anomalyProficiency";
  if (has("异常掌控", "anomaly mastery")) return "anomalyMastery";
  if (has("治疗加成", "healing bonus", "healing")) return "healingBonus";
  if (has("击破特攻", "break effect")) return "breakEffect";
  if (has("效果命中", "effect hit")) return "effectHit";
  if (has("效果抵抗", "effect res")) return "effectRes";
  if (has("冲击力", "impact")) return "impact";
  if (has("穿透率", "pen ratio", "penetration")) return "penRatio";
  if (has("伤害", "dmg", "damage")) return "dmgBonus";
  if (has("攻击力", "attack", "atk")) return percent ? "atkPercent" : "atk";
  if (has("生命值", "生命", "hp")) return percent ? "hpPercent" : "hp";
  if (has("防御力", "防御", "def")) return percent ? "defPercent" : "def";
  return "other";
}

function statKey(stat: RosterStat) {
  return stat.key ?? inferStatKey(stat.label, stat.percent);
}

const roleWeights: Record<
  RosterBuildRole,
  Partial<Record<RosterStatKey, number>>
> = {
  dps: {
    critRate: 2,
    critDmg: 1.8,
    atkPercent: 1,
    atk: 0.35,
    hpPercent: 0.25,
    hp: 0.08,
    defPercent: 0.12,
    def: 0.04,
    speed: 1.05,
    energyRecharge: 0.55,
    elementalMastery: 0.35,
    healingBonus: 0.05,
    dmgBonus: 1.05,
    breakEffect: 0.35,
    effectHit: 0.1,
    effectRes: 0.1,
    anomalyProficiency: 0.2,
    anomalyMastery: 0.15,
    impact: 0.15,
    penRatio: 0.65,
  },
  hpDps: {
    critRate: 1.9,
    critDmg: 1.7,
    hpPercent: 1.35,
    hp: 0.45,
    atkPercent: 0.25,
    atk: 0.08,
    defPercent: 0.12,
    speed: 0.8,
    energyRecharge: 0.5,
    elementalMastery: 0.35,
    dmgBonus: 0.95,
    breakEffect: 0.3,
    effectHit: 0.1,
    effectRes: 0.1,
    anomalyProficiency: 0.2,
    anomalyMastery: 0.15,
    impact: 0.15,
    penRatio: 0.65,
  },
  defDps: {
    critRate: 1.85,
    critDmg: 1.65,
    defPercent: 1.35,
    def: 0.45,
    atkPercent: 0.3,
    atk: 0.1,
    hpPercent: 0.2,
    speed: 0.6,
    energyRecharge: 0.5,
    elementalMastery: 0.3,
    dmgBonus: 0.9,
    breakEffect: 0.3,
    effectHit: 0.1,
    effectRes: 0.1,
    anomalyProficiency: 0.2,
    anomalyMastery: 0.15,
    impact: 0.15,
    penRatio: 0.6,
  },
  elementalMastery: {
    elementalMastery: 2,
    energyRecharge: 1.1,
    critRate: 0.7,
    critDmg: 0.6,
    atkPercent: 0.6,
    atk: 0.2,
    hpPercent: 0.4,
    defPercent: 0.25,
    speed: 0.6,
    dmgBonus: 0.7,
    effectHit: 0.3,
    breakEffect: 0.35,
    anomalyProficiency: 0.4,
    anomalyMastery: 0.3,
    impact: 0.2,
    penRatio: 0.35,
  },
  support: {
    speed: 1.65,
    energyRecharge: 1.6,
    atkPercent: 0.9,
    atk: 0.25,
    hpPercent: 0.8,
    hp: 0.25,
    defPercent: 0.6,
    effectHit: 0.95,
    elementalMastery: 0.75,
    critRate: 0.45,
    critDmg: 0.4,
    dmgBonus: 0.45,
    breakEffect: 0.45,
    effectRes: 0.3,
    healingBonus: 0.35,
    anomalyProficiency: 0.5,
    anomalyMastery: 0.55,
    impact: 0.6,
    penRatio: 0.25,
  },
  healer: {
    hpPercent: 1.25,
    hp: 0.4,
    atkPercent: 0.95,
    atk: 0.3,
    healingBonus: 1.25,
    speed: 1,
    energyRecharge: 1.15,
    defPercent: 0.5,
    critRate: 0.3,
    critDmg: 0.25,
    elementalMastery: 0.45,
    dmgBonus: 0.2,
    effectRes: 0.25,
    impact: 0.25,
    anomalyMastery: 0.25,
  },
  tank: {
    hpPercent: 1.3,
    hp: 0.4,
    defPercent: 1.25,
    def: 0.4,
    speed: 0.95,
    energyRecharge: 1,
    effectRes: 0.75,
    effectHit: 0.65,
    impact: 0.6,
    critRate: 0.25,
    critDmg: 0.2,
    atkPercent: 0.3,
    elementalMastery: 0.3,
    dmgBonus: 0.25,
    healingBonus: 0.35,
    anomalyMastery: 0.25,
  },
  anomaly: {
    anomalyProficiency: 2,
    anomalyMastery: 1.85,
    atkPercent: 1.15,
    atk: 0.3,
    penRatio: 1,
    hpPercent: 0.35,
    speed: 0.55,
    critRate: 0.5,
    critDmg: 0.4,
    dmgBonus: 0.8,
    energyRecharge: 0.4,
    impact: 0.45,
    effectHit: 0.25,
    elementalMastery: 0.3,
    breakEffect: 0.25,
  },
  break: {
    impact: 2,
    breakEffect: 1.9,
    atkPercent: 0.8,
    atk: 0.25,
    speed: 1,
    energyRecharge: 0.55,
    critRate: 0.35,
    critDmg: 0.3,
    dmgBonus: 0.45,
    hpPercent: 0.35,
    defPercent: 0.35,
    anomalyProficiency: 0.4,
    anomalyMastery: 0.35,
    penRatio: 0.3,
  },
  rupture: {
    hpPercent: 1.45,
    hp: 0.45,
    atkPercent: 1.3,
    atk: 0.4,
    critRate: 0.95,
    critDmg: 0.85,
    penRatio: 1.05,
    dmgBonus: 0.7,
    speed: 0.35,
    energyRecharge: 0.35,
    anomalyProficiency: 0.35,
    anomalyMastery: 0.3,
    impact: 0.3,
    effectHit: 0.2,
    breakEffect: 0.3,
  },
};

const roleSetKeywords: Record<RosterBuildRole, string[]> = {
  dps: ["暴击", "暴伤", "暴击伤害", "攻击", "伤害", "元素", "属性", "增伤"],
  hpDps: ["生命", "暴击", "暴伤", "伤害", "元素", "攻击"],
  defDps: ["防御", "暴击", "暴伤", "伤害", "元素", "攻击"],
  elementalMastery: ["精通", "元素", "反应", "充能", "攻击"],
  support: ["速度", "能量", "充能", "攻击", "生命", "效果", "全队", "队友"],
  healer: ["治疗", "生命", "攻击", "充能", "速度", "受治疗"],
  tank: ["生命", "防御", "护盾", "抵抗", "受击", "全队", "减伤"],
  anomaly: ["异常", "精通", "掌控", "属性", "攻击", "伤害"],
  break: ["击破", "冲击", "攻击", "速度", "失衡"],
  rupture: ["生命", "攻击", "暴击", "伤害", "穿透", "贯穿"],
};

const hk4eRoleOverrides: Record<string, RosterBuildRole> = {
  "10000046": "hpDps",
  "10000060": "hpDps",
  "10000087": "hpDps",
  "10000089": "hpDps",
  "10000079": "hpDps",
  "10000002": "dps",
  "10000037": "dps",
  "10000049": "dps",
  "10000058": "dps",
  "10000066": "dps",
  "10000069": "elementalMastery",
  "10000071": "dps",
  "10000075": "dps",
  "10000078": "elementalMastery",
  "10000091": "dps",
  "10000094": "defDps",
  "10000098": "dps",
  "10000099": "dps",
  "10000101": "dps",
  "10000102": "hpDps",
  "10000106": "dps",
  "10000112": "defDps",
  "10000114": "dps",
  "10000119": "elementalMastery",
  "10000120": "dps",
  "10000122": "elementalMastery",
  "10000123": "dps",
  "10000125": "elementalMastery",
  "10000128": "dps",
  "10000150": "dps",
  "10000057": "defDps",
  "10000034": "defDps",
  "10000038": "defDps",
  "10000055": "tank",
  "10000064": "tank",
  "10000030": "tank",
  "10000054": "healer",
  "10000035": "healer",
  "10000082": "healer",
  "10000095": "healer",
  "10000014": "healer",
  "10000003": "healer",
  "10000032": "healer",
  "10000039": "healer",
  "10000077": "healer",
  "10000088": "healer",
  "10000073": "elementalMastery",
  "10000047": "elementalMastery",
  "10000043": "elementalMastery",
  "10000065": "elementalMastery",
  "10000052": "support",
  "10000023": "support",
  "10000025": "support",
  "10000022": "support",
  "10000041": "support",
  "10000050": "tank",
  "10000074": "tank",
  "10000061": "tank",
  "10000070": "support",
  "10000103": "support",
  "10000107": "support",
  "10000104": "dps",
  "10000110": "support",
  "10000115": "support",
  "10000124": "support",
};

export function buildProfile(
  game: RosterGame,
  character: {
    id?: string;
    specialty?: string;
    element?: string;
  }
): RosterBuildProfile {
  let role: RosterBuildRole = "dps";
  if (game === "hk4e") {
    role = hk4eRoleOverrides[character.id ?? ""] ?? "dps";
  } else if (game === "hkrpg") {
    const path = character.specialty ?? "";
    if (/同谐|虚无|记忆/.test(path)) role = "support";
    else if (/存护/.test(path)) role = "tank";
    else if (/丰饶/.test(path)) role = "healer";
    else if (/智识|巡猎|毁灭|欢愉/.test(path)) role = "dps";
  } else {
    const specialty = character.specialty ?? "";
    if (/强攻/.test(specialty)) role = "dps";
    else if (/异常/.test(specialty)) role = "anomaly";
    else if (/击破/.test(specialty)) role = "break";
    else if (/支援|Armorer/.test(specialty)) role = "support";
    else if (/防护/.test(specialty)) role = "tank";
    else if (/命破/.test(specialty)) role = "rupture";
  }
  return {
    role,
    weights: roleWeights[role],
    setKeywords: roleSetKeywords[role],
  };
}

const averageRollUnit: Record<RosterStatKey, number> = {
  critRate: 3.3,
  critDmg: 6.6,
  atkPercent: 4.95,
  atk: 16.5,
  hpPercent: 4.95,
  hp: 254,
  defPercent: 6.2,
  def: 19.7,
  speed: 2.3,
  energyRecharge: 5.5,
  elementalMastery: 19.8,
  healingBonus: 4.5,
  dmgBonus: 5.5,
  breakEffect: 6.5,
  effectHit: 4.3,
  effectRes: 4.3,
  anomalyProficiency: 9,
  anomalyMastery: 6,
  impact: 6,
  penRatio: 3,
  other: 10,
};

function numericStatValue(stat: RosterStat) {
  if (stat.rawValue !== undefined && Number.isFinite(stat.rawValue))
    return Math.abs(stat.rawValue);
  const parsed = Number(stat.value.replace(/[%％,，\s]/g, ""));
  return Number.isFinite(parsed) ? Math.abs(parsed) : 0;
}

function estimateRolls(stat: RosterStat) {
  if (stat.rolls !== undefined && Number.isFinite(stat.rolls))
    return clamp(stat.rolls, 0, 10);
  const value = numericStatValue(stat);
  if (value <= 0) return 0;
  const key = stat.key ?? inferStatKey(stat.label, stat.percent);
  return clamp(value / averageRollUnit[key], 0.2, 8);
}

function weightFor(profile: RosterBuildProfile, key: RosterStatKey) {
  return profile.weights[key] ?? 0.05;
}

export function statWeightFor(profile: RosterBuildProfile, stat: RosterStat) {
  return weightFor(profile, statKey(stat));
}

function elementMatchesLabel(label: string, element?: string) {
  if (!element) return true;
  const known =
    /(火|水|冰|雷|风|岩|草|物理|量子|虚数|电|以太|霜|流明|Auric|ZhenZhen|Genesis|FireFrost|Lumen)/i;
  if (!known.test(label)) return true;
  const normalized = element.toLowerCase();
  if (normalized.includes("physical") && /物理/.test(label)) return true;
  const elementChars = [...element].filter(char =>
    /[\u4e00-\u9fff]/.test(char)
  );
  if (elementChars.some(char => label.includes(char))) return true;
  const aliases: Record<string, string> = {
    fire: "火",
    water: "水",
    ice: "冰",
    thunder: "雷",
    electric: "电",
    wind: "风",
    rock: "岩",
    grass: "草",
    dendro: "草",
    physical: "物理",
    quantum: "量子",
    imaginary: "虚数",
    ether: "以太",
  };
  return Object.entries(aliases).some(
    ([english, chinese]) =>
      normalized.includes(english) &&
      (elementChars.includes(chinese) || label.includes(chinese))
  );
}

function mainPreferences(
  game: RosterGame,
  role: RosterBuildRole,
  artifact: RosterArtifact
): RosterStatKey[] {
  const slot = artifact.slotKey;
  const scaled: RosterStatKey =
    role === "hpDps"
      ? "hpPercent"
      : role === "defDps"
      ? "defPercent"
      : role === "rupture"
      ? "hpPercent"
      : "atkPercent";
  if (game === "hk4e") {
    if (slot === "sands") {
      if (role === "hpDps")
        return ["hpPercent", "elementalMastery", "atkPercent"];
      if (role === "defDps")
        return ["defPercent", "elementalMastery", "atkPercent"];
      if (role === "elementalMastery")
        return ["elementalMastery", "energyRecharge", "atkPercent"];
      if (role === "support")
        return [
          "energyRecharge",
          "atkPercent",
          "hpPercent",
          "elementalMastery",
        ];
      if (role === "healer")
        return ["hpPercent", "atkPercent", "energyRecharge"];
      if (role === "tank") return ["hpPercent", "defPercent", "energyRecharge"];
      return ["atkPercent", "elementalMastery", "energyRecharge"];
    }
    if (slot === "goblet") {
      if (role === "elementalMastery")
        return ["elementalMastery", "dmgBonus", "energyRecharge"];
      if (role === "support")
        return ["dmgBonus", "elementalMastery", "atkPercent", "hpPercent"];
      if (role === "healer") return ["hpPercent", "atkPercent", "dmgBonus"];
      if (role === "tank") return ["hpPercent", "defPercent", "dmgBonus"];
      return ["dmgBonus", scaled, "elementalMastery"];
    }
    if (slot === "circlet") {
      if (role === "elementalMastery")
        return ["elementalMastery", "critRate", "critDmg"];
      if (role === "support")
        return [
          "critRate",
          "critDmg",
          "hpPercent",
          "atkPercent",
          "healingBonus",
        ];
      if (role === "healer")
        return ["healingBonus", "hpPercent", "atkPercent", "critRate"];
      if (role === "tank")
        return ["hpPercent", "defPercent", "critRate", "critDmg"];
      return ["critRate", "critDmg", scaled, "atkPercent"];
    }
    return [];
  }
  if (game === "hkrpg") {
    if (slot === "body") {
      if (role === "support")
        return ["hpPercent", "atkPercent", "effectHit", "critRate"];
      if (role === "healer") return ["healingBonus", "hpPercent", "atkPercent"];
      if (role === "tank") return ["hpPercent", "defPercent", "effectHit"];
      return ["critRate", "critDmg", scaled, "atkPercent"];
    }
    if (slot === "feet") {
      if (role === "support") return ["speed", "energyRecharge", "hpPercent"];
      if (role === "healer") return ["speed", "hpPercent", "atkPercent"];
      if (role === "tank") return ["speed", "defPercent", "hpPercent"];
      return ["speed", scaled, "atkPercent"];
    }
    if (slot === "sphere") {
      if (role === "support")
        return ["hpPercent", "atkPercent", "energyRecharge", "dmgBonus"];
      if (role === "healer") return ["hpPercent", "atkPercent"];
      if (role === "tank") return ["hpPercent", "defPercent"];
      return ["dmgBonus", scaled, "atkPercent"];
    }
    if (slot === "rope") {
      if (role === "hpDps")
        return ["hpPercent", "energyRecharge", "atkPercent"];
      if (role === "defDps")
        return ["defPercent", "energyRecharge", "atkPercent"];
      if (role === "support")
        return ["energyRecharge", "hpPercent", "atkPercent"];
      if (role === "healer")
        return ["energyRecharge", "hpPercent", "atkPercent"];
      if (role === "tank") return ["energyRecharge", "defPercent", "hpPercent"];
      return ["atkPercent", "energyRecharge", "hpPercent"];
    }
    return [];
  }
  if (slot === "disc") {
    const number = artifact.slotNumber ?? 0;
    if (number === 4) {
      if (role === "anomaly")
        return ["anomalyMastery", "anomalyProficiency", "atkPercent"];
      if (role === "support") return ["critRate", "critDmg", "atkPercent"];
      if (role === "tank")
        return ["critRate", "critDmg", "hpPercent", "defPercent"];
      if (role === "healer")
        return ["critRate", "critDmg", "hpPercent", "atkPercent"];
      return ["critRate", "critDmg", "atkPercent", scaled];
    }
    if (number === 5) {
      if (role === "anomaly")
        return ["dmgBonus", "penRatio", "anomalyProficiency", "atkPercent"];
      if (role === "support")
        return ["dmgBonus", "atkPercent", "energyRecharge", "anomalyMastery"];
      if (role === "tank" || role === "healer")
        return ["dmgBonus", "hpPercent", "defPercent", "atkPercent"];
      return ["dmgBonus", "penRatio", "atkPercent", scaled];
    }
    if (number === 6) {
      if (role === "anomaly")
        return [
          "anomalyMastery",
          "anomalyProficiency",
          "atkPercent",
          "energyRecharge",
        ];
      if (role === "break") return ["impact", "energyRecharge", "atkPercent"];
      if (role === "support")
        return ["energyRecharge", "atkPercent", "impact", "anomalyMastery"];
      if (role === "tank")
        return ["impact", "energyRecharge", "hpPercent", "defPercent"];
      if (role === "healer")
        return ["energyRecharge", "hpPercent", "atkPercent"];
      return [scaled, "energyRecharge", "penRatio", "impact"];
    }
    return [];
  }
  return [];
}

function mainStatQuality(
  stat: RosterStat | undefined,
  preferences: RosterStatKey[],
  element?: string
) {
  if (!stat) return 0.5;
  if (!preferences.length) return 1;
  const key = statKey(stat);
  if (key === "dmgBonus") {
    const index = preferences.indexOf("dmgBonus");
    if (index < 0) return 0.35;
    if (/伤害加成|伤害提高|属性伤害|元素伤害|物理伤害|dmg/i.test(stat.label)) {
      if (!elementMatchesLabel(stat.label, element)) return 0.25;
      return index === 0 ? 1 : 0.85;
    }
    return 0.35;
  }
  const index = preferences.indexOf(key);
  if (index === 0) return 1;
  if (index > 0) return Math.max(0.8 - index * 0.08, 0.55);
  return 0.35;
}

function slotMaxEffective(game: RosterGame) {
  if (game === "hkrpg") return 5.5;
  if (game === "nap") return 4.5;
  return 5;
}

function scoreArtifact(
  artifact: RosterArtifact,
  game: RosterGame,
  profile: RosterBuildProfile,
  element?: string
): RosterArtifact {
  const preferences = mainPreferences(game, profile.role, artifact);
  const mainQuality = mainStatQuality(artifact.mainStat, preferences, element);
  const mainScore = Math.round(clamp(mainQuality * 100, 0, 100));
  let effectiveRolls = 0;
  for (const stat of artifact.subStats ?? []) {
    const key = statKey(stat);
    const rolls = estimateRolls(stat);
    const weight = weightFor(profile, key);
    effectiveRolls += rolls * (clamp(weight, 0, 2) / 2);
  }
  const substatScore = Math.round(
    clamp(
      (effectiveRolls / Math.max(0.1, slotMaxEffective(game))) * 100,
      0,
      100
    )
  );
  const levelPart =
    artifact.maxLevel > 0
      ? clamp(artifact.level / artifact.maxLevel, 0, 1) * 25
      : 0;
  const rarityPart = clamp((artifact.rarity ?? 4) / 5, 0, 1) * 10;
  const mainPart = mainQuality * 25;
  const subPart = (substatScore / 100) * 40;
  const score = Math.round(
    clamp(levelPart + rarityPart + mainPart + subPart, 0, 100)
  );
  return {
    ...artifact,
    score,
    mainStatScore: mainScore,
    substatScore,
    effectiveRolls: Math.round(effectiveRolls * 10) / 10,
  };
}

export function calculateArtifactScore(
  artifact: RosterArtifact,
  context: {
    game?: RosterGame;
    profile?: RosterBuildProfile;
    element?: string;
  } = {}
) {
  const game =
    context.game ??
    (artifact.slotKey === "disc"
      ? "nap"
      : artifact.slotKey === "head" ||
        artifact.slotKey === "hands" ||
        artifact.slotKey === "body" ||
        artifact.slotKey === "feet" ||
        artifact.slotKey === "sphere" ||
        artifact.slotKey === "rope"
      ? "hkrpg"
      : "hk4e");
  const profile = context.profile ?? buildProfile(game, {});
  return scoreArtifact(artifact, game, profile, context.element).score ?? 0;
}

function scoreSets(
  game: RosterGame,
  character: Omit<RosterCharacter, "score" | "grade" | "build">,
  profile: RosterBuildProfile
) {
  const artifacts = character.artifacts ?? [];
  if (!artifacts.length) return 35;
  const counts = new Map<string, number>();
  for (const artifact of artifacts) {
    const name = artifact.setName?.trim();
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const values = [...counts.values()].sort((a, b) => b - a);
  const max = values[0] ?? 0;
  const second = values[1] ?? 0;
  const third = values[2] ?? 0;
  let base = 35;
  if (game === "hk4e") {
    if (max >= 5) base = 100;
    else if (max >= 4) base = 95;
    else if (max === 2 && second === 2) base = 88;
    else if (max === 3) base = 72;
    else if (max === 2) base = 68;
    else base = 40;
  } else if (max >= 4 && second >= 2) base = 100;
  else if (max >= 4) base = 92;
  else if (max === 2 && second === 2 && third >= 2) base = 90;
  else if (max === 2 && second === 2) base = 85;
  else if (max === 3) base = 76;
  else if (max === 2) base = 68;
  else base = 38;
  const descriptions = (character.setBonuses ?? [])
    .map(bonus => bonus.activeDescription ?? "")
    .join(" ");
  if (
    descriptions &&
    profile.setKeywords.some(keyword => descriptions.includes(keyword))
  ) {
    base = Math.min(100, base + 5);
  }
  return base;
}

function validSubstatKeys(game: RosterGame): Set<RosterStatKey> {
  if (game === "hk4e") {
    return new Set([
      "critRate",
      "critDmg",
      "atkPercent",
      "atk",
      "hpPercent",
      "hp",
      "defPercent",
      "def",
      "energyRecharge",
      "elementalMastery",
    ]);
  }
  if (game === "hkrpg") {
    return new Set([
      "critRate",
      "critDmg",
      "atkPercent",
      "atk",
      "hpPercent",
      "hp",
      "defPercent",
      "def",
      "speed",
      "breakEffect",
      "effectHit",
      "effectRes",
    ]);
  }
  return new Set([
    "critRate",
    "critDmg",
    "atkPercent",
    "atk",
    "hpPercent",
    "hp",
    "defPercent",
    "def",
    "anomalyProficiency",
    "anomalyMastery",
    "impact",
    "penRatio",
  ]);
}

function targetSubstats(
  game: RosterGame,
  profile: RosterBuildProfile
): RosterStatKey[] {
  const allowed = validSubstatKeys(game);
  return (Object.entries(profile.weights) as [RosterStatKey, number][])
    .filter(([key, weight]) => allowed.has(key) && weight >= 0.5)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([key]) => key);
}

function buildTargetMainStats(
  artifacts: RosterArtifact[],
  game: RosterGame,
  profile: RosterBuildProfile
): RosterMainStatTarget[] {
  const targets: RosterMainStatTarget[] = [];
  const seen = new Set<string>();
  for (const artifact of artifacts) {
    const preferences = mainPreferences(game, profile.role, artifact);
    if (!artifact.slotKey || !preferences.length) continue;
    const key = `${artifact.slotKey}:${artifact.slotNumber ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({
      slotKey: artifact.slotKey,
      ...(artifact.slotNumber !== undefined
        ? { slotNumber: artifact.slotNumber }
        : {}),
      stats: preferences.slice(0, 2),
    });
  }
  return targets;
}

function artifactDisplayName(artifact: RosterArtifact) {
  const name = artifact.name?.trim() || artifact.setName?.trim();
  return name || undefined;
}

function buildSuggestions(
  character: Omit<RosterCharacter, "score" | "grade" | "build">,
  artifacts: RosterArtifact[],
  build: Omit<
    RosterBuildEvaluation,
    "targetStats" | "targetMainStats" | "suggestions"
  >,
  game: RosterGame,
  profile: RosterBuildProfile
) {
  const ranked: Array<{ suggestion: RosterSuggestion; priority: number }> = [];
  const push = (suggestion: RosterSuggestion, priority: number) => {
    ranked.push({ suggestion, priority });
  };
  const levelGap = Math.max(0, character.maxLevel - character.level);
  if (levelGap > 0) {
    push(
      {
        code: "level",
        severity: levelGap >= 20 ? "high" : "medium",
        amount: levelGap,
      },
      96 + Math.min(levelGap, 20)
    );
  }
  const weapon = character.weapon;
  if (weapon) {
    const gap = Math.max(0, weapon.maxLevel - weapon.level);
    if (gap > 0) {
      push(
        {
          code: "weapon-level",
          severity: gap >= 20 ? "high" : "medium",
          amount: gap,
        },
        102 + Math.min(gap, 20)
      );
    }
    if (weapon.refinement >= 2 && weapon.refinement < 5) {
      push(
        {
          code: "weapon-refine",
          severity: "low",
          amount: 5 - weapon.refinement,
        },
        40
      );
    }
  }
  const lowSkill = character.skills
    .filter(level => level > 0 && level < 10)
    .sort((a, b) => a - b)[0];
  if (lowSkill !== undefined) {
    const lowSkillIndex = character.skills.findIndex(
      level => level === lowSkill
    );
    const skillName =
      lowSkillIndex >= 0
        ? character.skillDetails?.[lowSkillIndex]?.name?.trim()
        : undefined;
    const high = lowSkill <= 6;
    push(
      {
        code: "skill-level",
        severity: high ? "high" : "medium",
        amount: 10 - lowSkill,
        ...(skillName ? { skillName } : {}),
      },
      high ? 94 : 84
    );
  }
  if (artifacts.length) {
    const targetStats = targetSubstats(game, profile);
    const levelGapTotal = artifacts.reduce(
      (sum, artifact) => sum + Math.max(0, artifact.maxLevel - artifact.level),
      0
    );
    if (levelGapTotal > 0) {
      push(
        {
          code: "artifact-level",
          severity: "medium",
          amount: levelGapTotal,
        },
        78 + Math.min(10, Math.floor(levelGapTotal / 4))
      );
    }
    const weakMain = artifacts
      .filter(artifact => (artifact.mainStatScore ?? 100) < 65)
      .sort((a, b) => (a.mainStatScore ?? 0) - (b.mainStatScore ?? 0));
    const weakMainSet = new Set(weakMain);
    for (const artifact of weakMain) {
      const score = Math.round(artifact.mainStatScore ?? 0);
      const mainStats = mainPreferences(game, profile.role, artifact).slice(
        0,
        2
      );
      const name = artifactDisplayName(artifact);
      const high = score < 40;
      push(
        {
          code: "main-stat",
          severity: high ? "high" : "medium",
          target: artifact.slotKey ?? artifact.slot ?? "装备",
          ...(name ? { artifactName: name } : {}),
          currentScore: score,
          ...(mainStats.length ? { mainStats } : {}),
        },
        80 + Math.min(6, Math.floor((65 - score) / 5)) + (high ? 4 : 0)
      );
    }
    const weakSubstats = artifacts
      .filter(
        artifact =>
          !weakMainSet.has(artifact) &&
          (artifact.subStats?.length ?? 0) > 0 &&
          (artifact.substatScore ?? 100) < 38
      )
      .sort((a, b) => (a.substatScore ?? 0) - (b.substatScore ?? 0))
      .slice(0, 2);
    for (const artifact of weakSubstats) {
      const score = Math.round(artifact.substatScore ?? 0);
      const name = artifactDisplayName(artifact);
      push(
        {
          code: "artifact-replace",
          severity: score < 22 ? "high" : "medium",
          target: artifact.slotKey ?? artifact.slot ?? "装备",
          ...(name ? { artifactName: name } : {}),
          currentScore: score,
          ...(targetStats.length ? { stats: targetStats } : {}),
        },
        68 + (score < 22 ? 4 : 0) + Math.min(4, Math.floor((38 - score) / 8))
      );
    }
    if (build.substatScore < 45) {
      push(
        {
          code: "substat",
          severity: build.substatScore < 30 ? "high" : "medium",
          currentScore: build.substatScore,
          ...(targetStats.length ? { stats: targetStats } : {}),
        },
        50 + (build.substatScore < 30 ? 4 : 0)
      );
    }
    if (build.setScore < 60) {
      push(
        {
          code: "set",
          severity: build.setScore < 45 ? "medium" : "low",
          currentScore: build.setScore,
        },
        58 + (build.setScore < 45 ? 4 : 0)
      );
    }
  }
  const severityOrder = { high: 2, medium: 1, low: 0 };
  return ranked
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        severityOrder[b.suggestion.severity] -
          severityOrder[a.suggestion.severity] ||
        (b.suggestion.amount ?? 0) - (a.suggestion.amount ?? 0)
    )
    .slice(0, 7)
    .map(entry => entry.suggestion);
}

export function finalizeRosterCharacter(
  game: RosterGame,
  character: Omit<RosterCharacter, "score" | "grade" | "build">
): RosterCharacter {
  const profile = buildProfile(game, character);
  const artifacts = (character.artifacts ?? []).map(artifact =>
    scoreArtifact(artifact, game, profile, character.element)
  );
  const pieceCount = artifacts.length;
  const average = (values: number[]) =>
    values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : 0;
  const pieceAverage = average(artifacts.map(artifact => artifact.score ?? 0));
  const mainStatScore = Math.round(
    average(artifacts.map(artifact => artifact.mainStatScore ?? 0))
  );
  const substatScore = Math.round(
    average(artifacts.map(artifact => artifact.substatScore ?? 0))
  );
  const effectiveRolls =
    Math.round(
      artifacts.reduce(
        (sum, artifact) => sum + (artifact.effectiveRolls ?? 0),
        0
      ) * 10
    ) / 10;
  const setScore = scoreSets(game, { ...character, artifacts }, profile);
  const gearScore = pieceCount
    ? Math.round(clamp(pieceAverage * 0.75 + setScore * 0.25, 0, 100))
    : 0;
  const targetStats = targetSubstats(game, profile);
  const targetMainStats = buildTargetMainStats(artifacts, game, profile);
  const baseBuild = {
    role: profile.role,
    gearScore,
    mainStatScore,
    substatScore,
    setScore,
    effectiveRolls,
    pieceCount,
    targetStats,
    targetMainStats,
  };
  const suggestions = buildSuggestions(
    { ...character, artifacts },
    artifacts,
    baseBuild,
    game,
    profile
  );
  const build: RosterBuildEvaluation = { ...baseBuild, suggestions };
  const score = calculateScore({
    level: character.level,
    maxLevel: character.maxLevel,
    constellation: character.constellation,
    constellationMax: character.constellationMax,
    weapon: character.weapon,
    skills: character.skills,
    itemLevels: character.itemLevels,
    itemMax: character.itemMax,
    gearScore,
  });
  return {
    ...character,
    artifacts,
    build,
    score,
    grade: gradeFor(score),
  };
}

export function setBonusList(
  bonuses: RosterSetBonus[] | undefined
): RosterSetBonus[] {
  return (bonuses ?? []).filter(bonus => bonus.count >= 2);
}

export type { RosterArtifactSlotKey };
