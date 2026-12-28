import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFile, writeFile } from "@platform/neutralino";
import {
  mergeHk4eCatalog,
  parseRemoteHk4eCatalog,
} from "../../src/pull-analysis/hk4e-catalog-refresh";

vi.mock("@platform/neutralino", () => ({
  readFile: vi.fn(),
  writeFile: vi.fn(async () => undefined),
  removeFileIfExists: vi.fn(async () => undefined),
  resolve: (path: string) => path,
}));

const cachePath = "pull-analysis-hk4e-catalog.json";
const anastasya = {
  id: "10000149",
  name: "安娜丝塔夏",
  rank: "5",
  icon: "UI_AvatarIcon_Anastasya.png",
};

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

it("parses remote characters with their icon file names", () => {
  const items = parseRemoteHk4eCatalog({
    data: {
      items: {
        a: {
          id: 10000149,
          name: " 安娜丝塔夏 ",
          rank: 5,
          icon: "UI_AvatarIcon_Anastasya",
        },
        b: {
          id: 10000147,
          name: "达妮卡",
          rank: 5,
          icon: "UI_AvatarIcon_Danica.png",
        },
        weapon: {
          id: 15501,
          name: "天空之翼",
          rank: 5,
          icon: "UI_EquipIcon_Bow_Dvalin",
        },
        invalid: { id: 10000199, name: "", rank: 5, icon: "bad" },
      },
    },
  });
  expect(items).toEqual([
    { ...anastasya },
    {
      id: "10000147",
      name: "达妮卡",
      rank: "5",
      icon: "UI_AvatarIcon_Danica.png",
    },
  ]);
  expect(() => parseRemoteHk4eCatalog({ data: { items: {} } })).toThrow();
});

it("merges new character entries with the bundled catalog", () => {
  const base = [
    {
      id: "10000148",
      name: "阿罗夏",
      rank: "4",
      icon: "UI_AvatarIcon_Alyosha.png",
    },
    { id: "15501", name: "天空之翼", rank: "5" },
  ];
  const merged = mergeHk4eCatalog(base, [anastasya]);
  expect(merged.map(item => item.id)).toEqual([
    "10000148",
    "10000149",
    "15501",
  ]);
  expect(merged[1]).toEqual(anastasya);
});

it("refreshes the character list and stores it for offline use", async () => {
  const files = setupFiles();
  const fetch = vi.fn(async (url: string) => {
    expect(url).toBe("https://gi.yatta.moe/api/v2/chs/avatar");
    return new Response(
      JSON.stringify({
        data: {
          items: {
            "10000149": {
              id: 10000149,
              name: "安娜丝塔夏",
              rank: 5,
              icon: "UI_AvatarIcon_Anastasya",
            },
          },
        },
      }),
      { status: 200 }
    );
  });
  vi.stubGlobal("fetch", fetch);
  const { loadHk4eCatalog, hk4eCatalogItemById } = await import(
    "../../src/pull-analysis/hk4e-catalog-refresh"
  );

  const items = await loadHk4eCatalog();
  expect(items.some(item => item.id === "12201")).toBe(true);
  expect(hk4eCatalogItemById("10000149")).toEqual(anastasya);
  expect(fetch).toHaveBeenCalledOnce();
  const stored = JSON.parse(files.get(cachePath) ?? "{}") as {
    version?: number;
    items?: Array<{ id?: string }>;
  };
  expect(stored.version).toBe(1);
  expect(stored.items?.some(item => item.id === "10000149")).toBe(true);
});

it("uses the cached catalog when the remote list is unavailable", async () => {
  setupFiles(
    new Map([
      [
        cachePath,
        JSON.stringify({
          version: 1,
          fetchedAt: 1,
          items: [anastasya],
        }),
      ],
    ])
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Promise.reject(new Error("offline")))
  );
  const { loadHk4eCatalog, hk4eCatalogItemById } = await import(
    "../../src/pull-analysis/hk4e-catalog-refresh"
  );

  await loadHk4eCatalog();
  expect(hk4eCatalogItemById("10000149")).toEqual(anastasya);
  expect(hk4eCatalogItemById("10000148")?.name).toBe("阿罗夏");
});

it("normalizes remote element labels and keeps previous element on partial updates", async () => {
  const { hk4eElementLabel } = await import(
    "../../src/roster-analysis/hk4e-elements"
  );
  expect(hk4eElementLabel("Ice")).toBe("冰");
  expect(hk4eElementLabel("Electric")).toBe("雷");
  expect(hk4eElementLabel("Elec")).toBe("雷");
  expect(hk4eElementLabel("fire")).toBe("火");
  expect(hk4eElementLabel("Water")).toBe("水");
  expect(hk4eElementLabel("Wind")).toBe("风");
  expect(hk4eElementLabel("Rock")).toBe("岩");
  expect(hk4eElementLabel("Grass")).toBe("草");
  expect(hk4eElementLabel(" 草 ")).toBe("草");
  expect(hk4eElementLabel("Unknown")).toBeUndefined();
  expect(hk4eElementLabel("")).toBeUndefined();
  expect(hk4eElementLabel("   ")).toBeUndefined();
  expect(hk4eElementLabel(null)).toBeUndefined();
  expect(hk4eElementLabel(1)).toBeUndefined();

  const items = parseRemoteHk4eCatalog({
    data: {
      items: {
        a: {
          id: 10000149,
          name: "安娜丝塔夏",
          rank: 5,
          icon: "UI_AvatarIcon_Anastasya",
          element: "Ice",
        },
        b: {
          id: 10000199,
          name: "新角色",
          rank: 5,
          icon: "UI_AvatarIcon_New",
          element: null,
        },
      },
    },
  });
  expect(items).toEqual([
    { ...anastasya, element: "冰" },
    {
      id: "10000199",
      name: "新角色",
      rank: "5",
      icon: "UI_AvatarIcon_New.png",
    },
  ]);

  const merged = mergeHk4eCatalog(
    [{ ...anastasya, element: "冰" }],
    [{ id: "10000149", name: anastasya.name, rank: "5", icon: anastasya.icon }]
  );
  expect(merged[0]).toEqual({ ...anastasya, element: "冰" });
});

it("populates showcase element and element bonus from refreshed catalog and cache", async () => {
  const files = setupFiles();
  const remotePayload = {
    data: {
      items: {
        "10000149": {
          id: 10000149,
          name: "安娜丝塔夏",
          rank: 5,
          icon: "UI_AvatarIcon_Anastasya",
          element: "Ice",
        },
        "10000199": {
          id: 10000199,
          name: "新角色",
          rank: 5,
          icon: "UI_AvatarIcon_New",
          element: "Fire",
        },
      },
    },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () => new Response(JSON.stringify(remotePayload), { status: 200 })
    )
  );
  const { loadHk4eCatalog } = await import(
    "../../src/pull-analysis/hk4e-catalog-refresh"
  );
  await loadHk4eCatalog();

  const { parseHk4eShowcase } = await import("../../src/roster-analysis/parse");
  const showcase = (avatarId: number) => ({
    playerInfo: { nickname: "tester" },
    avatarInfoList: [
      {
        avatarId,
        propMap: { "4001": { val: "90" } },
        skillLevelMap: { "10001": 10 },
        equipList: [],
        fightPropMap: {
          "2000": 18000,
          "2001": 2100,
          "2002": 800,
          "40": 0.466,
          "46": 0.466,
        },
      },
    ],
  });

  const future = parseHk4eShowcase(showcase(10000199), "123456789")
    .characters[0];
  expect(future.element).toBe("火");
  expect(future.panel?.elementDmgBonus).toBeCloseTo(46.6);

  const tsaritsa = parseHk4eShowcase(showcase(10000149), "123456789")
    .characters[0];
  expect(tsaritsa.element).toBe("冰");
  expect(tsaritsa.panel?.elementDmgBonus).toBeCloseTo(46.6);

  // Simulate a fresh app session offline using only the stored catalog cache.
  expect(files.get(cachePath)).toBeTruthy();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Promise.reject(new Error("offline")))
  );
  vi.resetModules();
  const offlineLoad = await import(
    "../../src/pull-analysis/hk4e-catalog-refresh"
  );
  await offlineLoad.loadHk4eCatalog();
  expect(offlineLoad.hk4eCatalogItemById("10000199")?.element).toBe("火");
});
