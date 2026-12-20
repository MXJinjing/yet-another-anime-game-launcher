import {
  readFile,
  removeFileIfExists,
  resolve,
  writeFile,
} from "@platform/neutralino";
import {
  hk4eCharacterStats,
  hk4eCharacterTalents,
  mergeHk4eCharacterData,
  type Hk4eCharacterStats,
  type Hk4ePromoteBonus,
  type Hk4ePromoteKey,
  type Hk4eTalentKind,
  type Hk4eTalentRow,
  type Hk4eTalentScaling,
} from "./damage-data";

const remoteAvatarURLPrefix = "https://gi.yatta.moe/api/v2/chs/avatar/";
const cachePath = "roster-analysis-hk4e-characters.json";
const requestTimeoutMs = 8000;
const maxResponseLength = 500_000;
const maximumTalentLevel = 15;
const maximumPromoteLevel = 6;

export type ParsedHk4eCharacter = {
  id: string;
  stats?: Hk4eCharacterStats;
  talents: Hk4eTalentRow[];
};

type StoredCharacter = ParsedHk4eCharacter & {
  fetchedAt: number;
};

type StoredCache = {
  version: 1;
  characters: Record<string, StoredCharacter>;
};

type ExpressionToken =
  | { kind: "number"; value: number }
  | { kind: "param"; index: number; percent: boolean }
  | { kind: "op"; value: "+" | "*" };

const promoteKeysByProp: Record<string, Hk4ePromoteKey> = {
  FIGHT_PROP_BASE_HP: "baseHp",
  FIGHT_PROP_BASE_ATTACK: "baseAtk",
  FIGHT_PROP_BASE_DEFENSE: "baseDef",
  FIGHT_PROP_HP_PERCENT: "hpPercent",
  FIGHT_PROP_ATTACK_PERCENT: "atkPercent",
  FIGHT_PROP_DEFENSE_PERCENT: "defPercent",
  FIGHT_PROP_CRITICAL: "critRate",
  FIGHT_PROP_CRITICAL_HURT: "critDmg",
  FIGHT_PROP_CHARGE_EFFICIENCY: "energyRecharge",
  FIGHT_PROP_ELEMENT_MASTERY: "elementalMastery",
  FIGHT_PROP_HEAL_ADD: "healingBonus",
  FIGHT_PROP_PHYSICAL_ADD_HURT: "physicalBonus",
};

const percentPromoteKeys = new Set<Hk4ePromoteKey>([
  "hpPercent",
  "atkPercent",
  "defPercent",
  "critRate",
  "critDmg",
  "energyRecharge",
  "healingBonus",
  "dmgBonus",
  "physicalBonus",
]);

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

const excludedTalentLabel =
  /提升|提高|加成|增加|降低|减少|减免|吸收|护盾|治疗|回复|恢复|消耗|冷却|概率|上限|能量|体力|抗性|充能|附着|产生|获得|转化/;

let storedCharacters: Record<string, StoredCharacter> | undefined;
let storedLoading: Promise<Record<string, StoredCharacter>> | undefined;
let writeQueue: Promise<void> = Promise.resolve();
const appliedCharacters = new Set<string>();
const inflight = new Map<string, Promise<boolean>>();

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  return value as Record<string, unknown>;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function finiteNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function positiveNumber(value: unknown) {
  const parsed = finiteNumber(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

function roundStat(value: number) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function isHk4eCharacterId(value: string) {
  return /^100\d{5}$/.test(value);
}

function promoteKeyFor(prop: string): Hk4ePromoteKey | undefined {
  const mapped = promoteKeysByProp[prop];
  if (mapped) return mapped;
  if (prop.endsWith("_ADD_HURT") && prop !== "FIGHT_PROP_PHYSICAL_ADD_HURT")
    return "dmgBonus";
  return undefined;
}

function parseStats(
  data: Record<string, unknown>,
  characterId: string
): Hk4eCharacterStats | undefined {
  const upgrade = record(data.upgrade);
  let curve: "S4" | "S5" | undefined;
  let initHp: number | undefined;
  let initAtk: number | undefined;
  let initDef: number | undefined;

  for (const rawProp of list(upgrade?.prop)) {
    const prop = record(rawProp);
    if (!prop) continue;
    const kind = typeof prop.type === "string" ? prop.type : "";
    const curveMatch = /_S([45])$/.exec(kind);
    if (curveMatch && !curve) curve = curveMatch[1] === "4" ? "S4" : "S5";
    const value = positiveNumber(prop.initValue);
    if (value === undefined) continue;
    if (prop.propType === "FIGHT_PROP_BASE_HP") initHp = value;
    else if (prop.propType === "FIGHT_PROP_BASE_ATTACK") initAtk = value;
    else if (prop.propType === "FIGHT_PROP_BASE_DEFENSE") initDef = value;
  }

  if (initHp === undefined || initAtk === undefined || initDef === undefined)
    return undefined;

  const promote: Hk4ePromoteBonus[] = Array.from(
    { length: maximumPromoteLevel + 1 },
    () => ({})
  );
  for (const rawPromote of list(upgrade?.promote)) {
    const entry = record(rawPromote);
    if (!entry) continue;
    const levelValue = finiteNumber(entry.promoteLevel);
    if (
      levelValue === undefined ||
      !Number.isInteger(levelValue) ||
      levelValue < 0 ||
      levelValue > maximumPromoteLevel
    )
      continue;
    const addProps = record(entry.addProps);
    if (!addProps) continue;
    const bonus: Hk4ePromoteBonus = {};
    for (const [prop, rawValue] of Object.entries(addProps)) {
      const key = promoteKeyFor(prop);
      if (!key) continue;
      const value = finiteNumber(rawValue);
      if (value === undefined) continue;
      bonus[key] = roundStat(percentPromoteKeys.has(key) ? value * 100 : value);
    }
    promote[Math.trunc(levelValue)] = bonus;
  }

  return {
    id: characterId,
    curve: curve ?? "S5",
    initHp,
    initAtk,
    initDef,
    promote,
  };
}

function parseScalingExpression(raw: string) {
  let expression = raw.trim();
  let scaling: Hk4eTalentScaling = "atk";
  const suffixes: [string, Hk4eTalentScaling][] = [
    ["生命值上限", "hp"],
    ["生命值", "hp"],
    ["防御力", "def"],
    ["攻击力", "atk"],
  ];
  for (const [suffix, value] of suffixes) {
    if (!expression.endsWith(suffix)) continue;
    scaling = value;
    expression = expression.slice(0, -suffix.length).trim();
    break;
  }
  return { expression, scaling };
}

function tokenizeTalentExpression(
  expression: string
): ExpressionToken[] | undefined {
  const normalized = expression.replace(/\s+/g, "");
  if (!normalized) return undefined;
  const tokens: ExpressionToken[] = [];
  const pattern = /\{param(\d+):([^}]+)\}|(\d+(?:\.\d+)?)|([+*])/g;
  let cursor = 0;
  let match = pattern.exec(normalized);
  while (match) {
    if (match.index !== cursor) return undefined;
    cursor = match.index + match[0].length;
    if (match[1] !== undefined) {
      const index = Number(match[1]) - 1;
      const format = match[2].trim();
      if (!Number.isInteger(index) || index < 0 || !format) return undefined;
      tokens.push({
        kind: "param",
        index,
        percent: format.endsWith("P"),
      });
    } else if (match[3] !== undefined) {
      const value = Number(match[3]);
      if (!Number.isFinite(value)) return undefined;
      tokens.push({ kind: "number", value });
    } else if (match[4] !== undefined) {
      tokens.push({ kind: "op", value: match[4] as "+" | "*" });
    }
    match = pattern.exec(normalized);
  }
  if (
    cursor !== normalized.length ||
    !tokens.length ||
    !tokens.some(token => token.kind === "param" && token.percent)
  )
    return undefined;
  return tokens;
}

function evaluateTokens(
  tokens: readonly ExpressionToken[],
  params: readonly (number | undefined)[]
): number | undefined {
  let position = 0;

  const readFactor = (): number | undefined => {
    const token = tokens[position];
    if (!token) return undefined;
    if (token.kind === "number") {
      position++;
      return token.value;
    }
    if (token.kind === "param") {
      position++;
      const value = params[token.index];
      if (value === undefined || !Number.isFinite(value)) return undefined;
      return token.percent ? value * 100 : value;
    }
    return undefined;
  };

  const readTerm = (): number | undefined => {
    let value = readFactor();
    if (value === undefined) return undefined;
    let token = tokens[position];
    while (token && token.kind === "op" && token.value === "*") {
      position++;
      const next = readFactor();
      if (next === undefined) return undefined;
      value *= next;
      token = tokens[position];
    }
    return value;
  };

  const readSum = (): number | undefined => {
    let value = readTerm();
    if (value === undefined) return undefined;
    let token = tokens[position];
    while (token && token.kind === "op" && token.value === "+") {
      position++;
      const next = readTerm();
      if (next === undefined) return undefined;
      value += next;
      token = tokens[position];
    }
    return value;
  };

  const value = readSum();
  if (
    value === undefined ||
    position !== tokens.length ||
    !Number.isFinite(value)
  )
    return undefined;
  return value;
}

function parseTalentRows(
  characterId: string,
  skillId: string,
  talentName: string,
  kind: Hk4eTalentKind,
  rawTalent: Record<string, unknown>
): Hk4eTalentRow[] {
  const promote = record(rawTalent.promote);
  if (!promote) return [];
  const levelOne = record(promote["1"]);
  const description = list(levelOne?.description);
  const rows: Hk4eTalentRow[] = [];
  const seen = new Set<string>();
  for (const rawLine of description) {
    if (typeof rawLine !== "string") continue;
    const separator = rawLine.indexOf("|");
    if (separator <= 0) continue;
    const label = rawLine.slice(0, separator).trim();
    if (!label || label.length > 80) continue;
    if (!label.includes("伤害") && !label.includes("射击")) continue;
    if (excludedTalentLabel.test(label)) continue;
    const rawExpression = rawLine.slice(separator + 1).trim();
    const { expression, scaling } = parseScalingExpression(rawExpression);
    const tokens = tokenizeTalentExpression(expression);
    if (!tokens) continue;
    const multipliers: number[] = [];
    let valid = true;
    for (let level = 1; level <= maximumTalentLevel; level++) {
      const levelData = record(promote[String(level)]);
      if (!levelData) {
        valid = false;
        break;
      }
      const params = list(levelData.params).map(value => finiteNumber(value));
      const value = evaluateTokens(tokens, params);
      if (value === undefined) {
        valid = false;
        break;
      }
      multipliers.push(Math.round(value * 100) / 100);
    }
    if (!valid || !multipliers.some(value => value > 0)) continue;
    const rowKey = `${label}:${scaling}`;
    if (seen.has(rowKey)) continue;
    seen.add(rowKey);
    rows.push({
      characterId,
      skillId,
      kind,
      talentName,
      label,
      scaling,
      multipliers,
    });
  }
  return rows;
}

function parseTalents(
  data: Record<string, unknown>,
  characterId: string
): Hk4eTalentRow[] {
  const rawTalents = record(data.talent);
  if (!rawTalents) return [];
  const entries = Object.entries(rawTalents)
    .map(([key, value]) => ({ key, raw: record(value) }))
    .filter((entry): entry is { key: string; raw: Record<string, unknown> } =>
      Boolean(entry.raw)
    )
    .sort((left, right) => {
      const leftKey = Number(left.key);
      const rightKey = Number(right.key);
      if (
        Number.isFinite(leftKey) &&
        Number.isFinite(rightKey) &&
        leftKey !== rightKey
      )
        return leftKey - rightKey;
      return left.key.localeCompare(right.key);
    });

  let normal: Hk4eTalentRow[] | undefined;
  let skill: Hk4eTalentRow[] | undefined;
  let burst: Hk4eTalentRow[] | undefined;

  for (const { key, raw } of entries) {
    if (!record(raw.promote)) continue;
    const rawSkillId = finiteNumber(raw.skillId);
    if (
      rawSkillId === undefined ||
      !Number.isInteger(rawSkillId) ||
      rawSkillId <= 0
    )
      continue;
    const skillId = String(Math.trunc(rawSkillId));
    const talentName = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!talentName) continue;
    const rawType = finiteNumber(raw.type);
    let kind: Hk4eTalentKind | undefined;
    if (key === "0" && !normal) kind = "normal";
    else if (rawType === 1 && !burst) kind = "burst";
    else if (key !== "0" && rawType !== 1 && !skill) kind = "skill";
    if (!kind) continue;
    const rows = parseTalentRows(characterId, skillId, talentName, kind, raw);
    if (!rows.length) continue;
    if (kind === "normal") normal = rows;
    else if (kind === "skill") skill = rows;
    else burst = rows;
  }

  return [...(normal ?? []), ...(skill ?? []), ...(burst ?? [])];
}

export function parseRemoteHk4eCharacter(
  payload: unknown
): ParsedHk4eCharacter {
  const root = record(payload);
  const data = record(root?.data);
  if (!data) throw new Error("Invalid remote character");
  const rawId = finiteNumber(data.id);
  const id =
    rawId !== undefined && Number.isInteger(rawId)
      ? String(Math.trunc(rawId))
      : "";
  if (!isHk4eCharacterId(id)) throw new Error("Invalid remote character");
  const stats = parseStats(data, id);
  const talents = parseTalents(data, id);
  if (!stats && !talents.length)
    throw new Error("Remote character has no usable data");
  return { id, ...(stats ? { stats } : {}), talents };
}

function sanitizeStats(
  value: unknown,
  characterId: string
): Hk4eCharacterStats | undefined {
  const raw = record(value);
  if (!raw || raw.id !== characterId) return undefined;
  const curve =
    raw.curve === "S4" || raw.curve === "S5" ? raw.curve : undefined;
  const initHp = positiveNumber(raw.initHp);
  const initAtk = positiveNumber(raw.initAtk);
  const initDef = positiveNumber(raw.initDef);
  if (
    !curve ||
    initHp === undefined ||
    initAtk === undefined ||
    initDef === undefined ||
    !Array.isArray(raw.promote)
  )
    return undefined;
  const promote = raw.promote.slice(0, maximumPromoteLevel + 1).map(item => {
    const bonus: Hk4ePromoteBonus = {};
    const rawBonus = record(item);
    if (!rawBonus) return bonus;
    for (const key of promoteKeys) {
      const parsed = finiteNumber(rawBonus[key]);
      if (parsed !== undefined) bonus[key] = parsed;
    }
    return bonus;
  });
  if (!promote.length) return undefined;
  while (promote.length <= maximumPromoteLevel) promote.push({});
  return { id: characterId, curve, initHp, initAtk, initDef, promote };
}

function sanitizeTalents(
  value: unknown,
  characterId: string
): Hk4eTalentRow[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows: Hk4eTalentRow[] = [];
  for (const item of value) {
    const raw = record(item);
    if (!raw || raw.characterId !== characterId) continue;
    const skillId =
      typeof raw.skillId === "string" && /^\d+$/.test(raw.skillId)
        ? raw.skillId
        : undefined;
    const kind =
      typeof raw.kind === "string" &&
      talentKinds.has(raw.kind as Hk4eTalentKind)
        ? (raw.kind as Hk4eTalentKind)
        : undefined;
    const scaling =
      typeof raw.scaling === "string" &&
      talentScalings.has(raw.scaling as Hk4eTalentScaling)
        ? (raw.scaling as Hk4eTalentScaling)
        : undefined;
    const talentName =
      typeof raw.talentName === "string" ? raw.talentName.trim() : "";
    const label = typeof raw.label === "string" ? raw.label.trim() : "";
    if (!skillId || !kind || !scaling || !talentName || !label) continue;
    if (!Array.isArray(raw.multipliers) || raw.multipliers.length !== 15)
      continue;
    const multipliers = raw.multipliers.map(value => finiteNumber(value));
    if (multipliers.some(value => value === undefined)) continue;
    rows.push({
      characterId,
      skillId,
      kind,
      talentName,
      label,
      scaling,
      multipliers: multipliers as number[],
    });
  }
  return rows.length ? rows : undefined;
}

function parseStoredCache(value: unknown): Record<string, StoredCharacter> {
  const root = record(value);
  if (!root || root.version !== 1) return {};
  const rawCharacters = record(root.characters);
  if (!rawCharacters) return {};
  const characters: Record<string, StoredCharacter> = {};
  for (const [characterId, rawEntry] of Object.entries(rawCharacters)) {
    if (!isHk4eCharacterId(characterId)) continue;
    const entry = record(rawEntry);
    if (!entry) continue;
    const stats = sanitizeStats(entry.stats, characterId);
    const talents = sanitizeTalents(entry.talents, characterId);
    if (!stats && !talents?.length) continue;
    const fetchedAt =
      typeof entry.fetchedAt === "number" && Number.isFinite(entry.fetchedAt)
        ? entry.fetchedAt
        : 0;
    characters[characterId] = {
      id: characterId,
      fetchedAt,
      ...(stats ? { stats } : {}),
      talents: talents ?? [],
    };
  }
  return characters;
}

function loadStoredCharacters(): Promise<Record<string, StoredCharacter>> {
  if (storedCharacters) return Promise.resolve(storedCharacters);
  if (storedLoading) return storedLoading;
  storedLoading = (async () => {
    if (typeof Neutralino === "undefined") return {};
    try {
      const parsed = JSON.parse(await readFile(cachePath)) as unknown;
      return parseStoredCache(parsed);
    } catch {
      return {};
    }
  })().then(characters => {
    storedCharacters = characters;
    return characters;
  });
  return storedLoading;
}

function queueWriteCache(characterId: string, character: StoredCharacter) {
  if (typeof Neutralino === "undefined") return Promise.resolve();
  writeQueue = writeQueue
    .then(async () => {
      const cache = await loadStoredCharacters();
      cache[characterId] = character;
      const pending = `${cachePath}.${crypto.randomUUID()}.tmp`;
      const payload: StoredCache = { version: 1, characters: cache };
      try {
        await writeFile(pending, JSON.stringify(payload));
        await Neutralino.filesystem.moveFile(
          resolve(pending),
          resolve(cachePath)
        );
      } catch {
        await removeFileIfExists(pending).catch(() => undefined);
      }
    })
    .catch(() => undefined);
  return writeQueue;
}

async function fetchRemoteCharacter(characterId: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await fetch(`${remoteAvatarURLPrefix}${characterId}`, {
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("Remote character request failed");
    const body = await response.text();
    if (body.length > maxResponseLength)
      throw new Error("Remote character response is too large");
    return parseRemoteHk4eCharacter(JSON.parse(body) as unknown);
  } finally {
    clearTimeout(timeout);
  }
}

export function needsHk4eCharacterRefresh(characterId: string) {
  if (!isHk4eCharacterId(characterId)) return false;
  return (
    hk4eCharacterTalents(characterId).length === 0 ||
    !hk4eCharacterStats(characterId)
  );
}

export function loadHk4eCharacterData(characterId: string): Promise<boolean> {
  if (
    !isHk4eCharacterId(characterId) ||
    !needsHk4eCharacterRefresh(characterId) ||
    appliedCharacters.has(characterId)
  )
    return Promise.resolve(false);
  const pending = inflight.get(characterId);
  if (pending) return pending;
  const task = (async () => {
    const stored = (await loadStoredCharacters())[characterId];
    if (stored) {
      mergeHk4eCharacterData(characterId, stored);
      if (!needsHk4eCharacterRefresh(characterId)) {
        appliedCharacters.add(characterId);
        return true;
      }
    }
    try {
      const remote = await fetchRemoteCharacter(characterId);
      mergeHk4eCharacterData(characterId, remote);
      appliedCharacters.add(characterId);
      await queueWriteCache(characterId, {
        ...remote,
        fetchedAt: Date.now(),
      });
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    inflight.delete(characterId);
  });
  inflight.set(characterId, task);
  return task;
}
