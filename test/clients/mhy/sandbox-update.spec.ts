import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildWpfPackagesUrl,
  isSandboxClientId,
  parseSandboxManifest,
  parseWpfPackagesResponse,
  parseWpfVersionFromConfig,
  SANDBOX_EXE_RELATIVE_PATH,
  SANDBOX_STAGE_FOLDER_NAME,
  sandboxRegionForClientId,
  updateWpfVersionInConfig,
  type OfficialSandboxPackage,
} from "@src/clients/mhy/sandbox/sandbox-package";
import {
  formatSandboxVerifyResult,
  installStagedSandbox,
  parseSandboxAutoUpdateSetting,
  programUpdateSandbox,
  SANDBOX_AUTO_UPDATE_STORAGE_KEY,
  shouldAutoUpdateSandbox,
  verifySandboxManifest,
  type SandboxFs,
} from "@src/clients/mhy/sandbox/program-update-sandbox";
import type { TaskProgram } from "@tasks/task-program";

const PKG: OfficialSandboxPackage = {
  version: "7.3.0.49816948",
  url: "https://cdn.example.com/BeyondAssets.zip",
  md5: "d43e2a1fce0a775ed3b9a14ab7a4501d",
  size: 548375209,
};

const GAME_DIR = "/tmp/game-root";
const STAGE_DIR = `${GAME_DIR}/${SANDBOX_STAGE_FOLDER_NAME}`;

async function runTask<T>(program: TaskProgram<T>): Promise<T> {
  const iterator = program[Symbol.asyncIterator]
    ? program[Symbol.asyncIterator]()
    : program;
  let next = await iterator.next();
  while (!next.done) {
    next = await iterator.next();
  }
  return next.value;
}

function createMemoryFs(seed: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(seed));
  const dirs = new Set<string>();
  const moveCalls: { from: string; to: string }[] = [];
  let failMoveWhen: ((from: string, to: string) => boolean) | undefined;

  function addParentDirs(path: string) {
    const parts = path.split("/");
    for (let i = 2; i < parts.length; i++) {
      dirs.add(parts.slice(0, i).join("/"));
    }
  }

  const fs: SandboxFs & {
    files: Map<string, string>;
    dirs: Set<string>;
    moveCalls: { from: string; to: string }[];
    failOnMove(predicate?: (from: string, to: string) => boolean): void;
  } = {
    files,
    dirs,
    moveCalls,
    failOnMove(predicate) {
      failMoveWhen = predicate;
    },
    async exists(path) {
      if (files.has(path) || dirs.has(path)) return true;
      for (const key of files.keys()) {
        if (key.startsWith(`${path}/`)) return true;
      }
      return false;
    },
    async mkdirp(path) {
      dirs.add(path);
      addParentDirs(path);
    },
    async remove(path) {
      for (const key of Array.from(files.keys())) {
        if (key === path || key.startsWith(`${path}/`)) files.delete(key);
      }
      for (const key of Array.from(dirs)) {
        if (key === path || key.startsWith(`${path}/`)) dirs.delete(key);
      }
    },
    async move(from, to) {
      moveCalls.push({ from, to });
      if (failMoveWhen?.(from, to)) {
        throw new Error(`Simulated move failure: ${to}`);
      }
      if (dirs.has(to)) {
        throw new Error(`Target directory exists: ${to}`);
      }
      const movedFiles: [string, string][] = [];
      for (const [key, value] of files.entries()) {
        if (key === from) {
          movedFiles.push([to, value]);
          files.delete(key);
        } else if (key.startsWith(`${from}/`)) {
          movedFiles.push([`${to}/${key.slice(from.length + 1)}`, value]);
          files.delete(key);
        }
      }
      for (const [key, value] of movedFiles) {
        addParentDirs(key);
        files.set(key, value);
      }
      const movedDirs: string[] = [];
      for (const key of Array.from(dirs)) {
        if (key === from || key.startsWith(`${from}/`)) {
          movedDirs.push(key === from ? to : `${to}${key.slice(from.length)}`);
          dirs.delete(key);
        }
      }
      for (const dir of movedDirs) dirs.add(dir);
      dirs.add(to);
    },
    async fileSize(path) {
      const value = files.get(path);
      if (value === undefined) throw new Error(`File missing: ${path}`);
      return Buffer.byteLength(value, "utf8");
    },
    async readText(path) {
      const value = files.get(path);
      if (value === undefined) throw new Error(`File missing: ${path}`);
      return value;
    },
    async writeText(path, content) {
      addParentDirs(path);
      files.set(path, content);
    },
  };
  return fs;
}

function createFakeAria2(fs: SandboxFs) {
  const calls: { uri: string; absDst: string }[] = [];
  return {
    calls,
    aria2: {
      async *doStreamingDownload(options: { uri: string; absDst: string }) {
        calls.push({ uri: options.uri, absDst: options.absDst });
        yield {
          completedLength: BigInt(10),
          totalLength: BigInt(100),
          downloadSpeed: BigInt(5),
        };
        await fs.writeText(options.absDst, "fake-zip-content");
        yield {
          completedLength: BigInt(100),
          totalLength: BigInt(100),
          downloadSpeed: BigInt(5),
        };
      },
    },
  };
}

function md5Hex(text: string): string {
  return createHash("md5").update(text, "utf8").digest("hex");
}

function manifestLine(remoteName: string, content: string): string {
  return JSON.stringify({
    remoteName,
    md5: md5Hex(content),
    fileSize: Buffer.byteLength(content, "utf8"),
  });
}

async function defaultComputeMd5(fs: SandboxFs, path: string): Promise<string> {
  if (path.endsWith("sandbox.zip")) return PKG.md5;
  return md5Hex(await fs.readText(path));
}

async function defaultExtractZip(
  fs: SandboxFs,
  _archive: string,
  destination: string
): Promise<void> {
  const exeContent = "new-editor";
  const extraRel = "BeyondAssets/updated-only.dll";
  const extraContent = "updated-only";
  const manifestText =
    [
      manifestLine(SANDBOX_EXE_RELATIVE_PATH, exeContent),
      manifestLine(extraRel, extraContent),
    ].join("\r\n") + "\r\n";
  await fs.writeText(`${destination}/${SANDBOX_EXE_RELATIVE_PATH}`, exeContent);
  await fs.writeText(`${destination}/${extraRel}`, extraContent);
  await fs.writeText(`${destination}/beyond_pkg_version`, manifestText);
}

function createBaseDeps(fs: SandboxFs) {
  const fakeAria2 = createFakeAria2(fs);
  return {
    fakeAria2,
    deps: {
      fs,
      fetchPackage: vi.fn(async () => PKG),
      computeMd5: vi.fn((path: string) => defaultComputeMd5(fs, path)),
      isProcessRunning: vi.fn(
        async (_pattern: string): Promise<boolean> => false
      ),
      extractZip: vi.fn((archive: string, destination: string) =>
        defaultExtractZip(fs, archive, destination)
      ),
    },
  };
}

describe("sandbox package metadata and version config", () => {
  it("detects sandbox client IDs and regions", () => {
    expect(isSandboxClientId("hk4ecn")).toBe(true);
    expect(isSandboxClientId("hk4eos")).toBe(true);
    expect(isSandboxClientId("hkrpgcn")).toBe(false);
    expect(isSandboxClientId(undefined)).toBe(false);
    expect(sandboxRegionForClientId("hk4ecn")).toBe("CN");
    expect(sandboxRegionForClientId("hk4eos")).toBe("OS");
    expect(sandboxRegionForClientId("hk4e")).toBeUndefined();
  });

  it("builds regional WPF package URLs", () => {
    expect(buildWpfPackagesUrl("CN")).toContain("language=zh-cn");
    expect(buildWpfPackagesUrl("CN")).toContain("launcher_id=jGHBHlcOq1");
    expect(buildWpfPackagesUrl("OS")).toContain("language=en-us");
    expect(buildWpfPackagesUrl("OS")).toContain("launcher_id=VYTpXlbWo8");
  });

  it("parses the matching regional package and validates fields", () => {
    const payload = {
      retcode: 0,
      message: "OK",
      data: {
        wpf_packages: [
          {
            game: { biz: "hk4e_cn", id: "1Z8W5NHUQb" },
            wpf_package: {
              version: PKG.version,
              url: PKG.url,
              md5: PKG.md5.toUpperCase(),
              size: String(PKG.size),
            },
          },
          {
            game: { biz: "hk4e_global", id: "other" },
            wpf_package: null,
          },
        ],
      },
    };
    expect(parseWpfPackagesResponse(payload, "CN")).toEqual(PKG);
    expect(() => parseWpfPackagesResponse(payload, "OS")).toThrow();
    expect(() =>
      parseWpfPackagesResponse({ retcode: -1, message: "bad" }, "CN")
    ).toThrow(/retcode -1/);
    expect(() =>
      parseWpfPackagesResponse(
        {
          retcode: 0,
          data: {
            wpf_packages: [
              {
                game: { biz: "hk4e_cn" },
                wpf_package: { ...PKG, md5: "not-a-md5" },
              },
            ],
          },
        },
        "CN"
      )
    ).toThrow(/MD5/);
  });

  it("reads and writes wpf_version while preserving CRLF and other keys", () => {
    const crlf = "cps=mhy\r\nwpf_version=7.2.0.111\r\nother=keep\r\n";
    expect(parseWpfVersionFromConfig(crlf)).toBe("7.2.0.111");
    const updated = updateWpfVersionInConfig(crlf, PKG.version);
    expect(updated).toBe(
      `cps=mhy\r\nwpf_version=${PKG.version}\r\nother=keep\r\n`
    );
    expect(updated.includes("\n") && !updated.includes("\r\n")).toBe(false);

    const appended = updateWpfVersionInConfig("a=1\nb=2\n", PKG.version);
    expect(appended).toBe(`a=1\nb=2\nwpf_version=${PKG.version}\n`);

    const deduped = updateWpfVersionInConfig(
      `wpf_version=7.0.0.1\nwpf_version=7.0.0.2\n`,
      PKG.version
    );
    expect(deduped).toBe(`wpf_version=${PKG.version}\n`);
    expect(parseWpfVersionFromConfig("# wpf_version=1.0.0\n")).toBeUndefined();
    expect(updateWpfVersionInConfig(undefined, PKG.version)).toBe(
      `wpf_version=${PKG.version}\n`
    );
    expect(() => updateWpfVersionInConfig("", "bad\nversion")).toThrow();
  });
});

describe("installStagedSandbox transactional replacement", () => {
  it("replaces BeyondAssets atomically without nesting directories", async () => {
    const fs = createMemoryFs({
      [`${GAME_DIR}/BeyondAssets/old.dll`]: "old",
      [`${GAME_DIR}/beyond_pkg_version`]: "manifest-v1",
      [`${GAME_DIR}/config.ini`]: "game_version=7.2.0\r\n",
      [`${STAGE_DIR}/extract/BeyondAssets/new.dll`]: "new",
      [`${STAGE_DIR}/extract/${SANDBOX_EXE_RELATIVE_PATH}`]: "new-exe",
      [`${STAGE_DIR}/extract/beyond_pkg_version`]: "manifest-v2",
    });
    await installStagedSandbox({
      stageDir: STAGE_DIR,
      gameDir: GAME_DIR,
      version: PKG.version,
      fs,
    });
    expect(fs.files.get(`${GAME_DIR}/BeyondAssets/new.dll`)).toBe("new");
    expect(fs.files.get(`${GAME_DIR}/BeyondAssets/old.dll`)).toBeUndefined();
    expect(
      fs.files.get(`${GAME_DIR}/BeyondAssets/BeyondAssets/new.dll`)
    ).toBeUndefined();
    expect(fs.files.get(`${GAME_DIR}/beyond_pkg_version`)).toBe("manifest-v2");
    expect(fs.files.get(`${GAME_DIR}/config.ini`)).toBe(
      `game_version=7.2.0\r\nwpf_version=${PKG.version}\r\n`
    );
  });

  it("rolls back files and config when a mid-swap move fails", async () => {
    const fs = createMemoryFs({
      [`${GAME_DIR}/BeyondAssets/old.dll`]: "old",
      [`${GAME_DIR}/beyond_pkg_version`]: "manifest-v1",
      [`${GAME_DIR}/config.ini`]: "game_version=7.2.0\n",
      [`${STAGE_DIR}/extract/BeyondAssets/new.dll`]: "new",
      [`${STAGE_DIR}/extract/${SANDBOX_EXE_RELATIVE_PATH}`]: "new-exe",
      [`${STAGE_DIR}/extract/beyond_pkg_version`]: "manifest-v2",
    });
    // Fail when moving the new beyond_pkg_version into place, AFTER the new
    // BeyondAssets directory has already been moved into the game directory.
    fs.failOnMove(
      (from, to) =>
        from.endsWith(`extract/beyond_pkg_version`) &&
        to === `${GAME_DIR}/beyond_pkg_version`
    );

    await expect(
      installStagedSandbox({
        stageDir: STAGE_DIR,
        gameDir: GAME_DIR,
        version: PKG.version,
        fs,
      })
    ).rejects.toThrow(/Simulated move failure/);

    expect(fs.files.get(`${GAME_DIR}/BeyondAssets/old.dll`)).toBe("old");
    expect(fs.files.get(`${GAME_DIR}/BeyondAssets/new.dll`)).toBeUndefined();
    expect(fs.files.get(`${GAME_DIR}/beyond_pkg_version`)).toBe("manifest-v1");
    expect(fs.files.get(`${GAME_DIR}/config.ini`)).toBe("game_version=7.2.0\n");
  });
});

describe("programUpdateSandbox task", () => {
  it("skips downloading when the local sandbox matches the official version", async () => {
    const fs = createMemoryFs({
      [`${GAME_DIR}/${SANDBOX_EXE_RELATIVE_PATH}`]: "exe",
      [`${GAME_DIR}/beyond_pkg_version`]: "manifest",
      [`${GAME_DIR}/config.ini`]: `wpf_version=${PKG.version}\n`,
    });
    const { fakeAria2, deps } = createBaseDeps(fs);
    const result = await runTask(
      programUpdateSandbox({
        aria2: fakeAria2.aria2 as never,
        gameDir: GAME_DIR,
        region: "CN",
        deps,
      })
    );
    expect(result).toEqual({ updated: false, version: PKG.version });
    expect(fakeAria2.calls).toHaveLength(0);
  });

  it("downloads, verifies, installs, updates config and cleans staging", async () => {
    const fs = createMemoryFs({
      [`${GAME_DIR}/config.ini`]: "game_version=7.3.0\n",
    });
    const { fakeAria2, deps } = createBaseDeps(fs);
    const result = await runTask(
      programUpdateSandbox({
        aria2: fakeAria2.aria2 as never,
        gameDir: GAME_DIR,
        region: "CN",
        gameExecutable: "GameMain.exe",
        deps,
      })
    );
    expect(result).toEqual({ updated: true, version: PKG.version });
    expect(fakeAria2.calls).toHaveLength(1);
    expect(fakeAria2.calls[0]?.uri).toBe(PKG.url);
    expect(fs.files.get(`${GAME_DIR}/${SANDBOX_EXE_RELATIVE_PATH}`)).toBe(
      "new-editor"
    );
    expect(fs.files.get(`${GAME_DIR}/beyond_pkg_version`)).toContain(
      "BeyondAssets/updated-only.dll"
    );
    expect(fs.files.get(`${GAME_DIR}/config.ini`)).toBe(
      `game_version=7.3.0\nwpf_version=${PKG.version}\n`
    );
    // Post-replacement verification hashes installed files in gameDir.
    expect(deps.computeMd5).toHaveBeenCalledWith(
      `${GAME_DIR}/BeyondAssets/updated-only.dll`
    );
    expect(deps.computeMd5).toHaveBeenCalledWith(
      `${GAME_DIR}/${SANDBOX_EXE_RELATIVE_PATH}`
    );
    expect(await fs.exists(STAGE_DIR)).toBe(false);
  });

  it("rolls back files and config when post-install manifest verification fails", async () => {
    const fs = createMemoryFs({
      [`${GAME_DIR}/BeyondAssets/old.dll`]: "old",
      [`${GAME_DIR}/${SANDBOX_EXE_RELATIVE_PATH}`]: "old-exe",
      [`${GAME_DIR}/beyond_pkg_version`]: "manifest-v1",
      [`${GAME_DIR}/config.ini`]: "wpf_version=7.2.0.1\n",
    });
    const { fakeAria2, deps } = createBaseDeps(fs);
    deps.computeMd5.mockImplementation(async (path: string) => {
      if (path === `${GAME_DIR}/BeyondAssets/updated-only.dll`) {
        return "ffffffffffffffffffffffffffffffff";
      }
      return defaultComputeMd5(fs, path);
    });

    await expect(
      runTask(
        programUpdateSandbox({
          aria2: fakeAria2.aria2 as never,
          gameDir: GAME_DIR,
          region: "CN",
          deps,
        })
      )
    ).rejects.toThrow(/回滚/);

    expect(fs.files.get(`${GAME_DIR}/BeyondAssets/old.dll`)).toBe("old");
    expect(
      fs.files.get(`${GAME_DIR}/BeyondAssets/updated-only.dll`)
    ).toBeUndefined();
    expect(fs.files.get(`${GAME_DIR}/beyond_pkg_version`)).toBe("manifest-v1");
    expect(fs.files.get(`${GAME_DIR}/config.ini`)).toBe(
      "wpf_version=7.2.0.1\n"
    );
    expect(await fs.exists(STAGE_DIR)).toBe(false);
  });

  it("rolls back when a manifest-listed file is missing after install", async () => {
    const fs = createMemoryFs({
      [`${GAME_DIR}/BeyondAssets/old.dll`]: "old",
      [`${GAME_DIR}/config.ini`]: "keep=1\n",
    });
    const { fakeAria2, deps } = createBaseDeps(fs);
    deps.extractZip.mockImplementation(async (archive, destination) => {
      await defaultExtractZip(fs, archive, destination);
      const missingLine = manifestLine(
        "BeyondAssets/not-extracted.dll",
        "missing-content"
      );
      const existing = await fs.readText(`${destination}/beyond_pkg_version`);
      await fs.writeText(
        `${destination}/beyond_pkg_version`,
        `${existing}${missingLine}\n`
      );
    });

    await expect(
      runTask(
        programUpdateSandbox({
          aria2: fakeAria2.aria2 as never,
          gameDir: GAME_DIR,
          region: "CN",
          deps,
        })
      )
    ).rejects.toThrow(/回滚/);

    expect(fs.files.get(`${GAME_DIR}/BeyondAssets/old.dll`)).toBe("old");
    expect(fs.files.get(`${GAME_DIR}/config.ini`)).toBe("keep=1\n");
    expect(await fs.exists(STAGE_DIR)).toBe(false);
  });

  it("aborts without touching existing files when MD5 verification fails", async () => {
    const fs = createMemoryFs({
      [`${GAME_DIR}/BeyondAssets/old.dll`]: "old",
      [`${GAME_DIR}/${SANDBOX_EXE_RELATIVE_PATH}`]: "old-exe",
      [`${GAME_DIR}/beyond_pkg_version`]: "old-manifest",
      [`${GAME_DIR}/config.ini`]: "wpf_version=7.2.0.1\n",
    });
    const { fakeAria2, deps } = createBaseDeps(fs);
    deps.computeMd5.mockResolvedValue("00000000000000000000000000000000");

    await expect(
      runTask(
        programUpdateSandbox({
          aria2: fakeAria2.aria2 as never,
          gameDir: GAME_DIR,
          region: "CN",
          deps,
        })
      )
    ).rejects.toThrow(/MD5/);

    expect(fs.files.get(`${GAME_DIR}/BeyondAssets/old.dll`)).toBe("old");
    expect(fs.files.get(`${GAME_DIR}/config.ini`)).toBe(
      "wpf_version=7.2.0.1\n"
    );
    expect(await fs.exists(STAGE_DIR)).toBe(false);
  });

  it("refuses to download while the sandbox editor is running", async () => {
    const fs = createMemoryFs({ [`${GAME_DIR}/config.ini`]: "" });
    const { fakeAria2, deps } = createBaseDeps(fs);
    deps.isProcessRunning.mockImplementation(async pattern =>
      pattern.includes("eyondEditor")
    );

    await expect(
      runTask(
        programUpdateSandbox({
          aria2: fakeAria2.aria2 as never,
          gameDir: GAME_DIR,
          region: "CN",
          deps,
        })
      )
    ).rejects.toThrow(/关闭|Close/);
    expect(fakeAria2.calls).toHaveLength(0);
  });

  it("rejects an archive missing the editor before replacing anything", async () => {
    const fs = createMemoryFs({
      [`${GAME_DIR}/BeyondAssets/old.dll`]: "old",
      [`${GAME_DIR}/config.ini`]: "keep=1\n",
    });
    const { fakeAria2, deps } = createBaseDeps(fs);
    deps.extractZip.mockImplementation(async (_archive, destination) => {
      await fs.writeText(`${destination}/beyond_pkg_version`, "manifest");
    });

    await expect(
      runTask(
        programUpdateSandbox({
          aria2: fakeAria2.aria2 as never,
          gameDir: GAME_DIR,
          region: "OS",
          zh: false,
          deps,
        })
      )
    ).rejects.toThrow(/incomplete/);
    expect(fs.files.get(`${GAME_DIR}/BeyondAssets/old.dll`)).toBe("old");
    expect(fs.files.get(`${GAME_DIR}/config.ini`)).toBe("keep=1\n");
    expect(await fs.exists(STAGE_DIR)).toBe(false);
  });
});

describe("shouldAutoUpdateSandbox", () => {
  it("never auto-installs when the sandbox is not installed locally", () => {
    expect(shouldAutoUpdateSandbox({ installed: false }, PKG)).toBe(false);
    expect(
      shouldAutoUpdateSandbox({ installed: false, version: "7.0.0.1" }, PKG)
    ).toBe(false);
  });

  it("returns false when the local sandbox matches the official version", () => {
    expect(
      shouldAutoUpdateSandbox({ installed: true, version: PKG.version }, PKG)
    ).toBe(false);
  });

  it("returns true when the local version differs or is missing", () => {
    expect(
      shouldAutoUpdateSandbox({ installed: true, version: "7.2.0.1" }, PKG)
    ).toBe(true);
    expect(shouldAutoUpdateSandbox({ installed: true }, PKG)).toBe(true);
  });
});

describe("parseSandboxManifest and verifySandboxManifest", () => {
  it("parses JSON Lines entries with CRLF and backslash separators", () => {
    const text =
      manifestLine("BeyondAssets\\a.dll", "hello") +
      "\r\n\r\n" +
      manifestLine("BeyondAssets/b.dll", "world");
    const entries = parseSandboxManifest(text);
    expect(entries).toHaveLength(2);
    expect(entries[0]?.path).toBe("BeyondAssets/a.dll");
    expect(entries[0]?.fileSize).toBe(5);
  });

  it("rejects traversal, non-BeyondAssets paths, duplicates and bad hashes", () => {
    const valid = manifestLine("BeyondAssets/ok.dll", "ok");
    expect(() => parseSandboxManifest("")).toThrow();
    expect(() =>
      parseSandboxManifest(manifestLine("BeyondAssets/../evil", "x"))
    ).toThrow();
    expect(() =>
      parseSandboxManifest(manifestLine("OtherFolder/a.dll", "x"))
    ).toThrow();
    expect(() =>
      parseSandboxManifest(
        `${valid}\n${manifestLine("beyondassets/OK.DLL", "ok")}\n`
      )
    ).toThrow(/Duplicate/);
    expect(() =>
      parseSandboxManifest(
        JSON.stringify({
          remoteName: "BeyondAssets/a.dll",
          md5: "xyz",
          fileSize: 1,
        })
      )
    ).toThrow();
    expect(() =>
      parseSandboxManifest(
        JSON.stringify({
          remoteName: "BeyondAssets/a.dll",
          md5: md5Hex("a"),
          fileSize: -5,
        })
      )
    ).toThrow();
  });

  it("verifySandboxManifest reports size mismatches without hashing them", async () => {
    const fs = createMemoryFs({
      [`${GAME_DIR}/beyond_pkg_version`]: manifestLine(
        "BeyondAssets/a.bin",
        "expected-123"
      ),
      [`${GAME_DIR}/BeyondAssets/a.bin`]: "bad",
    });
    const computeMd5 = vi.fn(async () => md5Hex("expected-123"));
    const program = verifySandboxManifest({
      gameDir: GAME_DIR,
      fs,
      computeMd5,
    });
    let next = await program.next();
    while (!next.done) next = await program.next();
    expect(next.value.ok).toBe(false);
    expect(next.value.badPaths).toContain("BeyondAssets/a.bin");
    expect(computeMd5).not.toHaveBeenCalled();
  });

  it("failFast: false scans every file and reports all missing/corrupted files", async () => {
    const total = 20;
    const seed: Record<string, string> = {};
    for (let i = 0; i < total; i++) {
      const content = `content-${String(i).padStart(3, "0")}`;
      seed[`${GAME_DIR}/beyond_pkg_version`] =
        (seed[`${GAME_DIR}/beyond_pkg_version`]
          ? `${seed[`${GAME_DIR}/beyond_pkg_version`]}\r\n`
          : "") + manifestLine(`BeyondAssets/f${i}.bin`, content);
      seed[`${GAME_DIR}/BeyondAssets/f${i}.bin`] = content;
    }
    // Corrupt f0 (same size, wrong MD5) and delete f19 from local disk.
    seed[`${GAME_DIR}/BeyondAssets/f0.bin`] = "corrupted-0";
    delete seed[`${GAME_DIR}/BeyondAssets/f19.bin`];

    const fullFs = createMemoryFs(seed);
    const full = await runTask(
      verifySandboxManifest({
        gameDir: GAME_DIR,
        fs: fullFs,
        computeMd5: path => defaultComputeMd5(fullFs, path),
        failFast: false,
      })
    );
    expect(full.ok).toBe(false);
    expect(full.totalFiles).toBe(total);
    expect(full.checkedFiles).toBe(total);
    expect(full.badPaths).toHaveLength(2);
    expect(full.badPaths.sort()).toEqual([
      "BeyondAssets/f0.bin",
      "BeyondAssets/f19.bin",
    ]);

    // Default fail-fast stops after the first broken batch (concurrency < total).
    const failFastFs = createMemoryFs(seed);
    const fast = await runTask(
      verifySandboxManifest({ gameDir: GAME_DIR, fs: failFastFs })
    );
    expect(fast.ok).toBe(false);
    expect(fast.checkedFiles).toBeLessThan(total);
  });
});

describe("sandbox manager helpers", () => {
  it("parses auto-update toggle with opt-out semantics and stable storage key", () => {
    expect(SANDBOX_AUTO_UPDATE_STORAGE_KEY).toBe("sandbox_auto_update");
    expect(parseSandboxAutoUpdateSetting(undefined)).toBe(true);
    expect(parseSandboxAutoUpdateSetting("")).toBe(true);
    expect(parseSandboxAutoUpdateSetting("true")).toBe(true);
    expect(parseSandboxAutoUpdateSetting("false")).toBe(false);
  });

  it("formats verify result summaries in zh and en", () => {
    const okSummary = {
      ok: true,
      totalFiles: 5281,
      checkedFiles: 5281,
      badPaths: [],
    };
    expect(formatSandboxVerifyResult(okSummary, true)).toContain("5281");
    expect(formatSandboxVerifyResult(okSummary, false)).toBe(
      "All 5281 sandbox files passed verification"
    );

    const badSummary = {
      ok: false,
      totalFiles: 5281,
      checkedFiles: 5281,
      badPaths: [
        "BeyondAssets/a.dll",
        "BeyondAssets/b.dll",
        "BeyondAssets/c.dll",
      ],
    };
    expect(formatSandboxVerifyResult(badSummary, true)).toBe(
      "发现 3 个文件缺失或损坏（共 5281 个）"
    );
    expect(formatSandboxVerifyResult(badSummary, false)).toBe(
      "3 of 5281 sandbox files are missing or corrupted"
    );
  });

  it("force: true repairs same-version installs by re-downloading and replacing files", async () => {
    const fs = createMemoryFs({
      [`${GAME_DIR}/${SANDBOX_EXE_RELATIVE_PATH}`]: "corrupted-editor",
      [`${GAME_DIR}/beyond_pkg_version`]: "manifest",
      [`${GAME_DIR}/config.ini`]: `wpf_version=${PKG.version}\n`,
    });
    const { fakeAria2, deps } = createBaseDeps(fs);
    const result = await runTask(
      programUpdateSandbox({
        aria2: fakeAria2.aria2 as never,
        gameDir: GAME_DIR,
        region: "CN",
        force: true,
        deps,
      })
    );
    expect(result).toEqual({ updated: true, version: PKG.version });
    expect(fakeAria2.calls).toHaveLength(1);
    expect(fs.files.get(`${GAME_DIR}/${SANDBOX_EXE_RELATIVE_PATH}`)).toBe(
      "new-editor"
    );
    expect(await fs.exists(STAGE_DIR)).toBe(false);
  });
});
