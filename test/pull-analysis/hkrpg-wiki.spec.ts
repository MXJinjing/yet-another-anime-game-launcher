import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile, writeFile } from "@platform/neutralino";
import { exec } from "@runtime/command-runner";

vi.mock("@platform/neutralino", () => ({
  readFile: vi.fn(),
  writeFile: vi.fn(async () => undefined),
  removeFileIfExists: vi.fn(async () => undefined),
  resolve: (path: string) => path,
}));
vi.mock("@runtime/command-runner", () => ({
  exec: vi.fn(),
}));
vi.mock("@src/constants/yaaglm-config.secret.json", () => ({
  wikiCatalog: {
    referer: "https://wiki.example.test/",
    iconHosts: ["example.test"],
    iconBases: {},
    games: {
      hk4e: {
        api: "https://sg-wiki-api.example.test/wapi/hk4e-list",
        app: "hk4e",
        menus: { character: "2", weapon: "4", artifact: "5" },
      },
      hkrpg: {
        api: "https://sg-wiki-api.example.test/wapi/hkrpg-list",
        app: "hsr",
        menus: { character: "104", light_cone: "107", artifact: "108" },
      },
    },
  },
}));

const character = {
  name: "银狼LV.999",
  icon_url:
    "https://act-upload.example.test/event-ugc-hoyowiki/2026/04/19/1506.png",
};
const weapon = {
  name: "Staff of Homa",
  icon_url: "https://upload-static.example.test/hoyowiki/2026/04/19/weapon.png",
};

function response(data: unknown) {
  return {
    pid: 1,
    exitCode: 0,
    stdErr: "",
    stdOut: JSON.stringify(data) + "\n200",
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

describe("shared wiki catalog", () => {
  it("matches names with punctuation differences and special forms", async () => {
    const { matchWikiEntry, normalizeWikiName } = await import(
      "../../src/pull-analysis/wiki-catalog"
    );
    const entries = [
      { name: "三月七 - 存护", icon: "https://a.example.test/1.png" },
      { name: "三月七•巡猎", icon: "https://a.example.test/2.png" },
      { name: "丹恒•饮月", icon: "https://a.example.test/3.png" },
      { name: "丹恒", icon: "https://a.example.test/4.png" },
      { name: "银狼", icon: "https://a.example.test/5.png" },
      { name: "银狼LV.999", icon: "https://a.example.test/6.png" },
    ];
    expect(normalizeWikiName("丹恒•饮月")).toBe("丹恒饮月");
    expect(matchWikiEntry(entries, "hkrpg", "1001", "三月七")?.name).toBe(
      "三月七 - 存护"
    );
    expect(matchWikiEntry(entries, "hkrpg", "1224", "三月七")?.name).toBe(
      "三月七•巡猎"
    );
    expect(matchWikiEntry(entries, "hkrpg", "1213", "丹恒·饮月")?.name).toBe(
      "丹恒•饮月"
    );
    expect(matchWikiEntry(entries, "hkrpg", "1006", "银狼")?.name).toBe("银狼");
    expect(matchWikiEntry(entries, "hkrpg", "1506", "银狼LV.999")?.name).toBe(
      "银狼LV.999"
    );
    expect(matchWikiEntry(entries, "hkrpg", "9999", "1506")).toBeUndefined();
  });

  it("loads official pages with minimal headers and caches by item id", async () => {
    const files = setupFiles();
    let calls = 0;
    const filler = Array.from({ length: 49 }, (_, index) => ({
      name: `角色${index}`,
      icon_url: `https://upload-static.example.test/${index}.png`,
    }));
    vi.mocked(exec).mockImplementation(async () => {
      calls++;
      return response({
        retcode: 0,
        message: "OK",
        data:
          calls === 1
            ? { list: [character, ...filler], total: "51" }
            : {
                list: [
                  {
                    name: "姬子",
                    icon_url: "https://upload-static.example.test/2.png",
                  },
                ],
                total: "51",
              },
      });
    });
    const { CURRENT_YAAGL_VERSION } = await import(
      "../../src/constants/version"
    );
    const { resolveWikiIcon } = await import(
      "../../src/pull-analysis/wiki-catalog"
    );

    await expect(
      resolveWikiIcon({
        game: "hkrpg",
        kind: "character",
        itemId: "1506",
        name: "银狼LV.999",
        lang: "zh-cn",
      })
    ).resolves.toBe(character.icon_url);
    expect(calls).toBe(2);
    const request = vi.mocked(exec).mock.calls[0][0].map(String);
    expect(request).toContain("x-rpc-wiki_app: hsr");
    expect(request).toContain("x-rpc-language: zh-cn");
    expect(request).toContain("Referer: https://wiki.example.test/");
    expect(request).toContain(`Yaaglm/${CURRENT_YAAGL_VERSION}`);
    expect(request.join(" ")).toContain('"menu_id":"104"');
    expect(request.join(" ")).not.toContain("x-rpc-app_version");
    expect(request.join(" ")).not.toContain("x-rpc-client_type");
    expect(request.join(" ")).not.toContain("Origin:");
    expect(request.join(" ")).not.toContain("--location");
    expect(request.join(" ")).toContain("--proto-redir =https");
    expect(request.join(" ")).not.toMatch(/Edg\/|Chrome\//);
    expect(files.get("pull-analysis-hkrpg-wiki-icons.json")).toContain(
      CURRENT_YAAGL_VERSION
    );
    expect(files.get("pull-analysis-hkrpg-wiki-icons.json")).toContain(
      character.icon_url
    );
    await expect(
      resolveWikiIcon({
        game: "hkrpg",
        kind: "character",
        itemId: "1003",
        name: "姬子",
        lang: "zh-cn",
      })
    ).resolves.toBe("https://upload-static.example.test/2.png");
    expect(calls).toBe(2);
  });

  it("resolves artifact set slot and list icons from official pages", async () => {
    setupFiles();
    const slotIcon = (slot: string) =>
      `https://upload-static.example.test/artifact/${slot}.png`;
    const hkrpgSlots = [
      "https://upload-static.example.test/artifact/r1.png",
      "https://upload-static.example.test/artifact/r2.png",
      "https://upload-static.example.test/artifact/r3.png",
      "https://upload-static.example.test/artifact/r4.png",
    ];
    vi.mocked(exec).mockImplementation(async args => {
      const request = args.map(String).join(" ");
      if (request.includes('"menu_id":"5"')) {
        return response({
          retcode: 0,
          message: "OK",
          data: {
            list: [
              {
                name: "逐影猎人",
                icon_url: "https://upload-static.example.test/artifact/set.png",
                display_field: {
                  flower_of_life_icon_url: slotIcon("flower"),
                  plume_of_death_icon_url: slotIcon("plume"),
                  sands_of_eon_icon_url: slotIcon("sands"),
                  goblet_of_eonothem_icon_url: slotIcon("goblet"),
                  circlet_of_logos_icon_url: slotIcon("circlet"),
                },
              },
            ],
            total: "1",
          },
        });
      }
      return response({
        retcode: 0,
        message: "OK",
        data: {
          list: [
            {
              name: "测试遗器",
              icon_url: "https://upload-static.example.test/artifact/relic.png",
              display_field: {
                set_icon_url_list: JSON.stringify(hkrpgSlots),
              },
            },
          ],
          total: "1",
        },
      });
    });
    const { resolveWikiArtifactSet } = await import(
      "../../src/pull-analysis/wiki-catalog"
    );
    const hk4eSet = await resolveWikiArtifactSet("hk4e", "逐影猎人", "zh-cn");
    expect(hk4eSet?.slotIcons).toEqual({
      flower: slotIcon("flower"),
      plume: slotIcon("plume"),
      sands: slotIcon("sands"),
      goblet: slotIcon("goblet"),
      circlet: slotIcon("circlet"),
    });
    const hkrpgSet = await resolveWikiArtifactSet("hkrpg", "测试遗器", "zh-cn");
    expect(hkrpgSet?.listIcons).toEqual(hkrpgSlots);
    const requests = vi
      .mocked(exec)
      .mock.calls.map(call => call[0].map(String).join(" "));
    expect(requests[0]).toContain('"menu_id":"5"');
    expect(requests[0]).toContain("x-rpc-wiki_app: hk4e");
    expect(requests[1]).toContain('"menu_id":"108"');
    expect(requests[1]).toContain("x-rpc-wiki_app: hsr");
  });

  it("uses a stored item lookup when the live service fails", async () => {
    const { CURRENT_YAAGL_VERSION } = await import(
      "../../src/constants/version"
    );
    setupFiles(
      new Map([
        [
          "pull-analysis-hkrpg-wiki-icons.json",
          JSON.stringify({
            version: 1,
            launcherVersion: CURRENT_YAAGL_VERSION,
            entries: {
              "23000": { kind: "light_cone", icon: character.icon_url },
            },
          }),
        ],
      ])
    );
    vi.mocked(exec).mockRejectedValue(new Error("offline"));
    const { resolveWikiIcon } = await import(
      "../../src/pull-analysis/wiki-catalog"
    );

    await expect(
      resolveWikiIcon({
        game: "hkrpg",
        kind: "light_cone",
        itemId: "23000",
        name: "欢迎来到银河城",
        lang: "zh-cn",
      })
    ).resolves.toBe(character.icon_url);
    expect(exec).not.toHaveBeenCalled();
  });

  it("discards stored lookups after a launcher version change", async () => {
    const files = setupFiles(
      new Map([
        [
          "pull-analysis-hkrpg-wiki-icons.json",
          JSON.stringify({
            version: 1,
            launcherVersion: "old-version",
            entries: {
              "1506": {
                kind: "character",
                icon: "https://upload-static.example.test/old.png",
              },
            },
          }),
        ],
      ])
    );
    vi.mocked(exec).mockResolvedValue(
      response({
        retcode: 0,
        data: { list: [character], total: "1" },
      })
    );
    const { CURRENT_YAAGL_VERSION } = await import(
      "../../src/constants/version"
    );
    const { resolveWikiIcon } = await import(
      "../../src/pull-analysis/wiki-catalog"
    );

    await expect(
      resolveWikiIcon({
        game: "hkrpg",
        kind: "character",
        itemId: "1506",
        name: "银狼LV.999",
        lang: "zh-cn",
      })
    ).resolves.toBe(character.icon_url);
    const stored = JSON.parse(
      files.get("pull-analysis-hkrpg-wiki-icons.json") ?? "{}"
    );
    expect(stored.launcherVersion).toBe(CURRENT_YAAGL_VERSION);
    expect(stored.entries["1506"].icon).toBe(character.icon_url);
  });

  it("queries hk4e weapons using the pull language", async () => {
    setupFiles();
    vi.mocked(exec).mockResolvedValue(
      response({ retcode: 0, data: { list: [weapon], total: "1" } })
    );
    const { resolveWikiIcon } = await import(
      "../../src/pull-analysis/wiki-catalog"
    );

    await expect(
      resolveWikiIcon({
        game: "hk4e",
        kind: "weapon",
        itemId: "13501",
        name: "Staff of Homa",
        lang: "en-us",
      })
    ).resolves.toBe(weapon.icon_url);
    const request = vi.mocked(exec).mock.calls[0][0].map(String);
    expect(request).toContain("x-rpc-language: en-us");
    expect(request).toContain("x-rpc-wiki_app: hk4e");
    expect(request.join(" ")).toContain('"menu_id":"4"');
  });

  it("does not persist negative lookup results", async () => {
    const files = setupFiles();
    vi.mocked(exec).mockResolvedValue(
      response({ retcode: 0, data: { list: [character], total: "1" } })
    );
    const { resolveWikiIcon } = await import(
      "../../src/pull-analysis/wiki-catalog"
    );

    await expect(
      resolveWikiIcon({
        game: "hkrpg",
        kind: "light_cone",
        itemId: "22009",
        name: "在世界尽头相会吧！",
        lang: "zh-cn",
      })
    ).resolves.toBeUndefined();
    expect(files.has("pull-analysis-hkrpg-wiki-icons.json")).toBe(false);
    const calls = vi.mocked(exec).mock.calls.length;
    await expect(
      resolveWikiIcon({
        game: "hkrpg",
        kind: "light_cone",
        itemId: "22009",
        name: "在世界尽头相会吧！",
        lang: "zh-cn",
      })
    ).resolves.toBeUndefined();
    expect(vi.mocked(exec).mock.calls.length).toBe(calls);
  });
});
