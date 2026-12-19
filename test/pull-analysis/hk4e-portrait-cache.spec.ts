import { afterEach, expect, it, vi } from "vitest";
import { readBinary, stats, writeBinary } from "@platform/neutralino";
import { exec, exec2 } from "@runtime/command-runner";
import { readGachaArchive } from "../../src/pull-analysis/local";

vi.mock("@platform/neutralino", () => ({
  readBinary: vi.fn(),
  writeBinary: vi.fn(),
  readFile: vi.fn(async () => {
    throw new Error("Missing");
  }),
  writeFile: vi.fn(async () => undefined),
  stats: vi.fn(),
  removeFileIfExists: vi.fn(async () => undefined),
  resolve: (path: string) => path,
}));
vi.mock("@runtime/command-runner", () => ({ exec: vi.fn(), exec2: vi.fn() }));
vi.mock("@src/constants/yaaglm-config.secret.json", () => ({
  hk4ePortraitBase: "https://cdn.example.test/",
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
        menus: { character: "104", light_cone: "107" },
      },
    },
  },
}));
vi.mock("../../src/pull-analysis/local", () => ({
  readGachaArchive: vi.fn(async () => ({})),
}));

vi.mock("../../src/pull-analysis/hk4e-catalog", () => ({
  hk4eIconFile: (icon: string) => icon,
  hk4eWikiPortraitUrl: (file: string) => "https://wiki.example.test/" + file,
  initialCatalog: {
    items: [
      { id: "1", icon: "UI_AvatarIcon_Valid.png" },
      { id: "2", icon: "UI_AvatarIcon_Damaged.png" },
      { id: "3", icon: "UI_EquipIcon_Missing.png" },
      { id: "4", icon: "UI_EquipIcon_Missing.png" },
    ],
  },
}));

const root = "pull-analysis-hk4e-portraits/";
const png = new Uint8Array([
  137,
  80,
  78,
  71,
  13,
  10,
  26,
  10,
  ...new Uint8Array(32),
  0,
  0,
  0,
  0,
  73,
  69,
  78,
  68,
  174,
  66,
  96,
  130,
]).buffer;
const success = { pid: 1, exitCode: 0, stdErr: "", stdOut: "" };

function localCache(files = new Map<string, ArrayBuffer>()) {
  vi.mocked(readBinary).mockImplementation(async path => {
    const data = files.get(path);
    if (!data) throw new Error("Missing");
    return data;
  });
  vi.mocked(stats).mockImplementation(
    async path =>
      ({
        size: files.get(path)?.byteLength ?? 0,
      } as Awaited<ReturnType<typeof stats>>)
  );
  vi.mocked(writeBinary).mockImplementation(async (path, data) => {
    files.set(path, data);
  });
  const moveFile = vi.fn(async (from: string, to: string) => {
    const data = files.get(from);
    if (!data) throw new Error("Missing staged file");
    files.set(to, data);
    files.delete(from);
  });
  vi.stubGlobal("Neutralino", {
    filesystem: { moveFile, createDirectory: vi.fn(async () => undefined) },
  });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:portrait");
  return { files, moveFile };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.resetModules();
});

it("uses the Wiki image for a 404 and caches it beside regular images", async () => {
  const { files, moveFile } = localCache(
    new Map([
      [root + "UI_AvatarIcon_Valid.png", png],
      [root + "UI_AvatarIcon_Damaged.png", new ArrayBuffer(10)],
    ])
  );
  const fetch = vi.fn(async (url: URL, _options: RequestInit) =>
    url.pathname.endsWith("Damaged.png")
      ? new Response(null, { status: 404 })
      : new Response(png)
  );
  vi.stubGlobal("fetch", fetch);
  vi.mocked(exec2).mockImplementation(async parts => {
    const args = parts.map(String);
    files.set(args[args.indexOf("--output") + 1], png);
    return success;
  });
  const { maintainHk4ePortraits, readCachedHk4ePortrait } = await import(
    "../../src/pull-analysis/hk4e-portrait-cache"
  );

  await Promise.all([maintainHk4ePortraits(), maintainHk4ePortraits()]);
  expect(
    fetch.mock.calls.map(([url]) => `${url.hostname}${url.pathname}`).sort()
  ).toEqual([
    "cdn.example.test/character_icon/UI_AvatarIcon_Damaged.png",
    "cdn.example.test/equip/UI_EquipIcon_Missing.png",
    "enka.network/ui/UI_AvatarIcon_Damaged.png",
  ]);
  expect(
    fetch.mock.calls.every(([, options]) => options.credentials === "omit")
  ).toBe(true);
  expect(exec2).toHaveBeenCalledOnce();
  expect(vi.mocked(exec2).mock.calls[0][0]).toContain(
    "https://wiki.example.test/UI_AvatarIcon_Damaged.png"
  );
  expect(moveFile).toHaveBeenCalledTimes(2);
  await expect(
    readCachedHk4ePortrait("UI_AvatarIcon_Damaged.png")
  ).resolves.toBe("blob:portrait");
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("falls back to the portrait mirror when the primary CDN is missing", async () => {
  const { files, moveFile } = localCache();
  const fetch = vi.fn(async (url: URL, _options: RequestInit) =>
    url.hostname === "cdn.example.test"
      ? new Response(null, { status: 404 })
      : new Response(png)
  );
  vi.stubGlobal("fetch", fetch);
  const { readCachedHk4ePortrait } = await import(
    "../../src/pull-analysis/hk4e-portrait-cache"
  );

  await expect(
    readCachedHk4ePortrait("UI_AvatarIcon_Citlali.png")
  ).resolves.toBe("blob:portrait");
  expect(
    fetch.mock.calls.map(([url]) => `${url.hostname}${url.pathname}`)
  ).toEqual([
    "cdn.example.test/character_icon/UI_AvatarIcon_Citlali.png",
    "enka.network/ui/UI_AvatarIcon_Citlali.png",
  ]);
  expect(exec2).not.toHaveBeenCalled();
  expect(moveFile).toHaveBeenCalledOnce();
  expect(
    new Uint8Array(files.get(root + "UI_AvatarIcon_Citlali.png")!)
  ).toEqual(new Uint8Array(png));
});

it("tries the portrait mirror when the primary request throws", async () => {
  localCache();
  const fetch = vi.fn(async (url: URL) => {
    if (url.hostname === "cdn.example.test") throw new Error("Network error");
    return new Response(png);
  });
  vi.stubGlobal("fetch", fetch);
  const { readCachedHk4ePortrait } = await import(
    "../../src/pull-analysis/hk4e-portrait-cache"
  );

  await expect(
    readCachedHk4ePortrait("UI_EquipIcon_Sword_Dawn.png")
  ).resolves.toBe("blob:portrait");
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1][0].hostname).toBe("enka.network");
  expect(exec2).not.toHaveBeenCalled();
});

it("starts archived items first and reserves capacity for the open report", async () => {
  localCache();
  vi.mocked(readGachaArchive).mockResolvedValueOnce({
    hk4e: [
      {
        uid: "100000001",
        timezone: 8,
        list: [
          {
            id: "1",
            gacha_type: "301",
            item_id: "3",
            time: "2026-11-25 00:00:00",
          },
        ],
      },
    ],
  });
  const pending: Array<() => void> = [];
  const requests: string[] = [];
  let ready = () => {};
  const backgroundStarted = new Promise<void>(done => {
    ready = done;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn((url: URL) => {
      const file = url.pathname.split("/").pop() ?? "";
      requests.push(file);
      if (requests.length === 2) ready();
      if (file === "UI_AvatarIcon_Damaged.png")
        return Promise.resolve(new Response(png));
      return new Promise<Response>(done => {
        pending.push(() => done(new Response(png)));
      });
    })
  );
  const { maintainHk4ePortraits, readCachedHk4ePortrait } = await import(
    "../../src/pull-analysis/hk4e-portrait-cache"
  );

  const scan = maintainHk4ePortraits();
  await backgroundStarted;
  expect(requests).toEqual([
    "UI_EquipIcon_Missing.png",
    "UI_AvatarIcon_Valid.png",
  ]);
  const report = readCachedHk4ePortrait("UI_AvatarIcon_Damaged.png");
  try {
    await expect(report).resolves.toBe("blob:portrait");
    expect(requests[2]).toBe("UI_AvatarIcon_Damaged.png");
  } finally {
    pending.forEach(finish => finish());
  }
  await scan;
  expect(requests).toHaveLength(3);
});

const webp = (() => {
  const bytes = new Uint8Array(20);
  bytes.set([82, 73, 70, 70], 0);
  new DataView(bytes.buffer).setUint32(4, 12, true);
  bytes.set([87, 69, 66, 80], 8);
  bytes.set([86, 80, 56, 76], 12);
  return bytes.buffer;
})();

function response(data: unknown) {
  return {
    pid: 1,
    exitCode: 0,
    stdErr: "",
    stdOut: JSON.stringify(data) + "\n200",
  };
}

it("accepts a cached WebP image", async () => {
  const { files } = localCache(
    new Map([[root + "UI_AvatarIcon_Webp.png", webp]])
  );
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { readCachedHk4ePortrait } = await import(
    "../../src/pull-analysis/hk4e-portrait-cache"
  );

  await expect(readCachedHk4ePortrait("UI_AvatarIcon_Webp.png")).resolves.toBe(
    "blob:portrait"
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(files.has(root + "UI_AvatarIcon_Webp.png")).toBe(true);
});

it("looks up catalog-missing items on the wiki by item id", async () => {
  const { files } = localCache();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.mocked(exec).mockResolvedValue(
    response({
      retcode: 0,
      data: {
        list: [
          {
            name: "新角色",
            icon_url: "https://upload-static.example.test/new-character.png",
          },
        ],
        total: "1",
      },
    })
  );
  vi.mocked(exec2).mockImplementation(async parts => {
    const args = parts.map(String);
    expect(args).toContain(
      "https://upload-static.example.test/new-character.png"
    );
    files.set(args[args.indexOf("--output") + 1], png);
    return success;
  });
  const { readCachedHk4ePortrait } = await import(
    "../../src/pull-analysis/hk4e-portrait-cache"
  );

  await expect(
    readCachedHk4ePortrait(undefined, {
      itemId: "10099999",
      name: "新角色",
      lang: "zh-cn",
    })
  ).resolves.toBe("blob:portrait");
  const request = vi.mocked(exec).mock.calls[0][0].map(String);
  expect(request).toContain("x-rpc-wiki_app: hk4e");
  expect(request).toContain("x-rpc-language: zh-cn");
  expect(request.join(" ")).toContain('"menu_id":"2"');
  expect(exec2).toHaveBeenCalledOnce();
  expect(files.get(root + "item-10099999.img")).toBe(png);
  expect(fetch).not.toHaveBeenCalled();
});

it("loads artifact piece icons from the portrait mirror first", async () => {
  const { files } = localCache();
  const fetch = vi.fn(async (_url: URL) => new Response(png));
  vi.stubGlobal("fetch", fetch);
  const { readCachedHk4ePortrait } = await import(
    "../../src/pull-analysis/hk4e-portrait-cache"
  );

  await expect(
    readCachedHk4ePortrait("UI_RelicIcon_15031_1.png", {
      artifactSetId: "15031",
      artifactSlot: "flower",
      lang: "zh-cn",
    })
  ).resolves.toBe("blob:portrait");
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][0].href).toBe(
    "https://enka.network/ui/UI_RelicIcon_15031_1.png"
  );
  expect(exec).not.toHaveBeenCalled();
  expect(exec2).not.toHaveBeenCalled();
  expect(new Uint8Array(files.get(root + "UI_RelicIcon_15031_1.png")!)).toEqual(
    new Uint8Array(png)
  );
});

it("resolves artifact piece icons from the artifact set wiki page", async () => {
  const { files } = localCache();
  const fetch = vi.fn(async (_url: URL) => new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  vi.mocked(exec).mockResolvedValue(
    response({
      retcode: 0,
      data: {
        list: [
          {
            name: "逐影猎人",
            icon_url: "https://upload-static.example.test/set.png",
            display_field: {
              flower_of_life_icon_url:
                "https://upload-static.example.test/relic-flower.png",
            },
          },
        ],
        total: "1",
      },
    })
  );
  vi.mocked(exec2).mockImplementation(async parts => {
    const args = parts.map(String);
    expect(args).toContain(
      "https://upload-static.example.test/relic-flower.png"
    );
    files.set(args[args.indexOf("--output") + 1], png);
    return success;
  });
  const { readCachedHk4ePortrait } = await import(
    "../../src/pull-analysis/hk4e-portrait-cache"
  );

  await expect(
    readCachedHk4ePortrait("UI_RelicIcon_15031_1.png", {
      artifactSetId: "15031",
      artifactSlot: "flower",
      lang: "zh-cn",
    })
  ).resolves.toBe("blob:portrait");
  const request = vi.mocked(exec).mock.calls[0][0].map(String).join(" ");
  expect(request).toContain('"menu_id":"5"');
  expect(request).toContain("x-rpc-wiki_app: hk4e");
  expect(files.get(root + "UI_RelicIcon_15031_1.png")).toBe(png);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][0].href).toBe(
    "https://enka.network/ui/UI_RelicIcon_15031_1.png"
  );
});
