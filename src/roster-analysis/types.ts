import type { PullGame } from "../pull-analysis/games";

export type RosterGame = PullGame;
export type RosterGrade = "graduate" | "near" | "forming" | "starter";

export type RosterStat = {
  label: string;
  value: string;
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
  slot?: string;
  icon?: string;
  name?: string;
  setName?: string;
  level: number;
  maxLevel: number;
  rarity?: number;
  mainStat?: RosterStat;
  subStats?: RosterStat[];
  score?: number;
};

export type RosterSkill = {
  name?: string;
  kind?: string;
  level: number;
  maxLevel?: number;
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
  constellation: number;
  constellationMax: number;
  weapon?: RosterWeapon;
  skills: number[];
  skillDetails?: RosterSkill[];
  itemLevels: number[];
  itemMax: number;
  artifacts?: RosterArtifact[];
  itemSet?: string;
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
