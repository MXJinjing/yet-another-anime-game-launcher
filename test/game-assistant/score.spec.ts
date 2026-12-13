import { describe, expect, it } from "vitest";
import {
  formatRecovery,
  genshinScore,
  scoreGrade,
  starRailScore,
} from "../../src/game-assistant/score";

describe("game assistant scores", () => {
  it("scores a maxed Genshin character near 100", () => {
    const score = genshinScore({
      level: 90,
      constellation: 6,
      weapon: { level: 90, refinement: 5 },
      artifacts: Array.from({ length: 5 }, () => ({ level: 20 })),
      skills: Array.from({ length: 3 }, () => ({ level: 10 })),
    });
    expect(score).toBe(100);
    expect(scoreGrade(score)).toBe("毕业");
  });

  it("scores a maxed HSR character near 100", () => {
    const score = starRailScore({
      level: 80,
      rank: 6,
      equip: { level: 80, rank: 5 },
      relics: Array.from({ length: 4 }, () => ({ level: 15 })),
      ornaments: Array.from({ length: 2 }, () => ({ level: 15 })),
      skills: Array.from({ length: 4 }, () => ({ level: 10 })),
    });
    expect(score).toBe(100);
  });

  it("labels low investment characters", () => {
    expect(
      genshinScore({
        level: 20,
        constellation: 0,
        artifacts: [],
        skills: [],
      })
    ).toBeLessThan(20);
    expect(scoreGrade(10)).toBe("起步");
  });

  it("formats recovery time", () => {
    expect(formatRecovery(0)).toBe("已回满");
    expect(formatRecovery(60)).toBe("1 分钟");
    expect(formatRecovery(3660)).toBe("1 小时 1 分");
  });
});
