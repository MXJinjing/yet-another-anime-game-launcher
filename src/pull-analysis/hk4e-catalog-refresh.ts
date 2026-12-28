import {
  readFile,
  removeFileIfExists,
  resolve,
  writeFile,
} from "@platform/neutralino";
import { hk4eElementLabel } from "../roster-analysis/hk4e-elements";
import {
  hk4eIconFile,
  initialCatalog,
  parseHk4eCatalogItems,
  type CatalogItem,
} from "./hk4e-catalog";

const remoteCatalogURL = "https://gi.yatta.moe/api/v2/chs/avatar";
const cachePath = "pull-analysis-hk4e-catalog.json";
const requestTimeoutMs = 8000;
const maxResponseLength = 2_000_000;

type StoredCatalog = {
  version: 1;
  fetchedAt: number;
  items: CatalogItem[];
};

let currentItems: readonly CatalogItem[] = initialCatalog.items;
let currentById = new Map(
  initialCatalog.items.map(item => [item.id, item] as const)
);
let loading: Promise<readonly CatalogItem[]> | undefined;

export function currentHk4eCatalogItems() {
  return currentItems;
}

export function hk4eCatalogItemById(id: string) {
  return currentById.get(id);
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  return value as Record<string, unknown>;
}

export function parseRemoteHk4eCatalog(payload: unknown): CatalogItem[] {
  const root = record(payload);
  const data = record(root?.data);
  const rawItems = record(data?.items);
  if (!rawItems) throw new Error("Invalid remote catalog");

  const items = new Map<string, CatalogItem>();
  for (const value of Object.values(rawItems)) {
    const raw = record(value);
    if (!raw) continue;
    const id =
      typeof raw.id === "number" && Number.isInteger(raw.id)
        ? String(raw.id)
        : typeof raw.id === "string"
        ? raw.id.trim()
        : "";
    if (!/^100\d{5}$/.test(id)) continue;
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    const rank =
      typeof raw.rank === "number"
        ? String(raw.rank)
        : typeof raw.rank === "string"
        ? raw.rank.trim()
        : "";
    const rawIcon = typeof raw.icon === "string" ? raw.icon.trim() : "";
    const icon = hk4eIconFile(
      rawIcon.endsWith(".png") ? rawIcon : `${rawIcon}.png`
    );
    if (!name || name.length > 100 || !/^[45]$/.test(rank) || !icon) continue;
    const element = hk4eElementLabel(raw.element);
    items.set(id, {
      id,
      name,
      rank,
      icon,
      ...(element ? { element } : {}),
    });
  }
  if (!items.size) throw new Error("Remote catalog is empty");
  return [...items.values()];
}

export function mergeHk4eCatalog(
  base: readonly CatalogItem[],
  incoming: readonly CatalogItem[]
) {
  const merged = new Map(base.map(item => [item.id, item] as const));
  for (const item of incoming) {
    const previous = merged.get(item.id);
    merged.set(
      item.id,
      item.element || !previous?.element
        ? item
        : { ...item, element: previous.element }
    );
  }
  return [...merged.values()].sort((left, right) =>
    left.id.localeCompare(right.id)
  );
}

function applyItems(items: readonly CatalogItem[]) {
  currentItems = items;
  currentById = new Map(items.map(item => [item.id, item] as const));
}

async function readStoredCatalog(): Promise<StoredCatalog | undefined> {
  try {
    const parsed = JSON.parse(
      await readFile(cachePath)
    ) as Partial<StoredCatalog>;
    if (
      parsed.version !== 1 ||
      typeof parsed.fetchedAt !== "number" ||
      !Number.isFinite(parsed.fetchedAt)
    )
      return;
    return {
      version: 1,
      fetchedAt: parsed.fetchedAt,
      items: parseHk4eCatalogItems(parsed.items),
    };
  } catch {
    return;
  }
}

async function writeStoredCatalog(items: readonly CatalogItem[]) {
  const pending = `${cachePath}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(
      pending,
      JSON.stringify({ version: 1, fetchedAt: Date.now(), items })
    );
    await Neutralino.filesystem.moveFile(resolve(pending), resolve(cachePath));
  } catch {
    await removeFileIfExists(pending).catch(() => undefined);
  }
}

async function fetchRemoteCatalog() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await fetch(remoteCatalogURL, {
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("Remote catalog request failed");
    const body = await response.text();
    if (body.length > maxResponseLength)
      throw new Error("Remote catalog is too large");
    return parseRemoteHk4eCatalog(JSON.parse(body) as unknown);
  } finally {
    clearTimeout(timeout);
  }
}

export function loadHk4eCatalog(): Promise<readonly CatalogItem[]> {
  if (loading) return loading;
  if (typeof Neutralino === "undefined") return Promise.resolve(currentItems);
  loading = (async () => {
    const stored = await readStoredCatalog();
    if (stored)
      applyItems(mergeHk4eCatalog(initialCatalog.items, stored.items));
    try {
      const remote = await fetchRemoteCatalog();
      const merged = mergeHk4eCatalog(initialCatalog.items, remote);
      applyItems(merged);
      await writeStoredCatalog(merged);
    } catch {
      // Keep the bundled and most recently cached catalog when offline.
    }
    return currentItems;
  })();
  return loading;
}
