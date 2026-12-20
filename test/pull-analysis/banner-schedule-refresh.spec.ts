import { describe, expect, it } from "vitest";
import { activeBanners } from "@src/pull-analysis/banner-schedule";
import {
  parseGenshinBannerEvents,
  parseHsrBannerAnnouncements,
  parseZzzBannerAnnouncements,
} from "@src/pull-analysis/banner-schedule-refresh";

const now = Date.parse("2026-12-20T16:43:00+08:00");

describe("automatic banner schedule parsing", () => {
  it("parses Genshin character events with catalog names and icons", () => {
    const entries = parseGenshinBannerEvents(
      [
        {
          Name: "极夜初晓时",
          From: "2026-12-16T06:00:00+08:00",
          To: "2027-01-05T17:59:00+08:00",
          Type: 301,
          UpOrangeList: [10000149],
        },
        {
          Name: "奉星执仪",
          From: "2026-12-16T06:00:00+08:00",
          To: "2027-01-05T17:59:00+08:00",
          Type: 400,
          UpOrangeList: [10000147],
        },
        {
          Name: "神铸赋形",
          From: "2026-12-16T06:00:00+08:00",
          To: "2027-01-05T17:59:00+08:00",
          Type: 302,
          UpOrangeList: [12517],
        },
        {
          Name: "旧池",
          From: "2026-11-01T06:00:00+08:00",
          To: "2026-12-01T17:59:00+08:00",
          Type: 301,
          UpOrangeList: [10000149],
        },
      ],
      [
        {
          id: "10000149",
          name: "安娜丝塔夏",
          icon: "UI_AvatarIcon_Anastasya.png",
        },
        { id: "10000147", name: "达妮卡", icon: "UI_AvatarIcon_Danica.png" },
      ],
      now
    );

    expect(entries.map(entry => entry.character)).toEqual([
      "安娜丝塔夏",
      "达妮卡",
    ]);
    expect(entries.map(entry => entry.banner)).toEqual([
      "极夜初晓时",
      "奉星执仪",
    ]);
    expect(entries[0]?.portrait).toBe("UI_AvatarIcon_Anastasya.png");
    expect(entries[0]?.start).toBe(Date.parse("2026-12-16T06:00:00+08:00"));
  });

  it("parses HSR official announcements, deduplicates windows and strips attributes", () => {
    const content = `
      <p>● 「愚戏众星」角色活动跃迁期间，限定5星角色「星神★阿哈（欢愉•量子）」，4星角色「艾丝妲（同谐•火）」跃迁成功概率限时提升。</p>
      <p>亲爱的开拓者：限定5星角色「星神★阿哈（欢愉•量子）」与限定5星光锥「当第一声『阿哈』响起（欢愉）」跃迁成功概率限时提升，跃迁时间为 2026/11/11 4.7版本更新后 - 2026/12/22 15:00。</p>
      <p>● 「铭心之萃•黄泉」角色活动跃迁期间，限定5星角色「黄泉（虚无•雷）」，4星角色「艾丝妲（同谐•火）」跃迁成功概率限时提升。</p>
      <p>● 「铭心之萃•丹恒•饮月」角色活动跃迁期间，限定5星角色「丹恒•饮月（毁灭•虚数）」，4星角色「艾丝妲（同谐•火）」跃迁成功概率限时提升。</p>
      <p>● 「铭心之萃•景元」角色活动跃迁期间，限定5星角色「景元（智识•雷）」，4星角色「艾丝妲（同谐•火）」跃迁成功概率限时提升。</p>
      <p>限定5星角色「黄泉（虚无•雷）」「丹恒•饮月（毁灭•虚数）」「景元（智识•雷）」与限定5星光锥「行于流逝的岸（虚无）」将会返场，跃迁时间为 2026/12/02 12:00 - 2026/12/22 15:00。</p>
    `;
    const payload = {
      data: {
        list: [
          {
            sTitle: "4.7版本活动跃迁（其一）",
            sIntro: "限定5星角色「星神★阿哈（欢愉•量子）」限时提升！",
            sContent: content,
          },
          {
            sTitle: "4.7版本活动跃迁（其二）",
            sIntro: "",
            sContent: content,
          },
        ],
      },
    };

    const entries = parseHsrBannerAnnouncements(payload, now);
    expect(entries.map(entry => entry.character)).toEqual([
      "星神★阿哈",
      "黄泉",
      "丹恒•饮月",
      "景元",
    ]);
    expect(entries.map(entry => entry.banner)).toEqual([
      "愚戏众星",
      "铭心之萃•黄泉",
      "铭心之萃•丹恒•饮月",
      "铭心之萃•景元",
    ]);
    expect(entries[0]?.start).toBe(Date.parse("2026-11-11T10:00:00+08:00"));
    expect(entries[0]?.end).toBe(Date.parse("2026-12-22T15:00:00+08:00"));
    expect(entries[1]?.start).toBe(Date.parse("2026-12-02T12:00:00+08:00"));
  });

  it("parses ZZZ phases with version start anchors and hides gaps", () => {
    const payload = {
      data: {
        list: [
          {
            sTitle: "3.4版本「长日终尽」更新公告",
            sContent:
              "【更新开始时间】2026/12/02 06:00（UTC+8）预计5个小时完成。S级代理人[挽昼(燎源·锋御)]可通过「燃夜为昼」频段调频获得。S级代理人[知更鸟(以太•防护)]可通过「璨光清音」频段调频获得。",
          },
          {
            sTitle: "3.4版本限时频段",
            sContent:
              "本期代理人与音擎调频活动时间为：3.4版本更新后 ~ 2027/01/12 14:59。活动期间，限定S级代理人[挽昼(燎源·锋御)]、[知更鸟(以太•防护)]的调频获取概率将大幅提升！",
          },
        ],
      },
    };

    const entries = parseZzzBannerAnnouncements(payload, now);
    expect(entries.map(entry => entry.character)).toEqual(["挽昼", "知更鸟"]);
    expect(entries.map(entry => entry.banner)).toEqual([
      "燃夜为昼",
      "璨光清音",
    ]);
    expect(entries.map(entry => entry.portrait)).toEqual(["1601", "1661"]);
    expect(entries[0]?.start).toBe(Date.parse("2026-12-02T06:00:00+08:00"));
    expect(entries[0]?.end).toBe(Date.parse("2027-01-12T14:59:00+08:00"));

    const beforeStart = Date.parse("2026-12-02T05:59:59+08:00");
    expect(activeBanners("nap", beforeStart, entries)).toEqual([]);
    expect(activeBanners("nap", entries[0]!.start, entries)).toHaveLength(2);
    const gap = Date.parse("2027-01-12T15:00:00+08:00");
    expect(parseZzzBannerAnnouncements(payload, gap)).toEqual([]);
    expect(activeBanners("nap", gap, entries)).toEqual([]);
  });
});
