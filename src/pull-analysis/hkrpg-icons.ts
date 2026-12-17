// HSR item IDs encode the asset kind: four-digit IDs are characters and
// 2xxxx IDs are light cones. Names and rarity come from the game cache itself,
// so no bundled catalog is needed.
export type HkrpgIconKind = "character" | "light_cone";

export function hkrpgIconKind(itemId: string): HkrpgIconKind | undefined {
  if (/^[1-9]\d{3}$/.test(itemId)) return "character";
  if (/^2\d{4}$/.test(itemId)) return "light_cone";
}

export function hkrpgIconPath(itemId: string) {
  const kind = hkrpgIconKind(itemId);
  return kind ? `icon/${kind}/${itemId}.png` : undefined;
}
