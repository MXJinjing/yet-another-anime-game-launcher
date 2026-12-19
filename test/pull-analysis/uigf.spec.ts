import { describe, expect, it } from "vitest";
import { CURRENT_YAAGL_VERSION } from "../../src/constants/version";
import {
  pullAnalysisGameForChannel,
  pullPoolTabs,
} from "../../src/pull-analysis/games";
import {
  exportLegacyUigf,
  exportUigf,
  mergeGachaArchives,
  parseUigf,
  selectGamePullArchive,
  summarizePulls,
} from "../../src/pull-analysis/uigf";

const info = { version: "v4.2" };
const pull = {
  id: "1900100000000000001",
  item_id: "1001",
  time: "2026-11-03 12:00:00",
  gacha_type: "301",
  rank_type: "5",
  uigf_gacha_type: "301",
};
const account = { uid: "123456789", timezone: 8, list: [pull] };

describe("UIGF v3.0 imports", () => {
  const legacyInfo = {
    uigf_version: "v3.0",
    uid: account.uid,
    lang: "zh-cn",
    region_time_zone: 8,
  };

  it("imports the single UID and preserves records when re-exporting as v4.2", () => {
    const document = {
      info: legacyInfo,
      list: [{ ...pull, uid: account.uid }],
    };
    const archive = parseUigf(JSON.stringify(document));
    expect(archive).toEqual({ hk4e: [{ ...account, lang: "zh-cn" }] });
    const exported = exportUigf(archive);
    expect(JSON.parse(exported).info.version).toBe("v4.2");
    expect(parseUigf(exported)).toEqual(archive);
    expect(() => parseUigf(JSON.stringify(document), true)).toThrow();
  });

  it.each([
    ["123456789", 8],
    ["612345678", -5],
    ["712345678", 1],
  ])("infers the timezone for %s when absent", (uid, timezone) => {
    const archive = parseUigf(
      JSON.stringify({ info: { uigf_version: "v3.0", uid }, list: [pull] })
    );
    expect(archive.hk4e?.[0].timezone).toBe(timezone);
  });

  it("rejects records assigned to a different UID", () => {
    expect(() =>
      parseUigf(
        JSON.stringify({
          info: legacyInfo,
          list: [{ ...pull, uid: "987654321" }],
        })
      )
    ).toThrow();
  });

  it("exports a single legacy account with its original timezone and pull IDs", () => {
    const parsedAccount = { ...account, timezone: -5, lang: "en-us" };
    const exported = exportLegacyUigf({
      ...parsedAccount,
      sources: ["file"],
      updatedAt: 1_800_000_000_000,
    });
    expect(JSON.parse(exported)).toEqual({
      info: {
        uigf_version: "v3.0",
        uid: account.uid,
        region_time_zone: -5,
        lang: "en-us",
        export_app: "YAAGLM",
        export_app_version: CURRENT_YAAGL_VERSION,
        export_timestamp: expect.any(Number),
      },
      list: [pull],
    });
    expect(parseUigf(exported)).toEqual({ hk4e: [parsedAccount] });
  });
});

describe("UIGF v4.2", () => {
  it("round-trips an archive containing three games and multiple accounts", () => {
    const archive = parseUigf(
      JSON.stringify({
        info,
        hk4e: [account, { ...account, uid: 987654321, lang: "zh-cn" }],
        hkrpg: [
          {
            ...account,
            list: [{ ...pull, gacha_type: "11", gacha_id: "11001" }],
          },
        ],
        nap: [{ ...account, list: [{ ...pull, gacha_type: "2" }] }],
      })
    );
    expect(archive.hk4e?.map(entry => entry.uid)).toEqual([
      "123456789",
      "987654321",
    ]);
    const exported = exportUigf(archive);
    expect(JSON.parse(exported).info).toMatchObject({
      version: "v4.2",
      export_app: "YAAGLM",
      export_app_version: CURRENT_YAAGL_VERSION,
      export_timestamp: expect.any(Number),
    });
    expect(parseUigf(exported)).toEqual(archive);
  });

  it("accepts an unknown item ID only when reopened from the local game archive", () => {
    const localPull = { ...pull, item_id: "", name: "未来角色" };
    const document = {
      info,
      hk4e: [{ ...account, list: [localPull] }],
    };
    expect(
      parseUigf(JSON.stringify(document), true).hk4e?.[0].list[0]
    ).toMatchObject({ item_id: "", name: "未来角色" });
    expect(() => parseUigf(JSON.stringify(document))).toThrow();
  });

  it("imports HSR records that omit gacha_id", () => {
    const archive = parseUigf(
      JSON.stringify({
        info,
        hkrpg: [
          {
            ...account,
            list: [{ ...pull, gacha_type: "11", uigf_gacha_type: "11" }],
          },
        ],
      })
    );
    expect(archive.hkrpg?.[0].list).toHaveLength(1);
    expect(archive.hkrpg?.[0].list[0].gacha_id).toBeUndefined();
  });

  it("merges by game, UID and pull ID without overwriting existing history", () => {
    const original = parseUigf(JSON.stringify({ info, hk4e: [account] }));
    const incoming = parseUigf(
      JSON.stringify({
        info,
        hk4e: [
          {
            ...account,
            timezone: 0,
            list: [
              { ...pull, rank_type: "4", name: "New metadata" },
              {
                ...pull,
                id: "1900100000000000002",
                time: "2026-11-04 12:00:00",
              },
            ],
          },
        ],
        nap: [account],
      })
    );
    const merged = mergeGachaArchives(original, incoming);
    expect(merged.hk4e?.[0].list).toEqual([
      { ...pull, name: "New metadata" },
      { ...pull, id: "1900100000000000002", time: "2026-11-04 20:00:00" },
    ]);
    expect(mergeGachaArchives(merged, incoming)).toEqual(merged);
    expect(original.hk4e?.[0].list).toEqual([pull]);
    expect(merged.nap?.[0].list).toHaveLength(1);
  });

  it("backfills an empty local item_id when incoming records have it", () => {
    const legacy = { ...pull, item_id: "" };
    const merged = mergeGachaArchives(
      { hk4e: [{ ...account, list: [legacy] }] },
      { hk4e: [{ ...account, list: [pull] }] }
    );
    expect(merged.hk4e?.[0].list[0].item_id).toBe(pull.item_id);
  });

  it("preserves the latest local update time per UID and omits it from exchange files", () => {
    const first = { ...account, updatedAt: 1_800_000_000_000 };
    const second = {
      ...account,
      uid: "987654321",
      updatedAt: 1_800_000_000_001,
    };
    const newer = { ...first, updatedAt: 1_800_000_000_002 };
    const merged = mergeGachaArchives(
      { hk4e: [first, second] },
      { hk4e: [newer, first] }
    );

    const localArchive = exportUigf(merged, true);
    expect(parseUigf(localArchive, true).hk4e).toEqual([newer, second]);
    expect(parseUigf(localArchive).hk4e?.[0].updatedAt).toBeUndefined();
    expect(
      parseUigf(exportUigf(merged), true).hk4e?.map(entry => entry.updatedAt)
    ).toEqual([undefined, undefined]);
  });

  it("exports a selected UID from only the requested game, or all UIDs for that game", () => {
    const second = { ...account, uid: "987654321" };
    const archive = { hk4e: [account, second], nap: [second] };
    const single = selectGamePullArchive(archive, "hk4e", second.uid);
    const all = selectGamePullArchive(archive, "hk4e");
    expect(parseUigf(exportUigf(single!))).toEqual({ hk4e: [second] });
    expect(parseUigf(exportUigf(all!))).toEqual({ hk4e: [account, second] });
    expect(selectGamePullArchive(archive, "nap", account.uid)).toBeUndefined();
  });

  it.each([
    { info: { version: "v3.0" }, hk4e: [account] },
    { info, hk4e: [{ ...account, uid: Number.MAX_SAFE_INTEGER + 1 }] },
    { info, hk4e: [{ ...account, timezone: "8" }] },
    {
      info,
      hk4e: [{ ...account, list: [{ ...pull, time: "2026-02-30 12:00:00" }] }],
    },
    { info, hk4e: [{ ...account, list: [{ ...pull, id: 12345 }] }] },
    {
      info,
      hkrpg: [{ ...account, list: [{ ...pull, gacha_id: 123 }] }],
    },
    { info, hk4e: [{}] },
    { info, hk4e: [account], nap: {} },
    { info },
  ])("rejects invalid data before it can be merged %#", value => {
    expect(() => parseUigf(JSON.stringify(value))).toThrow();
  });

  it("uses only complete observed intervals within a pool and sorts large IDs precisely", () => {
    const summary = summarizePulls({
      ...account,
      list: [
        { ...pull, id: "1900100000000000005" },
        {
          ...pull,
          id: "1900100000000000003",
          rank_type: "3",
          gacha_type: "400",
        },
        { ...pull, id: "1900100000000000006", rank_type: undefined },
        { ...pull, id: "1900100000000000007" },
        pull,
        { ...pull, id: "1900100000000000004", uigf_gacha_type: "302" },
      ],
    });
    expect(summary.pools.map(pool => [pool.type, pool.intervals])).toEqual([
      ["301", [2]],
      ["302", []],
    ]);
    expect(summary.first).toBe(pull.time);
  });
});

describe("Miyoushe channels", () => {
  it("shows all five wish tabs even when some have no records", () => {
    expect(pullPoolTabs("hk4e", ["301", "302", "200"])).toEqual([
      "301",
      "302",
      "200",
      "100",
      "500",
    ]);
    expect(pullPoolTabs("nap", ["3"])).toEqual(["3"]);
  });

  it.each([
    ["hk4ecn", "hk4e"],
    ["hkrpgcn", "hkrpg"],
    ["napcn", "nap"],
  ])("includes %s in CN and standalone apps", (channel, game) => {
    expect(pullAnalysisGameForChannel("mhycn", channel)).toBe(game);
    expect(pullAnalysisGameForChannel(channel, channel)).toBe(game);
    expect(pullAnalysisGameForChannel("all", channel)).toBeUndefined();
  });

  it.each(["hk4eos", "hk4euniversal", "cbjqcn", "bh3glb"])(
    "does not expose the panel for %s",
    channel =>
      expect(pullAnalysisGameForChannel(channel, channel)).toBeUndefined()
  );
});
