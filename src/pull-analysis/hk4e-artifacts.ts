import bundledArtifacts from "./hk4e-artifacts.tsv?raw";

export type Hk4eArtifactSlot =
  | "flower"
  | "plume"
  | "sands"
  | "goblet"
  | "circlet";

export type Hk4eArtifactSet = {
  id: string;
  name: string;
  twoPiece?: string;
  fourPiece?: string;
  pieces: Record<Hk4eArtifactSlot, string>;
};

const slotOrder: Hk4eArtifactSlot[] = [
  "flower",
  "plume",
  "sands",
  "goblet",
  "circlet",
];

function parseSets(): Hk4eArtifactSet[] {
  return bundledArtifacts
    .trim()
    .split("\n")
    .map(line => line.split("\t"))
    .filter(columns => /^[1-9]\d{3,5}$/.test(columns[0] ?? ""))
    .map(columns => {
      const pieces = Object.fromEntries(
        slotOrder.map((slot, index) => [
          slot,
          (columns[4 + index] ?? "").trim(),
        ])
      ) as Record<Hk4eArtifactSlot, string>;
      return {
        id: columns[0],
        name: (columns[1] ?? "").trim(),
        ...(columns[2]?.trim() ? { twoPiece: columns[2].trim() } : {}),
        ...(columns[3]?.trim() ? { fourPiece: columns[3].trim() } : {}),
        pieces,
      };
    });
}

export const hk4eArtifactSets = parseSets();

const setsById = new Map(hk4eArtifactSets.map(set => [set.id, set]));

export function hk4eArtifactSet(setId?: string) {
  return setId ? setsById.get(setId) : undefined;
}
