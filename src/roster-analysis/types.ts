import type { PullGame } from "../pull-analysis/games";

export type RosterGame = PullGame;
export type RosterGrade = "graduate" | "near" | "forming" | "starter";

export type RosterWeapon = {
  name: string;
  level: number;
  refinement: number;
  maxLevel: number;
  rarity?: number;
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
  itemLevels: number[];
  itemMax: number;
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
  | "invalid";

export class RosterError extends Error {
  constructor(readonly code: RosterErrorCode, message?: string) {
    super(message ?? code);
    this.name = "RosterError";
  }
}
