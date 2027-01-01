import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("libaria2-ts", () => ({ WebSocket: { Client: vi.fn() } }));
vi.mock("@runtime/async", () => ({
  wait: vi.fn(async () => undefined),
  timeout: vi.fn(() => new Promise(() => undefined)),
}));
vi.mock("@runtime/binary", () => ({ sha256_16: vi.fn(async () => "gid") }));
vi.mock("@runtime/storage", () => ({ getKeyOrDefault: vi.fn() }));
vi.mock("@platform/neutralino", () => ({
  fileOrDirExists: vi.fn(),
  removeFileIfExists: vi.fn(async () => undefined),
}));
vi.mock("@logging/logger", () => ({ log: vi.fn() }));
vi.mock("@download/stream-scheduler", () => ({
  registerStream: vi.fn(),
  unregisterStream: vi.fn(),
  updateStream: vi.fn(),
  pauseStream: vi.fn(),
  resumeStream: vi.fn(),
  cancelStream: vi.fn(),
}));
vi.mock("@download/task-registry", () => ({
  resolveDownloadTaskId: vi.fn(() => "task"),
  updateDownloadTaskOverall: vi.fn(),
}));
vi.mock("@src/integrations/github", () => ({
  applyGithubPrefix: vi.fn((url: string) => url),
  githubDirectFallbackUrl: vi.fn(() => undefined),
}));

import { WebSocket as RPC } from "libaria2-ts";
import { sha256_16 } from "@runtime/binary";
import { getKeyOrDefault } from "@runtime/storage";
import { fileOrDirExists, removeFileIfExists } from "@platform/neutralino";
import {
  applyGithubPrefix,
  githubDirectFallbackUrl,
} from "@src/integrations/github";
import {
  registerStream,
  unregisterStream,
  updateStream,
} from "@download/stream-scheduler";
import { updateDownloadTaskOverall } from "@download/task-registry";
import { DownloadCancelledError, DownloadFailedError } from "@download/control";
import { Aria2OverallProgress, createAria2, createAria2Retry } from "@aria2";
import type { DownloadStream } from "@download/types";

const rpc = {
  getVersion: vi.fn(),
  shutdown: vi.fn(),
  tellStatus: vi.fn(),
  changeOption: vi.fn(),
  unpause: vi.fn(),
  removeDownloadResult: vi.fn(),
  addUri: vi.fn(),
  forcePause: vi.fn(),
  forceRemove: vi.fn(),
};
const request = {
  uri: "https://example.invalid/file",
  absDst: "/game/file.zip",
  downloadKey: "aria2-test",
};
const status = (state = "active", done = 25n, total = 100n) => ({
  status: state,
  completedLength: done,
  totalLength: total,
  downloadSpeed: 10n,
});
async function collect(iterator: AsyncGenerator<unknown>) {
  const values: unknown[] = [];
  for await (const value of iterator) values.push(value);
  return values;
}
function stream() {
  return vi.mocked(registerStream).mock.lastCall![0] as DownloadStream;
}
async function client() {
  return createAria2({ host: "localhost", port: 40000, secret: "test-secret" });
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const mock of Object.values(rpc)) mock.mockReset();
  rpc.getVersion.mockResolvedValue({ version: "1.0" });
  rpc.tellStatus.mockRejectedValue({ code: 1 });
  vi.mocked(RPC.Client).mockImplementation(() => rpc as never);
  vi.mocked(getKeyOrDefault).mockImplementation(
    async (_key, fallback) => fallback
  );
  vi.mocked(fileOrDirExists).mockResolvedValue(true);
  vi.mocked(applyGithubPrefix).mockImplementation((url: string) => url);
  vi.mocked(githubDirectFallbackUrl).mockReturnValue(undefined);
});

describe("aria2 download lifecycle", () => {
  it("uses authenticated RPC and delegates shutdown", async () => {
    const aria2 = await client();
    expect(RPC.Client).toHaveBeenCalledWith({
      host: "localhost",
      port: 40000,
      auth: { secret: "test-secret" },
    });
    await aria2.shutdown();
    expect(rpc.shutdown).toHaveBeenCalledOnce();
  });

  it("starts a missing download, reports progress and cleans up after completion", async () => {
    rpc.tellStatus
      .mockRejectedValueOnce({ code: 1 })
      .mockResolvedValueOnce(status())
      .mockResolvedValueOnce(status("complete"));
    const values = await collect((await client()).doStreamingDownload(request));
    expect(values).toEqual([status()]);
    expect(rpc.addUri).toHaveBeenCalledWith(
      request.uri,
      expect.objectContaining({
        gid: "gid",
        out: request.absDst,
        "allow-overwrite": true,
      })
    );
    expect(updateStream).toHaveBeenCalledWith(
      "aria2:gid",
      expect.objectContaining({ progress: 25, speed: 10, total: 100 })
    );
    expect(unregisterStream).toHaveBeenCalledWith("aria2:gid");
  });

  it("includes the checksum in the task identity and in new downloads", async () => {
    const aria2 = await client();
    for (const digest of ["a", "b"]) {
      const checksum = `sha-256=${digest.repeat(64)}`;
      rpc.tellStatus
        .mockRejectedValueOnce({ code: 1 })
        .mockResolvedValueOnce(status("complete"));
      await collect(aria2.doStreamingDownload({ ...request, checksum }));
      expect(sha256_16).toHaveBeenLastCalledWith(
        `${request.uri}:${request.absDst}:${checksum}`
      );
      expect(rpc.addUri).toHaveBeenLastCalledWith(
        request.uri,
        expect.objectContaining({ checksum })
      );
    }
  });

  it.each(["active", "waiting", "paused"])(
    "reuses a %s task",
    async initial => {
      rpc.tellStatus
        .mockResolvedValueOnce(status(initial))
        .mockResolvedValueOnce(status("complete"));
      await collect((await client()).doStreamingDownload(request));
      expect(rpc.changeOption).toHaveBeenCalledWith("gid", {});
      expect(rpc.addUri).not.toHaveBeenCalled();
      expect(rpc.unpause).toHaveBeenCalledTimes(initial === "paused" ? 1 : 0);
    }
  );

  it("skips a complete task only when its destination exists", async () => {
    rpc.tellStatus.mockResolvedValueOnce(status("complete"));
    await expect(
      collect((await client()).doStreamingDownload(request))
    ).resolves.toEqual([]);
    expect(registerStream).not.toHaveBeenCalled();
    vi.mocked(fileOrDirExists).mockResolvedValueOnce(false);
    rpc.tellStatus
      .mockResolvedValueOnce(status("complete"))
      .mockResolvedValueOnce(status("complete"));
    await collect((await client()).doStreamingDownload(request));
    expect(rpc.removeDownloadResult).toHaveBeenCalledWith("gid");
    expect(rpc.addUri).toHaveBeenCalledOnce();
  });

  it.each(["removed", "error"])(
    "restarts an old %s task even if cleanup fails",
    async initial => {
      rpc.tellStatus
        .mockResolvedValueOnce(status(initial))
        .mockResolvedValueOnce(status("complete"));
      rpc.removeDownloadResult.mockRejectedValue(new Error("already removed"));
      await collect((await client()).doStreamingDownload(request));
      expect(rpc.addUri).toHaveBeenCalledOnce();
    }
  );

  it("retries an accelerated download over direct URL once after failure", async () => {
    const directUri =
      "https://github.com/example/repo/releases/download/v1/pkg.tar.gz";
    const mirrorUri = `https://mirror.invalid/${directUri}`;
    vi.mocked(applyGithubPrefix).mockImplementation(
      (url: string) => `https://mirror.invalid/${url}`
    );
    vi.mocked(githubDirectFallbackUrl).mockImplementation((original, failed) =>
      failed !== original ? original : undefined
    );

    rpc.tellStatus
      .mockRejectedValueOnce({ code: 1 }) // pre-check: task missing
      .mockResolvedValueOnce({
        ...status("error"),
        errorCode: 29,
        errorMessage: "status=502",
      })
      .mockResolvedValueOnce(status("complete"));

    await collect(
      (
        await client()
      ).doStreamingDownload({
        uri: directUri,
        absDst: request.absDst,
      })
    );

    expect(rpc.addUri).toHaveBeenCalledTimes(2);
    expect(rpc.addUri).toHaveBeenNthCalledWith(
      1,
      mirrorUri,
      expect.objectContaining({ gid: "gid" })
    );
    expect(rpc.addUri).toHaveBeenNthCalledWith(
      2,
      directUri,
      expect.objectContaining({ gid: "gid" })
    );
    expect(rpc.removeDownloadResult).toHaveBeenCalledWith("gid");
    expect(removeFileIfExists).toHaveBeenCalledWith(request.absDst);
    expect(removeFileIfExists).toHaveBeenCalledWith(`${request.absDst}.aria2`);
  });

  it("does not fall back when download fails without a fallback URL", async () => {
    rpc.tellStatus.mockRejectedValueOnce({ code: 1 }).mockResolvedValueOnce({
      ...status("error"),
      errorCode: 29,
      errorMessage: "status=502",
    });

    await expect(
      collect((await client()).doStreamingDownload(request))
    ).rejects.toBeInstanceOf(DownloadFailedError);
    expect(rpc.addUri).toHaveBeenCalledTimes(1);
    expect(removeFileIfExists).not.toHaveBeenCalled();
  });

  it("passes normalized proxy and configured bandwidth to the backend", async () => {
    const settings: Record<string, string> = {
      config_downloadProxyEnabled: "true",
      config_downloadProxyHost: " proxy:8080 ",
      config_downloadSpeedLimitEnabled: "true",
      config_downloadSpeedLimitValue: "2.8",
      config_downloadSpeedLimitUnit: "M",
    };
    vi.mocked(getKeyOrDefault).mockImplementation(
      async (key, fallback) => settings[key] ?? fallback
    );
    rpc.tellStatus
      .mockRejectedValueOnce({ code: 1 })
      .mockResolvedValueOnce(status("complete"));
    await collect((await client()).doStreamingDownload(request));
    expect(rpc.addUri).toHaveBeenCalledWith(
      request.uri,
      expect.objectContaining({
        "all-proxy": "http://proxy:8080",
        "max-download-limit": "2M",
      })
    );
  });

  it("does not swallow connection errors while looking for an existing task", async () => {
    rpc.tellStatus.mockRejectedValueOnce(new Error("connection lost"));
    await expect(
      collect((await client()).doStreamingDownload(request))
    ).rejects.toThrow("connection lost");
    expect(rpc.addUri).not.toHaveBeenCalled();
  });

  it.each(["removed", "error"])(
    "rejects terminal %s states and unregisters the stream",
    async state => {
      rpc.tellStatus.mockRejectedValueOnce({ code: 1 }).mockResolvedValueOnce({
        ...status(state),
        errorCode: 9,
        errorMessage: "disk full",
      });
      const result = collect((await client()).doStreamingDownload(request));
      await expect(result).rejects.toBeInstanceOf(
        state === "removed" ? DownloadCancelledError : DownloadFailedError
      );
      expect(unregisterStream).toHaveBeenCalledWith("aria2:gid");
    }
  );

  it("yields a paused sample once and waits for a known length before active progress", async () => {
    rpc.tellStatus
      .mockRejectedValueOnce({ code: 1 })
      .mockResolvedValueOnce(status("paused"))
      .mockResolvedValueOnce(status("paused"))
      .mockResolvedValueOnce(status("active", 0n, 0n))
      .mockResolvedValueOnce(status())
      .mockResolvedValueOnce(status("complete"));
    await expect(
      collect((await client()).doStreamingDownload(request))
    ).resolves.toEqual([status("paused"), status()]);
  });

  it("supports pause, resume and byte limits on the registered stream", async () => {
    rpc.tellStatus
      .mockRejectedValueOnce({ code: 1 })
      .mockResolvedValueOnce(status());
    const iterator = (await client()).doStreamingDownload(request);
    await iterator.next();
    rpc.tellStatus.mockResolvedValueOnce(status());
    await stream().pause();
    expect(rpc.forcePause).toHaveBeenCalledWith("gid");
    rpc.tellStatus.mockResolvedValueOnce(status("paused"));
    await stream().resume();
    expect(rpc.unpause).toHaveBeenCalledWith("gid");
    await stream().setSpeedLimit(123.9);
    expect(rpc.changeOption).toHaveBeenLastCalledWith("gid", {
      "max-download-limit": "123",
    });
    await iterator.return(undefined);
    expect(unregisterStream).toHaveBeenCalledOnce();
  });

  it("propagates cancellation even if the backend already removed the task", async () => {
    rpc.tellStatus
      .mockRejectedValueOnce({ code: 1 })
      .mockResolvedValueOnce(status());
    const iterator = (await client()).doStreamingDownload(request);
    await iterator.next();
    rpc.forceRemove.mockRejectedValue(new Error("missing"));
    await stream().cancel();
    rpc.tellStatus.mockRejectedValueOnce(new Error("missing"));
    await expect(iterator.next()).rejects.toBeInstanceOf(
      DownloadCancelledError
    );
    expect(unregisterStream).toHaveBeenCalledOnce();
  });

  it("cleans up after unexpected status polling errors", async () => {
    rpc.tellStatus
      .mockRejectedValueOnce({ code: 1 })
      .mockRejectedValueOnce(new Error("network"));
    await expect(
      collect((await client()).doStreamingDownload(request))
    ).rejects.toThrow("network");
    expect(unregisterStream).toHaveBeenCalledOnce();
  });

  it("retries RPC initialization but stops after its retry budget", async () => {
    rpc.getVersion.mockRejectedValueOnce(new Error("not ready"));
    await expect(
      createAria2Retry({ host: "localhost", port: 40000 })
    ).resolves.toHaveProperty("version");
    expect(RPC.Client).toHaveBeenCalledTimes(2);
    vi.mocked(RPC.Client).mockClear();
    rpc.getVersion.mockRejectedValue(new Error("offline"));
    await expect(
      createAria2Retry({ host: "localhost", port: 40000 })
    ).rejects.toThrow("Fail to create aria2 rpc");
    expect(RPC.Client).toHaveBeenCalledTimes(30);
  });

  it("rebuilds the RPC connection and resumes a download after a mid-task loss", async () => {
    const reconnect = vi.fn(async () => ({
      host: "localhost",
      port: 40001,
      secret: "rebuilt-secret",
    }));
    const aria2 = await createAria2({
      host: "localhost",
      port: 40000,
      secret: "test-secret",
      reconnect,
    });
    rpc.tellStatus
      .mockRejectedValueOnce({ code: 1 })
      .mockResolvedValueOnce(status())
      .mockRejectedValueOnce(new Error("connection lost"))
      .mockResolvedValueOnce(status("complete"));
    await expect(collect(aria2.doStreamingDownload(request))).resolves.toEqual([
      status(),
    ]);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(RPC.Client).toHaveBeenCalledTimes(2);
    expect(RPC.Client).toHaveBeenLastCalledWith({
      host: "localhost",
      port: 40001,
      auth: { secret: "rebuilt-secret" },
    });
  });

  it("retries a failed rebuild once with a fresh endpoint", async () => {
    const reconnect = vi
      .fn()
      .mockRejectedValueOnce(new Error("no port"))
      .mockResolvedValueOnce({ host: "localhost", port: 40002 });
    const aria2 = await createAria2({
      host: "localhost",
      port: 40000,
      reconnect,
    });
    rpc.tellStatus
      .mockRejectedValueOnce({ code: 1 })
      .mockRejectedValueOnce(new Error("connection lost"))
      .mockResolvedValueOnce(status("complete"));
    await expect(collect(aria2.doStreamingDownload(request))).resolves.toEqual(
      []
    );
    expect(reconnect).toHaveBeenCalledTimes(2);
  });

  it("fails only the current download when the RPC cannot be rebuilt", async () => {
    const reconnect = vi.fn().mockRejectedValue(new Error("no port"));
    const aria2 = await createAria2({
      host: "localhost",
      port: 40000,
      reconnect,
    });
    rpc.tellStatus
      .mockRejectedValueOnce({ code: 1 })
      .mockRejectedValueOnce(new Error("connection lost"));
    await expect(
      collect(aria2.doStreamingDownload(request))
    ).rejects.toBeInstanceOf(DownloadFailedError);
    expect(reconnect).toHaveBeenCalledTimes(2);
    expect(unregisterStream).toHaveBeenCalledWith("aria2:gid");
  });
});

describe("aggregate aria2 progress", () => {
  it("preserves completed files with a known grand total", () => {
    const progress = new Aria2OverallProgress(400n, "game");
    expect(progress.step({ completedLength: 50n, totalLength: 100n })).toBe(
      12.5
    );
    progress.finishFile();
    expect(progress.step({ completedLength: 100n, totalLength: 300n })).toBe(
      50
    );
    expect(updateDownloadTaskOverall).toHaveBeenLastCalledWith("task", {
      progress: 50,
      downloaded: 200,
      total: 400,
      totalKnown: true,
    });
  });
  it("discovers totals incrementally and avoids division by zero", () => {
    const progress = new Aria2OverallProgress();
    expect(progress.step({ completedLength: 0n, totalLength: 0n })).toBe(0);
    progress.current({ completedLength: 100n, totalLength: 100n });
    progress.finishFile();
    expect(
      progress.current({ completedLength: 50n, totalLength: 100n })
    ).toEqual({ completed: 150n, total: 200n });
  });
});
