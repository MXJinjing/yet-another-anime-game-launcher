import {
  readBinary,
  removeFileIfExists,
  resolve,
  writeBinary,
} from "@platform/neutralino";
import {
  detectImageMime,
  ensureVersionedCacheDir,
  fetchIconWithCurl,
  iconObjectUrl,
  maxIconBytes,
} from "../pull-analysis/icon-cache";
import { napAgentIcons } from "./nap-icons";

const cacheDir = "roster-analysis-nap-portraits";
const portraitBase = "https://enka.network/ui/zzz/";
const images = new Map<string, Promise<string | undefined>>();
const downloads = new Map<string, Promise<ArrayBuffer | undefined>>();
const queue: Array<{
  agentId: string;
  complete: (data: ArrayBuffer | undefined) => void;
}> = [];
const parallelDownloads = 3;
let workers = 0;

async function fetchPortrait(url: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (!response.ok) return;
    const data = await response.arrayBuffer();
    if (data.byteLength > maxIconBytes) return;
    return detectImageMime(data) ? data : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

async function cacheImage(path: string, pending: string, data: ArrayBuffer) {
  try {
    await writeBinary(pending, data);
    await Neutralino.filesystem.moveFile(resolve(pending), resolve(path));
  } catch {
    // A valid image still renders from memory when local caching is unavailable.
  }
}

async function downloadPortrait(agentId: string) {
  const files = napAgentIcons[agentId];
  if (!files) return;
  await ensureVersionedCacheDir(cacheDir);
  const path = `${cacheDir}/${agentId}.img`;
  const pending = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    const candidates = [...new Set([files.circle, files.image])].filter(
      Boolean
    );
    for (const file of candidates) {
      const url = new URL(file, portraitBase).href;
      let data = await fetchPortrait(url);
      if (!data) {
        try {
          data = await fetchIconWithCurl(url, pending, 10, "Mozilla/5.0");
        } catch {
          data = undefined;
        }
      }
      if (!data) continue;
      await cacheImage(path, pending, data);
      return data;
    }
  } finally {
    await removeFileIfExists(pending).catch(() => undefined);
  }
}

function drainDownloads() {
  while (workers < parallelDownloads) {
    const work = queue.shift();
    if (!work) return;
    workers++;
    void downloadPortrait(work.agentId)
      .catch(() => undefined)
      .then(data => {
        downloads.delete(work.agentId);
        workers--;
        work.complete(data);
        drainDownloads();
      });
  }
}

function queueDownload(agentId: string) {
  const existing = downloads.get(agentId);
  if (existing) return existing;
  const task = new Promise<ArrayBuffer | undefined>(complete => {
    queue.push({ agentId, complete });
  });
  downloads.set(agentId, task);
  drainDownloads();
  return task;
}

export function readCachedNapPortrait(agentId?: string) {
  if (!agentId || !napAgentIcons[agentId]) return;
  const loaded = images.get(agentId);
  if (loaded) return loaded;
  const current = (async () => {
    await ensureVersionedCacheDir(cacheDir);
    const path = `${cacheDir}/${agentId}.img`;
    const cached = await readBinary(path).catch(() => undefined);
    if (cached && detectImageMime(cached)) return iconObjectUrl(cached);
    if (cached) await removeFileIfExists(path).catch(() => undefined);
    const data = await queueDownload(agentId);
    return data ? iconObjectUrl(data) : undefined;
  })().catch(() => undefined);
  images.set(agentId, current);
  void current.then(url => {
    if (!url) images.delete(agentId);
  });
  return current;
}
