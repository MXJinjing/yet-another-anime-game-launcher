import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@platform/neutralino", () => ({
  fileOrDirExists: vi.fn(),
  resolve: vi.fn((p: string) =>
    p.startsWith("./") ? `/data/${p.slice(2)}` : p
  ),
}));
vi.mock("@runtime/command-runner", () => ({
  exec: vi.fn(),
}));
vi.mock("@runtime/macos-filesystem", () => ({
  cp: vi.fn(),
  forceMove: vi.fn(),
  mkdirp: vi.fn(),
  rmrf_dangerously: vi.fn(),
}));
vi.mock("@runtime/storage", () => ({
  getKeyOrDefault: vi.fn(),
  setKey: vi.fn(),
}));

import { fileOrDirExists } from "@platform/neutralino";
import { exec } from "@runtime/command-runner";
import { cp, forceMove, rmrf_dangerously } from "@runtime/macos-filesystem";
import { getKeyOrDefault, setKey } from "@runtime/storage";
import {
  CROSSARCH_TOOLKIT_VERSION,
  detectCrossarchHost,
  isCrossarchHostSupported,
  prepareCrossarchForWine,
} from "@src/wine/crossarch";

const CROSSARCH_SHA =
  "85194b87ea4f58e4396402bfed2fd889703b09aba97b5a7af199ebfd168533df";
const CROSSARCH_VERSION = "crossarchitecture-4-0-beta-4";
const wine12Attributes = {
  architecture: "arm64" as const,
  renderBackend: "dxmt" as const,
  minimumMacOSVersion: "26.4.0",
  supportsCrossarch: true,
};

const arm264 = async () =>
  ({ architecture: "arm64", macOSVersion: "26.4.0" } as const);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fileOrDirExists).mockResolvedValue(true);
  vi.mocked(getKeyOrDefault).mockResolvedValue(CROSSARCH_VERSION);
  vi.mocked(exec).mockResolvedValue({ stdOut: "" } as never);
});

describe("CrossArch host gate", () => {
  it("requires Apple silicon and macOS 26.4 or later", () => {
    expect(
      isCrossarchHostSupported({
        architecture: "arm64",
        macOSVersion: "26.4.0",
      })
    ).toBe(true);
    expect(
      isCrossarchHostSupported({ architecture: "arm64", macOSVersion: "26.4" })
    ).toBe(true);
    expect(
      isCrossarchHostSupported({ architecture: "arm64", macOSVersion: "27.1" })
    ).toBe(true);
    expect(
      isCrossarchHostSupported({
        architecture: "arm64",
        macOSVersion: "26.3.5",
      })
    ).toBe(false);
    expect(
      isCrossarchHostSupported({ architecture: "arm64", macOSVersion: "15.7" })
    ).toBe(false);
    expect(isCrossarchHostSupported({ architecture: "arm64" })).toBe(false);
    expect(
      isCrossarchHostSupported({
        architecture: "arm64",
        macOSVersion: "unknown",
      })
    ).toBe(false);
    expect(
      isCrossarchHostSupported({ architecture: "x64", macOSVersion: "26.4.0" })
    ).toBe(false);
    expect(isCrossarchHostSupported({})).toBe(false);
  });

  it("detects host facts from uname and sw_vers and tolerates probe failures", async () => {
    vi.mocked(exec).mockImplementation(async args => {
      if (args[0] === "/usr/bin/uname") return { stdOut: "arm64\n" } as never;
      if (args[0] === "/usr/bin/sw_vers")
        return { stdOut: "26.5.1\n" } as never;
      throw new Error("unexpected command");
    });
    expect(await detectCrossarchHost()).toEqual({
      architecture: "arm64",
      macOSVersion: "26.5.1",
    });

    vi.mocked(exec).mockRejectedValue(new Error("not macOS"));
    expect(await detectCrossarchHost()).toEqual({});
  });
});

describe("prepareCrossarchForWine", () => {
  it("does nothing and disables CrossArch when the user switch is off", async () => {
    const ensureToolkit = vi.fn();
    const result = await prepareCrossarchForWine(
      {
        wineRoot: "/wines/wine12",
        prefix: "/prefixes/gi",
        wineAttributes: wine12Attributes,
        useCrossarch: false,
      },
      { detectHost: arm264, ensureToolkit }
    );
    expect(result).toEqual({ enabled: false, managed: true });
    expect(ensureToolkit).not.toHaveBeenCalled();
    expect(cp).not.toHaveBeenCalled();
  });

  it("stays off and restores the default emulator on non-CrossArch Wine", async () => {
    const ensureToolkit = vi.fn();
    const result = await prepareCrossarchForWine(
      {
        wineRoot: "/wines/wine11",
        prefix: "/prefixes/gi",
        wineAttributes: { architecture: "arm64", renderBackend: "dxmt" },
        useCrossarch: true,
      },
      { detectHost: arm264, ensureToolkit }
    );
    expect(result).toEqual({ enabled: false, managed: true });
    expect(ensureToolkit).not.toHaveBeenCalled();
  });

  it("ignores CrossArch entirely on x86_64 Wine", async () => {
    const ensureToolkit = vi.fn();
    const result = await prepareCrossarchForWine(
      {
        wineRoot: "/wines/crossover",
        prefix: "/prefixes/gi",
        wineAttributes: { architecture: "x86_64", renderBackend: "dxmt" },
        useCrossarch: true,
      },
      { detectHost: arm264, ensureToolkit }
    );
    expect(result).toEqual({ enabled: false, managed: false });
    expect(ensureToolkit).not.toHaveBeenCalled();
  });

  it("never enables CrossArch below macOS 26.4 or when host detection fails", async () => {
    const ensureToolkit = vi.fn();
    const belowFloor = await prepareCrossarchForWine(
      {
        wineRoot: "/wines/wine12",
        prefix: "/prefixes/gi",
        wineAttributes: wine12Attributes,
        useCrossarch: true,
      },
      {
        detectHost: async () => ({
          architecture: "arm64",
          macOSVersion: "26.3.9",
        }),
        ensureToolkit,
      }
    );
    expect(belowFloor).toEqual({ enabled: false, managed: true });

    const failedProbe = await prepareCrossarchForWine(
      {
        wineRoot: "/wines/wine12",
        prefix: "/prefixes/gi",
        wineAttributes: wine12Attributes,
        useCrossarch: true,
      },
      {
        detectHost: async () => {
          throw new Error("sw_vers failed");
        },
        ensureToolkit,
      }
    );
    expect(failedProbe).toEqual({ enabled: false, managed: true });
    expect(ensureToolkit).not.toHaveBeenCalled();
  });

  it("copies the emulator DLL and symlinks libcrossarchitecture.so from cache", async () => {
    const result = await prepareCrossarchForWine(
      {
        wineRoot: "/wines/wine12",
        prefix: "/prefixes/gi",
        wineAttributes: wine12Attributes,
        useCrossarch: true,
      },
      { detectHost: arm264 }
    );

    expect(result).toEqual({ enabled: true, managed: true });
    expect(cp).toHaveBeenCalledWith(
      "/data/crossarch/wine/aarch64-windows/libcrossarchitecture.dll",
      "/wines/wine12/lib/wine/aarch64-windows/libcrossarchitecture.dll"
    );
    expect(cp).toHaveBeenCalledWith(
      "/data/crossarch/wine/aarch64-windows/libcrossarchitecture.dll",
      "/prefixes/gi/drive_c/windows/system32/libcrossarchitecture.dll"
    );
    expect(exec).toHaveBeenCalledWith([
      "/bin/ln",
      "-sfn",
      "/data/crossarch/wine/aarch64-unix/libcrossarchitecture.so",
      "/wines/wine12/lib/wine/aarch64-unix/libcrossarchitecture.so",
    ]);
    expect(
      vi.mocked(exec).mock.calls.some(([args]) => args[0] === "/usr/bin/curl")
    ).toBe(false);
  });

  it("downloads, verifies, and extracts the toolkit when missing", async () => {
    vi.mocked(getKeyOrDefault).mockResolvedValue("");
    vi.mocked(exec).mockImplementation(async args => {
      if (args[0] === "/usr/bin/shasum")
        return { stdOut: CROSSARCH_SHA } as never;
      return { stdOut: "" } as never;
    });

    const result = await prepareCrossarchForWine(
      {
        wineRoot: "/wines/wine12",
        prefix: "/prefixes/gi",
        wineAttributes: wine12Attributes,
        useCrossarch: true,
      },
      { detectHost: arm264 }
    );

    expect(result).toEqual({ enabled: true, managed: true });
    expect(exec).toHaveBeenCalledWith(
      expect.arrayContaining([
        "/usr/bin/curl",
        "https://github.com/yaagl/anime-game-wine/releases/download/wine-12-0-rc3-alpha1/crossarchitecture-4-0-beta-4.tar.xz",
      ])
    );
    expect(exec).toHaveBeenCalledWith(
      expect.arrayContaining(["/usr/bin/tar", "-xf", "--strip-components=1"])
    );
    expect(forceMove).toHaveBeenCalledWith(
      "/data/crossarch-staging/extracted",
      "/data/crossarch"
    );
    expect(setKey).toHaveBeenCalledWith(
      "installed_crossarch",
      CROSSARCH_VERSION
    );
    expect(CROSSARCH_TOOLKIT_VERSION).toBe("4.0 beta 4");
    expect(rmrf_dangerously).toHaveBeenLastCalledWith(
      "/data/crossarch-staging"
    );
  });

  it("rejects a checksum mismatch, keeps the old toolkit and cleans staging", async () => {
    vi.mocked(getKeyOrDefault).mockResolvedValue("");
    vi.mocked(exec).mockImplementation(async args => {
      if (args[0] === "/usr/bin/shasum") return { stdOut: "deadbeef" } as never;
      return { stdOut: "" } as never;
    });

    await expect(
      prepareCrossarchForWine(
        {
          wineRoot: "/wines/wine12",
          prefix: "/prefixes/gi",
          wineAttributes: wine12Attributes,
          useCrossarch: true,
        },
        { detectHost: arm264 }
      )
    ).rejects.toThrow("checksum mismatch");

    expect(forceMove).not.toHaveBeenCalledWith(
      "/data/crossarch-staging/extracted",
      "/data/crossarch"
    );
    expect(setKey).not.toHaveBeenCalled();
    expect(cp).not.toHaveBeenCalled();
    expect(rmrf_dangerously).toHaveBeenLastCalledWith(
      "/data/crossarch-staging"
    );
  });
});
