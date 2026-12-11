import type { Pull } from "./uigf";

// The standard warp pool is static enough to classify event-warp results:
// a five-star from the event pool is either the featured item or one of the
// standard five-stars. Names come from the game data in both supported
// languages; an unknown name is treated as featured rather than guessed.
const standardCharacters = new Set([
  "姬子",
  "瓦尔特",
  "布洛妮娅",
  "杰帕德",
  "克拉拉",
  "彦卿",
  "白露",
  "himeko",
  "welt",
  "bronya",
  "gepard",
  "clara",
  "yanqing",
  "bailu",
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

export function hkrpgFeatured(pull: Pull, pool?: string): boolean | undefined {
  if (pull.rank_type !== "5") return undefined;
  if (pool !== "11" && pool !== "12") return undefined;
  const name = normalizedName(pull);
  if (!name) return undefined;
  const standard = pool === "11" ? standardCharacters : standardLightCones;
  return standard.has(name) ? false : true;
}

export function hkrpgHardPity(pool?: string) {
  if (pool === "1" || pool === "11" || pool === "21") return 90;
  if (pool === "12" || pool === "22") return 80;
  if (pool === "2") return 50;
  return undefined;
}
