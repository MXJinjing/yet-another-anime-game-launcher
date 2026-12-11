import { describe, expect, it } from "vitest";
import { uidTimezone } from "@src/pull-analysis/games";

describe("uidTimezone", () => {
  it("maps the server digit to the account timezone", () => {
    expect(uidTimezone("612345678")).toBe(-5);
    expect(uidTimezone("712345678")).toBe(1);
    expect(uidTimezone("812345678")).toBe(8);
    expect(uidTimezone("912345678")).toBe(8);
    expect(uidTimezone("123456789")).toBe(8);
  });
});
