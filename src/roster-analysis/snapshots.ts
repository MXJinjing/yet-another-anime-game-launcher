import { readFile } from "@platform/neutralino";
import { replaceLocalFile } from "../pull-analysis/local";
import type {
  RosterArtifact,
  RosterCharacter,
  RosterGame,
  RosterGrade,
  RosterResult,
  RosterStat,
} from "./types";

const snapshotPath = "roster-analysis-snapshots-v1.json";
const maxSnapshotsPerAccount = 10;

export type RosterSnapshotArtifact = {
  slotKey?: string;
  slotNumber?: number;
  slot?: string;
  icon?: string;
  name?: string;
  setName?: string;
  level: number;
  maxLevel: number;
  score?: number;
  mainStat?: RosterStat;
  subStats?: RosterStat[];
};

export type RosterSnapshotWeapon = {
  name: string;
  icon?: string;
  level: number;
  reflection?: number;
  refinement: number;
  rarity?: number;
};

export type RosterSnapshotCharacter = {
  id: string;
  name: string;
  icon?: string;
  level: number;
  score: number;
  grade: RosterGrade;
  gearScore: number;
  mainStatScore: number;
  substatScore: number;
  setScore: number;
  effectiveRolls: number;
  weapon?: RosterSnapshotWeapon;
  artifacts: RosterSnapshotArtifact[];
};

export type RosterSnapshot = {
  capturedAt: number;
  totalScore: number;
  characters: RosterSnapshotCharacter[];
};

export type RosterSnapshotStore = {
  version: 1;
  entries: Record<string, RosterSnapshot[]>;
};

export type RosterArtifactChange = {
  kind: "added" | "removed" | "changed";
  slotKey?: string;
  slotNumber?: number;
  slot?: string;
  before?: RosterSnapshotArtifact;
  after?: RosterSnapshotArtifact;
  scoreDelta: number;
};

export type RosterCharacterDiff = {
  id: string;
  name: string;
  status: "new" | "removed" | "changed";
  scoreDelta: number;
  gearDelta: number;
  artifactChanges: RosterArtifactChange[];
};

export type RosterSnapshotDiff = {
  previousCapturedAt: number;
  currentCapturedAt: number;
  totalScoreDelta: number;
  characters: RosterCharacterDiff[];
};

function snapshotArtifact(artifact: RosterArtifact): RosterSnapshotArtifact {
  return {
    ...(artifact.slotKey ? { slotKey: artifact.slotKey } : {}),
    ...(artifact.slotNumber === undefined
      ? {}
      : { slotNumber: artifact.slotNumber }),
    ...(artifact.slot ? { slot: artifact.slot } : {}),
    ...(artifact.icon ? { icon: artifact.icon } : {}),
    ...(artifact.name ? { name: artifact.name } : {}),
    ...(artifact.setName ? { setName: artifact.setName } : {}),
    level: artifact.level,
    maxLevel: artifact.maxLevel,
    ...(artifact.score === undefined ? {} : { score: artifact.score }),
    ...(artifact.mainStat ? { mainStat: artifact.mainStat } : {}),
    ...(artifact.subStats?.length ? { subStats: artifact.subStats } : {}),
  };
}

function snapshotCharacter(
  character: RosterCharacter
): RosterSnapshotCharacter {
  const build = character.build;
  return {
    id: character.id,
    name: character.name,
    ...(character.icon ? { icon: character.icon } : {}),
    level: character.level,
    score: character.score,
    grade: character.grade,
    gearScore: build?.gearScore ?? 0,
    mainStatScore: build?.mainStatScore ?? 0,
    substatScore: build?.substatScore ?? 0,
    setScore: build?.setScore ?? 0,
    effectiveRolls: build?.effectiveRolls ?? 0,
    ...(character.weapon
      ? {
          weapon: {
            name: character.weapon.name,
            ...(character.weapon.icon ? { icon: character.weapon.icon } : {}),
            level: character.weapon.level,
            refinement: character.weapon.refinement,
            ...(character.weapon.rarity === undefined
              ? {}
              : { rarity: character.weapon.rarity }),
          },
        }
      : {}),
    artifacts: (character.artifacts ?? []).map(snapshotArtifact),
  };
}

export function buildRosterSnapshot(result: RosterResult): RosterSnapshot {
  const characters = result.characters
    .map(snapshotCharacter)
    .sort((left, right) => left.id.localeCompare(right.id));
  return {
    capturedAt: result.fetchedAt || Date.now(),
    totalScore: characters.reduce((sum, character) => sum + character.score, 0),
    characters,
  };
}

function artifactSignature(artifact: RosterSnapshotArtifact) {
  const statText = (stat?: RosterStat) =>
    stat ? `${stat.label}:${stat.value}` : "";
  const subs = (artifact.subStats ?? [])
    .map(stat => `${stat.label}:${stat.value}`)
    .sort()
    .join(",");
  return [
    artifact.slotNumber ?? "",
    artifact.slotKey ?? "",
    artifact.icon ?? "",
    artifact.name ?? "",
    artifact.setName ?? "",
    artifact.level,
    statText(artifact.mainStat),
    subs,
  ].join("|");
}

export function snapshotFingerprint(snapshot: RosterSnapshot) {
  return JSON.stringify(
    snapshot.characters.map(character => ({
      id: character.id,
      level: character.level,
      score: character.score,
      gearScore: character.gearScore,
      weapon: character.weapon
        ? [
            character.weapon.name,
            character.weapon.level,
            character.weapon.refinement,
          ]
        : null,
      artifacts: character.artifacts
        .map(artifact => [
          artifact.slotKey ?? artifact.slotNumber ?? "",
          artifactSignature(artifact),
          artifact.score ?? 0,
        ])
        .sort(),
    }))
  );
}

function artifactSlotKey(artifact: RosterSnapshotArtifact, index: number) {
  if (artifact.slotNumber !== undefined) return `slot:${artifact.slotNumber}`;
  if (artifact.slotKey) return artifact.slotKey;
  if (artifact.slot) return `label:${artifact.slot}`;
  return `index:${index}`;
}

function diffArtifacts(
  previous: RosterSnapshotArtifact[],
  current: RosterSnapshotArtifact[]
) {
  const changes: RosterArtifactChange[] = [];
  const previousMap = new Map(
    previous.map((artifact, index) => [
      artifactSlotKey(artifact, index),
      artifact,
    ])
  );
  const currentMap = new Map(
    current.map((artifact, index) => [
      artifactSlotKey(artifact, index),
      artifact,
    ])
  );
  for (const [key, after] of currentMap) {
    const before = previousMap.get(key);
    if (!before) {
      changes.push({
        kind: "added",
        ...(after.slotKey ? { slotKey: after.slotKey } : {}),
        ...(after.slotNumber === undefined
          ? {}
          : { slotNumber: after.slotNumber }),
        ...(after.slot ? { slot: after.slot } : {}),
        after,
        scoreDelta: after.score ?? 0,
      });
      continue;
    }
    if (artifactSignature(before) === artifactSignature(after)) continue;
    changes.push({
      kind: "changed",
      ...(after.slotKey ? { slotKey: after.slotKey } : {}),
      ...(after.slotNumber === undefined
        ? {}
        : { slotNumber: after.slotNumber }),
      ...(after.slot ? { slot: after.slot } : {}),
      before,
      after,
      scoreDelta: (after.score ?? 0) - (before.score ?? 0),
    });
  }
  for (const [key, before] of previousMap) {
    if (currentMap.has(key)) continue;
    changes.push({
      kind: "removed",
      ...(before.slotKey ? { slotKey: before.slotKey } : {}),
      ...(before.slotNumber === undefined
        ? {}
        : { slotNumber: before.slotNumber }),
      ...(before.slot ? { slot: before.slot } : {}),
      before,
      scoreDelta: -(before.score ?? 0),
    });
  }
  return changes;
}

export function diffRosterSnapshots(
  previous: RosterSnapshot,
  current: RosterSnapshot
): RosterSnapshotDiff {
  const characters: RosterCharacterDiff[] = [];
  const previousCharacters = new Map(
    previous.characters.map(character => [character.id, character])
  );
  const currentCharacters = new Map(
    current.characters.map(character => [character.id, character])
  );
  for (const [id, after] of currentCharacters) {
    const before = previousCharacters.get(id);
    if (!before) {
      characters.push({
        id,
        name: after.name,
        status: "new",
        scoreDelta: after.score,
        gearDelta: after.gearScore,
        artifactChanges: after.artifacts.map((artifact, index) => ({
          kind: "added",
          ...(artifact.slotKey ? { slotKey: artifact.slotKey } : {}),
          ...(artifact.slotNumber === undefined
            ? {}
            : { slotNumber: artifact.slotNumber }),
          ...(artifact.slot ? { slot: artifact.slot } : {}),
          after: artifact,
          scoreDelta: artifact.score ?? 0,
        })),
      });
      continue;
    }
    const artifactChanges = diffArtifacts(before.artifacts, after.artifacts);
    const scoreDelta = after.score - before.score;
    const gearDelta = after.gearScore - before.gearScore;
    if (
      artifactChanges.length ||
      scoreDelta !== 0 ||
      gearDelta !== 0 ||
      before.level !== after.level
    ) {
      characters.push({
        id,
        name: after.name,
        status: "changed",
        scoreDelta,
        gearDelta,
        artifactChanges,
      });
    }
  }
  for (const [id, before] of previousCharacters) {
    if (currentCharacters.has(id)) continue;
    characters.push({
      id,
      name: before.name,
      status: "removed",
      scoreDelta: -before.score,
      gearDelta: -before.gearScore,
      artifactChanges: before.artifacts.map((artifact, index) => ({
        kind: "removed",
        ...(artifact.slotKey ? { slotKey: artifact.slotKey } : {}),
        ...(artifact.slotNumber === undefined
          ? {}
          : { slotNumber: artifact.slotNumber }),
        ...(artifact.slot ? { slot: artifact.slot } : {}),
        before: artifact,
        scoreDelta: -(artifact.score ?? 0),
      })),
    });
  }
  characters.sort(
    (left, right) =>
      Math.abs(right.scoreDelta) - Math.abs(left.scoreDelta) ||
      left.name.localeCompare(right.name)
  );
  return {
    previousCapturedAt: previous.capturedAt,
    currentCapturedAt: current.capturedAt,
    totalScoreDelta: current.totalScore - previous.totalScore,
    characters,
  };
}

export function accountSnapshotKey(game: RosterGame, uid: string) {
  return `${game}:${uid}`;
}

export function applySnapshotToStore(
  store: RosterSnapshotStore,
  key: string,
  snapshot: RosterSnapshot
) {
  const list = store.entries[key] ?? [];
  const latest = list[list.length - 1];
  const same = latest
    ? snapshotFingerprint(latest) === snapshotFingerprint(snapshot)
    : false;
  if (same) {
    const previous = list.length >= 2 ? list[list.length - 2] : undefined;
    return { store, saved: false, previous, totalSnapshots: list.length };
  }
  const nextList = [...list, snapshot].slice(-maxSnapshotsPerAccount);
  const nextStore: RosterSnapshotStore = {
    version: 1,
    entries: { ...store.entries, [key]: nextList },
  };
  return {
    store: nextStore,
    saved: true,
    previous: latest,
    totalSnapshots: nextList.length,
  };
}

export async function readRosterSnapshotStore(): Promise<RosterSnapshotStore> {
  try {
    const raw = JSON.parse(await readFile(snapshotPath)) as unknown;
    if (
      raw &&
      typeof raw === "object" &&
      (raw as { version?: unknown }).version === 1 &&
      (raw as { entries?: unknown }).entries &&
      typeof (raw as { entries?: unknown }).entries === "object"
    ) {
      return raw as RosterSnapshotStore;
    }
  } catch {
    // No readable snapshot file yet.
  }
  return { version: 1, entries: {} };
}

export async function recordRosterSnapshot(result: RosterResult) {
  const key = accountSnapshotKey(result.game, result.profile.uid);
  const snapshot = buildRosterSnapshot(result);
  const store = await readRosterSnapshotStore();
  const applied = applySnapshotToStore(store, key, snapshot);
  if (applied.saved) {
    try {
      await replaceLocalFile(snapshotPath, JSON.stringify(applied.store));
    } catch {
      // Snapshot history is best effort; roster loading must still succeed.
    }
  }
  const diff = applied.previous
    ? diffRosterSnapshots(applied.previous, snapshot)
    : undefined;
  return {
    snapshot,
    previous: applied.previous,
    diff,
    saved: applied.saved,
    totalSnapshots: applied.totalSnapshots,
  };
}
