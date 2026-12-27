import { describe, expect, it } from "vitest";
import { screenshotDirectoryPath } from "../../../src/launcher/model/screenshot-directory";

describe("screenshotDirectoryPath", () => {
  it.each([
    ["hkrpgcn", "/games/hsr", "/games/hsr/StarRail_Data/ScreenShots"],
    ["hkrpgos", "/games/hsr", "/games/hsr/StarRail_Data/ScreenShots"],
    ["hk4ecn", "/games/hk4e", "/games/hk4e/ScreenShot"],
    ["hk4eos", "/games/hk4e", "/games/hk4e/ScreenShot"],
    ["hk4euniversal", "/games/hk4e", "/games/hk4e/ScreenShot"],
    ["napcn", "/games/zzz", "/games/zzz/ScreenShot"],
    ["napos", "/games/zzz", "/games/zzz/ScreenShot"],
  ])(
    "resolves the screenshot folder for %s",
    (clientId, installDir, expected) => {
      expect(screenshotDirectoryPath(clientId, installDir)).toBe(expected);
    }
  );

  it("supports nested install directories with spaces", () => {
    expect(
      screenshotDirectoryPath("hkrpgcn", "/Volumes/Data/Games/hkrpg folder")
    ).toBe("/Volumes/Data/Games/hkrpg folder/StarRail_Data/ScreenShots");
  });

  it.each(["bh3cn", "bh3glb", "cbjq", "cbjqcn", "hygcn", "", "unknown"])(
    "returns undefined for unsupported client %j",
    clientId => {
      expect(screenshotDirectoryPath(clientId, "/games")).toBeUndefined();
    }
  );

  it.each([undefined, null, ""])(
    "returns undefined when installDir is %j",
    installDir => {
      expect(screenshotDirectoryPath("hkrpgcn", installDir)).toBeUndefined();
    }
  );
});
