import { describe, expect, it } from "vitest";
import { pullPoolTabs, uidTimezone } from "@src/pull-analysis/games";

describe("uidTimezone", () => {
  it("maps the server digit to the account timezone", () => {
    expect(uidTimezone("612345678")).toBe(-5);
    expect(uidTimezone("712345678")).toBe(1);
    expect(uidTimezone("812345678")).toBe(8);
    expect(uidTimezone("912345678")).toBe(8);
    expect(uidTimezone("123456789")).toBe(8);
  });
});

describe("pullPoolTabs", () => {
  it("always exposes HSR collaboration pools", () => {
    expect(pullPoolTabs("hkrpg", [])).toEqual(["21", "22"]);
    expect(pullPoolTabs("hkrpg", ["1", "11"])).toEqual(["11", "21", "22", "1"]);
  });
});
