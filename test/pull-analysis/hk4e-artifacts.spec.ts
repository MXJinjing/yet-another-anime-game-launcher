import { describe, expect, it } from "vitest";
import {
  hk4eArtifactSet,
  hk4eArtifactSets,
} from "../../src/pull-analysis/hk4e-artifacts";

describe("bundled artifact catalog", () => {
  it("loads artifact set names, bonuses and piece names", () => {
    expect(hk4eArtifactSets).toHaveLength(65);
    expect(hk4eArtifactSet("15049")?.name).toBe("肇史之遗");
    expect(hk4eArtifactSet("15050")?.name).toBe("遥天奉翠华引");
    expect(hk4eArtifactSet("15031")).toEqual({
      id: "15031",
      name: "逐影猎人",
      twoPiece: "普通攻击与重击造成的伤害提高15%。",
      fourPiece:
        "当前生命值提升或降低时，暴击率提升12%，该效果持续5秒，至多叠加3次。",
      pieces: {
        flower: "猎人的胸花",
        plume: "杰作的序曲",
        sands: "裁判的时刻",
        goblet: "遗忘的容器",
        circlet: "老兵的容颜",
      },
    });
    expect(hk4eArtifactSet("15020")?.name).toBe("绝缘之旗印");
    expect(hk4eArtifactSet("missing")).toBeUndefined();
  });

  it("has complete official piece labels for every set", () => {
    for (const set of hk4eArtifactSets) {
      expect(set.name.length).toBeGreaterThan(0);
      expect(set.twoPiece?.length).toBeGreaterThan(0);
      if (set.fourPiece) expect(set.fourPiece.length).toBeGreaterThan(0);
      const pieces = Object.values(set.pieces).filter(Boolean);
      expect(pieces.length).toBeGreaterThan(0);
      for (const piece of pieces) expect(piece.length).toBeGreaterThan(0);
      if (set.fourPiece) expect(pieces).toHaveLength(5);
    }
    expect(
      hk4eArtifactSets.filter(
        set => set.id === "10001" && set.name === "行者之心"
      )
    ).toHaveLength(1);
  });
});
