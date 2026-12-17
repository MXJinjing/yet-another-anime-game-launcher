import { wikiCatalog } from "@src/constants/yaaglm-config.secret.json";
import bundledCatalog from "./hkrpg-catalog.tsv?raw";
import type { HkrpgIconKind } from "./hkrpg-icons";
import { hkrpgIconKind } from "./hkrpg-icons";
import { isOfficialIconUrl } from "./wiki-catalog";

export type HkrpgCatalogItem = {
  id: string;
  kind: HkrpgIconKind;
  icon: string;
};

const pathPattern = /^\/[A-Za-z0-9_./%~+-]+$/;
const iconBases = wikiCatalog.iconBases as Record<string, string>;

function resolveIconUrl(source: string, path: string) {
  if (!Object.prototype.hasOwnProperty.call(iconBases, source)) return;
  if (!pathPattern.test(path)) return;
  try {
    const url = new URL(iconBases[source] + path);
    if (!isOfficialIconUrl(url.href)) return;
    return url.href;
  } catch {
    return;
  }
}

function parseItem(line: string): HkrpgCatalogItem {
  const [id, kindValue, source, path] = line.split("\t");
  if (!id || !/^[1-9]\d{0,9}$/.test(id)) throw new Error("Invalid item ID");
  const kind = hkrpgIconKind(id);
  if (!kind || kind !== kindValue) throw new Error("Invalid item kind");
  if (!source || !path) throw new Error("Invalid item icon");
  const icon = resolveIconUrl(source, path);
  if (!icon) throw new Error("Invalid item icon URL");
  return { id, kind, icon };
}

const items = bundledCatalog
  .trim()
  .split("\n")
  .filter(line => line.trim() && !line.startsWith("#"))
  .map(parseItem);

if (new Set(items.map(item => item.id)).size !== items.length)
  throw new Error("Duplicate item ID");

const byId = new Map(items.map(item => [item.id, item.icon]));

export const initialHkrpgCatalog = { items };

export function hkrpgCatalogIcon(itemId: string) {
  return byId.get(itemId);
}
