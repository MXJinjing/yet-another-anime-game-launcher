import type { PullGame } from "../pull-analysis/games";

export type RosterGame = PullGame;
export type RosterGrade = "graduate" | "near" | "forming" | "starter";

export type RosterStatKey =
  | "critRate"
  | "critDmg"
  | "atk"
  | "atkPercent"
  | "hp"
  | "hpPercent"
  | "def"
  | "defPercent"
  | "speed"
  | "energyRecharge"
  | "elementalMastery"
  | "healingBonus"
  | "dmgBonus"
  | "breakEffect"
  | "effectHit"
  | "effectRes"
  | "anomalyProficiency"
  | "anomalyMastery"
  | "impact"
  | "penRatio"
  | "other";

export type RosterStat = {
  key?: RosterStatKey;
  label: string;
  value: string;
  rawValue?: number;
  percent?: boolean;
  rolls?: number;
};

export type RosterArtifactSlotKey =
  | "flower"
  | "plume"
  | "sands"
  | "goblet"
  | "circlet"
  | "head"
  | "hands"
  | "body"
  | "feet"
  | "sphere"
  | "rope"
  | "disc";

export type RosterSetBonus = {
  name: string;
  count: number;
  twoPiece?: string;
  fourPiece?: string;
  activeDescription?: string;
};

export type RosterBuildRole =
  | "dps"
  | "hpDps"
  | "defDps"
  | "elementalMastery"
  | "support"
  | "healer"
  | "tank"
  | "anomaly"
  | "break"
  | "rupture";

export type RosterSuggestion = {
  code:
    | "level"
    | "weapon-level"
    | "weapon-refine"
    | "skill-level"
    | "artifact-level"
    | "main-stat"
    | "artifact-replace"
    | "substat"
    | "set";
  severity: "high" | "medium" | "low";
  amount?: number;
  target?: string;
  artifactName?: string;
  currentScore?: number;
  mainStats?: RosterStatKey[];
  stats?: RosterStatKey[];
  skillName?: string;
};

export type RosterMainStatTarget = {
  slotKey: RosterArtifactSlotKey;
  slotNumber?: number;
  stats: RosterStatKey[];
};

export type RosterBuildEvaluation = {
  role: RosterBuildRole;
  gearScore: number;
  mainStatScore: number;
  substatScore: number;
  setScore: number;
  effectiveRolls: number;
  pieceCount: number;
  targetStats: RosterStatKey[];
  targetMainStats: RosterMainStatTarget[];
  suggestions: RosterSuggestion[];
};

export type RosterWeapon = {
  name: string;
  icon?: string;
  level: number;
  refinement: number;
  maxLevel: number;
  rarity?: number;
  stats?: RosterStat[];
};

export type RosterArtifact = {
  slotKey?: RosterArtifactSlotKey;
  slotNumber?: number;
  slot?: string;
  icon?: string;
  itemId?: string;
  name?: string;
  setName?: string;
  setId?: string;
  level: number;
  maxLevel: number;
  rarity?: number;
  mainStat?: RosterStat;
  subStats?: RosterStat[];
  score?: number;
  mainStatScore?: number;
  substatScore?: number;
  effectiveRolls?: number;
};

export type RosterSkill = {
  skillId?: string;
  name?: string;
  kind?: string;
  level: number;
  maxLevel?: number;
};

export type RosterPanel = {
  hp: number;
  atk: number;
  def: number;
  baseHp?: number;
  baseAtk?: number;
  baseDef?: number;
  critRate: number;
  critDmg: number;
  energyRecharge: number;
  elementalMastery: number;
  elementDmgBonus: number;
  physicalDmgBonus: number;
  healingBonus?: number;
};

export type RosterCharacter = {
  id: string;
  name: string;
  icon?: string;
  rarity?: number;
  rarityLabel?: string;
  element?: string;
  specialty?: string;
  level: number;
  maxLevel: number;
  ascension?: number;
  constellation: number;
  constellationMax: number;
  panel?: RosterPanel;
  weapon?: RosterWeapon;
  skills: number[];
  skillDetails?: RosterSkill[];
  itemLevels: number[];
  itemMax: number;
  artifacts?: RosterArtifact[];
  itemSet?: string;
  setBonuses?: RosterSetBonus[];
  build?: RosterBuildEvaluation;
  score: number;
  grade: RosterGrade;
};

export type RosterProfile = {
  uid: string;
  nickname?: string;
  level?: number;
  signature?: string;
};

export type RosterResult = {
  game: RosterGame;
  profile: RosterProfile;
  characters: RosterCharacter[];
  fetchedAt: number;
  ttl: number;
};

export type RosterErrorCode =
  | "network"
  | "not-found"
  | "rate-limit"
  | "unavailable"
  | "invalid"
  | "invalid-uid";

export class RosterError extends Error {
  constructor(readonly code: RosterErrorCode, message?: string) {
    super(message ?? code);
    this.name = "RosterError";
  }
}
