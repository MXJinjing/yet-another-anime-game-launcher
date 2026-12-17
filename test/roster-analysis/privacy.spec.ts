import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ROSTER_PRIVACY_STORAGE_KEY,
  readRosterConsent,
  rosterDataSources,
  writeRosterConsent,
} from "../../src/roster-analysis/privacy";

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal("Neutralino", {
    storage: {
      getData: vi.fn(async (key: string) => storage.get(key) ?? ""),
      setData: vi.fn(async (key: string, value: string) => {
        storage.set(key, value);
      }),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  storage.clear();
});

describe("roster privacy consent", () => {
  it("lists all third-party data sources", () => {
    expect(rosterDataSources.map(source => source.domain)).toEqual([
      "enka.network",
      "profile.microgg.cn",
      "api.mihomo.me",
    ]);
  });

  it("persists consent locally and reads it back", async () => {
    expect(await readRosterConsent()).toBe(false);
    await writeRosterConsent();
    expect(storage.get(ROSTER_PRIVACY_STORAGE_KEY)).toBe("accepted");
    expect(await readRosterConsent()).toBe(true);
  });
});
