import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readBinary, stats, writeBinary } from "@platform/neutralino";
import { exec2 } from "@runtime/command-runner";

vi.mock("@platform/neutralino", () => ({
  readBinary: vi.fn(),
  writeBinary: vi.fn(),
  stats: vi.fn(),
  removeFileIfExists: vi.fn(async () => undefined),
  resolve: (path: string) => path,
}));
vi.mock("@runtime/command-runner", () => ({ exec2: vi.fn() }));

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

function setup(files = new Map<string, ArrayBuffer>()) {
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
    filesystem: {
      moveFile,
      createDirectory: vi.fn(async () => undefined),
      readFile: vi.fn(async () => {
        throw new Error("Missing");
      }),
      readDirectory: vi.fn(async () => []),
      writeFile: vi.fn(async () => undefined),
      removeFile: vi.fn(async () => undefined),
    },
  });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:nap-portrait");
  return { files, moveFile };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("NAP portrait cache", () => {
  it("returns a cached agent portrait without downloading", async () => {
    const { files } = setup(
      new Map([["roster-analysis-nap-portraits/1011.img", png]])
    );
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { readCachedNapPortrait } = await import(
      "../../src/roster-analysis/nap-portrait-cache"
    );

    await expect(readCachedNapPortrait("1011")).resolves.toBe(
      "blob:nap-portrait"
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(exec2).not.toHaveBeenCalled();
    expect(files.has("roster-analysis-nap-portraits/1011.img")).toBe(true);
  });

  it("downloads the first mapped icon through curl fallback and caches it", async () => {
    const { files, moveFile } = setup();
    const fetch = vi.fn(async () => new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    vi.mocked(exec2).mockImplementation(async parts => {
      const args = parts.map(String);
      const output = args[args.indexOf("--output") + 1];
      files.set(output, png);
      return { pid: 1, exitCode: 0, stdErr: "", stdOut: "" };
    });
    const { readCachedNapPortrait } = await import(
      "../../src/roster-analysis/nap-portrait-cache"
    );

    await expect(readCachedNapPortrait("1011")).resolves.toBe(
      "blob:nap-portrait"
    );
    expect(fetch).toHaveBeenCalledWith(
      "https://enka.network/ui/zzz/IconRoleCircle01.png",
      expect.objectContaining({ credentials: "omit" })
    );
    expect(vi.mocked(exec2).mock.calls[0][0]).toContain(
      "https://enka.network/ui/zzz/IconRoleCircle01.png"
    );
    expect(moveFile).toHaveBeenCalledWith(
      expect.stringMatching(/\.tmp$/),
      "roster-analysis-nap-portraits/1011.img"
    );
    expect(files.has("roster-analysis-nap-portraits/1011.img")).toBe(true);
  });

  it("renders the downloaded portrait when local caching fails", async () => {
    const { files } = setup();
    const fetch = vi.fn(async () => new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    vi.mocked(exec2).mockImplementation(async parts => {
      const args = parts.map(String);
      const output = args[args.indexOf("--output") + 1];
      files.set(output, png);
      return { pid: 1, exitCode: 0, stdErr: "", stdOut: "" };
    });
    vi.mocked(writeBinary).mockRejectedValue(new Error("Read-only cache"));
    const { readCachedNapPortrait } = await import(
      "../../src/roster-analysis/nap-portrait-cache"
    );

    await expect(readCachedNapPortrait("1011")).resolves.toBe(
      "blob:nap-portrait"
    );
  });

  it("ignores agents outside the bundled icon map", async () => {
    setup();
    const { readCachedNapPortrait } = await import(
      "../../src/roster-analysis/nap-portrait-cache"
    );
    expect(readCachedNapPortrait("9999")).toBeUndefined();
    expect(readBinary).not.toHaveBeenCalled();
  });
});
