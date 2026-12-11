// HSR item IDs encode the asset kind: four-digit IDs are characters and
// 2xxxx IDs are light cones. Names and rarity come from the game cache itself,
// so no bundled catalog is needed.
export function hkrpgIconPath(itemId: string) {
  if (/^[1-9]\d{3}$/.test(itemId)) return `icon/character/${itemId}.png`;
  if (/^2\d{4}$/.test(itemId)) return `icon/light_cone/${itemId}.png`;
}
