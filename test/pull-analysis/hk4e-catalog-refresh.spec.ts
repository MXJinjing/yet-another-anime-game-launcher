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
