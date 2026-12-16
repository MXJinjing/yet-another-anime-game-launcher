import { describe, expect, it } from "vitest";
import {
  clearDiagnostics,
  createMiyousheClient,
  friendlyError,
  getDiagnostics,
  MiyousheError,
  type HttpClient,
  type HttpRequest,
} from "../../src/game-assistant/miyoushe/client";

const cookie = "ltoken_v2=token; ltuid_v2=123456789";

function mockClient(handler: (request: HttpRequest) => unknown): {
  client: ReturnType<typeof createMiyousheClient>;
  requests: HttpRequest[];
} {
  const requests: HttpRequest[] = [];
  const http: HttpClient = async request => {
    requests.push(request);
    return JSON.stringify(handler(request));
  };
  return { client: createMiyousheClient(http), requests };
}

describe("Miyoushe client", () => {
  it("discovers CN roles and sends a signed cookie request", async () => {
    const { client, requests } = mockClient(() => ({
      retcode: 0,
      message: "OK",
      data: {
        list: [
          {
            game_biz: "hk4e_cn",
            game_role_id: "100000001",
            region: "cn_gf01",
            nickname: "旅行者",
            level: 60,
            region_name: "天空岛",
          },
          {
            game_biz: "hkrpg_cn",
            game_role_id: "200000002",
            region: "prod_gf_cn",
            nickname: "开拓者",
            level: 70,
          },
          {
            game_biz: "nap_cn",
            game_role_id: "300000003",
            region: "prod_gf_cn",
            nickname: "绳匠",
            level: 50,
          },
        ],
      },
    }));

    const roles = await client.discoverRoles(cookie);
    expect(roles).toHaveLength(2);
    expect(roles[0]).toMatchObject({
      game: "genshin",
      uid: "100000001",
      server: "cn_gf01",
    });
    expect(roles[1].game).toBe("starrail");
    expect(requests[0].method).toBe("GET");
    expect(requests[0].url).toContain("game_biz=hk4e_cn");
    expect(requests[1].url).toContain("game_biz=hkrpg_cn");
    expect(requests[0].headers.Cookie).toContain("ltoken_v2=token");
    expect(requests[0].headers.Cookie).toContain("ltuid_v2=123456789");
    expect(requests[0].headers.DS).toMatch(/^\d+,\d+,[0-9a-f]{32}$/);
  });

  it("discovers a starrail-only account through the game_biz filter", async () => {
    const { client } = mockClient(request => ({
      retcode: 0,
      message: "OK",
      data: {
        list: request.url.includes("game_biz=hkrpg_cn")
          ? [
              {
                game_biz: "hkrpg_cn",
                game_role_id: "200000002",
                region: "prod_gf_cn",
                nickname: "开拓者",
                level: 70,
              },
            ]
          : [],
      },
    }));

    const roles = await client.discoverRoles(cookie);
    expect(roles).toEqual([
      expect.objectContaining({
        game: "starrail",
        uid: "200000002",
        server: "prod_gf_cn",
      }),
    ]);
  });

  it("fetches and normalizes a Genshin character detail", async () => {
    const { client, requests } = mockClient(request => {
      if (request.url.endsWith("/character/list")) {
        return {
          retcode: 0,
          message: "OK",
          data: { list: [{ id: 10000002 }] },
        };
      }
      return {
        retcode: 0,
        message: "OK",
        data: {
          property_map: {
            "1": { name: "攻击力" },
            "2": { name: "暴击率" },
          },
          list: [
            {
              id: 10000002,
              base: {
                id: 10000002,
                name: "神里绫华",
                icon: "icon.png",
                rarity: 5,
                element: "冰",
                level: 90,
                actived_constellation_num: 2,
                fetter: 10,
              },
              weapon: {
                name: "雾切之回光",
                icon: "weapon.png",
                rarity: 5,
                level: 90,
                affix_level: 1,
                main_property: { property_type: 1, value: "674" },
              },
              relics: [
                {
                  id: 1,
                  name: "冰风迷途的勇士",
                  icon: "relic.png",
                  pos_name: "生之花",
                  rarity: 5,
                  level: 20,
                  set: { name: "冰风迷途的勇士" },
                  main_property: { property_type: 1, value: "4780" },
                  sub_property_list: [{ property_type: 2, value: "10.5%" }],
                },
              ],
              skills: [{ name: "普通攻击", level: 10 }],
              selected_properties: [
                { property_type: 1, final: "2000" },
                { property_type: 2, final: "70%" },
              ],
            },
          ],
        },
      };
    });

    const characters = await client.getGenshinCharacters(cookie, {
      game: "genshin",
      gameBiz: "hk4e_cn",
      uid: "100000001",
      server: "cn_gf01",
      nickname: "旅行者",
      level: 60,
    });

    expect(characters).toHaveLength(1);
    expect(characters[0]).toMatchObject({
      name: "神里绫华",
      level: 90,
      constellation: 2,
      element: "冰",
    });
    expect(characters[0].weapon?.mainStat?.name).toBe("攻击力");
    expect(characters[0].artifacts[0].mainStat.value).toBe("4780");
    expect(characters[0].stats[0].name).toBe("攻击力");
    expect(characters[0].score).toBeGreaterThan(0);
    const detail = requests.find(request =>
      request.url.includes("/genshin/api/character/detail")
    );
    expect(detail?.body).toMatch(/"character_ids":\s*\[\s*10000002\s*\]/);
    expect(detail?.headers["Content-Type"]).toContain("application/json");
  });

  it("normalizes HSR characters and property names", async () => {
    const { client } = mockClient(() => ({
      retcode: 0,
      message: "OK",
      data: {
        property_info: { "1": { name: "生命值" } },
        avatar_list: [
          {
            id: 1205,
            name: "开拓者",
            icon: "hsr.png",
            rarity: 4,
            element: "物理",
            base_type: 1,
            level: 80,
            rank: 6,
            equip: {
              name: "星海巡航",
              icon: "cone.png",
              rarity: 4,
              level: 80,
              rank: 2,
            },
            relics: [
              {
                id: 1,
                name: "过客",
                icon: "relic.png",
                rarity: 5,
                level: 15,
                main_property: { property_type: 1, value: "705" },
                properties: [{ property_type: 1, value: "10" }],
              },
            ],
            ornaments: [],
            properties: [{ property_type: 1, final: "3000" }],
            skills: [{ point_type: 2, level: 10 }],
          },
        ],
      },
    }));

    const characters = await client.getStarRailCharacters(cookie, {
      game: "starrail",
      gameBiz: "hkrpg_cn",
      uid: "200000002",
      server: "prod_gf_cn",
      nickname: "开拓者",
      level: 70,
    });

    expect(characters[0]).toMatchObject({
      name: "开拓者",
      path: "毁灭",
      rank: 6,
      equip: { name: "星海巡航", rank: 2 },
    });
    expect(characters[0].relics[0].mainStat.name).toBe("生命值");
    expect(characters[0].stats[0]).toMatchObject({
      name: "生命值",
      value: "3000",
    });
    expect(characters[0].skills[0].name).toBe("战技");
  });

  it("reads notes and maps check-in status", async () => {
    const { client, requests } = mockClient(request => {
      if (request.url.includes("dailyNote")) {
        return {
          retcode: 0,
          message: "OK",
          data: {
            current_resin: 120,
            max_resin: 200,
            resin_recovery_time: "3600",
            finished_task_num: 4,
            total_task_num: 4,
          },
        };
      }
      if (request.url.includes("/info")) {
        return {
          retcode: 0,
          message: "OK",
          data: { is_sign: true, total_sign_day: 12 },
        };
      }
      return {
        retcode: -5003,
        message: "already signed",
        data: null,
      };
    });

    const note = await client.getGenshinNote(cookie, {
      game: "genshin",
      gameBiz: "hk4e_cn",
      uid: "100000001",
      server: "cn_gf01",
      nickname: "旅行者",
      level: 60,
    });
    expect(note.currentResin).toBe(120);

    const sign = await client.getSignInfo(cookie, "genshin", {
      game: "genshin",
      gameBiz: "hk4e_cn",
      uid: "100000001",
      server: "cn_gf01",
      nickname: "旅行者",
      level: 60,
    });
    expect(sign).toEqual({ signed: true, totalDays: 12 });

    const claimed = await client.claimSign(cookie, "genshin", {
      game: "genshin",
      gameBiz: "hk4e_cn",
      uid: "100000001",
      server: "cn_gf01",
      nickname: "旅行者",
      level: 60,
    });
    expect(claimed.alreadySigned).toBe(true);
    expect(
      requests.some(request => request.url.includes("/event/luna/hk4e/sign"))
    ).toBe(true);
  });

  it("exchanges a user.mihoyo.com login ticket for an ltoken pair", async () => {
    const { client, requests } = mockClient(request => {
      expect(request.url).toContain("/auth/api/getMultiTokenByLoginTicket");
      expect(request.url).toContain("login_ticket=ticket-1");
      expect(request.url).toContain("uid=110030629");
      return {
        retcode: 0,
        message: "OK",
        data: {
          list: [
            { name: "stoken", token: "stoken-value" },
            { name: "ltoken", token: "ltoken-value" },
          ],
        },
      };
    });

    const result = await client.exchangeLoginTicket(
      "login_ticket=ticket-1; login_uid=110030629; ltuid_v2=110030629"
    );

    expect(result).toContain("ltoken=ltoken-value");
    expect(result).toContain("stoken=stoken-value");
    expect(result).toContain("stuid=110030629");
    expect(result).toContain("ltuid=110030629");
    expect(result).not.toContain("login_ticket=");
    expect(
      requests.filter(request =>
        request.url.includes("/auth/api/getMultiTokenByLoginTicket")
      )
    ).toHaveLength(1);
  });

  it("redacts login tickets and tokens from diagnostics", async () => {
    clearDiagnostics();
    const { client } = mockClient(request => {
      if (request.url.includes("getMultiTokenByLoginTicket")) {
        return {
          retcode: 0,
          message: "OK",
          data: {
            list: [
              { name: "stoken", token: "stoken-value-secret" },
              { name: "ltoken", token: "ltoken-value-secret" },
            ],
          },
        };
      }
      return { retcode: -100, message: "stop", data: null };
    });

    await client
      .exchangeLoginTicket(
        "login_ticket=ticket-1-secret; login_uid=110030629; ltuid_v2=110030629"
      )
      .catch(() => undefined);

    const dump = JSON.stringify(getDiagnostics());
    expect(dump).not.toContain("ticket-1-secret");
    expect(dump).not.toContain("stoken-value-secret");
    expect(dump).not.toContain("ltoken-value-secret");
  });

  it("leaves an existing ltoken cookie untouched", async () => {
    const { client, requests } = mockClient(() => {
      throw new Error("should not request");
    });
    await expect(client.exchangeLoginTicket(cookie)).resolves.toBe(cookie);
    expect(requests).toHaveLength(0);
  });

  it("maps privacy and cookie errors to user-facing messages", async () => {
    expect(friendlyError(new MiyousheError(-100, "bad", "cookie"))).toContain(
      "bad"
    );
    const { client } = mockClient(() => ({
      retcode: 10102,
      message: "data not public",
      data: null,
    }));
    await expect(client.discoverRoles(cookie)).rejects.toThrow(
      /角色详情未公开/
    );
  });
});
