export type SandboxRegion = "CN" | "OS";

export type OfficialSandboxPackage = {
  version: string;
  url: string;
  md5: string;
  size: number;
};

export const SANDBOX_FOLDER_NAME = "BeyondAssets";
export const SANDBOX_VERSION_FILENAME = "beyond_pkg_version";
export const SANDBOX_EXE_RELATIVE_PATH =
  "BeyondAssets/BeyondAssistEditor/BeyondEditor.exe";
export const SANDBOX_STAGE_FOLDER_NAME = ".yaaglm-sandbox-update";

const WPF_PACKAGES_BASE_URL: Record<SandboxRegion, string> = {
  CN: "https://hyp-api.mih" + "oyo.com/hyp/hyp-connect/api",
  OS: "https://sg-hyp-api.hoy" + "overse.com/hyp/hyp-connect/api",
};

const WPF_PACKAGES_LAUNCHER_ID: Record<SandboxRegion, string> = {
  CN: "jGHBHlcOq1",
  OS: "VYTpXlbWo8",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isSandboxClientId(clientId: string | undefined): boolean {
  return (clientId ?? "").toLowerCase().startsWith("hk4e");
}

export function sandboxRegionForClientId(
  clientId: string | undefined
): SandboxRegion | undefined {
  const id = (clientId ?? "").toLowerCase();
  if (!isSandboxClientId(id)) return undefined;
  if (id.endsWith("cn")) return "CN";
  if (id.endsWith("os")) return "OS";
  return undefined;
}

export function sandboxBizForRegion(region: SandboxRegion): string {
  return region === "CN" ? "hk4e_cn" : "hk4e_global";
}

export function buildWpfPackagesUrl(region: SandboxRegion): string {
  const language = region === "CN" ? "zh-cn" : "en-us";
  return `${WPF_PACKAGES_BASE_URL[region]}/getWPFPackages?launcher_id=${WPF_PACKAGES_LAUNCHER_ID[region]}&language=${language}`;
}

export function isValidSandboxVersion(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    /^\d+(?:\.\d+){1,5}$/.test(value.trim())
  );
}

/** Extracts the official sandbox package for a region from getWPFPackages. */
export function parseWpfPackagesResponse(
  raw: unknown,
  region: SandboxRegion
): OfficialSandboxPackage {
  if (!isRecord(raw)) {
    throw new Error("Invalid getWPFPackages response");
  }
  if (typeof raw.retcode === "number" && raw.retcode !== 0) {
    throw new Error(
      `getWPFPackages failed (retcode ${raw.retcode}): ${String(
        raw.message ?? ""
      )}`
    );
  }
  const data = isRecord(raw.data) ? raw.data : undefined;
  const entries = Array.isArray(data?.wpf_packages) ? data.wpf_packages : [];
  const expectedBiz = sandboxBizForRegion(region);
  const entry = entries.find(candidate => {
    if (!isRecord(candidate)) return false;
    const game = candidate.game;
    const biz =
      typeof game === "string" ? game : isRecord(game) ? game.biz : undefined;
    return biz === expectedBiz;
  });
  const pkg =
    isRecord(entry) && isRecord(entry.wpf_package)
      ? entry.wpf_package
      : undefined;
  if (!pkg) {
    throw new Error("Official sandbox package is not available");
  }

  const version = typeof pkg.version === "string" ? pkg.version.trim() : "";
  if (!isValidSandboxVersion(version)) {
    throw new Error("Official sandbox package version is invalid");
  }

  const url = typeof pkg.url === "string" ? pkg.url.trim() : "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("unsupported protocol");
    }
  } catch {
    throw new Error("Official sandbox package URL is invalid");
  }

  const rawMd5 =
    typeof pkg.md5 === "string" ? pkg.md5.trim().toLowerCase() : "";
  if (!/^[0-9a-f]{32}$/.test(rawMd5)) {
    throw new Error("Official sandbox package MD5 is invalid");
  }

  const size =
    typeof pkg.size === "string" || typeof pkg.size === "number"
      ? Number(pkg.size)
      : NaN;
  if (
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > 20 * 1024 * 1024 * 1024
  ) {
    throw new Error("Official sandbox package size is invalid");
  }

  return { version, url, md5: rawMd5, size };
}

export function parseWpfVersionFromConfig(
  text: string | undefined
): string | undefined {
  if (!text) return undefined;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) {
      continue;
    }
    const match = /^wpf_version\s*=\s*([^\s#;]+)/.exec(trimmed);
    if (match && isValidSandboxVersion(match[1])) {
      return match[1];
    }
  }
  return undefined;
}

/**
 * Writes `wpf_version` into the game config.ini without disturbing other keys
 * or the file's existing line endings (CRLF or LF).
 */
export function updateWpfVersionInConfig(
  text: string | undefined,
  version: string
): string {
  if (!isValidSandboxVersion(version)) {
    throw new Error(`Invalid sandbox version: ${version}`);
  }
  const normalizedVersion = version.trim();
  if (!text) {
    return `wpf_version=${normalizedVersion}\n`;
  }
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const pattern = /^(\s*)wpf_version\s*=/;
  const out: string[] = [];
  let replaced = false;
  for (const line of lines) {
    if (pattern.test(line)) {
      if (!replaced) {
        const indent = pattern.exec(line)?.[1] ?? "";
        out.push(`${indent}wpf_version=${normalizedVersion}`);
        replaced = true;
      }
      continue;
    }
    out.push(line);
  }
  if (!replaced) {
    if (out[out.length - 1] === "") {
      out.splice(out.length - 1, 0, `wpf_version=${normalizedVersion}`);
    } else {
      out.push(`wpf_version=${normalizedVersion}`);
    }
  }
  return out.join(newline);
}

export type SandboxManifestEntry = {
  /** Relative file path under the game directory (BeyondAssets/...). */
  path: string;
  md5: string;
  fileSize: number;
};

export const SANDBOX_MANIFEST_MAX_BYTES = 8 * 1024 * 1024;
export const SANDBOX_MANIFEST_MAX_FILES = 20000;
const SANDBOX_MANIFEST_MAX_LINE_LENGTH = 65536;
const SANDBOX_MANIFEST_MAX_TOTAL_BYTES = 4 * 1024 * 1024 * 1024;

/**
 * Parses `beyond_pkg_version` (JSON Lines) and validates paths, digests and
 * sizes so manifest entries can never escape BeyondAssets or traverse upward.
 */
export function parseSandboxManifest(text: string): SandboxManifestEntry[] {
  if (!text || text.length > SANDBOX_MANIFEST_MAX_BYTES) {
    throw new Error("Invalid sandbox manifest size");
  }
  const lines = text.split("\n").filter(line => line.trim().length > 0);
  if (lines.length === 0 || lines.length > SANDBOX_MANIFEST_MAX_FILES) {
    throw new Error("Invalid sandbox manifest file count");
  }
  const seen = new Set<string>();
  const entries: SandboxManifestEntry[] = [];
  let totalBytes = 0;

  for (const line of lines) {
    if (line.length > SANDBOX_MANIFEST_MAX_LINE_LENGTH) {
      throw new Error("Sandbox manifest line is too long");
    }
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new Error("Invalid JSON in sandbox manifest");
    }
    if (!isRecord(raw)) {
      throw new Error("Invalid entry in sandbox manifest");
    }
    const remoteName =
      typeof raw.remoteName === "string" ? raw.remoteName.trim() : "";
    const md5 = typeof raw.md5 === "string" ? raw.md5.trim().toLowerCase() : "";
    const fileSize = raw.fileSize;

    if (
      !remoteName ||
      remoteName.startsWith("/") ||
      remoteName.includes("\0") ||
      !/^[0-9a-f]{32}$/.test(md5) ||
      typeof fileSize !== "number" ||
      !Number.isSafeInteger(fileSize) ||
      fileSize < 0 ||
      fileSize > SANDBOX_MANIFEST_MAX_TOTAL_BYTES
    ) {
      throw new Error(`Invalid sandbox manifest entry: ${remoteName}`);
    }

    const normalized = remoteName.replace(/\\/g, "/");
    const parts = normalized.split("/");
    if (
      parts.length < 2 ||
      parts[0]?.toLowerCase() !== SANDBOX_FOLDER_NAME.toLowerCase() ||
      parts.some(p => p === "" || p === "." || p === ".." || p.includes(":"))
    ) {
      throw new Error(`Unsafe sandbox manifest path: ${remoteName}`);
    }

    const path = parts.join("/");
    const key = path.toLowerCase();
    if (seen.has(key)) {
      throw new Error(`Duplicate sandbox manifest path: ${path}`);
    }
    seen.add(key);
    totalBytes += fileSize;
    if (totalBytes > SANDBOX_MANIFEST_MAX_TOTAL_BYTES) {
      throw new Error("Sandbox manifest exceeds size limit");
    }
    entries.push({ path, md5, fileSize });
  }
  return entries;
}
