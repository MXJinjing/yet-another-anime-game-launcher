import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readBinary,
  readFile,
  removeFileIfExists,
  stats,
  writeBinary,
  writeFile,
} from "@platform/neutralino";
import { exec, exec2 } from "@runtime/command-runner";

vi.mock("@platform/neutralino", () => ({
  readBinary: vi.fn(),
  writeBinary: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  removeFileIfExists: vi.fn(),
  stats: vi.fn(),
  resolve: (path: string) => path,
}));
vi.mock("@runtime/command-runner", () => ({
  exec: vi.fn(),
  exec2: vi.fn(),
}));
vi.mock("@src/constants/yaaglm-config.secret.json", () => ({
  wikiCatalog: {
    referer: "https://wiki.example.test/",
    iconHosts: ["example.test"],
    iconBases: {
      static: "https://act-webstatic.example.test",
      upload: "https://act-upload.example.test",
      files: "https://upload-static.example.test",
      filesAlt: "https://upload-static.example.test/alt",
    },
    games: {
      hk4e: {
        api: "https://sg-wiki-api.example.test/wapi/hk4e-list",
        app: "hk4e",
        menus: { character: "2", weapon: "4" },
      },
      hkrpg: {
        api: "https://sg-wiki-api.example.test/wapi/hkrpg-list",
        app: "hsr",
        menus: { character: "104", light_cone: "107", artifact: "108" },
      },
    },
  },
}));

const root = "pull-analysis-hkrpg-wiki-portraits";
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
const gif = new Uint8Array([71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 0, 0, 0, 0x3b])
  .buffer;
const success = { pid: 1, exitCode: 0, stdErr: "", stdOut: "" };

function response(data: unknown) {
  return {
    pid: 1,
    exitCode: 0,
    stdErr: "",
    stdOut: JSON.stringify(data) + "\n200",
  };
}

async function setupFiles() {
  const buffers = new Map<string, ArrayBuffer>();
  const texts = new Map<string, string>();
  const readBinaryMock = vi.mocked(readBinary);
  const writeBinaryMock = vi.mocked(writeBinary);
  const readFileMock = vi.mocked(readFile);
  const writeFileMock = vi.mocked(writeFile);
  const removeMock = vi.mocked(removeFileIfExists);
  const statsMock = vi.mocked(stats);
  readBinaryMock.mockImplementation(async path => {
    const data = buffers.get(path);
    if (!data) throw new Error("Missing");
    return data;
  });
  writeBinaryMock.mockImplementation(async (path, data) => {
    buffers.set(path, data);
  });
  readFileMock.mockImplementation(async path => {
    const data = texts.get(path);
    if (data === undefined) throw new Error("Missing");
    return data;
  });
  writeFileMock.mockImplementation(async (path, data) => {
    texts.set(path, data);
  });
  removeMock.mockImplementation(async path => {
    buffers.delete(path);
    texts.delete(path);
  });
  statsMock.mockImplementation(async path => {
    const buffer = buffers.get(path);
    const text = texts.get(path);
    return {
      size: buffer?.byteLength ?? new TextEncoder().encode(text ?? "").length,
    } as Awaited<ReturnType<typeof stats>>;
  });
  const moveFile = vi.fn(async (from: string, to: string) => {
    const buffer = buffers.get(from);
    const text = texts.get(from);
    if (buffer) {
      buffers.set(to, buffer);
      buffers.delete(from);
    } else if (text !== undefined) {
      texts.set(to, text);
      texts.delete(from);
    } else {
      throw new Error("Missing staged file");
    }
  });
  vi.stubGlobal("Neutralino", {
    filesystem: {
      moveFile,
      createDirectory: vi.fn(async () => undefined),
      readFile: async (path: string) => {
        const data = texts.get(path);
        if (data === undefined) throw new Error("Missing");
        return data;
      },
      writeFile: async (path: string, data: string) => {
        texts.set(path, data);
      },
      readDirectory: async (path: string) => {
        const prefix = `${path}/`;
        const names = new Set<string>();
        for (const key of [...buffers.keys(), ...texts.keys()]) {
          if (key.startsWith(prefix)) names.add(key.slice(prefix.length));
        }
        return [...names].map(entry => ({ entry, type: "FILE" }));
      },
      removeFile: async (path: string) => {
        buffers.delete(path);
        texts.delete(path);
      },
    },
  });
  vi.spyOn(URL, "createObjectURL").mockImplementation(blob => {
    capturedBlob = blob instanceof Blob ? blob : undefined;
    return "blob:icon";
  });
  return { buffers, texts, moveFile };
}

let capturedBlob: Blob | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  capturedBlob = undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("hkrpg portrait cache", () => {
  it("uses the bundled mapping before any wiki request", async () => {
    const { buffers, moveFile } = await setupFiles();
    vi.mocked(exec2).mockImplementation(async parts => {
      const args = parts.map(String);
      expect(args).toContain(
        "https://upload-static.example.test/hoyowiki/2023/02/21/a9edba85fe403f0d2b7d69e48540634d_4987547298490400207.gif"
      );
      expect(args).not.toContain("--location");
      expect(args).toContain("--proto-redir");
      expect(args).toContain("=https");
      expect(args.join(" ")).not.toMatch(/User-Agent|Referer|Edg\//i);
      buffers.set(args[args.indexOf("--output") + 1], gif);
      return success;
    });
    const { readCachedHkrpgPortrait } = await import(
      "../../src/pull-analysis/hkrpg-portrait-cache"
    );

    await expect(
      readCachedHkrpgPortrait("8001", "三月七", "zh-cn")
    ).resolves.toBe("blob:icon");
    expect(exec).not.toHaveBeenCalled();
    expect(exec2).toHaveBeenCalledOnce();
    expect(capturedBlob?.type).toBe("image/gif");
    expect(moveFile).toHaveBeenCalledOnce();
    expect(buffers.get(`${root}/8001.img`)).toBe(gif);
    await expect(
      readCachedHkrpgPortrait("8001", "三月七", "zh-cn")
    ).resolves.toBe("blob:icon");
    expect(exec2).toHaveBeenCalledOnce();
  });

  it("looks up missing items in the wiki and caches them by item id", async () => {
    const { buffers, texts } = await setupFiles();
    vi.mocked(exec).mockResolvedValue(
      response({
        retcode: 0,
        data: {
          list: [
            {
              name: "新角色",
              icon_url: "https://upload-static.example.test/new/9999.png",
            },
          ],
          total: "1",
        },
      })
    );
    vi.mocked(exec2).mockImplementation(async parts => {
      const args = parts.map(String);
      expect(args).toContain("https://upload-static.example.test/new/9999.png");
      buffers.set(args[args.indexOf("--output") + 1], png);
      return success;
    });
    const { CURRENT_YAAGL_VERSION } = await import(
      "../../src/constants/version"
    );
    const { readCachedHkrpgPortrait } = await import(
      "../../src/pull-analysis/hkrpg-portrait-cache"
    );

    await expect(
      readCachedHkrpgPortrait("9999", "新角色", "zh-cn")
    ).resolves.toBe("blob:icon");
    const request = vi.mocked(exec).mock.calls[0][0].map(String);
    expect(request).toContain("x-rpc-wiki_app: hsr");
    expect(request).toContain("x-rpc-language: zh-cn");
    expect(request.join(" ")).not.toContain("--location");
    expect(capturedBlob?.type).toBe("image/png");
    expect(buffers.get(`${root}/9999.img`)).toBe(png);
    const stored = JSON.parse(
      texts.get("pull-analysis-hkrpg-wiki-icons.json") ?? "{}"
    );
    expect(stored.launcherVersion).toBe(CURRENT_YAAGL_VERSION);
    expect(stored.entries["9999"].icon).toBe(
      "https://upload-static.example.test/new/9999.png"
    );
  });

  it("re-downloads a corrupt cached image", async () => {
    const { buffers, texts } = await setupFiles();
    const { CURRENT_YAAGL_VERSION } = await import(
      "../../src/constants/version"
    );
    texts.set(`${root}/.launcher-version`, CURRENT_YAAGL_VERSION);
    buffers.set(`${root}/8001.img`, new ArrayBuffer(10));
    vi.mocked(exec2).mockImplementation(async parts => {
      const args = parts.map(String);
      buffers.set(args[args.indexOf("--output") + 1], gif);
      return success;
    });
    const { readCachedHkrpgPortrait } = await import(
      "../../src/pull-analysis/hkrpg-portrait-cache"
    );

    await expect(readCachedHkrpgPortrait("8001")).resolves.toBe("blob:icon");
    expect(exec).not.toHaveBeenCalled();
    expect(exec2).toHaveBeenCalledOnce();
    expect(removeFileIfExists).toHaveBeenCalledWith(`${root}/8001.img`);
    expect(buffers.get(`${root}/8001.img`)).toBe(gif);
  });

  it("uses the legacy mirror only as an uncached fallback", async () => {
    const { buffers, texts, moveFile } = await setupFiles();
    vi.mocked(exec).mockResolvedValue(
      response({
        retcode: 0,
        data: {
          list: [
            {
              name: "别人",
              icon_url: "https://upload-static.example.test/other.png",
            },
          ],
          total: "1",
        },
      })
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL) => {
        expect(url.pathname).toContain("icon/character/9998.png");
        return new Response(gif);
      })
    );
    const { readCachedHkrpgPortrait } = await import(
      "../../src/pull-analysis/hkrpg-portrait-cache"
    );

    await expect(
      readCachedHkrpgPortrait("9998", "未收录", "zh-cn")
    ).resolves.toBe("blob:icon");
    expect(exec2).not.toHaveBeenCalled();
    expect(moveFile).not.toHaveBeenCalled();
    expect(buffers.has(`${root}/9998.img`)).toBe(false);
    expect(texts.has("pull-analysis-hkrpg-wiki-icons.json")).toBe(false);
  });

  it("reuses a version-matched item cache without contacting the wiki", async () => {
    const { buffers, texts } = await setupFiles();
    const { CURRENT_YAAGL_VERSION } = await import(
      "../../src/constants/version"
    );
    texts.set(`${root}/.launcher-version`, CURRENT_YAAGL_VERSION);
    buffers.set(`${root}/9999.img`, png);
    texts.set(
      "pull-analysis-hkrpg-wiki-icons.json",
      JSON.stringify({
        version: 1,
        launcherVersion: CURRENT_YAAGL_VERSION,
        entries: {
          "9999": {
            kind: "character",
            icon: "https://upload-static.example.test/new/9999.png",
          },
        },
      })
    );
    const { readCachedHkrpgPortrait } = await import(
      "../../src/pull-analysis/hkrpg-portrait-cache"
    );

    await expect(
      readCachedHkrpgPortrait("9999", "新角色", "zh-cn")
    ).resolves.toBe("blob:icon");
    expect(exec).not.toHaveBeenCalled();
    expect(exec2).not.toHaveBeenCalled();
  });
  it("resolves relic icons from the artifact set wiki page and caches them", async () => {
    const { buffers } = await setupFiles();
    const listIcons = [
      "https://upload-static.example.test/relic1.png",
      "https://upload-static.example.test/relic2.png",
    ];
    vi.mocked(exec).mockResolvedValue(
      response({
        retcode: 0,
        data: {
          list: [
            {
              name: "测试遗器",
              icon_url: "https://upload-static.example.test/relic-set.png",
              display_field: { set_icon_url_list: JSON.stringify(listIcons) },
            },
          ],
          total: "1",
        },
      })
    );
    vi.mocked(exec2).mockImplementation(async parts => {
      const args = parts.map(String);
      buffers.set(args[args.indexOf("--output") + 1], png);
      return success;
    });
    const { readCachedHkrpgRelicPortrait } = await import(
      "../../src/pull-analysis/hkrpg-portrait-cache"
    );

    await expect(
      readCachedHkrpgRelicPortrait("icon/relic/129_0.png", {
        setName: "测试遗器",
        slotNumber: 1,
        lang: "zh-cn",
      })
    ).resolves.toBe("blob:icon");
    await expect(
      readCachedHkrpgRelicPortrait("icon/relic/130_5.png", {
        setName: "测试遗器",
        slotNumber: 6,
        lang: "zh-cn",
      })
    ).resolves.toBe("blob:icon");
    expect(vi.mocked(exec).mock.calls[0][0].map(String).join(" ")).toContain(
      '"menu_id":"108"'
    );
    expect(vi.mocked(exec2).mock.calls[0][0]).toContain(listIcons[0]);
    expect(vi.mocked(exec2).mock.calls[1][0]).toContain(listIcons[1]);
    expect(buffers.get(`${root}/relic-icon-relic-129-0-png.img`)).toBe(png);
    expect(buffers.get(`${root}/relic-icon-relic-130-5-png.img`)).toBe(png);
  });
});
