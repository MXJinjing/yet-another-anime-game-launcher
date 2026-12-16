import type { RosterGrade } from "./types";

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
