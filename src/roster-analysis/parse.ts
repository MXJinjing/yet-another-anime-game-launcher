import { hk4eArtifactSet } from "../pull-analysis/hk4e-artifacts";
import {
  initialCatalog,
  type CatalogItem,
} from "../pull-analysis/hk4e-catalog";
import { hk4eElements } from "./hk4e-elements";
import { napAgents, napDiscs, napProperties, napWeapons } from "./nap-catalog";
import { clamp, finalizeRosterCharacter, inferStatKey } from "./score";
import {
  RosterError,
  type RosterArtifact,
  type RosterArtifactSlotKey,
  type RosterCharacter,
  type RosterGame,
  type RosterPanel,
  type RosterProfile,
  type RosterResult,
  type RosterSetBonus,
  type RosterSkill,
  type RosterStat,
  type RosterStatKey,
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

function formatNumber(value: number) {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

const hk4ePropertyMeta: Record<
  string,
  { label: string; percent?: boolean; key: RosterStatKey }
> = {
  FIGHT_PROP_BASE_ATTACK: { label: "基础攻击力", key: "atk" },
  FIGHT_PROP_HP: { label: "生命值", key: "hp" },
  FIGHT_PROP_HP_PERCENT: { label: "生命值", percent: true, key: "hpPercent" },
  FIGHT_PROP_ATTACK: { label: "攻击力", key: "atk" },
  FIGHT_PROP_ATTACK_PERCENT: {
    label: "攻击力",
    percent: true,
    key: "atkPercent",
  },
  FIGHT_PROP_DEFENSE: { label: "防御力", key: "def" },
  FIGHT_PROP_DEFENSE_PERCENT: {
    label: "防御力",
    percent: true,
    key: "defPercent",
  },
  FIGHT_PROP_CRITICAL: { label: "暴击率", percent: true, key: "critRate" },
  FIGHT_PROP_CRITICAL_HURT: {
    label: "暴击伤害",
    percent: true,
    key: "critDmg",
  },
  FIGHT_PROP_CHARGE_EFFICIENCY: {
    label: "元素充能效率",
    percent: true,
    key: "energyRecharge",
  },
  FIGHT_PROP_ELEMENT_MASTERY: { label: "元素精通", key: "elementalMastery" },
  FIGHT_PROP_HEAL_ADD: {
    label: "治疗加成",
    percent: true,
    key: "healingBonus",
  },
  FIGHT_PROP_SHIELD_COST_MINUS_RATIO: {
    label: "护盾强效",
    percent: true,
    key: "other",
  },
  FIGHT_PROP_WATER_ADD_HURT: {
    label: "水元素伤害加成",
    percent: true,
    key: "dmgBonus",
  },
  FIGHT_PROP_FIRE_ADD_HURT: {
    label: "火元素伤害加成",
    percent: true,
    key: "dmgBonus",
  },
  FIGHT_PROP_ICE_ADD_HURT: {
    label: "冰元素伤害加成",
    percent: true,
    key: "dmgBonus",
  },
  FIGHT_PROP_ELEC_ADD_HURT: {
    label: "雷元素伤害加成",
    percent: true,
    key: "dmgBonus",
  },
  FIGHT_PROP_WIND_ADD_HURT: {
    label: "风元素伤害加成",
    percent: true,
    key: "dmgBonus",
  },
  FIGHT_PROP_ROCK_ADD_HURT: {
    label: "岩元素伤害加成",
    percent: true,
    key: "dmgBonus",
  },
  FIGHT_PROP_GRASS_ADD_HURT: {
    label: "草元素伤害加成",
    percent: true,
    key: "dmgBonus",
  },
  FIGHT_PROP_PHYSICAL_ADD_HURT: {
    label: "物理伤害加成",
    percent: true,
    key: "dmgBonus",
  },
};

function hk4eStat(propertyId: unknown, value: unknown): RosterStat | undefined {
  const id = text(propertyId);
  const numericValue = numeric(value);
  if (!id || numericValue === undefined) return undefined;
  const meta = hk4ePropertyMeta[id];
  const label = meta?.label ?? id.replace(/^FIGHT_PROP_/, "");
  const percent = Boolean(meta?.percent);
  return {
    key: meta?.key ?? inferStatKey(label, percent),
    label,
    value: formatNumber(numericValue) + (percent ? "%" : ""),
    rawValue: numericValue,
    percent,
  };
}

const hk4eSlotLabels: Record<string, string> = {
  EQUIP_BRACER: "生之花",
  EQUIP_NECKLACE: "死之羽",
  EQUIP_SHOES: "时之沙",
  EQUIP_RING: "空之杯",
  EQUIP_DRESS: "理之冠",
};

const hk4eSlotIcons: Record<string, RosterArtifactSlotKey> = {
  EQUIP_BRACER: "flower",
  EQUIP_NECKLACE: "plume",
  EQUIP_SHOES: "sands",
  EQUIP_RING: "goblet",
  EQUIP_DRESS: "circlet",
};

const hkrpgSlotLabels: Record<number, string> = {
  1: "头部",
  2: "手部",
  3: "躯干",
  4: "脚部",
  5: "位面球",
  6: "连结绳",
};

const hkrpgSlotIcons: Record<number, string> = {
  1: "head",
  2: "hands",
  3: "body",
  4: "feet",
  5: "sphere",
  6: "rope",
};

function affixStat(value: unknown): RosterStat | undefined {
  const affix = record(value);
  const label = text(affix?.name);
  const display = text(affix?.display);
  if (!label || !display) return undefined;
  const percent = Boolean(affix?.percent ?? display.includes("%"));
  const raw = numeric(affix?.value);
  const displayNumber = numeric(display.replace("%", ""));
  const rawValue =
    raw !== undefined
      ? percent && Math.abs(raw) <= 1
        ? raw * 100
        : raw
      : displayNumber;
  const rollsValue = numeric(affix?.count);
  return {
    key: inferStatKey(label, percent),
    label,
    value: display,
    ...(rawValue === undefined ? {} : { rawValue }),
    percent,
    ...(rollsValue !== undefined && rollsValue > 0
      ? { rolls: rollsValue }
      : {}),
  };
}

function optional<T extends object, K extends string, V>(
  target: T,
  key: K,
  value: V | undefined
): T & Partial<Record<K, V>> {
  if (value === undefined) return target;
  return { ...target, [key]: value };
}

function sortCharacters(characters: RosterCharacter[]) {
  return characters.sort(
    (left, right) =>
      right.score - left.score ||
      right.level - left.level ||
      left.name.localeCompare(right.name)
  );
}

const hk4eElementDmgKeys: Record<string, string> = {
  火: "40",
  雷: "41",
  水: "42",
  草: "43",
  风: "44",
  岩: "45",
  冰: "46",
};

function hk4eFightPanel(
  raw: unknown,
  element?: string
): RosterPanel | undefined {
  const fight = record(raw);
  if (!fight) return undefined;
  const hp = numeric(fight["2000"]);
  const atk = numeric(fight["2001"]);
  const def = numeric(fight["2002"]);
  if (hp === undefined || atk === undefined || def === undefined)
    return undefined;
  const pct = (key: string) => {
    const value = numeric(fight[key]);
    return value === undefined ? undefined : value * 100;
  };
  const baseHp = numeric(fight["1"]);
  const baseAtk = numeric(fight["4"]);
  const baseDef = numeric(fight["7"]);
  const elementKey = element ? hk4eElementDmgKeys[element] : undefined;
  const elementDmgBonus = elementKey ? pct(elementKey) ?? 0 : 0;
  const physicalDmgBonus = pct("30") ?? 0;
  const healingBonus = pct("26");
  return {
    hp,
    atk,
    def,
    ...(baseHp === undefined ? {} : { baseHp }),
    ...(baseAtk === undefined ? {} : { baseAtk }),
    ...(baseDef === undefined ? {} : { baseDef }),
    critRate: pct("20") ?? 5,
    critDmg: pct("22") ?? 50,
    energyRecharge: pct("23") ?? 100,
    elementalMastery: numeric(fight["28"]) ?? 0,
    elementDmgBonus,
    physicalDmgBonus,
    ...(healingBonus === undefined ? {} : { healingBonus }),
  };
}

function parseHk4eCharacter(value: unknown): RosterCharacter | undefined {
  const avatar = record(value);
  if (!avatar) return undefined;
  const avatarId = integer(avatar.avatarId, 0);
  if (avatarId <= 0) return undefined;
  const id = String(avatarId);
  const catalogItem = hk4eCatalog.get(id);
  const element = hk4eElements[id];
  const propMap = record(avatar.propMap);
  const levelProp = record(propMap?.["4001"]);
  const level = clamp(integer(levelProp?.val ?? levelProp?.ival, 1), 1, 90);
  const ascensionProp = record(propMap?.["1002"]);
  const ascensionValue = numeric(ascensionProp?.val ?? ascensionProp?.ival);
  const constellation = Math.min(list(avatar.talentIdList).length, 6);
  const skillEntries = Object.entries(record(avatar.skillLevelMap) ?? {})
    .map(([skillId, value]) => ({
      skillId,
      level: integer(value, 0),
    }))
    .filter(entry => entry.level > 0);
  const skillLevels = skillEntries.map(entry => entry.level);

  let weapon: RosterWeapon | undefined;
  const itemLevels: number[] = [];
  const artifacts: RosterArtifact[] = [];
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
      const stats = list(flat?.weaponStats)
        .map(stat => {
          const entry = record(stat);
          return hk4eStat(entry?.appendPropId, entry?.statValue);
        })
        .filter((stat): stat is RosterStat => Boolean(stat));
      const rarityValue =
        numeric(flat?.rankLevel) ??
        (item?.rank ? numeric(item.rank) : undefined);
      weapon = {
        name: item?.name ?? `#${itemId}`,
        ...(item?.icon ? { icon: item.icon } : {}),
        level: weaponLevel,
        refinement: clamp(refinement, 1, 5),
        maxLevel: 90,
        ...(rarityValue === undefined
          ? {}
          : { rarity: Math.trunc(rarityValue) }),
        ...(stats.length ? { stats } : {}),
      };
    } else if (type === "ITEM_RELIQUARY") {
      const reliquary = record(equip.reliquary);
      const reliquaryLevel = clamp(integer(reliquary?.level, 0) - 1, 0, 20);
      const mainRaw = record(flat?.reliquaryMainstat);
      const mainStat = hk4eStat(mainRaw?.mainPropId, mainRaw?.statValue);
      const subStats = list(flat?.reliquarySubstats)
        .map(stat => {
          const entry = record(stat);
          return hk4eStat(entry?.appendPropId, entry?.statValue);
        })
        .filter((stat): stat is RosterStat => Boolean(stat));
      const rarityValue = numeric(flat?.rankLevel);
      const equipType = text(flat?.equipType) ?? "";
      const slotKey = hk4eSlotIcons[equipType];
      const setIdValue = numeric(flat?.setId) ?? numeric(equip.setId);
      const setId =
        setIdValue !== undefined && setIdValue > 0
          ? String(Math.trunc(setIdValue))
          : undefined;
      const setMeta = hk4eArtifactSet(setId);
      let icon = text(flat?.icon);
      if (icon && !/\.png$/i.test(icon)) icon = `${icon}.png`;
      const pieceName =
        setMeta && slotKey ? setMeta.pieces[slotKey as "flower"] : undefined;
      artifacts.push({
        ...(slotKey ? { slotKey } : {}),
        slot: hk4eSlotLabels[equipType],
        ...(icon ? { icon } : {}),
        ...(setId ? { setId } : {}),
        ...(pieceName ? { name: pieceName } : {}),
        ...(setMeta?.name ? { setName: setMeta.name } : {}),
        ...(text(flat?.setName) ? { setName: text(flat?.setName) } : {}),
        level: reliquaryLevel,
        maxLevel: 20,
        ...(rarityValue === undefined
          ? {}
          : { rarity: Math.trunc(rarityValue) }),
        ...(mainStat ? { mainStat } : {}),
        ...(subStats.length ? { subStats } : {}),
      });
      itemLevels.push(reliquaryLevel);
    }
  }

  const rarity = numeric(catalogItem?.rank);
  const setGroups = new Map<
    string,
    { count: number; setId?: string; setName: string }
  >();
  for (const artifact of artifacts) {
    const name = artifact.setName?.trim();
    if (!name) continue;
    const current = setGroups.get(name);
    if (current) current.count++;
    else
      setGroups.set(name, { count: 1, setId: artifact.setId, setName: name });
  }
  const setBonuses: RosterSetBonus[] = [...setGroups.values()]
    .filter(group => group.count >= 2)
    .map(group => {
      const meta = hk4eArtifactSet(group.setId);
      return {
        name: group.setName,
        count: group.count,
        ...(meta?.twoPiece ? { twoPiece: meta.twoPiece } : {}),
        ...(meta?.fourPiece ? { fourPiece: meta.fourPiece } : {}),
        ...(group.count >= 4
          ? meta?.fourPiece
            ? { activeDescription: meta.fourPiece }
            : {}
          : meta?.twoPiece
          ? { activeDescription: meta.twoPiece }
          : {}),
      };
    });
  const setOrder = [...setGroups.values()]
    .sort((left, right) => right.count - left.count)
    .map(group => group.setName);
  const panel = hk4eFightPanel(avatar.fightPropMap, element);
  const base = {
    id,
    name: catalogItem?.name ?? `#${id}`,
    icon: catalogItem?.icon,
    rarity: rarity === undefined ? undefined : Math.trunc(rarity),
    ...(element ? { element } : {}),
    level,
    maxLevel: 90,
    ...(ascensionValue === undefined
      ? {}
      : { ascension: clamp(Math.trunc(ascensionValue), 0, 6) }),
    constellation,
    constellationMax: 6,
    ...(panel ? { panel } : {}),
    weapon,
    skills: skillLevels,
    skillDetails: skillEntries.map(entry => ({
      skillId: entry.skillId,
      level: entry.level,
      maxLevel: 10,
    })),
    itemLevels,
    itemMax: 20,
    artifacts,
    ...(setOrder.length ? { itemSet: setOrder.slice(0, 2).join(" · ") } : {}),
    ...(setBonuses.length ? { setBonuses } : {}),
  };
  return finalizeRosterCharacter("hk4e", base);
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
  const elementName =
    text(record(character.element)?.name) ??
    text(record(character.element)?.id);

  const lightCone = record(character.light_cone);
  let weapon: RosterWeapon | undefined;
  if (lightCone) {
    const weaponRarity = numeric(lightCone.rarity);
    const stats = [...list(lightCone.attributes), ...list(lightCone.properties)]
      .map(entry => {
        const stat = record(entry);
        const label = text(stat?.name);
        const display = text(stat?.display);
        return label && display ? { label, value: display } : undefined;
      })
      .filter((stat): stat is RosterStat => Boolean(stat));
    const lightConeId = integer(lightCone.id, 0);
    weapon = {
      name: text(lightCone.name) ?? `#${slug}`,
      ...(lightConeId > 0 ? { icon: String(lightConeId) } : {}),
      level: clamp(integer(lightCone.level, 1), 1, 80),
      refinement: clamp(integer(lightCone.rank, 1), 1, 5),
      maxLevel: 80,
      ...(weaponRarity === undefined
        ? {}
        : { rarity: Math.trunc(weaponRarity) }),
      ...(stats.length ? { stats } : {}),
    };
  }

  const entries = list(character.skills)
    .map(record)
    .filter((skill): skill is UnknownRecord => Boolean(skill));
  const preferredTypes = ["Normal", "BPSkill", "Ultra", "Talent"];
  const selectedSkills: UnknownRecord[] = [];
  for (const type of preferredTypes) {
    const found = entries.find(skill => text(skill.type) === type);
    if (found) selectedSkills.push(found);
  }
  let skillEntries = selectedSkills
    .map(skill => ({ record: skill, level: integer(skill.level, 0) }))
    .filter(entry => entry.level > 0);
  if (skillEntries.length === 0) {
    const fallback: { record: UnknownRecord; level: number }[] = [];
    for (const skill of entries) {
      const type = text(skill.type);
      if (type === "Maze" || type === "MazeNormal") continue;
      const levelValue = integer(skill.level, 0);
      if (levelValue > 0) fallback.push({ record: skill, level: levelValue });
      if (fallback.length >= 4) break;
    }
    skillEntries = fallback;
  }
  const skillLevels = skillEntries.map(entry => entry.level);
  const skillDetails: RosterSkill[] = skillEntries.map(entry => {
    const maxLevel = numeric(entry.record.max_level);
    return {
      name: text(entry.record.name),
      kind: text(entry.record.type_text),
      level: entry.level,
      ...(maxLevel === undefined ? {} : { maxLevel: Math.trunc(maxLevel) }),
    };
  });

  const items = list(character.relics)
    .map(record)
    .filter((item): item is UnknownRecord => Boolean(item));
  const artifacts: RosterArtifact[] = items.map(item => {
    const rarity = numeric(item.rarity);
    const mainStat = affixStat(item.main_affix);
    const subStats = list(item.sub_affix)
      .map(affixStat)
      .filter((stat): stat is RosterStat => Boolean(stat));
    const slotType = integer(item.type, 0);
    const setId = text(item.set_id);
    let icon = text(item.icon);
    if (!icon && setId && slotType >= 1 && slotType <= 6) {
      icon = `icon/relic/${setId}_${slotType - 1}.png`;
    }
    const slotKey = hkrpgSlotIcons[slotType] as
      | RosterArtifactSlotKey
      | undefined;
    return {
      ...(slotKey ? { slotKey } : {}),
      ...(slotType >= 1 ? { slotNumber: slotType } : {}),
      slot: hkrpgSlotLabels[slotType],
      ...(icon ? { icon } : {}),
      ...(text(item.id) ? { itemId: text(item.id) } : {}),
      name: text(item.name),
      setName: text(item.set_name),
      ...(setId ? { setId } : {}),
      level: clamp(integer(item.level, 0), 0, 15),
      maxLevel: 15,
      ...(rarity === undefined ? {} : { rarity: Math.trunc(rarity) }),
      ...(mainStat ? { mainStat } : {}),
      ...(subStats.length ? { subStats } : {}),
    };
  });
  const itemLevels = artifacts.map(artifact => artifact.level);
  const setGroups = new Map<
    string,
    { count: number; twoPiece?: string; fourPiece?: string }
  >();
  for (const entry of list(character.relic_sets)) {
    const set = record(entry);
    const name = text(set?.name);
    const count = integer(set?.num, 0);
    if (!name || count <= 0) continue;
    const current = setGroups.get(name) ?? { count: 0 };
    current.count = Math.max(current.count, count);
    const description = text(set?.desc);
    if (count >= 4) {
      if (description) current.fourPiece = description;
    } else if (count >= 2 && description && !current.twoPiece) {
      current.twoPiece = description;
    }
    setGroups.set(name, current);
  }
  for (const artifact of artifacts) {
    const name = artifact.setName?.trim();
    if (!name || setGroups.has(name)) continue;
    setGroups.set(name, { count: 1 });
  }
  const setBonuses: RosterSetBonus[] = [...setGroups.entries()]
    .filter(([, group]) => group.count >= 2)
    .map(([name, group]) => ({
      name,
      count: group.count,
      ...(group.twoPiece ? { twoPiece: group.twoPiece } : {}),
      ...(group.fourPiece ? { fourPiece: group.fourPiece } : {}),
      ...(group.count >= 4
        ? group.fourPiece ?? group.twoPiece
          ? { activeDescription: group.fourPiece ?? group.twoPiece }
          : {}
        : group.twoPiece
        ? { activeDescription: group.twoPiece }
        : {}),
    }));
  const setOrder = [...setGroups.entries()]
    .filter(([, group]) => group.count > 0)
    .sort((left, right) => right[1].count - left[1].count)
    .map(([name]) => name);

  const base = {
    id: slug,
    name: text(character.name) ?? `#${slug}`,
    icon: slug,
    ...(rarityValue === undefined ? {} : { rarity: Math.trunc(rarityValue) }),
    ...(elementName ? { element: elementName } : {}),
    ...(text(record(character.path)?.name)
      ? { specialty: text(record(character.path)?.name) }
      : {}),
    level,
    maxLevel: 80,
    constellation,
    constellationMax: 6,
    weapon,
    skills: skillLevels.slice(0, 4),
    skillDetails,
    itemLevels,
    itemMax: 15,
    artifacts,
    ...(setOrder.length ? { itemSet: setOrder.slice(0, 2).join(" · ") } : {}),
    ...(setBonuses.length ? { setBonuses } : {}),
  };
  return finalizeRosterCharacter("hkrpg", base);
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

function napPropertyStat(value: unknown): RosterStat | undefined {
  const raw = record(value);
  const id = String(integer(raw?.PropertyId, 0));
  const meta = napProperties[id];
  const propertyValue = numeric(raw?.PropertyValue);
  if (!meta || propertyValue === undefined) return undefined;
  const displayValue = meta.percent ? propertyValue / 100 : propertyValue;
  return {
    key: inferStatKey(meta.name, meta.percent),
    label: meta.name,
    value: `${formatNumber(displayValue)}${meta.percent ? "%" : ""}`,
    rawValue: displayValue,
    percent: meta.percent,
  };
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
        icon: "wengine",
        level: weaponLevel,
        refinement: clamp(integer(weaponData.UpgradeLevel, 1), 1, 5),
        maxLevel: 60,
        ...(weaponMeta ? { rarity: weaponMeta.rarity } : {}),
      };
    }
  }

  const artifacts: RosterArtifact[] = list(agent.EquippedList)
    .map((entry, index): RosterArtifact | undefined => {
      const equipped = record(entry);
      const disc = record(equipped?.Equipment);
      if (!disc) return undefined;
      const discId = integer(disc.Id, 0);
      const discMeta = discId > 0 ? napDiscs[String(discId)] : undefined;
      const mainStat = napPropertyStat(list(disc.MainPropertyList)[0]);
      const subStats = list(disc.RandomPropertyList)
        .map(napPropertyStat)
        .filter((stat): stat is RosterStat => Boolean(stat));
      const slotNumber = integer(equipped?.Slot, 0) || index + 1;
      return {
        slotKey: "disc" as const,
        slotNumber,
        slot: `驱动盘 ${slotNumber}`,
        icon: "disc",
        ...(discId > 0 ? { itemId: String(discId) } : {}),
        ...(discMeta ? { setName: discMeta.setName } : {}),
        level: clamp(integer(disc.Level, 0), 0, 15),
        maxLevel: 15,
        ...(discMeta ? { rarity: discMeta.rarity } : {}),
        ...(mainStat ? { mainStat } : {}),
        ...(subStats.length ? { subStats } : {}),
      };
    })
    .filter((artifact): artifact is RosterArtifact => Boolean(artifact));
  const itemLevels = artifacts.map(artifact => artifact.level);
  const napSetGroups = new Map<string, number>();
  for (const artifact of artifacts) {
    const name = artifact.setName?.trim();
    if (!name) continue;
    napSetGroups.set(name, (napSetGroups.get(name) ?? 0) + 1);
  }
  const setBonuses: RosterSetBonus[] = [...napSetGroups.entries()]
    .filter(([, count]) => count >= 2)
    .map(([name, count]) => ({ name, count }));
  const napSetOrder = [...napSetGroups.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([name]) => name);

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
    icon: slug,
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
    skillDetails: skillLevels.map(skillLevel => ({
      level: skillLevel,
      maxLevel: 12,
    })),
    itemLevels,
    itemMax: 15,
    artifacts,
    ...(napSetOrder.length
      ? {
          itemSet: napSetOrder
            .slice(0, 2)
            .map(name => `${name} ×${napSetGroups.get(name) ?? 1}`)
            .join(" · "),
        }
      : {}),
    ...(setBonuses.length ? { setBonuses } : {}),
  };
  return finalizeRosterCharacter("nap", base);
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
