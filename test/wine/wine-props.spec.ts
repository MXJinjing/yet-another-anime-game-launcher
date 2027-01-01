import { describe, expect, it } from "vitest";
import { buildWinePropsScript } from "@src/wine/wine-props";

function registryValue(script: string, key: string) {
  const match = new RegExp(`/v "?${key}"? /t [A-Z_]+ /d (\\S+) /f`).exec(
    script
  );
  return match?.[1];
}

describe("wine props registry script", () => {
  it("maps the display options to the Mac driver keys", () => {
    const script = buildWinePropsScript({ retina: true, leftCmd: false });

    expect(registryValue(script, "RetinaMode")).toBe("y");
    expect(registryValue(script, "LeftCommandIsCtrl")).toBe("n");
  });

  it("enables SDL and disables hidraw when the controller fix is on", () => {
    const script = buildWinePropsScript({
      retina: false,
      leftCmd: false,
      gameControllerFix: true,
    });

    expect(script).toContain("Services\\winebus");
    expect(registryValue(script, "DisableHidraw")).toBe("1");
    expect(registryValue(script, "Enable SDL")).toBe("1");
  });

  it("leaves the SDL backend alone when the fix is off", () => {
    const script = buildWinePropsScript({ retina: false, leftCmd: true });

    expect(registryValue(script, "Enable SDL")).toBeUndefined();
    expect(registryValue(script, "LeftCommandIsCtrl")).toBe("y");
  });

  it("restores the hidraw backend once the fix is turned off", () => {
    const script = buildWinePropsScript({
      retina: false,
      leftCmd: false,
      gameControllerFix: false,
    });

    expect(registryValue(script, "DisableHidraw")).toBe("0");
  });

  it("forces WPF software rendering for the editor subprocess", () => {
    for (const gameControllerFix of [true, false]) {
      const script = buildWinePropsScript({
        retina: false,
        leftCmd: false,
        gameControllerFix,
      });
      expect(script).toContain(
        'reg add "HKEY_CURRENT_USER\\Software\\Microsoft\\Avalon.Graphics" /v "DisableHWAcceleration" /t REG_DWORD /d 1 /f'
      );
      expect(registryValue(script, "DisableHWAcceleration")).toBe("1");
    }
  });

  it("always ends with a clean exit code", () => {
    for (const fix of [true, false]) {
      const script = buildWinePropsScript({
        retina: true,
        leftCmd: true,
        gameControllerFix: fix,
      });
      expect(script.trimEnd().endsWith("exit /b 0")).toBe(true);
    }
  });

  it("selects the CrossArchitecture emulator when enabled and managed", () => {
    const script = buildWinePropsScript({
      retina: false,
      leftCmd: false,
      useCrossarch: true,
      crossarchManaged: true,
    });
    expect(script).toContain(
      'reg add "HKLM\\Software\\Microsoft\\Wow64\\amd64" /ve /t REG_SZ /d libcrossarchitecture.dll /f'
    );
    expect(script.trimEnd().endsWith("exit /b 0")).toBe(true);
  });

  it("restores xtajit64.dll when CrossArch is off on a managed Wine", () => {
    const script = buildWinePropsScript({
      retina: false,
      leftCmd: false,
      useCrossarch: false,
      crossarchManaged: true,
    });
    expect(script).toContain(
      'reg add "HKLM\\Software\\Microsoft\\Wow64\\amd64" /ve /t REG_SZ /d xtajit64.dll /f'
    );
  });

  it("omits the emulator key when the Wine does not manage it", () => {
    const script = buildWinePropsScript({
      retina: false,
      leftCmd: false,
      useCrossarch: true,
      crossarchManaged: false,
    });
    expect(script).not.toContain("Wow64\\amd64");
  });
});
