import { readBinary, removeFileIfExists, resolve } from "@platform/neutralino";
import { hkrpgCatalogIcon } from "./hkrpg-catalog";
import { hkrpgIconKind, hkrpgIconPath } from "./hkrpg-icons";
import {
  detectImageMime,
  ensureVersionedCacheDir,
  fetchIconWithCurl,
  iconObjectUrl,
} from "./icon-cache";
import { resolveWikiArtifactSet, resolveWikiIcon } from "./wiki-catalog";

const cacheDir = "pull-analysis-hkrpg-wiki-portraits";
const legacyBases = [
  "https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/",
  "https://gh-proxy.com/https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/",
  "https://vizualabstract.github.io/StarRailStaticAPI/assets/",
];
const images = new Map<string, Promise<string | undefined>>();
const downloads = new Map<string, Promise<ArrayBuffer | undefined>>();
const queue: Array<{
  itemId: string;
  name?: string;
  lang?: string;
  complete: (data: ArrayBuffer | undefined) => void;
}> = [];
const parallelDownloads = 3;
let workers = 0;

const relicImages = new Map<string, Promise<string | undefined>>();
const relicDownloads = new Map<string, Promise<ArrayBuffer | undefined>>();
const relicQueue: Array<{
  cacheKey: string;
  iconPath: string;
  setName?: string;
  slotNumber?: number;
  lang?: string;
  complete: (data: ArrayBuffer | undefined) => void;
}> = [];
const parallelRelicDownloads = 2;
let relicWorkers = 0;

// Legacy mirrors race each other so a blocked host does not delay every icon;
// the first valid image wins and the remaining requests are aborted. They are
// only used when the bundled map and official Wiki lookup both fail.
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
          return detectImageMime(data) ? data : undefined;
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

async function resolveOfficialIcon(
  itemId: string,
  name?: string,
  lang?: string
) {
  const bundled = hkrpgCatalogIcon(itemId);
  if (bundled) return bundled;
  const kind = hkrpgIconKind(itemId);
  if (!kind) return;
  return resolveWikiIcon({
    game: "hkrpg",
    kind,
    itemId,
    name,
    lang,
  }).catch(() => undefined);
}

async function downloadIcon(itemId: string, name?: string, lang?: string) {
  await ensureVersionedCacheDir(cacheDir);
  const path = `${cacheDir}/${itemId}.img`;
  const pending = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    const officialURL = await resolveOfficialIcon(itemId, name, lang);
    if (officialURL) {
      try {
        const data = await fetchIconWithCurl(officialURL, pending);
        if (data) {
          await Neutralino.filesystem.moveFile(resolve(pending), resolve(path));
          return data;
        }
      } catch {
        // Fall through to the legacy mirror.
      }
      await removeFileIfExists(pending).catch(() => undefined);
    }
    const legacyPath = hkrpgIconPath(itemId);
    if (!legacyPath) return;
    const legacy = await fetchLegacyIcon(legacyPath);
    if (!legacy) return;
    // Legacy mirror images stay in memory only so a later launch can upgrade
    // them to the official image.
    return legacy;
  } finally {
    await removeFileIfExists(pending).catch(() => undefined);
  }
}

async function downloadRelicIcon(params: {
  cacheKey: string;
  iconPath: string;
  setName?: string;
  slotNumber?: number;
  lang?: string;
}) {
  await ensureVersionedCacheDir(cacheDir);
  const path = `${cacheDir}/${params.cacheKey}`;
  const pending = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    if (params.setName && params.slotNumber) {
      const set = await resolveWikiArtifactSet(
        "hkrpg",
        params.setName,
        params.lang
      ).catch(() => undefined);
      const list = set?.listIcons;
      if (list?.length) {
        let index = -1;
        if (
          list.length === 4 &&
          params.slotNumber >= 1 &&
          params.slotNumber <= 4
        ) {
          index = params.slotNumber - 1;
        } else if (
          list.length === 2 &&
          params.slotNumber >= 5 &&
          params.slotNumber <= 6
        ) {
          index = params.slotNumber - 5;
        } else if (list.length >= params.slotNumber) {
          index = params.slotNumber - 1;
        }
        const url = index >= 0 ? list[index] : undefined;
        if (url) {
          const data = await fetchIconWithCurl(url, pending);
          if (data) {
            await Neutralino.filesystem.moveFile(
              resolve(pending),
              resolve(path)
            );
            return data;
          }
        }
      }
    }
    return await fetchLegacyIcon(params.iconPath);
  } finally {
    await removeFileIfExists(pending).catch(() => undefined);
  }
}

function drainRelicDownloads() {
  while (relicWorkers < parallelRelicDownloads) {
    const work = relicQueue.shift();
    if (!work) return;
    relicWorkers++;
    void downloadRelicIcon(work)
      .catch(() => undefined)
      .then(data => {
        relicDownloads.delete(work.cacheKey);
        relicWorkers--;
        work.complete(data);
        drainRelicDownloads();
      });
  }
}

function queueRelicDownload(params: {
  cacheKey: string;
  iconPath: string;
  setName?: string;
  slotNumber?: number;
  lang?: string;
}) {
  const existing = relicDownloads.get(params.cacheKey);
  if (existing) return existing;
  const task = new Promise<ArrayBuffer | undefined>(complete => {
    relicQueue.push({ ...params, complete });
  });
  relicDownloads.set(params.cacheKey, task);
  drainRelicDownloads();
  return task;
}

function relicCacheKey(iconPath: string) {
  const clean = iconPath.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `relic-${clean}.img`;
}

export function readCachedHkrpgRelicPortrait(
  iconPath: string,
  options: { setName?: string; slotNumber?: number; lang?: string } = {}
) {
  const path = iconPath.trim();
  if (!path) return;
  const cacheKey = relicCacheKey(path);
  const loaded = relicImages.get(cacheKey);
  if (loaded) return loaded;
  const current = (async () => {
    await ensureVersionedCacheDir(cacheDir);
    const file = `${cacheDir}/${cacheKey}`;
    const cached = await readBinary(file).catch(() => undefined);
    if (cached) {
      if (detectImageMime(cached)) return iconObjectUrl(cached);
      await removeFileIfExists(file).catch(() => undefined);
    }
    const data = await queueRelicDownload({
      cacheKey,
      iconPath: path,
      setName: options.setName,
      slotNumber: options.slotNumber,
      lang: options.lang,
    });
    return data ? iconObjectUrl(data) : undefined;
  })().catch(() => undefined);
  relicImages.set(cacheKey, current);
  void current.then(url => {
    if (!url) relicImages.delete(cacheKey);
  });
  return current;
}

function drainDownloads() {
  while (workers < parallelDownloads) {
    const work = queue.shift();
    if (!work) return;
    workers++;
    void downloadIcon(work.itemId, work.name, work.lang)
      .catch(() => undefined)
      .then(data => {
        downloads.delete(work.itemId);
        workers--;
        work.complete(data);
        drainDownloads();
      });
  }
}

function queueDownload(itemId: string, name?: string, lang?: string) {
  const existing = downloads.get(itemId);
  if (existing) return existing;
  const task = new Promise<ArrayBuffer | undefined>(complete => {
    queue.push({ itemId, name, lang, complete });
  });
  downloads.set(itemId, task);
  drainDownloads();
  return task;
}

async function loadIcon(itemId: string, name?: string, lang?: string) {
  await ensureVersionedCacheDir(cacheDir);
  const path = `${cacheDir}/${itemId}.img`;
  const cached = await readBinary(path).catch(() => undefined);
  if (cached) {
    if (detectImageMime(cached)) return cached;
    await removeFileIfExists(path).catch(() => undefined);
  }
  return queueDownload(itemId, name, lang);
}

export function readCachedHkrpgPortrait(
  itemId: string,
  name?: string,
  lang?: string
) {
  if (!hkrpgIconKind(itemId)) return;
  const loaded = images.get(itemId);
  if (loaded) return loaded;
  const current = loadIcon(itemId, name, lang)
    .then(data => (data ? iconObjectUrl(data) : undefined))
    .catch(() => undefined);
  images.set(itemId, current);
  void current.then(url => {
    if (!url) images.delete(itemId);
  });
  return current;
}
