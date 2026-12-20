import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFile, writeFile } from "@platform/neutralino";
import type { RosterCharacter } from "../../src/roster-analysis/types";

vi.mock("@platform/neutralino", () => ({
  readFile: vi.fn(),
  writeFile: vi.fn(async () => undefined),
  removeFileIfExists: vi.fn(async () => undefined),
  resolve: (path: string) => path,
}));

const cachePath = "roster-analysis-hk4e-characters.json";

function scaledParams(level: number, values: number[]) {
  return values.map(value => Number((value + (level - 1) * 0.01).toFixed(4)));
}

function talentLevels(
  description: string[],
  params: (level: number) => number[]
) {
  return Object.fromEntries(
    Array.from({ length: 15 }, (_, index) => {
      const level = index + 1;
      return [String(level), { level, description, params: params(level) }];
    })
  );
}

function characterPayload() {
  return {
    data: {
      id: 10000149,
      name: "测试角色",
      upgrade: {
        prop: [
          {
            propType: "FIGHT_PROP_BASE_HP",
            initValue: 991.4528,
            type: "GROW_CURVE_HP_S5",
          },
          {
            propType: "FIGHT_PROP_BASE_ATTACK",
            initValue: 27.7438,
            type: "GROW_CURVE_ATTACK_S5",
          },
          {
            propType: "FIGHT_PROP_BASE_DEFENSE",
            initValue: 60.60779,
            type: "GROW_CURVE_HP_S5",
          },
        ],
        promote: Array.from({ length: 7 }, (_, level) => ({
          promoteLevel: level,
          ...(level === 0
            ? {}
            : {
                addProps: {
                  FIGHT_PROP_BASE_HP: 850.0811 * level,
                  FIGHT_PROP_BASE_ATTACK: 23.786062 * level,
                  FIGHT_PROP_BASE_DEFENSE: 51.9669 * level,
                  ...(level >= 2
                    ? { FIGHT_PROP_CRITICAL_HURT: 0.048 * level }
                    : {}),
                },
              }),
        })),
      },
      talent: {
        "0": {
          type: 0,
          skillId: 11491,
          name: "测试普攻",
          promote: talentLevels(
            [
              "一段伤害|{param1:F1P}",
              "二段伤害|{param3:F1P}*2",
              "合击伤害|{param4:F1P}+{param4:F1P}",
              "瞄准射击|{param5:F1P}",
              "满蓄力瞄准射击|{param6:P}",
              "重击体力消耗|{param7:F1}点",
              "下坠期间伤害|{param8:F1P}/{param9:F1P}",
            ],
            level =>
              scaledParams(level, [0.4, 0, 0.25, 0.18, 0.44, 1.2, 25, 1.1, 1.4])
          ),
        },
        "1": {
          type: 0,
          skillId: 11492,
          name: "测试战技",
          promote: talentLevels(
            [
              "点按技能伤害|{param1:F1P}",
              "长按技能伤害|{param2:F1P}生命值上限",
              "范围伤害|{param3:F1P}*2",
              "一段反应伤害|{param4:F1P}/{param5:F1P}",
              "元素战技伤害提升|{param1:F1P}",
              "冷却时间|{param6:F1}秒",
            ],
            level => scaledParams(level, [1.182, 1.576, 0.64, 0.336, 0.504, 10])
          ),
        },
        "2": {
          type: 2,
          skillId: 14921,
          name: "测试被动",
        },
        "3": {
          type: 1,
          skillId: 11495,
          name: "测试爆发",
          promote: talentLevels(
            [
              "爆发技能伤害|{param1:F1P}",
              "爆发反应伤害提升|{param2:F1P}",
              "终结伤害|{param9:F1P}*5",
            ],
            level =>
              scaledParams(level, [2.004, 0.165, 0, 0, 0, 0, 0, 0, 0.2672])
          ),
        },
      },
    },
  };
}

function setupFiles(files = new Map<string, string>()) {
  vi.mocked(readFile).mockImplementation(async path => {
    const value = files.get(path);
    if (value === undefined) throw new Error("Missing");
    return value;
  });
  vi.mocked(writeFile).mockImplementation(async (path, data) => {
    files.set(path, data);
  });
  vi.stubGlobal("Neutralino", {
    filesystem: {
      moveFile: vi.fn(async (from: string, to: string) => {
        const value = files.get(from);
        if (value === undefined) throw new Error("Missing");
        files.set(to, value);
        files.delete(from);
      }),
    },
  });
  return files;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("parses remote character stats and active skill multipliers", async () => {
  const { parseRemoteHk4eCharacter } = await import(
    "../../src/roster-analysis/hk4e-character-refresh"
  );
  const parsed = parseRemoteHk4eCharacter(characterPayload());
  expect(parsed.id).toBe("10000149");
  expect(parsed.stats).toMatchObject({
    curve: "S5",
    initHp: 991.4528,
    initAtk: 27.7438,
    initDef: 60.60779,
  });
  expect(parsed.stats?.promote).toHaveLength(7);
  expect(parsed.stats?.promote[0]).toEqual({});
  expect(parsed.stats?.promote[1].baseHp).toBeCloseTo(850.0811, 4);
  expect(parsed.stats?.promote[2].critDmg).toBeCloseTo(9.6, 5);

  const normal = parsed.talents.filter(row => row.kind === "normal");
  expect(normal.map(row => row.label)).toEqual([
    "一段伤害",
    "二段伤害",
    "合击伤害",
    "瞄准射击",
    "满蓄力瞄准射击",
  ]);
  expect(normal[0].multipliers).toHaveLength(15);
  expect(normal[0].multipliers[0]).toBeCloseTo(40, 5);
  expect(normal[0].multipliers[9]).toBeCloseTo(49, 5);
  expect(normal[1].multipliers[0]).toBeCloseTo(50, 5);
  expect(normal[2].multipliers[0]).toBeCloseTo(36, 5);
  expect(normal[4].multipliers[0]).toBeCloseTo(120, 5);

  const skill = parsed.talents.filter(row => row.kind === "skill");
  expect(skill.map(row => row.label)).toEqual([
    "点按技能伤害",
    "长按技能伤害",
    "范围伤害",
  ]);
  expect(skill[0].multipliers[0]).toBeCloseTo(118.2, 2);
  expect(skill[1].scaling).toBe("hp");
  expect(skill[1].multipliers[0]).toBeCloseTo(157.6, 2);
  expect(skill[2].multipliers[0]).toBeCloseTo(128, 2);

  const burst = parsed.talents.filter(row => row.kind === "burst");
  expect(burst.map(row => row.label)).toEqual(["爆发技能伤害", "终结伤害"]);
  expect(burst[0].multipliers[0]).toBeCloseTo(200.4, 2);
  expect(burst[1].multipliers[0]).toBeCloseTo(133.6, 2);
});

it("recognizes HP and DEF scaling and skips mixed expressions", async () => {
  const { parseRemoteHk4eCharacter } = await import(
    "../../src/roster-analysis/hk4e-character-refresh"
  );
  const parsed = parseRemoteHk4eCharacter({
    data: {
      id: 10000038,
      talent: {
        "1": {
          type: 0,
          skillId: 10387,
          name: "测试战技",
          promote: talentLevels(
            [
              "防御伤害|{param1:P}防御力",
              "生命伤害|{param2:F2P}生命值上限",
              "攻击伤害|{param3:F1P}",
              "混合伤害|{param3:F1P}攻击力+{param2:F2P}生命值上限",
              "每段伤害|每朵{param3:F1P}",
            ],
            level => scaledParams(level, [0.5, 0.2, 0.4])
          ),
        },
      },
    },
  });
  expect(parsed.stats).toBeUndefined();
  const skill = parsed.talents.filter(row => row.kind === "skill");
  expect(skill.map(row => row.label)).toEqual([
    "防御伤害",
    "生命伤害",
    "攻击伤害",
  ]);
  expect(skill.map(row => row.scaling)).toEqual(["def", "hp", "atk"]);
  expect(skill[0].multipliers[0]).toBeCloseTo(50, 5);
  expect(skill[1].multipliers[0]).toBeCloseTo(20, 5);
  expect(skill[2].multipliers[0]).toBeCloseTo(40, 5);
});

it("rejects malformed remote payloads", async () => {
  const { parseRemoteHk4eCharacter } = await import(
    "../../src/roster-analysis/hk4e-character-refresh"
  );
  expect(() => parseRemoteHk4eCharacter({})).toThrow();
  expect(() => parseRemoteHk4eCharacter({ data: { id: 15501 } })).toThrow();
  expect(() => parseRemoteHk4eCharacter({ data: { id: 10000149 } })).toThrow();
});

it("loads missing character data, caches it and builds skill options", async () => {
  const files = setupFiles();
  const fetch = vi.fn(async (url: string) => {
    expect(url).toBe("https://gi.yatta.moe/api/v2/chs/avatar/10000149");
    return new Response(JSON.stringify(characterPayload()), { status: 200 });
  });
  vi.stubGlobal("fetch", fetch);
  const refresh = await import(
    "../../src/roster-analysis/hk4e-character-refresh"
  );
  const data = await import("../../src/roster-analysis/damage-data");

  expect(refresh.needsHk4eCharacterRefresh("10000149")).toBe(true);
  expect(refresh.needsHk4eCharacterRefresh("10000002")).toBe(false);
  expect(refresh.needsHk4eCharacterRefresh("invalid")).toBe(false);
  expect(await refresh.loadHk4eCharacterData("10000002")).toBe(false);
  expect(await refresh.loadHk4eCharacterData("invalid")).toBe(false);
  expect(fetch).not.toHaveBeenCalled();

  expect(await refresh.loadHk4eCharacterData("10000149")).toBe(true);
  expect(fetch).toHaveBeenCalledOnce();
  expect(refresh.needsHk4eCharacterRefresh("10000149")).toBe(false);
  expect(data.hk4eCharacterStats("10000149")?.initHp).toBeCloseTo(991.4528, 4);
  expect(
    data.hk4eCharacterTalents("10000149").some(row => row.kind === "burst")
  ).toBe(true);

  const stored = JSON.parse(files.get(cachePath) ?? "{}") as {
    version?: number;
    characters?: Record<string, unknown>;
  };
  expect(stored.version).toBe(1);
  expect(stored.characters?.["10000149"]).toBeDefined();

  const { hk4eSkillOptions } = await import("../../src/roster-analysis/damage");
  const character: RosterCharacter = {
    id: "10000149",
    name: "测试角色",
    level: 90,
    maxLevel: 90,
    constellation: 0,
    constellationMax: 6,
    skills: [10, 9, 8],
    skillDetails: [
      { skillId: "11491", level: 10 },
      { skillId: "11492", level: 9 },
      { skillId: "11495", level: 8 },
    ],
    itemLevels: [],
    itemMax: 20,
    score: 0,
    grade: "starter",
  };
  const options = hk4eSkillOptions(character);
  expect(
    options.find(option => option.label === "一段伤害")?.multiplier
  ).toBeCloseTo(49, 2);
  expect(
    options.find(option => option.label === "点按技能伤害")?.multiplier
  ).toBeCloseTo(126.2, 2);
  expect(
    options.find(option => option.label === "爆发技能伤害")?.multiplier
  ).toBeCloseTo(207.4, 2);
  expect(
    options.some(option => option.kind === "skill" && option.scaling === "hp")
  ).toBe(true);

  expect(await refresh.loadHk4eCharacterData("10000149")).toBe(false);
  expect(fetch).toHaveBeenCalledOnce();
});

it("uses cached character data when offline", async () => {
  const refresh = await import(
    "../../src/roster-analysis/hk4e-character-refresh"
  );
  const parsed = refresh.parseRemoteHk4eCharacter(characterPayload());
  setupFiles(
    new Map([
      [
        cachePath,
        JSON.stringify({
          version: 1,
          characters: {
            "10000149": { ...parsed, fetchedAt: 1 },
          },
        }),
      ],
    ])
  );
  const fetch = vi.fn(async () => Promise.reject(new Error("offline")));
  vi.stubGlobal("fetch", fetch);
  const data = await import("../../src/roster-analysis/damage-data");

  expect(await refresh.loadHk4eCharacterData("10000149")).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
  expect(data.hk4eCharacterTalents("10000149").length).toBeGreaterThan(0);
  expect(data.hk4eCharacterStats("10000149")?.curve).toBe("S5");
});

it("keeps manual fallback when the remote character is unavailable", async () => {
  setupFiles();
  const fetch = vi.fn(async () => Promise.reject(new Error("offline")));
  vi.stubGlobal("fetch", fetch);
  const refresh = await import(
    "../../src/roster-analysis/hk4e-character-refresh"
  );
  const data = await import("../../src/roster-analysis/damage-data");

  expect(await refresh.loadHk4eCharacterData("10000149")).toBe(false);
  expect(fetch).toHaveBeenCalledOnce();
  expect(data.hk4eCharacterTalents("10000149")).toEqual([]);
  expect(refresh.needsHk4eCharacterRefresh("10000149")).toBe(true);
});
