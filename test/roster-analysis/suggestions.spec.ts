import { describe, expect, it } from "vitest";
import { finalizeRosterCharacter } from "../../src/roster-analysis/score";
import type {
  RosterArtifact,
  RosterCharacter,
  RosterGame,
  RosterStat,
  RosterStatKey,
} from "../../src/roster-analysis/types";

function stat(
  key: RosterStatKey,
  label: string,
  rawValue: number,
  percent = true
): RosterStat {
  return {
    key,
    label,
    rawValue,
    percent,
    value: percent ? `${rawValue}%` : String(rawValue),
  };
}

function strongSubstats(): RosterStat[] {
  return [
    stat("critRate", "暴击率", 10.5),
    stat("critDmg", "暴击伤害", 14),
    stat("hpPercent", "生命值", 14),
  ];
}

function makeArtifact(options: {
  slotKey: RosterArtifact["slotKey"];
  slot: string;
  slotNumber?: number;
  name?: string;
  setName?: string;
  mainKey: RosterStatKey;
  mainLabel: string;
  mainValue: number;
  mainPercent?: boolean;
  subStats?: RosterStat[];
}): RosterArtifact {
  return {
    slotKey: options.slotKey,
    slot: options.slot,
    ...(options.slotNumber !== undefined
      ? { slotNumber: options.slotNumber }
      : {}),
    name: options.name ?? `${options.slot}装备`,
    setName: options.setName ?? "测试套装",
    level: 20,
    maxLevel: 20,
    rarity: 5,
    mainStat: stat(
      options.mainKey,
      options.mainLabel,
      options.mainValue,
      options.mainPercent ?? true
    ),
    subStats: options.subStats ?? strongSubstats(),
  };
}

function character(
  game: RosterGame,
  overrides: Partial<Omit<RosterCharacter, "score" | "grade" | "build">> = {}
): Omit<RosterCharacter, "score" | "grade" | "build"> {
  return {
    id: "test-character",
    name: "测试角色",
    element: "火",
    level: 90,
    maxLevel: 90,
    constellation: 0,
    constellationMax: 6,
    weapon: {
      name: "测试武器",
      level: 90,
      maxLevel: 90,
      refinement: 1,
      rarity: 5,
    },
    skills: [10, 10, 10],
    itemLevels: [],
    itemMax: 20,
    ...overrides,
  };
}

describe("roster build suggestions", () => {
  it("orders concrete suggestions by priority and diagnoses each weak main stat", () => {
    const artifacts = [
      makeArtifact({
        slotKey: "flower",
        slot: "生之花",
        name: "测试胸花",
        mainKey: "hp",
        mainLabel: "生命值",
        mainValue: 4780,
        mainPercent: false,
      }),
      makeArtifact({
        slotKey: "plume",
        slot: "死之羽",
        name: "测试羽饰",
        mainKey: "atk",
        mainLabel: "攻击力",
        mainValue: 311,
        mainPercent: false,
      }),
      makeArtifact({
        slotKey: "sands",
        slot: "时之沙",
        name: "裁判的时刻",
        mainKey: "defPercent",
        mainLabel: "防御力",
        mainValue: 58.3,
      }),
      makeArtifact({
        slotKey: "goblet",
        slot: "空之杯",
        name: "测试杯",
        mainKey: "hpPercent",
        mainLabel: "生命值",
        mainValue: 46.6,
      }),
      makeArtifact({
        slotKey: "circlet",
        slot: "理之冠",
        name: "测试冠",
        mainKey: "critRate",
        mainLabel: "暴击率",
        mainValue: 31.1,
      }),
    ];
    const result = finalizeRosterCharacter(
      "hk4e",
      character("hk4e", {
        id: "10000087",
        weapon: {
          name: "测试武器",
          level: 80,
          maxLevel: 90,
          refinement: 1,
          rarity: 5,
        },
        skills: [6, 8, 9],
        skillDetails: [
          { name: "普通攻击", level: 6 },
          { name: "元素战技", level: 8 },
          { name: "元素爆发", level: 9 },
        ],
        itemLevels: artifacts.map(artifact => artifact.level),
        artifacts,
      })
    );
    const build = result.build!;
    const codes = build.suggestions.map(suggestion => suggestion.code);
    expect(codes[0]).toBe("weapon-level");
    expect(codes[1]).toBe("skill-level");
    expect(codes[2]).toBe("main-stat");
    expect(codes.indexOf("skill-level")).toBeLessThan(
      codes.indexOf("main-stat")
    );
    const skill = build.suggestions.find(
      suggestion => suggestion.code === "skill-level"
    );
    expect(skill?.skillName).toBe("普通攻击");
    const main = build.suggestions.find(
      suggestion => suggestion.code === "main-stat"
    );
    expect(main).toMatchObject({
      target: "sands",
      artifactName: "裁判的时刻",
      currentScore: 35,
    });
    expect(main?.mainStats).toEqual(["hpPercent", "elementalMastery"]);
    expect(build.targetStats).toEqual(["critRate", "critDmg", "hpPercent"]);
    expect(build.targetMainStats).toEqual([
      {
        slotKey: "sands",
        stats: ["hpPercent", "elementalMastery"],
      },
      {
        slotKey: "goblet",
        stats: ["dmgBonus", "hpPercent"],
      },
      {
        slotKey: "circlet",
        stats: ["critRate", "critDmg"],
      },
    ]);
  });

  it("points out the specific piece with weak effective substats", () => {
    const weakFlower = makeArtifact({
      slotKey: "flower",
      slot: "生之花",
      name: "词条偏差的花",
      mainKey: "hp",
      mainLabel: "生命值",
      mainValue: 4780,
      mainPercent: false,
      subStats: [
        stat("hp", "生命值", 100, false),
        stat("def", "防御力", 5, false),
      ],
    });
    const artifacts = [
      weakFlower,
      makeArtifact({
        slotKey: "plume",
        slot: "死之羽",
        mainKey: "atk",
        mainLabel: "攻击力",
        mainValue: 311,
        mainPercent: false,
      }),
      makeArtifact({
        slotKey: "sands",
        slot: "时之沙",
        mainKey: "atkPercent",
        mainLabel: "攻击力",
        mainValue: 46.6,
      }),
      makeArtifact({
        slotKey: "goblet",
        slot: "空之杯",
        mainKey: "dmgBonus",
        mainLabel: "火元素伤害加成",
        mainValue: 46.6,
      }),
      makeArtifact({
        slotKey: "circlet",
        slot: "理之冠",
        mainKey: "critRate",
        mainLabel: "暴击率",
        mainValue: 31.1,
      }),
    ];
    const result = finalizeRosterCharacter(
      "hk4e",
      character("hk4e", {
        id: "dps-test",
        itemLevels: artifacts.map(artifact => artifact.level),
        artifacts,
      })
    );
    const build = result.build!;
    const replace = build.suggestions.find(
      suggestion => suggestion.code === "artifact-replace"
    );
    expect(replace).toMatchObject({
      target: "flower",
      artifactName: "词条偏差的花",
      stats: ["critRate", "critDmg", "atkPercent"],
    });
    expect(replace?.currentScore).toBeLessThan(22);
    expect(build.substatScore).toBeGreaterThan(45);
    expect(
      build.suggestions.some(suggestion => suggestion.code === "substat")
    ).toBe(false);
  });

  it("adapts target substats to the game and role", () => {
    const hk4eSupport = finalizeRosterCharacter(
      "hk4e",
      character("hk4e", { id: "10000052" })
    ).build!;
    expect(hk4eSupport.targetStats).toEqual([
      "energyRecharge",
      "atkPercent",
      "hpPercent",
    ]);

    const hkrpgSupport = finalizeRosterCharacter(
      "hkrpg",
      character("hkrpg", { specialty: "同谐" })
    ).build!;
    expect(hkrpgSupport.targetStats).toEqual([
      "speed",
      "effectHit",
      "atkPercent",
    ]);

    const napAnomaly = finalizeRosterCharacter(
      "nap",
      character("nap", { specialty: "异常" })
    ).build!;
    expect(napAnomaly.targetStats.slice(0, 2)).toEqual([
      "anomalyProficiency",
      "anomalyMastery",
    ]);
  });

  it("reports current scores for overall substat and set suggestions", () => {
    const artifacts = [
      makeArtifact({
        slotKey: "flower",
        slot: "生之花",
        setName: "套装甲",
        mainKey: "hp",
        mainLabel: "生命值",
        mainValue: 4780,
        mainPercent: false,
        subStats: [
          stat("hp", "生命值", 100, false),
          stat("def", "防御力", 5, false),
        ],
      }),
      makeArtifact({
        slotKey: "plume",
        slot: "死之羽",
        setName: "套装乙",
        mainKey: "atk",
        mainLabel: "攻击力",
        mainValue: 311,
        mainPercent: false,
        subStats: [
          stat("hp", "生命值", 100, false),
          stat("def", "防御力", 5, false),
        ],
      }),
      makeArtifact({
        slotKey: "sands",
        slot: "时之沙",
        setName: "套装丙",
        mainKey: "atkPercent",
        mainLabel: "攻击力",
        mainValue: 46.6,
        subStats: [
          stat("hp", "生命值", 100, false),
          stat("def", "防御力", 5, false),
        ],
      }),
      makeArtifact({
        slotKey: "goblet",
        slot: "空之杯",
        setName: "套装丁",
        mainKey: "dmgBonus",
        mainLabel: "火元素伤害加成",
        mainValue: 46.6,
        subStats: [
          stat("hp", "生命值", 100, false),
          stat("def", "防御力", 5, false),
        ],
      }),
      makeArtifact({
        slotKey: "circlet",
        slot: "理之冠",
        setName: "套装戊",
        mainKey: "critRate",
        mainLabel: "暴击率",
        mainValue: 31.1,
        subStats: [
          stat("hp", "生命值", 100, false),
          stat("def", "防御力", 5, false),
        ],
      }),
    ];
    const result = finalizeRosterCharacter(
      "hk4e",
      character("hk4e", {
        id: "dps-test",
        itemLevels: artifacts.map(artifact => artifact.level),
        artifacts,
      })
    );
    const build = result.build!;
    const substat = build.suggestions.find(
      suggestion => suggestion.code === "substat"
    );
    expect(substat).toMatchObject({
      stats: ["critRate", "critDmg", "atkPercent"],
    });
    expect(substat?.currentScore).toBe(build.substatScore);
    expect(substat?.currentScore).toBeLessThan(30);
    const set = build.suggestions.find(suggestion => suggestion.code === "set");
    expect(set?.currentScore).toBe(build.setScore);
    expect(set?.severity).toBe("medium");
    expect(
      build.suggestions.filter(s => s.code === "artifact-replace").length
    ).toBeLessThanOrEqual(2);
  });
});
