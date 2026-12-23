import { describe, expect, it } from "vitest";
import {
  activeBanners,
  bannerProgress,
  bannerSchedule,
  formatBannerDuration,
  parseBannerSchedule,
} from "@src/pull-analysis/banner-schedule";

const now = Date.parse("2026-12-20T16:43:00+08:00");

describe("banner schedule", () => {
  it("loads current character banners for every supported game", () => {
    expect(activeBanners("hk4e", now).map(entry => entry.character)).toEqual([
      "安娜丝塔夏",
      "达妮卡",
    ]);
    expect(activeBanners("hkrpg", now).map(entry => entry.character)).toEqual([
      "星神★阿哈",
      "黄泉",
      "丹恒•饮月",
      "景元",
    ]);
    expect(activeBanners("nap", now).map(entry => entry.character)).toEqual([
      "挽昼",
      "知更鸟",
    ]);
    expect(bannerSchedule.every(entry => entry.portrait)).toBe(true);
  });

  it("treats the end timestamp as expired and start as active", () => {
    expect(
      activeBanners("hk4e", Date.parse("2026-12-16T10:59:59+08:00"))
    ).toEqual([]);
    expect(
      activeBanners("hk4e", Date.parse("2026-12-16T11:00:00+08:00"))
    ).toHaveLength(2);
    expect(
      activeBanners("hkrpg", Date.parse("2026-12-22T15:00:00+08:00"))
    ).toEqual([]);
  });

  it("ignores malformed rows", () => {
    const entries = parseBannerSchedule(`
# comment
bad	2026-12-01 00:00:00	2027-01-01 00:00:00	banner	character	icon
hk4e	not-a-date	2027-01-01 00:00:00	banner	character	icon
hk4e	2026-12-02 00:00:00	2026-12-01 00:00:00	banner	character	icon
hk4e	2026-12-01 00:00:00	2027-01-01 00:00:00	banner	character
hk4e	2026-12-01 00:00:00	2027-01-01 00:00:00	banner	character	icon
`);
    expect(entries).toHaveLength(1);
  });
});

describe("banner progress", () => {
  it("clamps elapsed time to the banner window", () => {
    expect(bannerProgress(1000, 3000, 500)).toBe(0);
    expect(bannerProgress(1000, 3000, 1000)).toBe(0);
    expect(bannerProgress(1000, 3000, 2000)).toBe(50);
    expect(bannerProgress(1000, 3000, 3000)).toBe(100);
    expect(bannerProgress(1000, 3000, 4000)).toBe(100);
    expect(bannerProgress(1000, 1000, 1000)).toBe(0);
  });
});

describe("banner duration formatting", () => {
  it("formats day, hour and minute values in both languages", () => {
    expect(formatBannerDuration((2 * 24 + 3) * 3600000, true)).toBe("2天3小时");
    expect(formatBannerDuration((2 * 24 + 3) * 3600000, false)).toBe("2d 3h");
    expect(formatBannerDuration(5400000, true)).toBe("1小时30分");
    expect(formatBannerDuration(5400000, false)).toBe("1h 30m");
    expect(formatBannerDuration(1800000, true)).toBe("30分钟");
    expect(formatBannerDuration(0, true)).toBe("即将结束");
    expect(formatBannerDuration(0, false)).toBe("Ending soon");
  });
});
