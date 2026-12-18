import { describe, expect, it } from "vitest";
import { finalizeRosterCharacter } from "../../src/roster-analysis/score";
import {
  accountSnapshotKey,
  applySnapshotToStore,
  buildRosterSnapshot,
  diffRosterSnapshots,
  snapshotFingerprint,
  type RosterSnapshot,
  type RosterSnapshotStore,
} from "../../src/roster-analysis/snapshots";
import type {
  RosterArtifact,
  RosterCharacter,
  RosterResult,
} from "../../src/roster-analysis/types";

function makeResult(
  options: {
    flowerSubstat?: string;
    flowerLevel?: number;
    includeSands?: boolean;
    headName?: string;
  } = {}
): RosterResult {
  const flower: RosterArtifact = {
    slotKey: "flower",
    slot: "生之花",
    icon: "UI_RelicIcon_15031_1.png",
    setId: "15031",
    setName: "逐影猎人",
    name: "猎人的胸花",
    level: options.flowerLevel ?? 20,
    maxLevel: 20,
    rarity: 5,
    mainStat: {
      key: "hp",
      label: "生命值",
      value: "4780",
      rawValue: 4780,
      percent: false,
    },
    subStats: [
      {
        key: "critRate",
        label: "暴击率",
        value: "10.5%",
        rawValue: 10.5,
        percent: true,
      },
      {
        key: "critDmg",
        label: "暴击伤害",
        value: options.flowerSubstat ?? "14.0%",
        rawValue: 14,
        percent: true,
      },
    ],
  };
  const sands: RosterArtifact = {
    slotKey: "sands",
    slot: "时之沙",
    icon: "UI_RelicIcon_15031_3.png",
    setId: "15031",
    setName: "逐影猎人",
    name: "裁判的时刻",
    level: 20,
    maxLevel: 20,
    rarity: 5,
    mainStat: {
      key: "hpPercent",
      label: "生命值",
      value: "46.6%",
      rawValue: 46.6,
      percent: true,
    },
    subStats: [
      {
        key: "critRate",
        label: "暴击率",
        value: "7.0%",
        rawValue: 7,
        percent: true,
      },
    ],
  };
  const artifacts = options.includeSands === false ? [flower] : [flower, sands];
  const character = finalizeRosterCharacter("hk4e", {
    id: "10000087",
    name: "那维莱特",
    icon: "10000087",
    element: "水",
    rarity: 5,
    level: 90,
    maxLevel: 90,
    constellation: 1,
    constellationMax: 6,
    weapon: {
      name: "万世流涌大典",
      icon: "UI_EquipIcon_Catalyst_Iudex.png",
      level: 90,
      maxLevel: 90,
      refinement: 1,
      rarity: 5,
    },
    skills: [10, 8, 9],
    itemLevels: artifacts.map(artifact => artifact.level),
    itemMax: 20,
    artifacts,
  }) as RosterCharacter;
  return {
    game: "hk4e",
    profile: { uid: "291714929", nickname: "测试玩家", level: 60 },
    characters: [character],
    fetchedAt: options.headName === "later" ? 2000 : 1000,
    ttl: 44,
  };
}

describe("roster snapshots", () => {
  it("builds account snapshots and ignores unchanged refreshes", () => {
    const result = makeResult();
    const snapshot = buildRosterSnapshot(result);
    expect(snapshot.capturedAt).toBe(1000);
    expect(snapshot.totalScore).toBe(result.characters[0].score);
    expect(snapshot.characters[0]).toMatchObject({
      id: "10000087",
      name: "那维莱特",
      score: result.characters[0].score,
      grade: result.characters[0].grade,
    });
    expect(snapshot.characters[0].artifacts).toHaveLength(2);
    expect(snapshot.characters[0].artifacts[0]).toMatchObject({
      slotKey: "flower",
      icon: "UI_RelicIcon_15031_1.png",
      name: "猎人的胸花",
      setName: "逐影猎人",
      score: result.characters[0].artifacts?.[0]?.score,
    });

    const key = accountSnapshotKey("hk4e", "291714929");
    expect(key).toBe("hk4e:291714929");
    const store: RosterSnapshotStore = { version: 1, entries: {} };
    const first = applySnapshotToStore(store, key, snapshot);
    expect(first.saved).toBe(true);
    expect(first.previous).toBeUndefined();
    expect(first.totalSnapshots).toBe(1);
    const second = applySnapshotToStore(first.store, key, snapshot);
    expect(second.saved).toBe(false);
    expect(second.previous).toBeUndefined();
    expect(second.totalSnapshots).toBe(1);
    expect(snapshotFingerprint(snapshot)).toBe(
      snapshotFingerprint(buildRosterSnapshot(makeResult()))
    );
  });

  it("detects changed and removed gear and score deltas", () => {
    const first = buildRosterSnapshot(makeResult());
    const second = buildRosterSnapshot(
      makeResult({
        flowerSubstat: "5.0%",
        flowerLevel: 4,
        includeSands: false,
      })
    );
    expect(second.totalScore).not.toBe(first.totalScore);
    const diff = diffRosterSnapshots(first, second);
    expect(diff.previousCapturedAt).toBe(1000);
    expect(diff.totalScoreDelta).toBe(second.totalScore - first.totalScore);
    expect(diff.characters).toHaveLength(1);
    const changed = diff.characters[0];
    expect(changed).toMatchObject({
      id: "10000087",
      name: "那维莱特",
      status: "changed",
      scoreDelta: second.characters[0].score - first.characters[0].score,
      gearDelta: second.characters[0].gearScore - first.characters[0].gearScore,
    });
    const flowerChange = changed.artifactChanges.find(
      change => change.slotKey === "flower"
    );
    expect(flowerChange).toMatchObject({
      kind: "changed",
      before: { slotKey: "flower" },
      after: { slotKey: "flower" },
    });
    expect(flowerChange?.scoreDelta).toBe(
      (flowerChange?.after?.score ?? 0) - (flowerChange?.before?.score ?? 0)
    );
    const sandsChange = changed.artifactChanges.find(
      change => change.slotKey === "sands"
    );
    expect(sandsChange).toMatchObject({
      kind: "removed",
      before: { slotKey: "sands" },
    });
    expect(sandsChange?.after).toBeUndefined();

    const confirm = applySnapshotToStore(
      { version: 1, entries: { "hk4e:291714929": [first] } },
      "hk4e:291714929",
      second
    );
    expect(confirm.saved).toBe(true);
    expect(confirm.previous).toEqual(first);
    expect(confirm.totalSnapshots).toBe(2);
  });

  it("caps snapshot history per account", () => {
    const base = buildRosterSnapshot(makeResult());
    let store: RosterSnapshotStore = { version: 1, entries: {} };
    const key = "hk4e:291714929";
    for (let index = 0; index < 13; index++) {
      const snapshot: RosterSnapshot = {
        ...base,
        capturedAt: 1000 + index,
        totalScore: base.totalScore + index,
        characters: base.characters.map(character => ({
          ...character,
          score: character.score + index,
        })),
      };
      const applied = applySnapshotToStore(store, key, snapshot);
      expect(applied.saved).toBe(true);
      store = applied.store;
    }
    expect(store.entries[key]).toHaveLength(10);
    expect(store.entries[key][0].capturedAt).toBe(1003);
    expect(store.entries[key][9].capturedAt).toBe(1012);
  });
});
