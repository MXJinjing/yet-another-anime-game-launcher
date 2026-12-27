import type { Pull } from "./uigf";

// Character event warps draw off-banner five-stars from the customizable pool.
// Version 3.2 added Seele, Blade and Fu Xuan (10 candidates total); version 4.2
// added Yunli, Argenti and Silver Wolf (13 candidates total). Each joins the
// off-banner pool when its version maintenance starts (server offline before
// that), so earlier pulls of the same character on pool 11 are still UP results.
// Item IDs are authoritative; localized names are kept as a fallback for imported
// records, and an unknown item is treated as featured.
const launch = "2023-04-26 00:00:00";
const v3_2 = "2025-04-09 06:00:00";
const v4_2 = "2026-04-22 06:00:00";

const offBannerCharacterSince = new Map<string, string>([
  ["1003", launch],
  ["1004", launch],
  ["1101", launch],
  ["1104", launch],
  ["1107", launch],
  ["1209", launch],
  ["1211", launch],
  ["1102", v3_2],
  ["1205", v3_2],
  ["1208", v3_2],
  ["1221", v4_2],
  ["1302", v4_2],
  ["1006", v4_2],
]);

const offBannerCharacterNames = new Map<string, string>([
  ["姬子", "1003"],
  ["瓦尔特", "1004"],
  ["布洛妮娅", "1101"],
  ["杰帕德", "1104"],
  ["克拉拉", "1107"],
  ["彦卿", "1209"],
  ["白露", "1211"],
  ["希儿", "1102"],
  ["刃", "1205"],
  ["符玄", "1208"],
  ["云璃", "1221"],
  ["银枝", "1302"],
  ["银狼", "1006"],
  ["himeko", "1003"],
  ["welt", "1004"],
  ["bronya", "1101"],
  ["gepard", "1104"],
  ["clara", "1107"],
  ["yanqing", "1209"],
  ["bailu", "1211"],
  ["seele", "1102"],
  ["blade", "1205"],
  ["fu xuan", "1208"],
  ["yunli", "1221"],
  ["argenti", "1302"],
  ["silver wolf", "1006"],
]);

const standardLightConeIds = new Set([
  "23000",
  "23002",
  "23003",
  "23004",
  "23005",
  "23012",
  "23013",
]);

const standardLightCones = new Set([
  "银河铁道之夜",
  "无可取代的东西",
  "但战斗还未结束",
  "以世界之名",
  "制胜的瞬间",
  "时节不居",
  "如泥酣眠",
  "night on the milky way",
  "something irreplaceable",
  "but the battle isn't over",
  "in the name of the world",
  "moment of victory",
  "time waits for no one",
  "sleep like the dead",
]);

function normalizedName(pull: Pull) {
  return (pull.name ?? "")
    .trim()
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/\s+/g, " ");
}

function chinaTime(time: string, timezone: number) {
  const timeMs = Date.parse(time.replace(" ", "T") + "Z");
  if (!Number.isFinite(timeMs)) return undefined;
  return new Date(timeMs + (8 - timezone) * 3600000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

export function hkrpgFeatured(
  pull: Pull,
  pool?: string,
  timezone = 8
): boolean | undefined {
  if (pull.rank_type !== "5") return undefined;
  if (pool !== "11" && pool !== "12") return undefined;
  if (pool === "12") {
    if (standardLightConeIds.has(pull.item_id)) return false;
    const name = normalizedName(pull);
    if (!name) return true;
    return standardLightCones.has(name) ? false : true;
  }

  const name = normalizedName(pull);
  const candidateId = offBannerCharacterSince.has(pull.item_id)
    ? pull.item_id
    : offBannerCharacterNames.get(name) ?? undefined;
  if (!candidateId) return true;
  const since = offBannerCharacterSince.get(candidateId) ?? launch;
  const china = chinaTime(pull.time, timezone);
  return china === undefined ? false : china < since;
}

export function hkrpgHardPity(pool?: string) {
  if (pool === "1" || pool === "11" || pool === "21") return 90;
  if (pool === "12" || pool === "22") return 80;
  if (pool === "2") return 50;
  return undefined;
}
