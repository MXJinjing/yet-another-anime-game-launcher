import {
  readBinary,
  removeFileIfExists,
  resolve,
  writeBinary,
} from "@platform/neutralino";
import { hk4ePortraitBase } from "@src/constants/yaaglm-config.secret.json";
import {
  hk4eIconFile,
  hk4eWikiPortraitUrl,
  initialCatalog,
} from "./hk4e-catalog";
import {
  detectImageMime,
  ensureVersionedCacheDir,
  fetchIconWithCurl,
  iconObjectUrl,
  maxIconBytes,
} from "./icon-cache";
import { readGachaArchive } from "./local";
import { hk4eArtifactSet } from "./hk4e-artifacts";
import {
  hk4eWikiKind,
  resolveWikiArtifactSet,
  resolveWikiIcon,
  type WikiArtifactSlot,
} from "./wiki-catalog";

const cacheDir = "pull-analysis-hk4e-portraits";
const portraitMirrorBase = "https://enka.network/ui/";
const portraitYattaBase = "https://gi.yatta.moe/assets/UI/";

export function hk4eDirectPortraitUrls(file: string) {
  const valid = hk4eIconFile(file);
  if (!valid) return [];
  const category = valid.startsWith("UI_AvatarIcon_")
    ? "character_icon"
    : "equip";
  return [
    new URL(valid, portraitMirrorBase).href,
    new URL(valid, portraitYattaBase).href,
    new URL(`${category}/${valid}`, hk4ePortraitBase).href,
  ];
}
const images = new Map<string, Promise<string | undefined>>();
const downloads = new Map<string, Promise<ArrayBuffer | undefined>>();
type PortraitSource =
  | { type: "icon"; file: string }
  | { type: "wiki"; itemId: string; name?: string; lang?: string }
  | {
      type: "artifact";
      file: string;
      setId: string;
      slot: WikiArtifactSlot;
      lang?: string;
    };
type PortraitRequest = {
  cacheKey: string;
  source: PortraitSource;
};
type DownloadWork = {
  request: PortraitRequest;
  complete: (data: ArrayBuffer | undefined) => void;
};
const reportQueue: DownloadWork[] = [];
const backgroundQueue: DownloadWork[] = [];
const parallelDownloads = 3;
const parallelBackground = parallelDownloads - 1;
let workers = 0;
let maintenance: Promise<void> | undefined;

async function fetchPortrait(
  url: URL
): Promise<ArrayBuffer | "missing" | undefined> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (response.status === 404) return "missing";
    if (!response.ok || !response.body) return;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (
      let next = await reader.read();
      !next.done;
      next = await reader.read()
    ) {
      size += next.value.byteLength;
      if (size > maxIconBytes) {
        await reader.cancel();
        return;
      }
      chunks.push(next.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return detectImageMime(bytes.buffer) ? bytes.buffer : "missing";
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchMirrorPortrait(file: string) {
  const data = await fetchPortrait(new URL(file, portraitMirrorBase)).catch(
    () => undefined
  );
  return data && data !== "missing" ? data : undefined;
}

async function fetchDirectPortrait(file: string) {
  const category = file.startsWith("UI_AvatarIcon_")
    ? "character_icon"
    : "equip";
  const primary = await fetchPortrait(
    new URL(`${category}/${file}`, hk4ePortraitBase)
  ).catch(() => undefined);
  if (primary && primary !== "missing") return primary;
  return fetchMirrorPortrait(file);
}

async function cacheImage(path: string, pending: string, data?: ArrayBuffer) {
  try {
    if (data) await writeBinary(pending, data);
    await Neutralino.filesystem.moveFile(resolve(pending), resolve(path));
  } catch {
    // A valid image still renders from memory when local caching is unavailable.
  }
}

async function downloadRequest(request: PortraitRequest) {
  await ensureVersionedCacheDir(cacheDir);
  const path = `${cacheDir}/${request.cacheKey}`;
  const pending = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    if (request.source.type === "artifact") {
      const { file, setId, slot, lang } = request.source;
      const direct = await fetchMirrorPortrait(file);
      if (direct) {
        await cacheImage(path, pending, direct);
        return direct;
      }
      const set = hk4eArtifactSet(setId);
      if (!set) return;
      const entry = await resolveWikiArtifactSet("hk4e", set.name, lang).catch(
        () => undefined
      );
      const wikiURL = entry?.slotIcons?.[slot];
      if (!wikiURL) return;
      const data = await fetchIconWithCurl(wikiURL, pending).catch(
        () => undefined
      );
      if (!data) return;
      await cacheImage(path, pending);
      return data;
    }
    if (request.source.type === "icon") {
      const { file } = request.source;
      const direct = await fetchDirectPortrait(file);
      if (direct) {
        await cacheImage(path, pending, direct);
        return direct;
      }
      const wikiURL = hk4eWikiPortraitUrl(file);
      if (!wikiURL) return;
      const data = await fetchIconWithCurl(wikiURL, pending, 8).catch(
        () => undefined
      );
      if (!data) return;
      await cacheImage(path, pending);
      return data;
    }
    const { itemId, name, lang } = request.source;
    const kind = hk4eWikiKind(itemId);
    if (!kind || !name) return;
    const url = await resolveWikiIcon({
      game: "hk4e",
      kind,
      itemId,
      name,
      lang,
    }).catch(() => undefined);
    if (!url) return;
    const data = await fetchIconWithCurl(url, pending);
    if (!data) return;
    await cacheImage(path, pending);
    return data;
  } finally {
    await removeFileIfExists(pending).catch(() => undefined);
  }
}

function drainDownloads() {
  while (workers < parallelDownloads) {
    const work =
      reportQueue.shift() ??
      (workers < parallelBackground ? backgroundQueue.shift() : undefined);
    if (!work) return;
    workers++;
    void downloadRequest(work.request)
      .catch(() => undefined)
      .then(data => {
        downloads.delete(work.request.cacheKey);
        workers--;
        work.complete(data);
        drainDownloads();
      });
  }
}

function queueDownload(request: PortraitRequest, forReport: boolean) {
  const existing = downloads.get(request.cacheKey);
  if (existing) {
    const index = forReport
      ? backgroundQueue.findIndex(
          task => task.request.cacheKey === request.cacheKey
        )
      : -1;
    if (index >= 0) {
      reportQueue.push(...backgroundQueue.splice(index, 1));
      drainDownloads();
    }
    return existing;
  }
  const task = new Promise<ArrayBuffer | undefined>(complete => {
    (forReport ? reportQueue : backgroundQueue).push({ request, complete });
  });
  downloads.set(request.cacheKey, task);
  drainDownloads();
  return task;
}

async function loadRequest(request: PortraitRequest, forReport = false) {
  await ensureVersionedCacheDir(cacheDir);
  const path = `${cacheDir}/${request.cacheKey}`;
  const cached = await readBinary(path).catch(() => undefined);
  if (cached) {
    if (detectImageMime(cached)) return cached;
    await removeFileIfExists(path).catch(() => undefined);
  }
  return queueDownload(request, forReport);
}

export function maintainHk4ePortraits() {
  return (maintenance ??= (async () => {
    const requests: PortraitRequest[] = [];
    const seen = new Set<string>();
    const add = (request: PortraitRequest) => {
      if (seen.has(request.cacheKey)) return;
      seen.add(request.cacheKey);
      requests.push(request);
    };
    const byId = new Map(
      initialCatalog.items.flatMap(({ id, icon }) => {
        const file = icon && hk4eIconFile(icon);
        return file ? [[id, file] as const] : [];
      })
    );
    const archive = await readGachaArchive().catch(() => undefined);
    for (const account of archive?.hk4e ?? []) {
      for (const pull of account.list) {
        const file = byId.get(pull.item_id);
        if (file) {
          add({ cacheKey: file, source: { type: "icon", file } });
        } else if (hk4eWikiKind(pull.item_id) && pull.name) {
          add({
            cacheKey: `item-${pull.item_id}.img`,
            source: {
              type: "wiki",
              itemId: pull.item_id,
              name: pull.name,
              lang: account.lang,
            },
          });
        }
      }
    }
    for (const { icon } of initialCatalog.items) {
      const file = icon && hk4eIconFile(icon);
      if (file) add({ cacheKey: file, source: { type: "icon", file } });
    }
    await Promise.all(
      Array.from({ length: parallelBackground }, async () => {
        for (
          let request = requests.shift();
          request;
          request = requests.shift()
        ) {
          await loadRequest(request);
        }
      })
    );
  })());
}

export function readCachedHk4ePortrait(
  icon?: string,
  options: {
    itemId?: string;
    name?: string;
    lang?: string;
    artifactSetId?: string;
    artifactSlot?: WikiArtifactSlot;
  } = {}
) {
  let request: PortraitRequest | undefined;
  const file = icon ? hk4eIconFile(icon) : undefined;
  if (file && options.artifactSetId && options.artifactSlot) {
    request = {
      cacheKey: file,
      source: {
        type: "artifact",
        file,
        setId: options.artifactSetId,
        slot: options.artifactSlot,
        lang: options.lang,
      },
    };
  } else if (file) {
    request = { cacheKey: file, source: { type: "icon", file } };
  } else if (options.itemId && hk4eWikiKind(options.itemId)) {
    request = {
      cacheKey: `item-${options.itemId}.img`,
      source: {
        type: "wiki",
        itemId: options.itemId,
        name: options.name,
        lang: options.lang,
      },
    };
  }
  if (!request) return;
  const loaded = images.get(request.cacheKey);
  if (loaded) return loaded;
  const current = (async () => {
    const data = await loadRequest(request, true);
    return data ? iconObjectUrl(data) : undefined;
  })().catch(() => undefined);
  images.set(request.cacheKey, current);
  void current.then(url => {
    if (!url) images.delete(request.cacheKey);
  });
  return current;
}
