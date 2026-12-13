import { describe, expect, it } from "vitest";
import {
  accountIdFromCookie,
  normalizeCookie,
  parseCookie,
  validateCookie,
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
});
