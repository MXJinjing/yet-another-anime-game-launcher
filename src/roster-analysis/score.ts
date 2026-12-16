import type { RosterArtifact, RosterGrade, RosterStat } from "./types";

export function clamp(value: number, minimum: number, maximum: number) {
  if (!Number.isFinite(value)) return minimum;
  return Math.min(Math.max(value, minimum), maximum);
}

function average(values: number[]) {
  if (values.length === 0) return 0;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

export function gradeFor(score: number): RosterGrade {
  if (score >= 90) return "graduate";
  if (score >= 75) return "near";
  if (score >= 55) return "forming";
  return "starter";
}

export type ScoreInput = {
  level: number;
  levelMax: number;
  constellation: number;
  constellationMax: number;
  weapon?: {
    level: number;
    levelMax: number;
    refinement: number;
    refinementMax: number;
  };
  itemLevels: number[];
  itemMax: number;
  skillLevels: number[];
  skillMax: number;
};

/**
 * A simple local estimate that gives a comparable 0-100 value to showcase
 * characters. It intentionally does not try to model substats or team value.
 */
export function calculateScore(input: ScoreInput) {
  const levelPart =
    (clamp(input.level, 0, input.levelMax) / input.levelMax) * 30;
  const constellationPart =
    (clamp(input.constellation, 0, input.constellationMax) /
      input.constellationMax) *
    12;
  const weaponPart = input.weapon
    ? (clamp(input.weapon.level, 0, input.weapon.levelMax) /
        input.weapon.levelMax) *
        10 +
      (clamp(input.weapon.refinement, 1, input.weapon.refinementMax) /
        input.weapon.refinementMax) *
        5
    : 0;
  const itemPart =
    (average(input.itemLevels.map(level => clamp(level, 0, input.itemMax))) /
      input.itemMax) *
    25;
  const skillPart =
    (average(input.skillLevels.map(level => clamp(level, 0, input.skillMax))) /
      input.skillMax) *
    18;
  return Math.round(
    levelPart + constellationPart + weaponPart + itemPart + skillPart
  );
}

function parseStatValue(value: string) {
  const numeric = Number.parseFloat(value.replace(/,/g, ""));
  return Number.isFinite(numeric) ? numeric : 0;
}

function statWeight(label: string, percent: boolean) {
  switch (label) {
    case "暴击率":
    case "暴击":
      return 2;
    case "暴击伤害":
    case "暴伤":
      return 1;
    case "速度":
      return 1.5;
    case "元素充能效率":
    case "能量恢复效率":
      return 0.4;
    case "能量自动回复":
      return 0.5;
    case "治疗加成":
      return 0.3;
    case "元素精通":
    case "异常精通":
      return 0.2;
    case "击破特攻":
      return 0.7;
    case "效果命中":
      return 0.4;
    case "效果抵抗":
      return 0.2;
    case "异常掌控":
    case "冲击力":
    case "穿透率":
      return 0.5;
    case "攻击力":
      return percent ? 0.5 : 0.05;
    case "生命值":
      return percent ? 0.25 : 0.015;
    case "防御力":
      return percent ? 0.25 : 0.03;
    default:
      return label.includes("伤害加成") ? 0.5 : 0.1;
  }
}

function substatScore(stat: RosterStat) {
  const percent = stat.value.trim().endsWith("%");
  return parseStatValue(stat.value) * statWeight(stat.label, percent);
}

/** A local, comparable 0-100 estimate for a single equipment piece. */
export function calculateArtifactScore(
  artifact: Pick<
    RosterArtifact,
    "level" | "maxLevel" | "rarity" | "mainStat" | "subStats"
  >
) {
  const levelPart =
    (clamp(artifact.level, 0, artifact.maxLevel) /
      Math.max(artifact.maxLevel, 1)) *
    30;
  const rarityPart = (clamp(artifact.rarity ?? 0, 0, 5) / 5) * 10;
  let mainPart = 0;
  if (artifact.mainStat) {
    const percent = artifact.mainStat.value.trim().endsWith("%");
    const useful =
      percent ||
      ["暴击率", "暴击伤害", "速度", "元素精通", "治疗加成"].includes(
        artifact.mainStat.label
      ) ||
      artifact.mainStat.label.includes("伤害加成");
    mainPart = useful ? 15 : 10;
  }
  const rawSubstats = (artifact.subStats ?? []).reduce(
    (total, stat) => total + substatScore(stat),
    0
  );
  const subPart = Math.min(45, rawSubstats * 1.8);
  return Math.round(clamp(levelPart + rarityPart + mainPart + subPart, 0, 100));
}
