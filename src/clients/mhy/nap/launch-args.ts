export interface NapResolutionArgsConfig {
  resolutionCustom?: boolean;
  resolutionWidth?: string | number;
  resolutionHeight?: string | number;
}

function parsePositiveDimension(
  raw: string | number | undefined
): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  return String(value);
}

export function buildNapLaunchArgs(
  config: NapResolutionArgsConfig,
  useD3D12: boolean
): string[] {
  const args: string[] = [];
  if (config.resolutionCustom) {
    const width = parsePositiveDimension(config.resolutionWidth);
    const height = parsePositiveDimension(config.resolutionHeight);
    if (width && height) {
      args.push("-screen-width", width);
      args.push("-screen-height", height);
      args.push("-screen-fullscreen", "0");
    }
  }
  if (useD3D12) {
    args.push("-use-d3d12");
  }
  return args;
}

// Unity stores these values under keys that contain spaces, e.g.
// "Screenmanager Resolution Width_h<hash>". Only revert non-default
// Screenmanager display keys, never unrelated registry values.
const DISPLAY_REGISTRY_KEY_RE =
  /^(Screenmanager (?:Is )?Fullscreen mode_h\d+|Screenmanager Resolution (?:Width|Height|Use Native)_h\d+|Screenmanager Resolution_h\d+)\s+REG_[A-Z_]+\s+\S/;

export function parseNapDisplayRegistryKeys(output: string): string[] {
  const keys: string[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const match = DISPLAY_REGISTRY_KEY_RE.exec(rawLine.trim());
    if (match && !keys.includes(match[1])) {
      keys.push(match[1]);
    }
  }
  return keys;
}
