import bundledStats from "./hk4e-character-stats.tsv?raw";
import bundledTalents from "./hk4e-talent-data.tsv?raw";

export type Hk4eCurve = "S4" | "S5";

export type Hk4ePromoteKey =
  | "baseHp"
  | "baseAtk"
  | "baseDef"
  | "hpPercent"
  | "atkPercent"
  | "defPercent"
  | "critRate"
  | "critDmg"
  | "energyRecharge"
  | "elementalMastery"
  | "healingBonus"
  | "dmgBonus"
  | "physicalBonus";

export type Hk4ePromoteBonus = Partial<Record<Hk4ePromoteKey, number>>;

export type Hk4eCharacterStats = {
  id: string;
  curve: Hk4eCurve;
  initHp: number;
  initAtk: number;
  initDef: number;
  promote: Hk4ePromoteBonus[];
};

export type Hk4eTalentKind = "normal" | "skill" | "burst";
export type Hk4eTalentScaling = "atk" | "hp" | "def";

export type Hk4eTalentRow = {
  characterId: string;
  skillId: string;
  kind: Hk4eTalentKind;
  talentName: string;
  label: string;
  scaling: Hk4eTalentScaling;
  multipliers: number[];
};

const promoteKeys = new Set<Hk4ePromoteKey>([
  "baseHp",
  "baseAtk",
  "baseDef",
  "hpPercent",
  "atkPercent",
  "defPercent",
  "critRate",
  "critDmg",
  "energyRecharge",
  "elementalMastery",
  "healingBonus",
  "dmgBonus",
  "physicalBonus",
]);

const talentKinds = new Set<Hk4eTalentKind>(["normal", "skill", "burst"]);
const talentScalings = new Set<Hk4eTalentScaling>(["atk", "hp", "def"]);

function parseNumber(value: string | undefined) {
  if (value === undefined || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parsePromote(raw: string) {
  return raw.split(";").map(phase => {
    const bonus: Hk4ePromoteBonus = {};
    if (!phase.trim()) return bonus;
    for (const entry of phase.split("~")) {
      const [key, value] = entry.split("=");
      if (!promoteKeys.has(key as Hk4ePromoteKey)) continue;
      const parsed = parseNumber(value);
      if (parsed === undefined) continue;
      bonus[key as Hk4ePromoteKey] = parsed;
    }
    return bonus;
  });
}

function parseStats(): Map<string, Hk4eCharacterStats> {
  const stats = new Map<string, Hk4eCharacterStats>();
  for (const line of bundledStats.trim().split("\n")) {
    const columns = line.split("\t");
    if (columns.length !== 6) continue;
    const [id, curve, initHp, initAtk, initDef, promote] = columns;
    if (!/^[1-9]\d{7}$/.test(id) || (curve !== "S4" && curve !== "S5"))
      continue;
    const hp = parseNumber(initHp);
    const atk = parseNumber(initAtk);
    const def = parseNumber(initDef);
    if (hp === undefined || atk === undefined || def === undefined) continue;
    stats.set(id, {
      id,
      curve,
      initHp: hp,
      initAtk: atk,
      initDef: def,
      promote: parsePromote(promote),
    });
  }
  return stats;
}

function parseTalents(): Map<string, Hk4eTalentRow[]> {
  const talents = new Map<string, Hk4eTalentRow[]>();
  for (const line of bundledTalents.trim().split("\n")) {
    const columns = line.split("\t");
    if (columns.length !== 7) continue;
    const [
      characterId,
      skillId,
      kind,
      talentName,
      label,
      scaling,
      multipliersRaw,
    ] = columns;
    if (
      !/^[1-9]\d{7}$/.test(characterId) ||
      !/^\d+$/.test(skillId) ||
      !talentKinds.has(kind as Hk4eTalentKind) ||
      !talentScalings.has(scaling as Hk4eTalentScaling) ||
      !talentName ||
      !label
    )
      continue;
    const multipliers = multipliersRaw
      .split(",")
      .map(value => parseNumber(value));
    if (
      multipliers.length !== 15 ||
      multipliers.some(value => value === undefined)
    )
      continue;
    const row: Hk4eTalentRow = {
      characterId,
      skillId,
      kind: kind as Hk4eTalentKind,
      talentName,
      label,
      scaling: scaling as Hk4eTalentScaling,
      multipliers: multipliers as number[],
    };
    const rows = talents.get(characterId);
    if (rows) rows.push(row);
    else talents.set(characterId, [row]);
  }
  return talents;
}

const characterStats = parseStats();
const characterTalents = parseTalents();

export function mergeHk4eCharacterData(
  characterId: string,
  data: {
    stats?: Hk4eCharacterStats;
    talents?: readonly Hk4eTalentRow[];
  }
) {
  if (data.stats?.id === characterId && !characterStats.has(characterId))
    characterStats.set(characterId, data.stats);
  if (!characterTalents.get(characterId)?.length && data.talents?.length) {
    const rows = data.talents.filter(row => row.characterId === characterId);
    if (rows.length)
      characterTalents.set(
        characterId,
        rows.map(row => ({ ...row, multipliers: [...row.multipliers] }))
      );
  }
}

export function hk4eCharacterStats(characterId: string) {
  return characterStats.get(characterId);
}

export function hk4eCharacterTalents(characterId: string) {
  return characterTalents.get(characterId) ?? [];
}
