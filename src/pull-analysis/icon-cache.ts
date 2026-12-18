import { readBinary, resolve, stats, writeBinary } from "@platform/neutralino";
import { exec2 } from "@runtime/command-runner";
import { CURRENT_YAAGL_VERSION } from "../constants/version";

export const maxIconBytes = 1024 * 1024;

export type IconMime = "image/png" | "image/gif" | "image/webp";

const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10];
const pngTrailer = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];
const gifHeader87 = [71, 73, 70, 56, 55, 97];
const gifHeader89 = [71, 73, 70, 56, 57, 97];

function startsWith(bytes: Uint8Array, signature: readonly number[]) {
  return signature.every((value, index) => bytes[index] === value);
}

export function detectImageMime(data: ArrayBuffer): IconMime | undefined {
  const bytes = new Uint8Array(data);
  if (bytes.length < 14 || bytes.length > maxIconBytes) return undefined;
  if (startsWith(bytes, pngHeader)) {
    if (bytes.length < 45) return undefined;
    return pngTrailer.every(
      (value, index) =>
        bytes[bytes.length - pngTrailer.length + index] === value
    )
      ? "image/png"
      : undefined;
  }
  if (startsWith(bytes, gifHeader87) || startsWith(bytes, gifHeader89)) {
    return bytes[bytes.length - 1] === 0x3b ? "image/gif" : undefined;
  }
  if (
    startsWith(bytes, [82, 73, 70, 70]) &&
    bytes[8] === 87 &&
    bytes[9] === 69 &&
    bytes[10] === 66 &&
    bytes[11] === 80
  ) {
    if (new DataView(data).getUint32(4, true) !== bytes.length - 8)
      return undefined;
    const chunk = String.fromCharCode(
      bytes[12],
      bytes[13],
      bytes[14],
      bytes[15]
    );
    return chunk === "VP8 " || chunk === "VP8L" || chunk === "VP8X"
      ? "image/webp"
      : undefined;
  }
  return undefined;
}

export function iconObjectUrl(data: ArrayBuffer) {
  const mime = detectImageMime(data);
  if (!mime) return;
  return URL.createObjectURL(new Blob([data], { type: mime }));
}

const versionedDirectories = new Map<string, Promise<void>>();

export function ensureVersionedCacheDir(cacheDir: string) {
  const existing = versionedDirectories.get(cacheDir);
  if (existing) return existing;
  const pending = (async () => {
    try {
      await Neutralino.filesystem.createDirectory(resolve(cacheDir));
    } catch {
      // Directory may already exist.
    }
    const marker = `${cacheDir}/.launcher-version`;
    let storedVersion: string | undefined;
    try {
      storedVersion = await Neutralino.filesystem.readFile(resolve(marker));
    } catch {
      // Missing marker means the cache predates version tracking.
    }
    if (storedVersion === CURRENT_YAAGL_VERSION) return;
    try {
      const entries = await Neutralino.filesystem.readDirectory(
        resolve(cacheDir)
      );
      for (const entry of entries) {
        if (entry.entry === ".launcher-version") continue;
        await Neutralino.filesystem
          .removeFile(resolve(`${cacheDir}/${entry.entry}`))
          .catch(() => undefined);
      }
    } catch {
      // Empty or unavailable cache directory.
    }
    try {
      await Neutralino.filesystem.writeFile(
        resolve(marker),
        CURRENT_YAAGL_VERSION
      );
    } catch {
      // Version tracking is best effort.
    }
  })();
  versionedDirectories.set(cacheDir, pending);
  return pending;
}

export async function fetchIconWithCurl(
  url: string,
  pendingPath: string,
  timeoutSeconds = 15,
  userAgent?: string
) {
  await exec2([
    "/usr/bin/curl",
    "--disable",
    "--fail",
    "--silent",
    "--show-error",
    "--globoff",
    "--proto",
    "=https",
    "--proto-redir",
    "=https",
    "--max-time",
    String(timeoutSeconds),
    "--max-filesize",
    String(maxIconBytes),
    ...(userAgent ? ["--user-agent", userAgent] : []),
    "--output",
    resolve(pendingPath),
    url,
  ]);
  const { size } = await stats(pendingPath);
  if (size < 12 || size > maxIconBytes) return;
  const data = await readBinary(pendingPath);
  return detectImageMime(data) ? data : undefined;
}

export async function writeIconToCache(
  cacheDir: string,
  file: string,
  pendingPath: string,
  data?: ArrayBuffer
) {
  await ensureVersionedCacheDir(cacheDir);
  if (data) await writeBinary(pendingPath, data);
  await Neutralino.filesystem.moveFile(
    resolve(pendingPath),
    resolve(`${cacheDir}/${file}`)
  );
}
