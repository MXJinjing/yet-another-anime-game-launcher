export type AssistantGame = "genshin" | "starrail";

export type GameRole = {
  game: AssistantGame;
  gameBiz: string;
  uid: string;
  server: string;
  nickname: string;
  level: number;
  regionName?: string;
  region?: string;
};

export type SignInfo = {
  signed: boolean;
  totalDays: number;
};

export type SignClaimResult = {
  alreadySigned: boolean;
  message: string;
};

export type GenshinNote = {
  currentResin: number;
  maxResin: number;
  resinRecoverSeconds: number;
  completedCommissions: number;
  totalCommissions: number;
  currentHomeCoin: number;
  maxHomeCoin: number;
  homeCoinRecoverSeconds: number;
  remainingResinDiscounts: number;
  maxResinDiscounts: number;
};

export type StarRailNote = {
  currentStamina: number;
  maxStamina: number;
  staminaRecoverSeconds: number;
  acceptedExpeditions: number;
  totalExpeditions: number;
  currentTrainScore: number;
  maxTrainScore: number;
  currentRogueScore: number;
  maxRogueScore: number;
  reserveStamina: number;
  reserveStaminaFull: boolean;
};

export type PropertyValue = {
  name: string;
  value: string;
};

export type GenshinWeapon = {
  name: string;
  icon: string;
  rarity: number;
  level: number;
  refinement: number;
  mainStat?: PropertyValue;
  subStat?: PropertyValue;
};

export type GenshinArtifact = {
  id: number;
  name: string;
  icon: string;
  slot: string;
  rarity: number;
  level: number;
  setName: string;
  mainStat: PropertyValue;
  subStats: PropertyValue[];
};

export type GenshinSkill = {
  name: string;
  level: number;
};

export type GenshinCharacter = {
  id: number;
  name: string;
  icon: string;
  rarity: number;
  element: string;
  level: number;
  constellation: number;
  friendship: number;
  weapon?: GenshinWeapon;
  artifacts: GenshinArtifact[];
  skills: GenshinSkill[];
  stats: PropertyValue[];
  score: number;
  scoreGrade: string;
};

export type HsrEquipment = {
  name: string;
  icon: string;
  rarity: number;
  level: number;
  rank: number;
};

export type HsrRelic = {
  id: number;
  name: string;
  icon: string;
  slot: string;
  rarity: number;
  level: number;
  mainStat: PropertyValue;
  subStats: PropertyValue[];
};

export type HsrSkill = {
  name: string;
  level: number;
};

export type HsrCharacter = {
  id: number;
  name: string;
  icon: string;
  rarity: number;
  element: string;
  path: string;
  level: number;
  rank: number;
  equip?: HsrEquipment;
  relics: HsrRelic[];
  ornaments: HsrRelic[];
  skills: HsrSkill[];
  stats: PropertyValue[];
  score: number;
  scoreGrade: string;
};

export type NewsPost = {
  id: string;
  game: AssistantGame;
  gameTitle: string;
  title: string;
  date: string;
  link: string;
};

export type AuthSession = {
  cookie: string;
  accountId?: string;
  roles: GameRole[];
  secureStorage: boolean;
  savedAt: number;
};
