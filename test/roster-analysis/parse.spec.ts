import { describe, expect, it } from "vitest";
import {
  parseHk4eShowcase,
  parseHkrpgShowcase,
  parseNapShowcase,
  parseRoster,
} from "../../src/roster-analysis/parse";
import {
  calculateArtifactScore,
  calculateScore,
  clamp,
  gradeFor,
} from "../../src/roster-analysis/score";
import { RosterError } from "../../src/roster-analysis/types";

function hk4eFixture() {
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
          ...Array.from({ length: 5 }, (_, index) => ({
            itemId: 31543 + index,
            reliquary: { level: 21 },
            flat: {
              itemType: "ITEM_RELIQUARY",
              rankLevel: 5,
              equipType: index === 0 ? "EQUIP_BRACER" : `EQUIP_SLOT_${index}`,
              ...(index === 0
                ? {
                    reliquaryMainstat: {
                      mainPropId: "FIGHT_PROP_HP",
                      statValue: 4780,
                    },
                    reliquarySubstats: [
                      {
                        appendPropId: "FIGHT_PROP_CRITICAL",
                        statValue: 10.5,
                      },
                      {
                        appendPropId: "FIGHT_PROP_ELEMENT_MASTERY",
                        statValue: 40,
                      },
                    ],
                  }
                : {}),
            },
          })),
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
          ...(index === 0
            ? {
                name: "测试头部",
                set_name: "测试套装",
                rarity: 5,
                main_affix: { name: "生命值", display: "705" },
                sub_affix: [{ name: "暴击率", display: "3.2%" }],
              }
            : {}),
        })),
        relic_sets: [
          { name: "测试套装", num: 4 },
          { name: "测试套装", num: 2 },
          { name: "测试散件", num: 2 },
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
        levelMax: 90,
        constellation: 0,
        constellationMax: 6,
        itemLevels: [],
        itemMax: 20,
        skillLevels: [],
        skillMax: 10,
      })
    ).toBe(0);
  });
});

describe("artifact scoring", () => {
  it("rewards maxed pieces with useful percent substats", () => {
    const strong = calculateArtifactScore({
      level: 20,
      maxLevel: 20,
      rarity: 5,
      mainStat: { label: "暴击率", value: "31.1%" },
      subStats: [
        { label: "暴击伤害", value: "14.0%" },
        { label: "攻击力", value: "5.8%" },
        { label: "速度", value: "4" },
      ],
    });
    const weak = calculateArtifactScore({
      level: 8,
      maxLevel: 20,
      rarity: 4,
      mainStat: { label: "防御力", value: "100" },
      subStats: [{ label: "生命值", value: "209" }],
    });
    expect(strong).toBeGreaterThanOrEqual(90);
    expect(weak).toBeLessThan(60);
    expect(strong).toBeGreaterThan(weak);
  });
});

describe("parseHk4eShowcase", () => {
  it("parses profile, weapon, artifacts and scores a character", () => {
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
    expect(character.artifacts).toHaveLength(5);
    expect(character.artifacts?.[0]).toMatchObject({
      slot: "生之花",
      icon: "slot:flower",
      level: 20,
      maxLevel: 20,
      rarity: 5,
      mainStat: { label: "生命值", value: "4780" },
      subStats: [
        { label: "暴击率", value: "10.5%" },
        { label: "元素精通", value: "40" },
      ],
      score: 95,
    });
    expect(character.itemLevels).toEqual([20, 20, 20, 20, 20]);
    expect(character.score).toBe(84);
    expect(character.grade).toBe("near");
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
  it("parses character details and de-duplicates relic sets", () => {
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
    expect(character.artifacts?.[0]).toMatchObject({
      slot: "头部",
      icon: "slot:head",
      name: "测试头部",
      setName: "测试套装",
      level: 15,
      rarity: 5,
      mainStat: { label: "生命值", value: "705" },
      subStats: [{ label: "暴击率", value: "3.2%" }],
      score: 62,
    });
    expect(character.itemLevels).toHaveLength(6);
    expect(character.itemSet).toBe("测试套装 · 测试散件");
    expect(character.score).toBe(96);
    expect(character.grade).toBe("graduate");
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
  it("parses showcase agents with bundled names and equipment", () => {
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
      icon: "disc",
      setName: "啄木鸟电音",
      level: 15,
      mainStat: { label: "暴击率", value: "24%" },
      subStats: [
        { label: "攻击力", value: "19" },
        { label: "抗暴率", value: "4.8%" },
      ],
      score: 52,
    });
    expect(character.score).toBe(100);
    expect(character.grade).toBe("graduate");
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
    expect(result.characters[0].weapon).toBeUndefined();
    expect(() => parseNapShowcase({}, "1300025292")).toThrow(RosterError);
    expect(() => parseRoster("nap", "1300025292", {})).toThrow(RosterError);
  });
});
