import { describe, expect, it } from "vitest";
import {
  buildNapLaunchArgs,
  parseNapDisplayRegistryKeys,
} from "@src/clients/mhy/nap/launch-args";

describe("buildNapLaunchArgs", () => {
  it("builds windowed resolution flags when custom resolution is valid", () => {
    expect(
      buildNapLaunchArgs(
        {
          resolutionCustom: true,
          resolutionWidth: "1280",
          resolutionHeight: "800",
        },
        false
      )
    ).toEqual([
      "-screen-width",
      "1280",
      "-screen-height",
      "800",
      "-screen-fullscreen",
      "0",
    ]);
  });

  it("trims dimensions and combines them with -use-d3d12", () => {
    expect(
      buildNapLaunchArgs(
        {
          resolutionCustom: true,
          resolutionWidth: " 1920 ",
          resolutionHeight: " 1080 ",
        },
        true
      )
    ).toEqual([
      "-screen-width",
      "1920",
      "-screen-height",
      "1080",
      "-screen-fullscreen",
      "0",
      "-use-d3d12",
    ]);
  });

  it("accepts numeric dimensions from runtime configs", () => {
    expect(
      buildNapLaunchArgs(
        {
          resolutionCustom: true,
          resolutionWidth: 1920,
          resolutionHeight: 1080,
        },
        false
      )
    ).toEqual([
      "-screen-width",
      "1920",
      "-screen-height",
      "1080",
      "-screen-fullscreen",
      "0",
    ]);
  });

  it("omits invalid or disabled resolution flags without losing -use-d3d12", () => {
    expect(
      buildNapLaunchArgs(
        {
          resolutionCustom: false,
          resolutionWidth: "1280",
          resolutionHeight: "800",
        },
        false
      )
    ).toEqual([]);

    expect(
      buildNapLaunchArgs(
        {
          resolutionCustom: true,
          resolutionWidth: "0",
          resolutionHeight: "800",
        },
        true
      )
    ).toEqual(["-use-d3d12"]);

    expect(
      buildNapLaunchArgs(
        {
          resolutionCustom: true,
          resolutionWidth: "1280 & calc",
          resolutionHeight: "800",
        },
        false
      )
    ).toEqual([]);
  });
});

describe("parseNapDisplayRegistryKeys", () => {
  it("extracts full value names containing spaces and skips Default entries", () => {
    const output = [
      "HKEY_CURRENT_USER\\Software\\Example\\SampleClient",
      "    Screenmanager Fullscreen mode Default_h401710285    REG_DWORD    0x3",
      "    Screenmanager Fullscreen mode_h3630240806    REG_DWORD    0x0",
      "    Screenmanager Resolution Height Default_h1380706816    REG_DWORD    0x438",
      "    Screenmanager Resolution Height_h2627697771    REG_DWORD    0x320",
      "    Screenmanager Resolution Use Native Default_h1405981789    REG_DWORD    0x1",
      "    Screenmanager Resolution Use Native_h1405027254    REG_DWORD    0x0",
      "    Screenmanager Resolution Width Default_h680557497    REG_DWORD    0x780",
      "    Screenmanager Resolution Width_h182942802    REG_DWORD    0x500",
      "    Screenmanager Stereo 3D_h1665754519    REG_DWORD    0x1",
    ].join("\r\n");

    expect(parseNapDisplayRegistryKeys(output)).toEqual([
      "Screenmanager Fullscreen mode_h3630240806",
      "Screenmanager Resolution Height_h2627697771",
      "Screenmanager Resolution Use Native_h1405027254",
      "Screenmanager Resolution Width_h182942802",
    ]);
  });

  it("supports LF line endings, legacy keys, and de-duplicates entries", () => {
    const line =
      "    Screenmanager Is Fullscreen mode_h3981298716    REG_DWORD    0x0";
    expect(parseNapDisplayRegistryKeys(`${line}\n${line}`)).toEqual([
      "Screenmanager Is Fullscreen mode_h3981298716",
    ]);
  });

  it("ignores unrelated values and malformed lines", () => {
    const output = [
      "    Screenmanager Fullscreen mode_h1    REG_DWORD",
      "    SomeOtherSetting_h2    REG_DWORD    0x0",
      "Screenmanager Resolution Width_h123    NOT_A_REG_TYPE    0x0",
    ].join("\r\n");
    expect(parseNapDisplayRegistryKeys(output)).toEqual([]);
  });
});
