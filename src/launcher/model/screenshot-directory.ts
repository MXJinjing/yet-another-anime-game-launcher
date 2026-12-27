import { join } from "path-browserify";

export function screenshotDirectoryPath(
  clientId: string,
  installDir: string | undefined | null
): string | undefined {
  if (!installDir) return undefined;
  if (clientId.startsWith("hkrpg")) {
    return join(installDir, "StarRail_Data/ScreenShots");
  }
  if (clientId.startsWith("hk4e") || clientId.startsWith("nap")) {
    return join(installDir, "ScreenShot");
  }
  return undefined;
}
