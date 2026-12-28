import { describe, expect, it } from "vitest";
import {
  parseHk4eShowcase,
  parseHkrpgShowcase,
  parseNapShowcase,
  parseRoster,
} from "../../src/roster-analysis/parse";
import {
  buildProfile,
  calculateArtifactScore,
  calculateScore,
  clamp,
  gradeFor,
  statWeightFor,
} from "../../src/roster-analysis/score";
import { RosterError } from "../../src/roster-analysis/types";

function hk4eFixture() {
  const equipTypes = [
    "EQUIP_BRACER",
    "EQUIP_NECKLACE",
    "EQUIP_SHOES",
    "EQUIP_RING",
    "EQUIP_DRESS",
  ];
  const mainStats = [
    { mainPropId: "FIGHT_PROP_HP", statValue: 4780 },
    { mainPropId: "FIGHT_PROP_ATTACK", statValue: 311 },
    { mainPropId: "FIGHT_PROP_HP_PERCENT", statValue: 46.6 },
    { mainPropId: "FIGHT_PROP_WATER_ADD_HURT", statValue: 46.6 },
    { mainPropId: "FIGHT_PROP_CRITICAL", statValue: 31.1 },
  ];
  const substats = [
    [
      { appendPropId: "FIGHT_PROP_CRITICAL", statValue: 10.5 },
      { appendPropId: "FIGHT_PROP_CRITICAL_HURT", statValue: 14.0 },
      { appendPropId: "FIGHT_PROP_HP_PERCENT", statValue: 10.0 },
      { appendPropId: "FIGHT_PROP_ELEMENT_MASTERY", statValue: 40 },
    ],
    [
      { appendPropId: "FIGHT_PROP_CRITICAL", statValue: 7.0 },
      { appendPropId: "FIGHT_PROP_CRITICAL_HURT", statValue: 14.0 },
      { appendPropId: "FIGHT_PROP_ATTACK_PERCENT", statValue: 5.8 },
      { appendPropId: "FIGHT_PROP_HP_PERCENT", statValue: 5.0 },
    ],
    [
      { appendPropId: "FIGHT_PROP_CRITICAL", statValue: 10.5 },
      { appendPropId: "FIGHT_PROP_CRITICAL_HURT", statValue: 21.0 },
      { appendPropId: "FIGHT_PROP_ATTACK_PERCENT", statValue: 5.8 },
      { appendPropId: "FIGHT_PROP_ELEMENT_MASTERY", statValue: 40 },
    ],
    [
      { appendPropId: "FIGHT_PROP_CRITICAL", statValue: 10.5 },
      { appendPropId: "FIGHT_PROP_CRITICAL_HURT", statValue: 14.0 },
      { appendPropId: "FIGHT_PROP_HP_PERCENT", statValue: 10.0 },
      { appendPropId: "FIGHT_PROP_ELEMENT_MASTERY", statValue: 40 },
    ],
    [
      { appendPropId: "FIGHT_PROP_CRITICAL_HURT", statValue: 21.0 },
      { appendPropId: "FIGHT_PROP_HP_PERCENT", statValue: 10.0 },
      { appendPropId: "FIGHT_PROP_ATTACK_PERCENT", statValue: 5.8 },
      { appendPropId: "FIGHT_PROP_ELEMENT_MASTERY", statValue: 40 },
    ],
  ];
  return {
    playerInfo: { nickname: "测试玩家", level: 60, signature: "签名" },
    avatarInfoList: [
      {
        avatarId: 10000087,
        propMap: { "4001": { val: "90" } },
        talentIdList: [1],
        skillLevelMap: { "10871": 10, "10872": 8, "10875": 9 },
        equipList: [
          {
            itemId: 14514,
            weapon: { level: 90, affixMap: { "114514": 0 } },
            flat: {
              itemType: "ITEM_WEAPON",
              rankLevel: 5,
              weaponStats: [
                { appendPropId: "FIGHT_PROP_BASE_ATTACK", statValue: 542 },
                { appendPropId: "FIGHT_PROP_CRITICAL_HURT", statValue: 88.2 },
              ],
            },
          },
          ...Array.from({ length: 5 }, (_, index) => {
            const setId = index < 4 ? 15031 : 15020;
            return {
              itemId: 31543 + index,
              reliquary: { level: 21 },
              flat: {
                itemType: "ITEM_RELIQUARY",
                rankLevel: 5,
                equipType: equipTypes[index],
                setId,
                icon: `UI_RelicIcon_${setId}_${index + 1}`,
                reliquaryMainstat: mainStats[index],
                reliquarySubstats: substats[index],
              },
            };
          }),
        ],
      },
    ],
    ttl: 44,
  };
}

function hkrpgFixture() {
  return {
    player: { nickname: "测试玩家", level: 70, signature: "签名" },
    characters: [
      {
        id: 1506,
        name: "测试角色",
        rarity: 5,
        rank: 6,
        level: 80,
        path: { name: "虚无" },
        element: { name: "量子" },
        light_cone: {
          id: 23057,
          name: "测试光锥",
          level: 80,
          rank: 1,
          rarity: 5,
          attributes: [{ name: "生命值", display: "1,331" }],
          properties: [{ name: "暴击率", display: "18.2%" }],
        },
        skills: [
          { type: "Normal", name: "普攻", level: 10, max_level: 10 },
          { type: "BPSkill", name: "战技", level: 10, max_level: 15 },
          { type: "Ultra", name: "终结技", level: 10, max_level: 15 },
          { type: "Talent", name: "天赋", level: 10, max_level: 15 },
          { type: "Maze", level: 1 },
          { type: "MazeNormal", level: 1 },
        ],
        relics: Array.from({ length: 6 }, (_, index) => ({
          level: 15,
          type: index + 1,
          set_id: index < 4 ? "129" : "130",
          name: index === 0 ? "测试头部" : `测试部件${index + 1}`,
          set_name: index < 4 ? "测试套装" : "测试散件",
          rarity: 5,
          icon: `icon/relic/${index < 4 ? "129" : "130"}_${index}.png`,
          ...(index === 0
            ? {
                main_affix: { name: "生命值", display: "705", value: 705 },
                sub_affix: [
                  {
                    name: "暴击率",
                    display: "3.2%",
                    value: 0.0324,
                    percent: true,
                    count: 1,
                  },
                  {
                    name: "暴击伤害",
                    display: "12.3%",
                    value: 0.123,
                    percent: true,
                    count: 2,
                  },
                  { name: "速度", display: "4", value: 4, count: 2 },
                ],
              }
            : {}),
        })),
        relic_sets: [
          { name: "测试套装", num: 4, desc: "暴击伤害提高" },
          { name: "测试套装", num: 2, desc: "暴击率提高" },
          { name: "测试散件", num: 2, desc: "速度提高" },
        ],
      },
    ],
    ttl: 60,
  };
}

function napFixture() {
  return {
    PlayerInfo: {
      SocialDetail: {
        Desc: "签名",
        ProfileDetail: { Nickname: "测试玩家", Level: 57, Uid: 1300025292 },
      },
      ShowcaseDetail: {
        AvatarList: [
          {
            Id: 1191,
            Level: 60,
            TalentLevel: 6,
            Weapon: { Id: 12001, Level: 60, UpgradeLevel: 5 },
            EquippedList: Array.from({ length: 6 }, (_, index) => ({
              Slot: index + 1,
              Equipment: {
                Id: index === 0 ? 31021 : undefined,
                Level: 15,
                ...(index === 0
                  ? {
                      MainPropertyList: [
                        { PropertyId: 201, PropertyValue: 2400 },
                      ],
                      RandomPropertyList: [
                        { PropertyId: 121, PropertyValue: 19 },
                        { PropertyId: 202, PropertyValue: 480 },
                      ],
                    }
                  : {}),
              },
            })),
            SkillLevelList: [
              { Index: 0, Level: 12 },
              { Index: 1, Level: 12 },
              { Index: 2, Level: 12 },
              { Index: 3, Level: 12 },
              { Index: 5, Level: 8 },
            ],
          },
        ],
      },
    },
    uid: "1300025292",
    ttl: 44,
  };
}

describe("roster scoring", () => {
  it("clamps values and grades scores", () => {
    expect(clamp(Number.NaN, 0, 10)).toBe(0);
    expect(clamp(12, 0, 10)).toBe(10);
    expect(gradeFor(90)).toBe("graduate");
    expect(gradeFor(75)).toBe("near");
    expect(gradeFor(55)).toBe("forming");
    expect(gradeFor(10)).toBe("starter");
    expect(
      calculateScore({
        level: 0,
        maxLevel: 90,
        constellation: 0,
        constellationMax: 6,
        weapon: { level: 0, maxLevel: 90, refinement: 1 },
        skills: [],
        itemLevels: [],
        itemMax: 20,
      })
    ).toBe(0);
  });

  it("selects build weights from game role profiles", () => {
    const profile = buildProfile("hk4e", {
      id: "10000087",
      element: "水",
    });
    expect(profile.role).toBe("hpDps");
    const hpWeight = statWeightFor(profile, {
      key: "hpPercent",
      label: "生命值",
      value: "46.6%",
      percent: true,
    });
    const atkWeight = statWeightFor(profile, {
      key: "atkPercent",
      label: "攻击力",
      value: "46.6%",
      percent: true,
    });
    expect(hpWeight).toBeGreaterThan(atkWeight);
    expect(profile.weights.dmgBonus).toBeGreaterThan(0);
    expect(profile.setKeywords).toContain("生命");
  });
});

describe("artifact scoring", () => {
  it("rewards useful main stats and effective substats over mismatched pieces", () => {
    const strong = calculateArtifactScore(
      {
        slotKey: "sands",
        level: 20,
        maxLevel: 20,
        rarity: 5,
        mainStat: {
          key: "atkPercent",
          label: "攻击力",
          value: "46.6%",
          rawValue: 46.6,
          percent: true,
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
            value: "21.0%",
            rawValue: 21.0,
            percent: true,
          },
        ],
      },
      { game: "hk4e", element: "火" }
    );
    const weak = calculateArtifactScore(
      {
        slotKey: "sands",
        level: 8,
        maxLevel: 20,
        rarity: 4,
        mainStat: {
          key: "defPercent",
          label: "防御力",
          value: "30.0%",
          rawValue: 30.0,
          percent: true,
        },
        subStats: [
          {
            key: "hp",
            label: "生命值",
            value: "209",
            rawValue: 209,
            percent: false,
          },
        ],
      },
      { game: "hk4e", element: "火" }
    );
    expect(strong).toBeGreaterThanOrEqual(95);
    expect(weak).toBeLessThan(55);
    expect(strong).toBeGreaterThan(weak);
  });
});

describe("parseHk4eShowcase", () => {
  it("parses profile, weapon, artifact set pieces and scores a character", () => {
    const result = parseHk4eShowcase(hk4eFixture(), "291714929");
    expect(result.game).toBe("hk4e");
    expect(result.profile).toEqual({
      uid: "291714929",
      nickname: "测试玩家",
      level: 60,
      signature: "签名",
    });
    expect(result.ttl).toBe(44);
    expect(result.characters).toHaveLength(1);
    const character = result.characters[0];
    expect(character.name).toBe("那维莱特");
    expect(character.level).toBe(90);
    expect(character.constellation).toBe(1);
    expect(character.element).toBe("水");
    expect(character.weapon).toMatchObject({
      name: "万世流涌大典",
      icon: "UI_EquipIcon_Catalyst_Iudex.png",
      level: 90,
      refinement: 1,
      rarity: 5,
      stats: [
        { label: "基础攻击力", value: "542" },
        { label: "暴击伤害", value: "88.2%" },
      ],
    });
    expect(character.skills).toEqual([10, 8, 9]);
    expect(character.skills).toHaveLength(3);
    expect(character.itemLevels).toEqual([20, 20, 20, 20, 20]);
    expect(character.itemSet).toBe("逐影猎人 · 绝缘之旗印");
    expect(character.setBonuses).toHaveLength(1);
    expect(character.setBonuses?.[0]).toMatchObject({
      name: "逐影猎人",
      count: 4,
    });
    expect(character.setBonuses?.[0]?.activeDescription).toContain("暴击率");

    const flower = character.artifacts?.[0];
    expect(flower).toMatchObject({
      slot: "生之花",
      slotKey: "flower",
      icon: "UI_RelicIcon_15031_1.png",
      setId: "15031",
      setName: "逐影猎人",
      name: "猎人的胸花",
      level: 20,
      maxLevel: 20,
      rarity: 5,
      mainStat: {
        key: "hp",
        label: "生命值",
        value: "4780",
        rawValue: 4780,
        percent: false,
      },
    });
    expect(flower?.subStats?.[0]).toMatchObject({
      key: "critRate",
      rawValue: 10.5,
      percent: true,
    });

    const sands = character.artifacts?.[2];
    expect(sands).toMatchObject({
      slot: "时之沙",
      slotKey: "sands",
      icon: "UI_RelicIcon_15031_3.png",
      setName: "逐影猎人",
      name: "裁判的时刻",
      mainStat: {
        key: "hpPercent",
        label: "生命值",
        value: "46.6%",
      },
      mainStatScore: 100,
    });
    expect(sands?.substatScore).toBeGreaterThan(60);
    expect(sands?.effectiveRolls).toBeGreaterThan(0);
    expect(sands?.score).toBeGreaterThanOrEqual(90);

    expect(character.build).toMatchObject({
      role: "hpDps",
    });
    expect(character.build?.gearScore).toBeGreaterThan(70);
    expect(character.build?.mainStatScore).toBeGreaterThanOrEqual(95);
    expect(character.build?.setScore).toBeGreaterThanOrEqual(70);
    expect(
      character.build?.suggestions.some(s => s.code === "skill-level")
    ).toBe(true);
    expect(character.score).toBeGreaterThanOrEqual(85);
    expect(character.score).toBeLessThanOrEqual(95);
    expect(["near", "graduate"]).toContain(character.grade);
  });

  it("accepts an account with hidden showcase and rejects invalid payloads", () => {
    const hidden = parseHk4eShowcase(
      { playerInfo: { nickname: "隐藏" } },
      "291714929"
    );
    expect(hidden.characters).toEqual([]);
    expect(() => parseHk4eShowcase({}, "291714929")).toThrow(RosterError);
  });
});

describe("parseHkrpgShowcase", () => {
  it("parses character, relic icons, set bonuses and effective stats", () => {
    const result = parseHkrpgShowcase(hkrpgFixture(), "161479888");
    expect(result.game).toBe("hkrpg");
    expect(result.profile.nickname).toBe("测试玩家");
    const character = result.characters[0];
    expect(character.name).toBe("测试角色");
    expect(character.icon).toBe("1506");
    expect(character.element).toBe("量子");
    expect(character.specialty).toBe("虚无");
    expect(character.weapon).toMatchObject({
      name: "测试光锥",
      icon: "23057",
      level: 80,
      refinement: 1,
      stats: [
        { label: "生命值", value: "1,331" },
        { label: "暴击率", value: "18.2%" },
      ],
    });
    expect(character.skills).toEqual([10, 10, 10, 10]);
    expect(character.skillDetails?.[1]).toEqual({
      name: "战技",
      kind: undefined,
      level: 10,
      maxLevel: 15,
    });
    expect(character.itemSet).toBe("测试套装 · 测试散件");
    expect(character.setBonuses).toEqual([
      {
        name: "测试套装",
        count: 4,
        twoPiece: "暴击率提高",
        fourPiece: "暴击伤害提高",
        activeDescription: "暴击伤害提高",
      },
      {
        name: "测试散件",
        count: 2,
        twoPiece: "速度提高",
        activeDescription: "速度提高",
      },
    ]);

    const head = character.artifacts?.[0];
    expect(head).toMatchObject({
      slot: "头部",
      slotKey: "head",
      slotNumber: 1,
      icon: "icon/relic/129_0.png",
      setId: "129",
      name: "测试头部",
      setName: "测试套装",
      level: 15,
      rarity: 5,
      mainStat: {
        key: "hp",
        label: "生命值",
        value: "705",
        rawValue: 705,
        percent: false,
      },
    });
    expect(head?.subStats?.[0]).toMatchObject({
      key: "critRate",
      label: "暴击率",
      value: "3.2%",
      percent: true,
      rolls: 1,
    });
    expect(head?.subStats?.[0]?.rawValue).toBeCloseTo(3.24, 5);
    expect(head?.subStats?.[1]).toMatchObject({
      key: "critDmg",
      rolls: 2,
    });
    expect(head?.subStats?.[2]).toMatchObject({
      key: "speed",
      rolls: 2,
    });
    expect(head?.score).toBeGreaterThan(60);
    expect(character.build).toMatchObject({
      role: "support",
    });
    expect(character.build?.gearScore).toBeGreaterThan(0);
    expect(character.build?.suggestions.length).toBeGreaterThan(0);
    expect(character.itemLevels).toHaveLength(6);
    expect(character.score).toBeGreaterThanOrEqual(78);
    expect(["forming", "near"]).toContain(character.grade);
  });

  it("falls back to non-maze skills and rejects invalid payloads", () => {
    const fixture = hkrpgFixture();
    fixture.characters[0].skills = [
      { type: "Custom", level: 6 },
      { type: "Maze", level: 1 },
      { type: "Other", level: 7 },
    ];
    const result = parseHkrpgShowcase(fixture, "161479888");
    expect(result.characters[0].skills).toEqual([6, 7]);
    expect(() => parseHkrpgShowcase({}, "161479888")).toThrow(RosterError);
  });
});

describe("parseNapShowcase", () => {
  it("parses showcase agents with bundled names, portrait id and equipment", () => {
    const result = parseNapShowcase(napFixture(), "1300025292");
    expect(result.game).toBe("nap");
    expect(result.profile).toEqual({
      uid: "1300025292",
      nickname: "测试玩家",
      level: 57,
      signature: "签名",
    });
    const character = result.characters[0];
    expect(character.name).toBe("艾莲");
    expect(character.icon).toBe("1191");
    expect(character.rarityLabel).toBe("S");
    expect(character.element).toBe("冰");
    expect(character.specialty).toBe("强攻");
    expect(character.weapon?.name).not.toBe("#12001");
    expect(character.weapon).toMatchObject({
      icon: "wengine",
      level: 60,
      refinement: 5,
    });
    expect(character.skills).toEqual([12, 12, 12, 12]);
    expect(character.itemLevels).toHaveLength(6);
    expect(character.artifacts?.[0]).toMatchObject({
      slot: "驱动盘 1",
      slotKey: "disc",
      slotNumber: 1,
      icon: "disc",
      itemId: "31021",
      setName: "啄木鸟电音",
      level: 15,
      mainStat: {
        key: "critRate",
        label: "暴击率",
        value: "24%",
        rawValue: 24,
        percent: true,
      },
    });
    expect(character.artifacts?.[0]?.subStats).toEqual([
      {
        key: "atk",
        label: "攻击力",
        value: "19",
        rawValue: 19,
        percent: false,
      },
      {
        key: "other",
        label: "抗暴率",
        value: "4.8%",
        rawValue: 4.8,
        percent: true,
      },
    ]);
    expect(character.build).toMatchObject({
      role: "dps",
    });
    expect(character.build?.gearScore).toBeGreaterThan(0);
    expect(character.build?.mainStatScore).toBeGreaterThan(0);
    expect(character.score).toBeGreaterThanOrEqual(78);
    expect(["near", "graduate"]).toContain(character.grade);
  });

  it("handles unknown agents and rejects missing player info", () => {
    const fixture = napFixture();
    fixture.PlayerInfo.ShowcaseDetail.AvatarList = [
      {
        Id: 9999,
        Level: 1,
        TalentLevel: 0,
        Weapon: null as never,
        EquippedList: [],
        SkillLevelList: [],
      },
    ];
    const result = parseNapShowcase(fixture, "1300025292");
    expect(result.characters[0].name).toBe("#9999");
    expect(result.characters[0].icon).toBe("9999");
    expect(result.characters[0].weapon).toBeUndefined();
    expect(() => parseNapShowcase({}, "1300025292")).toThrow(RosterError);
    expect(() => parseRoster("nap", "1300025292", {})).toThrow(RosterError);
  });
});

describe("hk4e dynamic element fallback", () => {
  it("falls back to bundled element map when refreshed catalog has no element", () => {
    const result = parseHk4eShowcase(
      {
        playerInfo: { nickname: "tester" },
        avatarInfoList: [
          {
            avatarId: 10000149,
            propMap: { "4001": { val: "90" } },
            skillLevelMap: {},
            equipList: [],
          },
          {
            avatarId: 10000002,
            propMap: { "4001": { val: "90" } },
            skillLevelMap: {},
            equipList: [],
          },
        ],
      },
      "123456789"
    );
    expect(result.characters.map(c => c.element)).toEqual(["冰", "冰"]);
  });
});
