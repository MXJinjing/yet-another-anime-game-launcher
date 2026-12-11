import { describe, expect, it } from "vitest";
import {
  hkrpgFeatured,
  hkrpgHardPity,
} from "../../src/pull-analysis/hkrpg-rules";
import type { Pull } from "../../src/pull-analysis/uigf";

function pull(fields: Partial<Pull>): Pull {
  return {
    id: "1",
    time: "2026-11-03 12:00:00",
    gacha_type: "11",
    item_id: "1001",
    rank_type: "5",
    ...fields,
  };
}

describe("hkrpg rules", () => {
  it("classifies standard and featured five-star characters", () => {
    expect(hkrpgFeatured(pull({ name: "姬子" }), "11")).toBe(false);
    expect(hkrpgFeatured(pull({ name: "Himeko" }), "11")).toBe(false);
    expect(hkrpgFeatured(pull({ name: "黄泉" }), "11")).toBe(true);
  });

  it("classifies standard and featured five-star light cones", () => {
    expect(hkrpgFeatured(pull({ name: "银河铁道之夜" }), "12")).toBe(false);
    expect(hkrpgFeatured(pull({ name: "Night on the Milky Way" }), "12")).toBe(
      false
    );
    expect(hkrpgFeatured(pull({ name: "于夜色中" }), "12")).toBe(true);
  });

  it("leaves non-event and non-five-star records unclassified", () => {
    expect(hkrpgFeatured(pull({ name: "姬子" }), "1")).toBeUndefined();
    expect(
      hkrpgFeatured(pull({ name: "姬子", rank_type: "4" }), "11")
    ).toBeUndefined();
    expect(hkrpgFeatured(pull({ name: "姬子" }), "2")).toBeUndefined();
  });

  it("reports the hard pity for each warp type", () => {
    expect(hkrpgHardPity("1")).toBe(90);
    expect(hkrpgHardPity("11")).toBe(90);
    expect(hkrpgHardPity("12")).toBe(80);
    expect(hkrpgHardPity("2")).toBe(50);
    expect(hkrpgHardPity("99")).toBeUndefined();
  });
});
