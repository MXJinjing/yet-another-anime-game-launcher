import { basename } from "path-browserify";
import {
  readBinary,
  removeFileIfExists,
  resolve,
  stats,
  writeBinary,
} from "@platform/neutralino";
import { exec2 } from "@runtime/command-runner";
import { hkrpgWiki } from "@src/constants/yaaglm-config.secret.json";
import { hkrpgIconPath } from "./hkrpg-icons";
import { resolveHkrpgWikiIcon } from "./hkrpg-wiki";

const cacheDir = "pull-analysis-hkrpg-wiki-portraits";
const maxBytes = 1024 * 1024;
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
const pngEnd = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];
const wikiUserAgent =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Safari/537.36 Edg/112.0.1722.46";
const legacyBases = [
  "https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/",
  "https://gh-proxy.com/https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/",
  "https://vizualabstract.github.io/StarRailStaticAPI/assets/",
];
const images = new Map<string, Promise<string | undefined>>();
const downloads = new Map<string, Promise<ArrayBuffer | undefined>>();
const queue: Array<{
  itemId: string;
  path: string;
  file: string;
  name?: string;
  complete: (data: ArrayBuffer | undefined) => void;
}> = [];
const parallelDownloads = 3;
let workers = 0;
let cacheDirectory: Promise<void> | undefined;

function isPng(data: ArrayBuffer) {
  const bytes = new Uint8Array(data);
  return (
    bytes.length >= 45 &&
    bytes.length <= maxBytes &&
    pngSignature.every((value, index) => bytes[index] === value) &&
    pngEnd.every(
      (value, index) => bytes[bytes.length - pngEnd.length + index] === value
    )
  );
}

async function fetchOfficialIcon(url: string, pending: string) {
  await exec2([
    "/usr/bin/curl",
    "--disable",
    "--fail",
    "--silent",
    "--show-error",
    "--location",
    "--globoff",
    "--proto",
    "=https",
    "--max-time",
    "15",
    "--max-filesize",
    String(maxBytes),
    "--header",
    "Accept: image/png,image/*;q=0.8",
    "--header",
    `Referer: ${hkrpgWiki.referer}`,
    "--user-agent",
    wikiUserAgent,
    "--output",
    resolve(pending),
    url,
  ]);
  const { size } = await stats(pending);
  if (size < 45 || size > maxBytes) return;
  const data = await readBinary(pending);
  return isPng(data) ? data : undefined;
}

// Legacy mirrors race each other so a blocked host does not delay every icon;
// the first valid image wins and the remaining requests are aborted. They are
// only used when the official Wiki catalog cannot resolve the item.
async function fetchLegacyIcon(icon: string) {
  const controllers = legacyBases.map(() => new AbortController());
  const timers = controllers.map(controller =>
    setTimeout(() => controller.abort(), 8000)
  );
  return new Promise<ArrayBuffer | undefined>(complete => {
    let settled = false;
    let remaining = legacyBases.length;
    const finish = (data: ArrayBuffer | undefined) => {
      if (settled) return;
      settled = true;
      controllers.forEach(controller => controller.abort());
      timers.forEach(timer => clearTimeout(timer));
      complete(data);
    };
    legacyBases.forEach((base, index) => {
      void fetch(new URL(icon, base), {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: controllers[index].signal,
      })
        .then(async response => {
          if (!response.ok) return;
          const data = await response.arrayBuffer();
          return isPng(data) ? data : undefined;
        })
        .then(data => {
          if (data) finish(data);
        })
        .catch(() => undefined)
        .finally(() => {
          remaining--;
          if (remaining === 0) finish(undefined);
        });
    });
  });
}

async function downloadIcon(itemId: string, icon: string, name?: string) {
  const file = basename(icon);
  cacheDirectory ??= Neutralino.filesystem
    .createDirectory(resolve(cacheDir))
    .catch(() => undefined);
  await cacheDirectory;
  const path = `${cacheDir}/${file}`;
  const pending = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    const officialURL = await resolveHkrpgWikiIcon(itemId, name).catch(
      () => undefined
    );
    if (officialURL) {
      try {
        const data = await fetchOfficialIcon(officialURL, pending);
        if (data) {
          await Neutralino.filesystem.moveFile(resolve(pending), resolve(path));
          return data;
        }
      } catch {
        await removeFileIfExists(pending).catch(() => undefined);
      }
    }
    const legacy = await fetchLegacyIcon(icon);
    if (!legacy) return;
    await writeBinary(pending, legacy);
    await Neutralino.filesystem.moveFile(resolve(pending), resolve(path));
    return legacy;
  } finally {
    await removeFileIfExists(pending).catch(() => undefined);
  }
}

function drainDownloads() {
  while (workers < parallelDownloads) {
    const work = queue.shift();
    if (!work) return;
    workers++;
    void downloadIcon(work.itemId, work.path, work.name)
      .catch(() => undefined)
      .then(data => {
        downloads.delete(work.file);
        workers--;
        work.complete(data);
        drainDownloads();
      });
  }
}

function queueDownload(
  itemId: string,
  path: string,
  file: string,
  name?: string
) {
  const existing = downloads.get(file);
  if (existing) return existing;
  const task = new Promise<ArrayBuffer | undefined>(complete => {
    queue.push({ itemId, path, file, name, complete });
  });
  downloads.set(file, task);
  drainDownloads();
  return task;
}

async function loadIcon(
  itemId: string,
  path: string,
  file: string,
  name?: string
) {
  const cached = await readBinary(`${cacheDir}/${file}`).catch(() => undefined);
  return cached && isPng(cached)
    ? cached
    : queueDownload(itemId, path, file, name);
}

export function readCachedHkrpgPortrait(icon: string, name?: string) {
  const path = hkrpgIconPath(icon);
  if (!path) return;
  const file = basename(path);
  const loaded = images.get(file);
  if (loaded) return loaded;
  const current = loadIcon(icon, path, file, name)
    .then(data =>
      data
        ? URL.createObjectURL(new Blob([data], { type: "image/png" }))
        : undefined
    )
    .catch(() => undefined);
  images.set(file, current);
  void current.then(url => {
    if (!url) images.delete(file);
  });
  return current;
}
