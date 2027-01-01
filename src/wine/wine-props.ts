export type WineProps = {
  retina: boolean;
  leftCmd: boolean;
  gameControllerFix?: boolean;
  /** Effective, host-gated CrossArchitecture state for this launch. */
  useCrossarch?: boolean;
  /** Whether this Wine handles the Wow64 amd64 emulator registry key. */
  crossarchManaged?: boolean;
};

/**
 * Registry script applied before a game starts. Besides the display options it
 * configures `winebus`: disabling the hidraw backend makes Wine talk to game
 * controllers through SDL instead, which fixes controllers that macOS hands
 * over in a way the raw HID path cannot use.
 *
 * The SDL backend is only enabled together with the fix, so users who never
 * turn the option on keep the stock winebus configuration. Disabling hidraw is
 * always written because it is what the switch controls: leaving the value at
 * `1` after the user turns the option off would keep the workaround applied.
 * "Enable SDL" is never reset to `0`, which would disable a working backend.
 *
 * WPF's hardware-accelerated renderer uses a D3D9/OpenGL path that renders
 * black, flickering windows on Wine (seen in BeyondEditor, whose UI only
 * repaints hovered buttons). Disabling WPF hardware acceleration forces its
 * software renderer and does not affect non-WPF (for example Unity) processes.
 */
export function buildWinePropsScript(props: WineProps): string {
  const controllerFix = props.gameControllerFix
    ? `reg add "HKLM\\System\\CurrentControlSet\\Services\\winebus" /v "Enable SDL" /t REG_DWORD /d 1 /f
`
    : "";

  const crossarchReg = props.crossarchManaged
    ? `reg add "HKLM\\Software\\Microsoft\\Wow64\\amd64" /ve /t REG_SZ /d ${
        props.useCrossarch ? "libcrossarchitecture.dll" : "xtajit64.dll"
      } /f
`
    : "";

  return `@echo off
cd "%~dp0"
reg add "HKEY_CURRENT_USER\\Software\\Wine\\Mac Driver" /v RetinaMode /t REG_SZ /d ${
    props.retina ? "y" : "n"
  } /f
reg add "HKEY_CURRENT_USER\\Software\\Wine\\Mac Driver" /v LeftCommandIsCtrl /t REG_SZ /d ${
    props.leftCmd ? "y" : "n"
  } /f
reg add "HKLM\\System\\CurrentControlSet\\Services\\winebus" /v DisableHidraw /t REG_DWORD /d ${
    props.gameControllerFix ? 1 : 0
  } /f
reg add "HKEY_CURRENT_USER\\Software\\Microsoft\\Avalon.Graphics" /v "DisableHWAcceleration" /t REG_DWORD /d 1 /f
${controllerFix}${crossarchReg}exit /b 0
`;
}
