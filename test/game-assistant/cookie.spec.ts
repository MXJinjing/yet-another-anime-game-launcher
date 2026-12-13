import { describe, expect, it } from "vitest";
import {
  accountIdFromCookie,
  normalizeCookie,
  parseCookie,
  validateCookie,
  validateRoleCookie,
} from "../../src/game-assistant/miyoushe/cookie";

describe("Miyoushe cookie parsing", () => {
  it("normalizes multiline cookies", () => {
    expect(normalizeCookie("a=1;\n b=2\nc=3")).toBe("a=1; b=2; c=3");
  });

  it("parses and validates login tokens", () => {
    const raw = "ltoken_v2=abc; ltuid_v2=123456; foo=bar";
    expect(parseCookie(raw)).toMatchObject({
      ltoken_v2: "abc",
      ltuid_v2: "123456",
      foo: "bar",
    });
    expect(accountIdFromCookie(raw)).toBe("123456");
    expect(validateCookie(raw)).toBeUndefined();
  });

  it("rejects cookies without a login token", () => {
    expect(validateCookie("foo=bar")).toContain("ltoken");
    expect(validateCookie("")).toContain("请先粘贴");
  });

  it("requires an ltoken for game role discovery", () => {
    expect(validateCookie("cookie_token_v2=abc; ltuid_v2=123")).toBeUndefined();
    expect(validateRoleCookie("cookie_token_v2=abc; ltuid_v2=123")).toContain(
      "没有 ltoken"
    );
    expect(
      validateRoleCookie("ltoken_v2=abc; ltmid_v2=mid; ltuid_v2=123")
    ).toBeUndefined();
  });
});
