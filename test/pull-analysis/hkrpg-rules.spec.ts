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

describe("hkrpg expanded off-banner pool", () => {
  it.each([
    ["1102", "希儿", "2025-04-09"],
    ["1205", "刃", "2025-04-09"],
    ["1208", "符玄", "2025-04-09"],
    ["1221", "云璃", "2026-04-22"],
    ["1302", "银枝", "2026-04-22"],
    ["1006", "银狼", "2026-04-22"],
  ])(
    "treats %s as featured before its off-banner pool debut",
    (item_id, name, date) => {
      const time = `${date} 05:59:59`;
      expect(hkrpgFeatured(pull({ item_id, time }), "11")).toBe(true);
      expect(hkrpgFeatured(pull({ item_id: "", name, time }), "11")).toBe(true);
    }
  );

  it.each([
    ["1102", "希儿", "Seele", "2025-04-09 06:00:00"],
    ["1205", "刃", "Blade", "2025-04-09 06:00:00"],
    ["1208", "符玄", "Fu Xuan", "2025-04-09 06:00:00"],
    ["1221", "云璃", "Yunli", "2026-04-22 06:00:00"],
    ["1302", "银枝", "Argenti", "2026-04-22 06:00:00"],
    ["1006", "银狼", "Silver Wolf", "2026-04-22 06:00:00"],
  ])(
    "marks %s as off-banner after joining the pool",
    (item_id, zhName, enName, time) => {
      expect(hkrpgFeatured(pull({ item_id, time }), "11")).toBe(false);
      expect(
        hkrpgFeatured(pull({ item_id: "", name: zhName, time }), "11")
      ).toBe(false);
      expect(
        hkrpgFeatured(
          pull({ item_id: "", name: enName.toLowerCase(), time }),
          "11"
        )
      ).toBe(false);
    }
  );

  it("converts pull time to China time before comparing pool entry time", () => {
    expect(
      hkrpgFeatured(
        pull({ item_id: "1006", time: "2026-04-21 16:59:59" }),
        "11",
        -5
      )
    ).toBe(true);
    expect(
      hkrpgFeatured(
        pull({ item_id: "1006", time: "2026-04-21 17:00:00" }),
        "11",
        -5
      )
    ).toBe(false);
  });

  it("falls back to treating candidates as off-banner on invalid timestamps", () => {
    expect(
      hkrpgFeatured(pull({ item_id: "1006", time: "invalid" }), "11")
    ).toBe(false);
  });
});
