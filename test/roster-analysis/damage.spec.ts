import { describe, expect, it } from "vitest";
import {
  buildHk4eEstimatedPanel,
  calculateHk4eDamage,
  chooseDefaultHk4eSkillOption,
  hk4eSkillOptions,
  resolveHk4ePanel,
} from "../../src/roster-analysis/damage";
import { parseHk4eShowcase } from "../../src/roster-analysis/parse";
import type { RosterCharacter } from "../../src/roster-analysis/types";

function testCharacter(
  overrides: Partial<RosterCharacter> = {}
): RosterCharacter {
  return {
    id: "test-character",
    name: "测试角色",
    element: "火",
    level: 90,
    maxLevel: 90,
    constellation: 0,
    constellationMax: 6,
    skills: [10, 10, 10],
    itemLevels: [],
    itemMax: 20,
    score: 0,
    grade: "starter",
    panel: {
      hp: 20000,
      atk: 1000,
      def: 1000,
      baseHp: 10000,
      baseAtk: 1000,
      baseDef: 700,
      critRate: 50,
      critDmg: 100,
      energyRecharge: 100,
      elementalMastery: 0,
      elementDmgBonus: 50,
      physicalDmgBonus: 0,
    },
    ...overrides,
  };
}

describe("hk4e damage estimation", () => {
  it("calculates expected, critical and non-critical damage with enemy defense and resistance", () => {
    const result = calculateHk4eDamage(testCharacter(), {
      scaling: "atk",
      multiplier: 100,
      enemyLevel: 90,
      enemyResistance: 10,
    });
    expect(result).toBeDefined();
    expect(result?.panelSource).toBe("showcase");
    expect(result?.scalingValue).toBe(1000);
    expect(result?.baseDamage).toBeCloseTo(1000, 5);
    expect(result?.critRate).toBeCloseTo(50, 5);
    expect(result?.critDmg).toBeCloseTo(100, 5);
    expect(result?.defenseMultiplier).toBeCloseTo(0.5, 5);
    expect(result?.resistanceMultiplier).toBeCloseTo(0.9, 5);
    expect(result?.expectedDamage).toBeCloseTo(1012.5, 5);
    expect(result?.critDamage).toBeCloseTo(1350, 5);
    expect(result?.nonCritDamage).toBeCloseTo(675, 5);
  });

  it("applies extra buffs, resistance, defense reduction and amplifying reactions", () => {
    const result = calculateHk4eDamage(
      testCharacter({
        panel: {
          hp: 20000,
          atk: 1000,
          def: 1000,
          baseHp: 10000,
          baseAtk: 1000,
          baseDef: 700,
          critRate: 50,
          critDmg: 100,
          energyRecharge: 100,
          elementalMastery: 200,
          elementDmgBonus: 50,
          physicalDmgBonus: 0,
        },
      }),
      {
        scaling: "atk",
        multiplier: 200,
        damageType: "element",
        enemyLevel: 100,
        enemyResistance: 20,
        defenseReduction: 20,
        extraDmgBonus: 50,
        extraCritRate: 50,
        extraCritDmg: 100,
        reaction: "amplify2",
      }
    );
    expect(result).toBeDefined();
    expect(result?.dmgBonus).toBeCloseTo(100, 5);
    expect(result?.critRate).toBeCloseTo(100, 5);
    expect(result?.critDmg).toBeCloseTo(200, 5);
    expect(result?.reactionMultiplier).toBeCloseTo(
      2 * (1 + (2.78 * 200) / 1600),
      5
    );
    expect(result?.defenseMultiplier).toBeCloseTo(190 / (190 + 200 * 0.8), 5);
    expect(result?.resistanceMultiplier).toBeCloseTo(0.8, 5);
    expect(result?.baseDamage).toBeCloseTo(2000, 5);
    expect(result?.expectedDamage).toBeCloseTo(result?.critDamage ?? 0, 5);
  });

  it("uses standard resistance handling for negative and high resistance", () => {
    const negative = calculateHk4eDamage(testCharacter(), {
      scaling: "atk",
      multiplier: 100,
      enemyResistance: -20,
    });
    expect(negative?.resistanceMultiplier).toBeCloseTo(1.1, 5);
    const high = calculateHk4eDamage(testCharacter(), {
      scaling: "atk",
      multiplier: 100,
      enemyResistance: 100,
    });
    expect(high?.resistanceMultiplier).toBeCloseTo(0.2, 5);
  });

  it("builds an estimated panel from bundled base stats, weapon and artifacts", () => {
    const character = testCharacter({
      id: "10000087",
      name: "那维莱特",
      element: "水",
      level: 90,
      ascension: 6,
      panel: undefined,
      weapon: {
        name: "测试法器",
        level: 90,
        maxLevel: 90,
        refinement: 1,
        stats: [
          {
            key: "atk",
            label: "基础攻击力",
            value: "542",
            rawValue: 542,
          },
          {
            key: "critDmg",
            label: "暴击伤害",
            value: "88.2%",
            rawValue: 88.2,
            percent: true,
          },
        ],
      },
      artifacts: [
        {
          slotKey: "flower",
          slot: "生之花",
          level: 20,
          maxLevel: 20,
          mainStat: {
            key: "hp",
            label: "生命值",
            value: "4780",
            rawValue: 4780,
          },
          subStats: [
            {
              key: "critRate",
              label: "暴击率",
              value: "10.5%",
              rawValue: 10.5,
              percent: true,
            },
          ],
        },
      ],
    });
    const panel = buildHk4eEstimatedPanel(character);
    expect(panel).toBeDefined();
    expect(panel?.baseHp).toBeCloseTo(14695.65, 1);
    expect(panel?.baseAtk).toBeCloseTo(208.33 + 542, 1);
    expect(panel?.critDmg).toBeCloseTo(50 + 38.4 + 88.2, 1);
    expect(panel?.critRate).toBeCloseTo(15.5, 1);
    expect(panel?.hp).toBeCloseTo((panel?.baseHp ?? 0) + 4780, 1);
  });

  it("applies simple static set bonuses in estimated panels", () => {
    const character = testCharacter({
      id: "10000087",
      panel: undefined,
      weapon: undefined,
      artifacts: [],
      setBonuses: [
        {
          name: "测试套装",
          count: 2,
          twoPiece: "暴击率提高12%。",
        },
      ],
    });
    const panel = buildHk4eEstimatedPanel(character);
    expect(panel?.critRate).toBeCloseTo(5 + 12, 1);
    expect(panel?.critDmg).toBeCloseTo(50 + 38.4, 1);
  });

  it("reads fightPropMap into a showcase panel when present", () => {
    const result = parseHk4eShowcase(
      {
        playerInfo: { nickname: "测试玩家" },
        avatarInfoList: [
          {
            avatarId: 10000087,
            propMap: { "4001": { val: "90" }, "1002": { val: "6" } },
            skillLevelMap: { "10871": 10, "10872": 8, "10875": 9 },
            fightPropMap: {
              "1": 14695.65,
              "4": 750.33,
              "7": 576.44,
              "20": 0.435,
              "22": 2.264,
              "23": 1.1,
              "28": 40,
              "30": 0.1,
              "42": 0.466,
              "2000": 24950,
              "2001": 1850,
              "2002": 900,
            },
          },
        ],
      },
      "291714929"
    );
    const character = result.characters[0];
    expect(character.ascension).toBe(6);
    expect(character.panel).toMatchObject({
      hp: 24950,
      atk: 1850,
      def: 900,
      baseAtk: 750.33,
      baseHp: 14695.65,
      baseDef: 576.44,
      critRate: 43.5,
      elementDmgBonus: 46.6,
      physicalDmgBonus: 10,
    });
    expect(character.panel?.critDmg).toBeCloseTo(226.4, 5);
    expect(character.panel?.energyRecharge).toBeCloseTo(110, 5);
    expect(resolveHk4ePanel(character)?.source).toBe("showcase");
  });

  it("selects talent multipliers from current skill levels", () => {
    const character = testCharacter({
      id: "10000087",
      name: "那维莱特",
      element: "水",
      skills: [10, 8, 9],
      skillDetails: [
        { skillId: "10871", level: 10 },
        { skillId: "10872", level: 8 },
        { skillId: "10875", level: 9 },
      ],
    });
    const options = hk4eSkillOptions(character);
    const normal = options.find(
      option => option.skillId === "10871" && option.label === "一段伤害"
    );
    expect(normal?.multiplier).toBeCloseTo(98.24, 2);
    const burst = options.find(
      option => option.skillId === "10875" && option.label === "技能伤害"
    );
    expect(burst?.multiplier).toBeCloseTo(37.84, 2);
    expect(burst?.scaling).toBe("hp");
    const panel = resolveHk4ePanel(character)?.panel;
    expect(panel).toBeDefined();
    if (!panel) return;
    const defaultOption = chooseDefaultHk4eSkillOption(options, panel);
    expect(defaultOption?.skillId).toBe("10875");
  });

  it("estimates each equipped piece's contribution to expected damage", () => {
    const character = testCharacter({
      panel: {
        hp: 20000,
        atk: 2000,
        def: 1000,
        baseHp: 10000,
        baseAtk: 1500,
        baseDef: 700,
        critRate: 50,
        critDmg: 100,
        energyRecharge: 100,
        elementalMastery: 0,
        elementDmgBonus: 50,
        physicalDmgBonus: 0,
      },
      weapon: {
        name: "测试武器",
        level: 90,
        maxLevel: 90,
        refinement: 1,
        stats: [
          {
            key: "atk",
            label: "基础攻击力",
            value: "500",
            rawValue: 500,
          },
          {
            key: "critDmg",
            label: "暴击伤害",
            value: "20%",
            rawValue: 20,
            percent: true,
          },
        ],
      },
      artifacts: [
        {
          slotKey: "flower",
          slot: "生之花",
          level: 20,
          maxLevel: 20,
          mainStat: {
            key: "hp",
            label: "生命值",
            value: "4780",
            rawValue: 4780,
          },
        },
        {
          slotKey: "goblet",
          slot: "空之杯",
          level: 20,
          maxLevel: 20,
          mainStat: {
            key: "dmgBonus",
            label: "火元素伤害加成",
            value: "46.6%",
            rawValue: 46.6,
            percent: true,
          },
        },
        {
          slotKey: "circlet",
          slot: "理之冠",
          level: 20,
          maxLevel: 20,
          mainStat: {
            key: "critRate",
            label: "暴击率",
            value: "31.1%",
            rawValue: 31.1,
            percent: true,
          },
        },
      ],
    });
    const result = calculateHk4eDamage(character, {
      scaling: "atk",
      multiplier: 100,
    });
    expect(result).toBeDefined();
    const pieces = result?.pieces ?? [];
    expect(pieces).toHaveLength(4);
    const weapon = pieces.find(piece => piece.kind === "weapon");
    expect(weapon?.lossPercent).toBeGreaterThan(0);
    const goblet = pieces.find(piece => piece.slot === "空之杯");
    expect(goblet?.lossPercent).toBeGreaterThan(0);
    const circlet = pieces.find(piece => piece.slot === "理之冠");
    expect(circlet?.lossPercent).toBeGreaterThan(0);
    const flower = pieces.find(piece => piece.slot === "生之花");
    expect(flower?.lossPercent).toBeCloseTo(0, 5);
    expect(pieces[0].loss).toBeGreaterThanOrEqual(pieces[1].loss);
  });

  it("returns undefined when neither showcase nor bundled base data is available", () => {
    const result = calculateHk4eDamage(
      testCharacter({ id: "missing-character", panel: undefined }),
      { scaling: "atk", multiplier: 100 }
    );
    expect(result).toBeUndefined();
  });
});
