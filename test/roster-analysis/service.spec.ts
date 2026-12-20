import { afterEach, describe, expect, it, vi } from "vitest";
import { execQuiet } from "@runtime/command-runner";
import {
  clearRosterCache,
  getRoster,
  normalizeRosterUid,
} from "../../src/roster-analysis/service";
import { RosterError } from "../../src/roster-analysis/types";

vi.mock("@runtime/command-runner", () => ({
  execQuiet: vi.fn(),
  isCommandFailedError: () => false,
}));

const run = vi.mocked(execQuiet);

function hk4ePayload() {
  return {
    playerInfo: { nickname: "测试", level: 1 },
    avatarInfoList: [],
    ttl: 120,
  };
}

afterEach(() => {
  clearRosterCache();
  vi.resetAllMocks();
});

describe("normalizeRosterUid", () => {
  it("accepts trimmed 9-10 digit UIDs and rejects other values", () => {
    expect(normalizeRosterUid(" 291714929 ")).toBe("291714929");
    expect(normalizeRosterUid("1300025292")).toBe("1300025292");
    expect(normalizeRosterUid("012345678")).toBeNull();
    expect(normalizeRosterUid("12345")).toBeNull();
    expect(normalizeRosterUid("abc123456")).toBeNull();
  });

  it("accepts 8-10 digit UIDs for nap only", () => {
    expect(normalizeRosterUid(" 12345678 ", "nap")).toBe("12345678");
    expect(normalizeRosterUid("10000000", "nap")).toBe("10000000");
    expect(normalizeRosterUid("1234567890", "nap")).toBe("1234567890");
    expect(normalizeRosterUid("1234567", "nap")).toBeNull();
    expect(normalizeRosterUid("12345678", "hk4e")).toBeNull();
    expect(normalizeRosterUid("12345678", "hkrpg")).toBeNull();
  });
});

describe("getRoster", () => {
  it("requests the public endpoint and reuses the TTL cache", async () => {
    run.mockResolvedValue({
      stdOut: `${JSON.stringify(hk4ePayload())}\n200`,
    } as never);
    const first = await getRoster("hk4e", "291714929", { now: 1000 });
    expect(first.profile.uid).toBe("291714929");
    const args = run.mock.calls[0][0] as string[];
    expect(args).toContain("--disable");
    expect(args).toContain("--proto-redir");
    expect(
      args.slice(args.indexOf("--proto"), args.indexOf("--proto") + 2)
    ).toEqual(["--proto", "=https"]);
    expect(
      args.slice(
        args.indexOf("--proto-redir"),
        args.indexOf("--proto-redir") + 2
      )
    ).toEqual(["--proto-redir", "=https"]);
    expect(
      args.some(part => part.includes("enka.network/api/uid/291714929"))
    ).toBe(true);

    const second = await getRoster("hk4e", "291714929", { now: 2000 });
    expect(second).toBe(first);
    expect(run).toHaveBeenCalledTimes(1);

    await getRoster("hk4e", "291714929", { now: 3000, force: true });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("falls back to the next endpoint on an unavailable response", async () => {
    run
      .mockResolvedValueOnce({ stdOut: "<html>challenge</html>\n403" } as never)
      .mockResolvedValueOnce({
        stdOut: `${JSON.stringify(hk4ePayload())}\n200`,
      } as never);
    const result = await getRoster("hk4e", "291714929");
    expect(result.game).toBe("hk4e");
    expect(run).toHaveBeenCalledTimes(2);
    const secondArgs = run.mock.calls[1][0] as string[];
    expect(
      secondArgs.some(part => part.includes("profile.microgg.cn/api/uid"))
    ).toBe(true);
  });

  it("maps HTTP statuses and network failures to roster errors", async () => {
    run.mockResolvedValueOnce({ stdOut: "missing\n404" } as never);
    await expect(getRoster("hkrpg", "161479888")).rejects.toMatchObject({
      code: "not-found",
    });
    expect(run).toHaveBeenCalledTimes(1);

    run.mockResolvedValueOnce({ stdOut: "slow down\n429" } as never);
    await expect(getRoster("hkrpg", "161479888")).rejects.toMatchObject({
      code: "rate-limit",
    });

    run.mockRejectedValueOnce(new Error("boom"));
    await expect(getRoster("hkrpg", "161479888")).rejects.toMatchObject({
      code: "network",
    });

    await expect(getRoster("hkrpg", "bad")).rejects.toMatchObject({
      code: "invalid-uid",
    });
    await expect(getRoster("hkrpg", "bad")).rejects.toBeInstanceOf(RosterError);
  });

  it("rejects malformed JSON responses", async () => {
    run.mockResolvedValue({ stdOut: "not-json\n200" } as never);
    await expect(getRoster("nap", "1300025292")).rejects.toMatchObject({
      code: "invalid",
    });
  });
});
