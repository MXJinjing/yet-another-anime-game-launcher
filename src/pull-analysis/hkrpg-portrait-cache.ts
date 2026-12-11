import { basename } from "path-browserify";
import {
  readBinary,
  removeFileIfExists,
  resolve,
  writeBinary,
} from "@platform/neutralino";
import { hkrpgIconPath } from "./hkrpg-icons";

const cacheDir = "pull-analysis-hkrpg-portraits";
const maxBytes = 1024 * 1024;
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
const pngEnd = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 130];
const bases = [
  "https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/",
  "https://gh-proxy.com/https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/",
  "https://vizualabstract.github.io/StarRailStaticAPI/assets/",
];
const images = new Map<string, Promise<string | undefined>>();
const downloads = new Map<string, Promise<ArrayBuffer | undefined>>();
const queue: Array<{
  icon: string;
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

// Mirrors race each other so a blocked host does not delay every icon; the
// first valid image wins and the remaining requests are aborted.
async function fetchIcon(icon: string) {
  const controllers = bases.map(() => new AbortController());
  const timers = controllers.map(controller =>
    setTimeout(() => controller.abort(), 8000)
  );
  return new Promise<ArrayBuffer | undefined>(complete => {
    let settled = false;
    let remaining = bases.length;
    const finish = (data: ArrayBuffer | undefined) => {
      if (settled) return;
      settled = true;
      controllers.forEach(controller => controller.abort());
      timers.forEach(timer => clearTimeout(timer));
      complete(data);
    };
    bases.forEach((base, index) => {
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

async function downloadIcon(icon: string) {
  const file = basename(icon);
  const data = await fetchIcon(icon);
  if (!data) return;
  cacheDirectory ??= Neutralino.filesystem
    .createDirectory(resolve(cacheDir))
    .catch(() => undefined);
  await cacheDirectory;
  const path = `${cacheDir}/${file}`;
  const pending = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await writeBinary(pending, data);
    await Neutralino.filesystem.moveFile(resolve(pending), resolve(path));
  } finally {
    await removeFileIfExists(pending).catch(() => undefined);
  }
  return data;
}

function drainDownloads() {
  while (workers < parallelDownloads) {
    const work = queue.shift();
    if (!work) return;
    workers++;
    void downloadIcon(work.icon)
      .catch(() => undefined)
      .then(data => {
        downloads.delete(work.icon);
        workers--;
        work.complete(data);
        drainDownloads();
      });
  }
}

function queueDownload(icon: string) {
  const existing = downloads.get(icon);
  if (existing) return existing;
  const task = new Promise<ArrayBuffer | undefined>(complete => {
    queue.push({ icon, complete });
  });
  downloads.set(icon, task);
  drainDownloads();
  return task;
}

async function loadIcon(icon: string) {
  const file = basename(icon);
  const cached = await readBinary(`${cacheDir}/${file}`).catch(() => undefined);
  return cached && isPng(cached) ? cached : queueDownload(icon);
}

export function readCachedHkrpgPortrait(icon: string) {
  const path = hkrpgIconPath(icon);
  if (!path) return;
  const loaded = images.get(path);
  if (loaded) return loaded;
  const current = loadIcon(path)
    .then(data =>
      data
        ? URL.createObjectURL(new Blob([data], { type: "image/png" }))
        : undefined
    )
    .catch(() => undefined);
  images.set(path, current);
  void current.then(url => {
    if (!url) images.delete(path);
  });
  return current;
}
