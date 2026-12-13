import type { GenshinCharacter, HsrCharacter, PropertyValue } from "./types";

function clamp(value: number, minimum: number, maximum: number) {
  if (!Number.isFinite(value)) return minimum;
  return Math.min(Math.max(value, minimum), maximum);
}

function average(values: number[]) {
  if (values.length === 0) return 0;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

export function scoreGrade(score: number): string {
  if (score >= 90) return "毕业";
  if (score >= 75) return "小毕业";
  if (score >= 55) return "成型";
  return "起步";
}

/**
 * A deliberately simple, transparent reference score. It is not an official
 * rating and does not attempt to model substat quality or team synergy.
 */
export function genshinScore(character: {
  level: number;
  constellation: number;
  weapon?: { level: number; refinement: number };
  artifacts: { level: number }[];
  skills: { level: number }[];
}): number {
  const level = (clamp(character.level, 1, 90) / 90) * 30;
  const constellation = (clamp(character.constellation, 0, 6) / 6) * 12;
  const weapon = character.weapon
    ? (clamp(character.weapon.level, 1, 90) / 90) * 10 +
      (clamp(character.weapon.refinement, 1, 5) / 5) * 5
    : 0;
  const artifacts =
    (average(
      character.artifacts.map(artifact => clamp(artifact.level, 0, 20))
    ) /
      20) *
    25;
  const skills =
    (average(character.skills.map(skill => clamp(skill.level, 1, 10))) / 10) *
    18;

  return Math.round(level + constellation + weapon + artifacts + skills);
}

export function starRailScore(character: {
  level: number;
  rank: number;
  equip?: { level: number; rank: number };
  relics: { level: number }[];
  ornaments: { level: number }[];
  skills: { level: number }[];
}): number {
  const level = (clamp(character.level, 1, 80) / 80) * 30;
  const rank = (clamp(character.rank, 0, 6) / 6) * 12;
  const equip = character.equip
    ? (clamp(character.equip.level, 1, 80) / 80) * 10 +
      (clamp(character.equip.rank, 1, 5) / 5) * 5
    : 0;
  const relics =
    (average(
      [...character.relics, ...character.ornaments].map(relic =>
        clamp(relic.level, 0, 15)
      )
    ) /
      15) *
    25;
  const skills =
    (average(character.skills.map(skill => clamp(skill.level, 1, 10))) / 10) *
    18;

  return Math.round(level + rank + equip + relics + skills);
}

export function attachGenshinScore(
  character: Omit<GenshinCharacter, "score" | "scoreGrade">
): GenshinCharacter {
  const score = genshinScore(character);
  return { ...character, score, scoreGrade: scoreGrade(score) };
}

export function attachStarRailScore(
  character: Omit<HsrCharacter, "score" | "scoreGrade">
): HsrCharacter {
  const score = starRailScore(character);
  return { ...character, score, scoreGrade: scoreGrade(score) };
}

export function formatRecovery(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "已回满";
  const totalMinutes = Math.ceil(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes} 分钟`;
  if (minutes === 0) return `${hours} 小时`;
  return `${hours} 小时 ${minutes} 分`;
}

export function property(
  name: string | undefined,
  value: string | number | undefined
): PropertyValue {
  return {
    name: name ?? "属性",
    value: value === undefined ? "-" : String(value),
  };
}
