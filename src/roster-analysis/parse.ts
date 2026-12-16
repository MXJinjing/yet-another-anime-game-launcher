import {
  initialCatalog,
  type CatalogItem,
} from "../pull-analysis/hk4e-catalog";
import { napAgents, napWeapons } from "./nap-catalog";
import { calculateScore, clamp, gradeFor, type ScoreInput } from "./score";
import {
  RosterError,
  type RosterCharacter,
  type RosterGame,
  type RosterProfile,
  type RosterResult,
  type RosterWeapon,
} from "./types";

const hk4eCatalog = new Map<string, CatalogItem>(
  initialCatalog.items.map(item => [item.id, item])
);

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return undefined;
  return value as UnknownRecord;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function numeric(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function integer(value: unknown, fallback = 0) {
  const parsed = numeric(value);
  return parsed === undefined ? fallback : Math.trunc(parsed);
}

function text(value: unknown) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function optional<T extends object, K extends string, V>(
  target: T,
  key: K,
  value: V | undefined
): T & Partial<Record<K, V>> {
  if (value === undefined) return target;
  return { ...target, [key]: value };
}

function scored(
  character: Omit<RosterCharacter, "score" | "grade">,
  input: ScoreInput
): RosterCharacter {
  const score = calculateScore(input);
  return { ...character, score, grade: gradeFor(score) };
}

function sortCharacters(characters: RosterCharacter[]) {
  return characters.sort(
    (left, right) =>
      right.score - left.score ||
      right.level - left.level ||
      left.name.localeCompare(right.name)
  );
}

function parseHk4eCharacter(value: unknown): RosterCharacter | undefined {
  const avatar = record(value);
  if (!avatar) return undefined;
  const avatarId = integer(avatar.avatarId, 0);
  if (avatarId <= 0) return undefined;
  const id = String(avatarId);
  const catalogItem = hk4eCatalog.get(id);
  const propMap = record(avatar.propMap);
  const levelProp = record(propMap?.["4001"]);
  const level = clamp(integer(levelProp?.val ?? levelProp?.ival, 1), 1, 90);
  const constellation = Math.min(list(avatar.talentIdList).length, 6);
  const skillLevels = Object.values(record(avatar.skillLevelMap) ?? {})
    .map(value => integer(value, 0))
    .filter(value => value > 0);

  let weapon: RosterWeapon | undefined;
  const itemLevels: number[] = [];
  for (const entry of list(avatar.equipList)) {
    const equip = record(entry);
    if (!equip) continue;
    const flat = record(equip.flat);
    const type = text(flat?.itemType);
    if (type === "ITEM_WEAPON") {
      const itemId = integer(equip.itemId, 0);
      const item = itemId > 0 ? hk4eCatalog.get(String(itemId)) : undefined;
      const weaponData = record(equip.weapon);
      const affixMap = record(weaponData?.affixMap);
      const affixValues = affixMap
        ? Object.values(affixMap).map(value => integer(value, 0))
        : [];
      const refinement = affixValues.length ? Math.max(...affixValues) + 1 : 1;
      const weaponLevel = clamp(integer(weaponData?.level, 1), 1, 90);
      weapon = optional(
        {
          name: item?.name ?? `#${itemId}`,
          level: weaponLevel,
          refinement: clamp(refinement, 1, 5),
          maxLevel: 90,
        },
        "rarity",
        item?.rank ? integer(item.rank, 0) || undefined : undefined
      );
    } else if (type === "ITEM_RELIQUARY") {
      const reliquary = record(equip.reliquary);
      const reliquaryLevel = integer(reliquary?.level, 0);
      itemLevels.push(clamp(reliquaryLevel - 1, 0, 20));
    }
  }

  const rarity = numeric(catalogItem?.rank);
  const base = {
    id,
    name: catalogItem?.name ?? `#${id}`,
    icon: catalogItem?.icon,
    rarity: rarity === undefined ? undefined : Math.trunc(rarity),
    level,
    maxLevel: 90,
    constellation,
    constellationMax: 6,
    weapon,
    skills: skillLevels,
    itemLevels,
    itemMax: 20,
  };
  return scored(base, {
    level,
    levelMax: 90,
    constellation,
    constellationMax: 6,
    weapon: weapon && {
      level: weapon.level,
      levelMax: 90,
      refinement: weapon.refinement,
      refinementMax: 5,
    },
    itemLevels,
    itemMax: 20,
    skillLevels,
    skillMax: 10,
  });
}

export function parseHk4eShowcase(raw: unknown, uid: string): RosterResult {
  const root = record(raw);
  if (
    !root ||
    (!record(root.playerInfo) && !Array.isArray(root.avatarInfoList))
  )
    throw new RosterError("invalid");
  const playerInfo = record(root.playerInfo) ?? {};
  let profile: RosterProfile = { uid };
  profile = optional(profile, "nickname", text(playerInfo.nickname));
  profile = optional(
    profile,
    "level",
    numeric(playerInfo.level) === undefined
      ? undefined
      : integer(playerInfo.level, 0)
  );
  profile = optional(profile, "signature", text(playerInfo.signature));
  return {
    game: "hk4e",
    profile,
    characters: sortCharacters(
      list(root.avatarInfoList)
        .map(parseHk4eCharacter)
        .filter((character): character is RosterCharacter => Boolean(character))
    ),
    fetchedAt: Date.now(),
    ttl: Math.max(0, integer(root.ttl, 0)),
  };
}

function parseHkrpgCharacter(value: unknown): RosterCharacter | undefined {
  const character = record(value);
  if (!character) return undefined;
  const id = integer(character.id, 0);
  if (id <= 0) return undefined;
  const slug = String(id);
  const level = clamp(integer(character.level, 1), 1, 80);
  const constellation = clamp(integer(character.rank, 0), 0, 6);
  const rarityValue = numeric(character.rarity);

  const lightCone = record(character.light_cone);
  let weapon: RosterWeapon | undefined;
  if (lightCone) {
    const weaponRarity = numeric(lightCone.rarity);
    weapon = {
      name: text(lightCone.name) ?? `#${slug}`,
      level: clamp(integer(lightCone.level, 1), 1, 80),
      refinement: clamp(integer(lightCone.rank, 1), 1, 5),
      maxLevel: 80,
      ...(weaponRarity === undefined
        ? {}
        : { rarity: Math.trunc(weaponRarity) }),
    };
  }

  const entries = list(character.skills)
    .map(record)
    .filter((skill): skill is UnknownRecord => Boolean(skill));
  const preferredTypes = ["Normal", "BPSkill", "Ultra", "Talent"];
  const skillLevels: number[] = preferredTypes
    .map(type => entries.find(skill => text(skill.type) === type))
    .filter((skill): skill is UnknownRecord => Boolean(skill))
    .map(skill => integer(skill.level, 0))
    .filter(levelValue => levelValue > 0);
  if (skillLevels.length === 0) {
    const fallbackLevels: number[] = [];
    for (const skill of entries) {
      const type = text(skill.type);
      if (type === "Maze" || type === "MazeNormal") continue;
      const levelValue = integer(skill.level, 0);
      if (levelValue > 0) fallbackLevels.push(levelValue);
      if (fallbackLevels.length >= 4) break;
    }
    skillLevels.push(...fallbackLevels);
  }

  const items = list(character.relics)
    .map(record)
    .filter((item): item is UnknownRecord => Boolean(item));
  const itemLevels = items.map(item => clamp(integer(item.level, 0), 0, 15));
  const setNames = list(character.relic_sets)
    .map(record)
    .map(item => item && text(item.name))
    .filter((name): name is string => Boolean(name));
  const uniqueSets = [...new Set(setNames)];

  const base = {
    id: slug,
    name: text(character.name) ?? `#${slug}`,
    ...(rarityValue === undefined ? {} : { rarity: Math.trunc(rarityValue) }),
    ...(text(record(character.element)?.name)
      ? { element: text(record(character.element)?.name) }
      : {}),
    ...(text(record(character.path)?.name)
      ? { specialty: text(record(character.path)?.name) }
      : {}),
    level,
    maxLevel: 80,
    constellation,
    constellationMax: 6,
    weapon,
    skills: skillLevels.slice(0, 4),
    itemLevels,
    itemMax: 15,
    ...(uniqueSets.length
      ? { itemSet: uniqueSets.slice(0, 2).join(" · ") }
      : {}),
  };
  return scored(base, {
    level,
    levelMax: 80,
    constellation,
    constellationMax: 6,
    weapon: weapon && {
      level: weapon.level,
      levelMax: 80,
      refinement: weapon.refinement,
      refinementMax: 5,
    },
    itemLevels,
    itemMax: 15,
    skillLevels: base.skills,
    skillMax: 10,
  });
}

export function parseHkrpgShowcase(raw: unknown, uid: string): RosterResult {
  const root = record(raw);
  if (!root || (!record(root.player) && !Array.isArray(root.characters)))
    throw new RosterError("invalid");
  const player = record(root.player) ?? {};
  let profile: RosterProfile = { uid };
  profile = optional(profile, "nickname", text(player.nickname));
  profile = optional(
    profile,
    "level",
    numeric(player.level) === undefined ? undefined : integer(player.level, 0)
  );
  profile = optional(profile, "signature", text(player.signature));
  return {
    game: "hkrpg",
    profile,
    characters: sortCharacters(
      list(root.characters)
        .map(parseHkrpgCharacter)
        .filter((character): character is RosterCharacter => Boolean(character))
    ),
    fetchedAt: Date.now(),
    ttl: Math.max(0, integer(root.ttl, 0)),
  };
}

function napRarityLabel(rarity: number | undefined) {
  if (rarity === 4) return "S";
  if (rarity === 3) return "A";
  if (rarity === 2) return "B";
  return undefined;
}

function parseNapCharacter(value: unknown): RosterCharacter | undefined {
  const agent = record(value);
  if (!agent) return undefined;
  const id = integer(agent.Id, 0);
  if (id <= 0) return undefined;
  const slug = String(id);
  const meta = napAgents[slug];
  const level = clamp(integer(agent.Level, 1), 1, 60);
  const constellation = clamp(integer(agent.TalentLevel, 0), 0, 6);

  const weaponData = record(agent.Weapon);
  let weapon: RosterWeapon | undefined;
  if (weaponData) {
    const weaponId = integer(weaponData.Id, 0);
    const weaponLevel = clamp(integer(weaponData.Level, 0), 0, 60);
    const weaponMeta = weaponId > 0 ? napWeapons[String(weaponId)] : undefined;
    if (weaponId > 0 && weaponLevel > 0) {
      weapon = {
        name: weaponMeta?.name ?? `#${weaponId}`,
        level: weaponLevel,
        refinement: clamp(integer(weaponData.UpgradeLevel, 1), 1, 5),
        maxLevel: 60,
        ...(weaponMeta ? { rarity: weaponMeta.rarity } : {}),
      };
    }
  }

  const discs = list(agent.EquippedList)
    .map(entry => record(record(entry)?.Equipment))
    .filter((disc): disc is UnknownRecord => Boolean(disc));
  const itemLevels = discs.map(disc => clamp(integer(disc.Level, 0), 0, 15));

  const skillEntries = list(agent.SkillLevelList)
    .map(entry => record(entry))
    .filter((entry): entry is UnknownRecord => Boolean(entry))
    .sort((left, right) => integer(left.Index, 0) - integer(right.Index, 0));
  const mainSkills = skillEntries
    .filter(
      entry => integer(entry.Index, 99) >= 0 && integer(entry.Index, 99) <= 3
    )
    .map(entry => integer(entry.Level, 0))
    .filter(levelValue => levelValue > 0);
  const skillLevels = (
    mainSkills.length
      ? mainSkills
      : skillEntries.map(entry => integer(entry.Level, 0))
  )
    .filter(levelValue => levelValue > 0)
    .slice(0, 4);

  const base = {
    id: slug,
    name: meta?.name ?? `#${slug}`,
    ...(meta ? { rarity: meta.rarity } : {}),
    ...(napRarityLabel(meta?.rarity)
      ? { rarityLabel: napRarityLabel(meta?.rarity) }
      : {}),
    ...(meta?.element ? { element: meta.element } : {}),
    ...(meta?.specialty ? { specialty: meta.specialty } : {}),
    level,
    maxLevel: 60,
    constellation,
    constellationMax: 6,
    weapon,
    skills: skillLevels,
    itemLevels,
    itemMax: 15,
  };
  return scored(base, {
    level,
    levelMax: 60,
    constellation,
    constellationMax: 6,
    weapon: weapon && {
      level: weapon.level,
      levelMax: 60,
      refinement: weapon.refinement,
      refinementMax: 5,
    },
    itemLevels,
    itemMax: 15,
    skillLevels,
    skillMax: 12,
  });
}

export function parseNapShowcase(raw: unknown, uid: string): RosterResult {
  const root = record(raw);
  const playerInfo = record(root?.PlayerInfo);
  if (!root || !playerInfo) throw new RosterError("invalid");
  const social = record(playerInfo.SocialDetail);
  const profileDetail = record(social?.ProfileDetail);
  let profile: RosterProfile = { uid };
  profile = optional(profile, "nickname", text(profileDetail?.Nickname));
  profile = optional(
    profile,
    "level",
    numeric(profileDetail?.Level) === undefined
      ? undefined
      : integer(profileDetail?.Level, 0)
  );
  profile = optional(profile, "signature", text(social?.Desc));
  const showcase = record(playerInfo.ShowcaseDetail);
  return {
    game: "nap",
    profile,
    characters: sortCharacters(
      list(showcase?.AvatarList)
        .map(parseNapCharacter)
        .filter((character): character is RosterCharacter => Boolean(character))
    ),
    fetchedAt: Date.now(),
    ttl: Math.max(0, integer(root.ttl, 0)),
  };
}

export function parseRoster(
  game: RosterGame,
  uid: string,
  raw: unknown
): RosterResult {
  if (game === "hk4e") return parseHk4eShowcase(raw, uid);
  if (game === "hkrpg") return parseHkrpgShowcase(raw, uid);
  return parseNapShowcase(raw, uid);
}
