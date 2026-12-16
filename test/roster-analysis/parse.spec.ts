import { describe, expect, it } from "vitest";
import {
  parseHk4eShowcase,
  parseHkrpgShowcase,
  parseNapShowcase,
  parseRoster,
} from "../../src/roster-analysis/parse";
import {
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
            flat: { itemType: "ITEM_WEAPON" },
          },
          ...Array.from({ length: 5 }, (_, index) => ({
            itemId: 31543 + index,
            reliquary: { level: 21 },
            flat: { itemType: "ITEM_RELIQUARY" },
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
        light_cone: { name: "测试光锥", level: 80, rank: 1, rarity: 5 },
        skills: [
          { type: "Normal", level: 10 },
          { type: "BPSkill", level: 10 },
          { type: "Ultra", level: 10 },
          { type: "Talent", level: 10 },
          { type: "Maze", level: 1 },
          { type: "MazeNormal", level: 1 },
        ],
        relics: Array.from({ length: 6 }, () => ({ level: 15 })),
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
            EquippedList: Array.from({ length: 6 }, () => ({
              Equipment: { Level: 15 },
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
    expect(character.weapon).toMatchObject({
      name: "万世流涌大典",
      level: 90,
      refinement: 1,
    });
    expect(character.skills).toEqual([10, 8, 9]);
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
    expect(character.element).toBe("量子");
    expect(character.specialty).toBe("虚无");
    expect(character.weapon).toMatchObject({
      name: "测试光锥",
      level: 80,
      refinement: 1,
    });
    expect(character.skills).toEqual([10, 10, 10, 10]);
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
    expect(character.weapon).toMatchObject({ level: 60, refinement: 5 });
    expect(character.skills).toEqual([12, 12, 12, 12]);
    expect(character.itemLevels).toHaveLength(6);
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
