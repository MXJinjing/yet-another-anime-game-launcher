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
  hkrpgWiki: {
    api: "https://wiki.example.test/wapi/get_entry_page_list",
    referer: "https://wiki.example.test/",
    origin: "https://wiki.example.test",
    iconHosts: ["example.test"],
  },
}));

const character = {
  name: "银狼LV.999",
  icon_url:
    "https://act-upload.example.test/event-ugc-hoyowiki/2026/04/19/1506.png",
};
const lightCone = {
  name: "欢迎来到银河城",
  icon_url: "https://upload-static.example.test/hoyowiki/2026/04/19/23000.png",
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

describe("hkrpg wiki catalog", () => {
  it("matches names with punctuation differences and special forms", async () => {
    const { matchHkrpgWikiEntry, normalizeHkrpgName } = await import(
      "../../src/pull-analysis/hkrpg-wiki"
    );
    const entries = [
      { name: "三月七 - 存护", icon: "https://a.example.test/1.png" },
      { name: "三月七•巡猎", icon: "https://a.example.test/2.png" },
      { name: "丹恒•饮月", icon: "https://a.example.test/3.png" },
      { name: "丹恒", icon: "https://a.example.test/4.png" },
      { name: "银狼", icon: "https://a.example.test/5.png" },
      { name: "银狼LV.999", icon: "https://a.example.test/6.png" },
    ];
    expect(normalizeHkrpgName("丹恒•饮月")).toBe("丹恒饮月");
    expect(
      matchHkrpgWikiEntry(entries, "character", "1001", "三月七")?.name
    ).toBe("三月七 - 存护");
    expect(
      matchHkrpgWikiEntry(entries, "character", "1224", "三月七")?.name
    ).toBe("三月七•巡猎");
    expect(
      matchHkrpgWikiEntry(entries, "character", "1213", "丹恒·饮月")?.name
    ).toBe("丹恒•饮月");
    expect(
      matchHkrpgWikiEntry(entries, "character", "1006", "银狼")?.name
    ).toBe("银狼");
    expect(
      matchHkrpgWikiEntry(entries, "character", "1506", "银狼LV.999")?.name
    ).toBe("银狼LV.999");
    expect(
      matchHkrpgWikiEntry(entries, "character", "9999", "1506")
    ).toBeUndefined();
  });

  it("loads official pages, caches them, and resolves icon urls", async () => {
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
    const { resolveHkrpgWikiIcon } = await import(
      "../../src/pull-analysis/hkrpg-wiki"
    );

    await expect(resolveHkrpgWikiIcon("1506", "银狼LV.999")).resolves.toBe(
      character.icon_url
    );
    expect(calls).toBe(2);
    expect(vi.mocked(exec).mock.calls[0][0]).toContain("x-rpc-wiki_app: hsr");
    expect(
      vi
        .mocked(exec)
        .mock.calls[0][0].some(arg => String(arg).includes('"menu_id":"104"'))
    ).toBe(true);
    expect(files.get("pull-analysis-hkrpg-wiki-character.json")).toContain(
      "银狼LV.999"
    );
    await expect(resolveHkrpgWikiIcon("1003", "姬子")).resolves.toBe(
      "https://upload-static.example.test/2.png"
    );
    expect(calls).toBe(2);
  });

  it("uses a stored catalog when the live service fails", async () => {
    setupFiles(
      new Map([
        [
          "pull-analysis-hkrpg-wiki-light_cone.json",
          JSON.stringify({
            version: 1,
            fetchedAt: Date.now(),
            entries: [lightCone],
          }),
        ],
      ])
    );
    vi.mocked(exec).mockRejectedValue(new Error("offline"));
    const { resolveHkrpgWikiIcon } = await import(
      "../../src/pull-analysis/hkrpg-wiki"
    );

    await expect(resolveHkrpgWikiIcon("23000", "欢迎来到银河城")).resolves.toBe(
      lightCone.icon_url
    );
    expect(exec).not.toHaveBeenCalled();
  });
});
