/**
 * Flora's item cache: everything about avatar items (details, prices,
 * thumbnails, who owns what, and 3D models) kept on this computer so the
 * Marketplace and Avatar pages open instantly and hit Roblox far less.
 *
 * - Item records and list pages live in IndexedDB ("flora-items").
 * - 3D model files (OBJ, MTL, textures) live in Cache Storage ("flora-models").
 *   Roblox names those files by the hash of their contents, so a stored file
 *   never goes stale and is kept until you clear the cache.
 *
 * Every read returns what's stored straight away when it's fresh enough, and
 * goes to Roblox only for what's missing or old.
 */
import {
  ASSET_TYPES,
  api,
  chunk,
  get,
  getAssetThumbnails,
  getBundleThumbnails,
  post,
  wait,
  type Page,
} from './roblox';

/* ---------- What's stored ---------- */

export type ItemType = 'Asset' | 'Bundle';
export type ItemKey = `${ItemType}:${number}`;
export const itemKey = (itemType: ItemType, id: number): ItemKey => `${itemType}:${id}`;

export interface CachedItem {
  key: ItemKey;
  id: number;
  itemType: ItemType;
  name: string;
  /** Roblox asset type id (8 = Hat, 41 = Hair…); undefined for bundles. */
  assetType?: number;
  /** Readable type, e.g. "Hat" or "Bundle". */
  type?: string;
  creatorName?: string;
  creatorId?: number;
  creatorType?: 'User' | 'Group';
  /** Robux; 0 is free, null is off sale. Limiteds use their lowest resale price. */
  price: number | null;
  /** Needed to buy a classic item. */
  productId?: number;
  /** Set for UGC limiteds and other "collectible" items, which are bought differently. */
  collectibleItemId?: string;
  isLimited?: boolean;
  /**
   * Which kind of limited: classic Limited, classic Limited U (numbered copies)
   * or a UGC limited (a fixed number of copies, sold by the creator until gone).
   */
  limited?: 'limited' | 'unique' | 'ugc';
  /** Copies still sold by the creator (UGC limiteds). */
  stock?: number;
  /** How many copies were ever made (UGC limiteds). */
  totalStock?: number;
  /** The creator's own price, when it differs from what resellers ask. */
  originalPrice?: number | null;
  /** Creator has Roblox's verified badge. */
  verified?: boolean;
  /** For bundles: 1 body, 2 animations, 3 shoes, 4 head. */
  bundleType?: number;
  thumb?: string;
  /** When the details (name, price…) were last fetched. */
  fetchedAt: number;
  thumbAt?: number;
}

/** A 3D model as Roblox describes it: file hashes plus where the camera should sit. */
export interface ModelManifest {
  obj: string;
  mtl: string;
  textures: string[];
  camera?: { position: Vec3; direction: Vec3; fov: number };
  aabb?: { min: Vec3; max: Vec3 };
}
interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface CachedModel {
  key: ItemKey;
  manifest: ModelManifest | null;
  /** "none" when Roblox has no 3D model for this item (clothing images, some bundles). */
  state: 'ready' | 'none';
  /** True once every file is in Cache Storage. */
  stored: boolean;
  fetchedAt: number;
}

interface CachedList {
  key: string;
  keys: ItemKey[];
  next: string | null;
  fetchedAt: number;
}

/** How long each kind of record is trusted before it's fetched again. */
const TTL = {
  details: 24 * 60 * 60_000, // names and prices
  thumb: 7 * 24 * 60 * 60_000,
  search: 10 * 60_000, // marketplace result pages
  inventory: 5 * 60_000, // what you own (stale copy shows while it refreshes)
  model: 30 * 24 * 60 * 60_000, // the manifest; the files themselves never expire
} as const;

/* ---------- IndexedDB ---------- */

const DB_NAME = 'flora-items';
const DB_VERSION = 1;
const STORES = ['items', 'lists', 'models'] as const;
type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      for (const name of STORES) {
        if (!req.result.objectStoreNames.contains(name))
          req.result.createObjectStore(name, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

async function readMany<T>(store: StoreName, keys: string[]): Promise<Map<string, T>> {
  const out = new Map<string, T>();
  if (!keys.length) return out;
  try {
    const s = (await db()).transaction(store).objectStore(store);
    const rows = await Promise.all(keys.map((k) => done(s.get(k) as IDBRequest<T | undefined>)));
    rows.forEach((row, i) => row && out.set(keys[i], row));
  } catch (err) {
    // A broken or blocked database just means everything comes from Roblox.
    console.warn('[Flora] Item cache read failed', err);
  }
  return out;
}

async function readOne<T>(store: StoreName, key: string): Promise<T | undefined> {
  return (await readMany<T>(store, [key])).get(key);
}

async function writeMany(store: StoreName, rows: object[]): Promise<void> {
  if (!rows.length) return;
  try {
    const tx = (await db()).transaction(store, 'readwrite');
    const s = tx.objectStore(store);
    for (const row of rows) s.put(row);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[Flora] Item cache write failed', err);
  }
}

const fresh = (at: number | undefined, ttl: number) => !!at && Date.now() - at < ttl;

/* ---------- Item details and thumbnails ---------- */

interface DetailsRow {
  id: number;
  itemType: ItemType;
  name: string;
  assetType?: number;
  bundleType?: number;
  creatorName?: string;
  creatorTargetId?: number;
  creatorType?: 'User' | 'Group';
  price?: number | null;
  lowestPrice?: number | null;
  priceStatus?: string;
  productId?: number;
  collectibleItemId?: string | null;
  itemRestrictions?: string[];
  lowestResalePrice?: number | null;
  unitsAvailableForConsumption?: number;
  totalQuantity?: number;
  creatorHasVerifiedBadge?: boolean;
}

/** Turns a catalog row (from details or search) into what's stored. */
function fromRow(d: DetailsRow, prev?: CachedItem): CachedItem {
  const r = d.itemRestrictions ?? [];
  const kind: CachedItem['limited'] = r.includes('LimitedUnique')
    ? 'unique'
    : r.includes('Limited')
      ? 'limited'
      : r.includes('Collectible')
        ? 'ugc'
        : undefined;
  const limited = !!kind;
  return {
    key: itemKey(d.itemType, d.id),
    id: d.id,
    itemType: d.itemType,
    name: d.name,
    assetType: d.assetType,
    type:
      d.itemType === 'Bundle'
        ? (d.bundleType && BUNDLE_LABEL[d.bundleType]) || 'Bundle'
        : d.assetType
          ? ASSET_TYPES[d.assetType]
          : undefined,
    creatorName: d.creatorName,
    creatorId: d.creatorTargetId,
    creatorType: d.creatorType,
    price:
      d.priceStatus === 'Free'
        ? 0
        : d.priceStatus === 'Off Sale' || d.priceStatus === 'No Resellers'
          ? null
          : (d.lowestPrice ?? d.price ?? null),
    productId: d.productId,
    collectibleItemId: d.collectibleItemId ?? undefined,
    isLimited: limited,
    limited: kind,
    stock: kind === 'ugc' ? d.unitsAvailableForConsumption : undefined,
    totalStock: kind === 'ugc' ? d.totalQuantity : undefined,
    originalPrice: kind ? (d.price ?? null) : undefined,
    verified: d.creatorHasVerifiedBadge,
    bundleType: d.bundleType,
    thumb: prev?.thumb,
    thumbAt: prev?.thumbAt,
    fetchedAt: Date.now(),
  };
}

async function fetchDetails(keys: ItemKey[]): Promise<DetailsRow[]> {
  const items = keys.map((k) => {
    const [itemType, id] = k.split(':');
    return { itemType, id: Number(id) };
  });
  const batches = await Promise.all(
    chunk(items, 100).map((part) =>
      post<{ data: DetailsRow[] }>(api('catalog', '/v1/catalog/items/details'), { items: part }),
    ),
  );
  return batches.flatMap((b) => b.data ?? []);
}

/** Fills in thumbnails that are missing or old, in place. */
async function withThumbs(items: CachedItem[]): Promise<CachedItem[]> {
  const stale = items.filter((i) => !i.thumb || !fresh(i.thumbAt, TTL.thumb));
  if (!stale.length) return [];
  const ids = (t: ItemType) => stale.filter((i) => i.itemType === t).map((i) => i.id);
  const [assets, bundles] = await Promise.all([
    getAssetThumbnails(ids('Asset'), '420x420').catch(() => new Map<number, string>()),
    getBundleThumbnails(ids('Bundle'), '420x420').catch(() => new Map<number, string>()),
  ]);
  const now = Date.now();
  const changed: CachedItem[] = [];
  for (const i of stale) {
    const url = (i.itemType === 'Asset' ? assets : bundles).get(i.id);
    if (url) {
      i.thumb = url;
      i.thumbAt = now;
      changed.push(i);
    }
  }
  return changed;
}

/**
 * Items by key, from the cache where fresh and from Roblox otherwise, with
 * thumbnails. Missing items (deleted, moderated) are left out.
 */
export async function getItems(keys: ItemKey[]): Promise<Map<ItemKey, CachedItem>> {
  const unique = [...new Set(keys)];
  const cached = await readMany<CachedItem>('items', unique);
  const stale = unique.filter((k) => !fresh(cached.get(k)?.fetchedAt, TTL.details));

  const out = new Map<ItemKey, CachedItem>();
  for (const [k, v] of cached) out.set(k as ItemKey, v);

  if (stale.length) {
    try {
      for (const row of await fetchDetails(stale)) {
        const item = fromRow(row, cached.get(itemKey(row.itemType, row.id)));
        out.set(item.key, item);
      }
    } catch (err) {
      // Offline or rate-limited: old records are better than nothing.
      console.warn('[Flora] Item details failed; using cached copies', err);
    }
  }
  const thumbed = await withThumbs([...out.values()]);
  const toWrite = new Map<ItemKey, CachedItem>();
  for (const k of stale) if (out.has(k)) toWrite.set(k, out.get(k)!);
  for (const i of thumbed) toWrite.set(i.key, i);
  await writeMany('items', [...toWrite.values()]);
  return out;
}

/** Stores rows that arrived from elsewhere (search results) and returns them with thumbnails. */
async function absorb(rows: DetailsRow[]): Promise<CachedItem[]> {
  const keys = rows.map((r) => itemKey(r.itemType, r.id));
  const prev = await readMany<CachedItem>('items', keys);
  const items = rows.map((r) => fromRow(r, prev.get(itemKey(r.itemType, r.id))));
  await withThumbs(items);
  await writeMany('items', items);
  return items;
}

/** Stores a catalog details row from elsewhere (e.g. the item page) and returns it as cached. */
export async function absorbRow(row: unknown): Promise<CachedItem> {
  const [item] = await absorb([row as DetailsRow]);
  return item;
}

/* ---------- Marketplace search ---------- */

/** One node of Roblox's marketplace menu: a category or a subcategory. */
export interface CatalogNode {
  name: string;
  /** What the search API filters by. */
  taxonomy: string;
  assetTypeIds: number[];
  bundleTypeIds: number[];
  children: CatalogNode[];
}

export interface CatalogMenu {
  categories: CatalogNode[];
  sorts: { sortType: number; name: string; hasTimeframe: boolean; priceRelated: boolean }[];
  timeframes: { sortAggregation: number; name: string }[];
  salesTypes: { filter: number; name: string }[];
}

/**
 * Roblox's own marketplace menu (categories, sorts, sales types), so Flora's
 * filters match the site and pick up new categories without an update.
 * Kept for a day.
 */
export async function getCatalogMenu(): Promise<CatalogMenu> {
  const key = 'catalog-menu';
  const hit = await readOne<CachedList & { menu?: CatalogMenu }>('lists', key);
  if (hit?.menu && fresh(hit.fetchedAt, TTL.details)) return hit.menu;
  try {
    type Raw = {
      name: string;
      taxonomy?: string;
      assetTypeIds?: number[];
      bundleTypeIds?: number[];
      subcategories?: Raw[];
    };
    const res = await get<{
      categories: Raw[];
      sortMenu: {
        sortOptions: { sortType: number; name: string; hasSubMenu: boolean; isPriceRelated: boolean }[];
        sortAggregations: { sortAggregation: number; name: string }[];
      };
      salesTypeFilters?: { name: string; filter: number }[];
    }>(api('catalog', '/v1/search/navigation-menu-items'));
    const node = (r: Raw): CatalogNode => ({
      name: r.name,
      taxonomy: r.taxonomy ?? '',
      assetTypeIds: r.assetTypeIds ?? [],
      bundleTypeIds: r.bundleTypeIds ?? [],
      children: (r.subcategories ?? []).filter((s) => s.taxonomy).map(node),
    });
    const menu: CatalogMenu = {
      categories: res.categories.filter((c) => c.taxonomy).map(node),
      sorts: res.sortMenu.sortOptions.map((s) => ({
        sortType: s.sortType,
        name: s.name,
        hasTimeframe: s.hasSubMenu,
        priceRelated: s.isPriceRelated,
      })),
      timeframes: res.sortMenu.sortAggregations,
      salesTypes: res.salesTypeFilters ?? [],
    };
    await writeMany('lists', [{ key, keys: [], next: null, fetchedAt: Date.now(), menu }]);
    return menu;
  } catch (err) {
    if (hit?.menu) return hit.menu;
    throw err;
  }
}

export interface CatalogQuery {
  /** From the menu; empty means everything. */
  taxonomy?: string;
  keyword?: string;
  /** 0 relevance, 1 most favorited, 2 bestselling, 3 recently published, 4 price low→high, 5 high→low. */
  sortType?: number;
  /** For favorited/bestselling: 1 past day, 3 past week, 5 all time. */
  sortAggregation?: number;
  /** 1 all, 2 limited, 4 timed options. */
  salesType?: number;
  creatorName?: string;
  /** Include items that can't be bought right now. */
  unavailable?: boolean;
}

const PAGE_SIZE = 120;

/**
 * One page (120 items) of the marketplace. A page seen in the last few minutes
 * comes straight from the cache; every item on it is stored for later.
 */
export async function searchCatalog(q: CatalogQuery, cursor?: string | null): Promise<Page<CachedItem>> {
  const params = new URLSearchParams({ Limit: String(PAGE_SIZE) });
  // With no category at all, Roblox returns its own free starter items. Its
  // marketplace "All" sends the All category instead, which mixes every creator.
  const taxonomy =
    q.taxonomy ||
    (await getCatalogMenu().catch(() => null))?.categories.find((c) => c.name === 'All')?.taxonomy;
  if (taxonomy) params.set('taxonomy', taxonomy);
  if (q.keyword) params.set('Keyword', q.keyword);
  if (q.sortType) params.set('SortType', String(q.sortType));
  if (q.sortAggregation && (q.sortType === 1 || q.sortType === 2)) {
    params.set('SortAggregation', String(q.sortAggregation));
  }
  if (q.salesType && q.salesType !== 1) params.set('SalesTypeFilter', String(q.salesType));
  if (q.creatorName) params.set('CreatorName', q.creatorName);
  if (q.unavailable) params.set('IncludeNotForSale', 'true');
  if (cursor) params.set('Cursor', cursor);
  const listKey = `search:${params}`;

  const hit = await readOne<CachedList>('lists', listKey);
  if (hit && fresh(hit.fetchedAt, TTL.search)) {
    const items = await getItems(hit.keys);
    return { items: hit.keys.flatMap((k) => items.get(k) ?? []), next: hit.next };
  }

  try {
    const res = await get<{ data?: DetailsRow[]; nextPageCursor: string | null }>(
      api('catalog', `/v2/search/items/details?${params}`),
    );
    const items = await absorb(res.data ?? []);
    await writeMany('lists', [
      { key: listKey, keys: items.map((i) => i.key), next: res.nextPageCursor, fetchedAt: Date.now() },
    ]);
    return { items, next: res.nextPageCursor };
  } catch (err) {
    // Roblox said no (rate limit, outage): an old copy of this page beats an error.
    if (hit) {
      const items = await getItems(hit.keys);
      return { items: hit.keys.flatMap((k) => items.get(k) ?? []), next: hit.next };
    }
    throw err;
  }
}

/* ---------- Bundles ---------- */

/** Bundle types: 1 body, 2 animations, 3 shoes, 4 head (faces are sold as heads). */
export const BUNDLE_LABEL: Record<number, string> = {
  1: 'Full body',
  2: 'Animations',
  3: 'Shoes',
  4: 'Head',
};

/** The assets inside a bundle (a head bundle holds the head and its face parts). Kept for a day. */
export async function getBundleParts(bundleId: number): Promise<ItemKey[]> {
  const key = `bundle:${bundleId}`;
  const hit = await readOne<CachedList>('lists', key);
  if (hit && fresh(hit.fetchedAt, TTL.details)) return hit.keys;
  const res = await get<{ items: { id: number; type: string }[] }>(
    api('catalog', `/v1/bundles/${bundleId}/details`),
  );
  const keys = res.items.filter((i) => i.type === 'Asset').map((i) => itemKey('Asset', i.id));
  await writeMany('lists', [{ key, keys, next: null, fetchedAt: Date.now() }]);
  return keys;
}

/* ---------- What you own ---------- */

/** Asset types you can wear, as the inventory API names them. */
export const WEARABLE_TYPES = [
  'Hat',
  'HairAccessory',
  'FaceAccessory',
  'NeckAccessory',
  'ShoulderAccessory',
  'FrontAccessory',
  'BackAccessory',
  'WaistAccessory',
  'Face',
  'Shirt',
  'Pants',
  'TShirt',
  'TShirtAccessory',
  'ShirtAccessory',
  'PantsAccessory',
  'JacketAccessory',
  'SweaterAccessory',
  'ShortsAccessory',
  'LeftShoeAccessory',
  'RightShoeAccessory',
  'DressSkirtAccessory',
  'EyebrowAccessory',
  'EyelashAccessory',
  'Head',
  'DynamicHead',
  'Torso',
  'RightArm',
  'LeftArm',
  'LeftLeg',
  'RightLeg',
  'EmoteAnimation',
  /** Not an asset type: bundles you own (heads, bodies, shoes, animation packs). */
  'Bundles',
] as const;
export type WearableType = (typeof WEARABLE_TYPES)[number];

const ownedListeners = new Set<() => void>();

/** Every wearable you own of one type, all pages. */
async function fetchOwnedOfType(userId: number, type: WearableType): Promise<ItemKey[]> {
  const keys: ItemKey[] = [];
  let cursor: string | null = null;
  if (type === 'Bundles') {
    do {
      const res: { data: { id: number }[]; nextPageCursor: string | null } = await get(
        api(
          'catalog',
          `/v1/users/${userId}/bundles?limit=100&sortOrder=Desc${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        ),
      );
      for (const row of res.data) keys.push(itemKey('Bundle', row.id));
      cursor = res.nextPageCursor;
    } while (cursor);
    return [...new Set(keys)];
  }
  do {
    const res: { data: { assetId: number }[]; nextPageCursor: string | null } = await get(
      api(
        'inventory',
        `/v2/users/${userId}/inventory?assetTypes=${type}&limit=100&sortOrder=Desc${
          cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
        }`,
      ),
    );
    for (const row of res.data) keys.push(itemKey('Asset', row.assetId));
    cursor = res.nextPageCursor;
  } while (cursor);
  return [...new Set(keys)];
}

/**
 * Everything wearable you own, as item keys by type. A copy from the last few
 * minutes comes back at once; an older one also comes back at once and is
 * refreshed in the background (listen with onOwnedChange).
 */
export async function getOwnedItems(userId: number): Promise<Map<WearableType, ItemKey[]>> {
  const keys = WEARABLE_TYPES.map((t) => `inv:${userId}:${t}`);
  const lists = await readMany<CachedList>('lists', keys);
  const have = WEARABLE_TYPES.every((t) => lists.has(`inv:${userId}:${t}`));
  const toMap = () =>
    new Map(WEARABLE_TYPES.map((t) => [t, lists.get(`inv:${userId}:${t}`)?.keys ?? []] as const));

  const allFresh =
    have && WEARABLE_TYPES.every((t) => fresh(lists.get(`inv:${userId}:${t}`)!.fetchedAt, TTL.inventory));
  if (allFresh) return toMap();
  if (have) {
    void syncOwned(userId).then(() => ownedListeners.forEach((fn) => fn()));
    return toMap();
  }
  await syncOwned(userId);
  return getOwnedItems(userId);
}

let syncing: Promise<void> | null = null;

/** Re-reads your whole wearable inventory, a few types at a time. */
export function syncOwned(userId: number): Promise<void> {
  syncing ??= (async () => {
    try {
      const rows: CachedList[] = [];
      for (const part of chunk([...WEARABLE_TYPES], 4)) {
        const got = await Promise.all(
          part.map((t) =>
            fetchOwnedOfType(userId, t).then(
              (keys): CachedList => ({ key: `inv:${userId}:${t}`, keys, next: null, fetchedAt: Date.now() }),
              () => null, // one failing type keeps its old list
            ),
          ),
        );
        rows.push(...got.filter((r): r is CachedList => !!r));
      }
      await writeMany('lists', rows);
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

/** Called when a background inventory refresh finishes. Returns an unsubscribe. */
export function onOwnedChange(fn: () => void): () => void {
  ownedListeners.add(fn);
  return () => ownedListeners.delete(fn);
}

/** Marks items as owned right away (after buying), without waiting for a refresh. */
export async function addOwned(userId: number, items: CachedItem[]): Promise<void> {
  const byType = new Map<string, ItemKey[]>();
  for (const i of items) {
    const name = i.itemType === 'Bundle' ? 'Bundles' : i.assetType ? INVENTORY_NAME[i.assetType] : undefined;
    if (name) byType.set(name, [...(byType.get(name) ?? []), i.key]);
  }
  const keys = [...byType.keys()].map((t) => `inv:${userId}:${t}`);
  const lists = await readMany<CachedList>('lists', keys);
  await writeMany(
    'lists',
    [...byType].map(([t, add]) => {
      const prev = lists.get(`inv:${userId}:${t}`);
      return {
        key: `inv:${userId}:${t}`,
        keys: [...new Set([...add, ...(prev?.keys ?? [])])],
        next: null,
        fetchedAt: prev?.fetchedAt ?? 0,
      };
    }),
  );
  ownedListeners.forEach((fn) => fn());
}

/** Asset type id → the name the inventory API uses. */
const INVENTORY_NAME: Record<number, WearableType> = {
  2: 'TShirt',
  8: 'Hat',
  11: 'Shirt',
  12: 'Pants',
  17: 'Head',
  18: 'Face',
  27: 'Torso',
  28: 'RightArm',
  29: 'LeftArm',
  30: 'LeftLeg',
  31: 'RightLeg',
  41: 'HairAccessory',
  42: 'FaceAccessory',
  43: 'NeckAccessory',
  44: 'ShoulderAccessory',
  45: 'FrontAccessory',
  46: 'BackAccessory',
  47: 'WaistAccessory',
  61: 'EmoteAnimation',
  64: 'TShirtAccessory',
  65: 'ShirtAccessory',
  66: 'PantsAccessory',
  67: 'JacketAccessory',
  68: 'SweaterAccessory',
  69: 'ShortsAccessory',
  70: 'LeftShoeAccessory',
  71: 'RightShoeAccessory',
  72: 'DressSkirtAccessory',
  76: 'EyebrowAccessory',
  77: 'EyelashAccessory',
  79: 'DynamicHead',
};

/* ---------- 3D models ---------- */

const MODEL_CACHE = 'flora-models';

/** Roblox spreads 3D files over t0–t7.rbxcdn.com, picked from the file's hash. */
export function cdnUrl(hash: string): string {
  // Newer responses sometimes give full addresses instead of bare hashes.
  if (/^https?:\/\//.test(hash)) return hash;
  let i = 31;
  for (let t = 0; t < hash.length && t < 38; t++) i ^= hash.charCodeAt(t);
  return `https://t${i % 8}.rbxcdn.com/${hash}`;
}

/** Other addresses Roblox has served the same file from, tried if the first fails. */
function cdnFallbacks(hash: string): string[] {
  if (/^https?:\/\//.test(hash)) return [];
  let i = 31;
  for (let t = 0; t < hash.length && t < 38; t++) i ^= hash.charCodeAt(t);
  return [`https://c${i % 8}.rbxcdn.com/${hash}`, `https://tr.rbxcdn.com/${hash}`];
}

async function storeFile(cache: Cache, hash: string): Promise<boolean> {
  const url = cdnUrl(hash);
  if (await cache.match(url)) return true;
  for (const from of [url, ...cdnFallbacks(hash)]) {
    try {
      const res = await fetch(from);
      if (!res.ok) continue;
      // Stored under the main address so later lookups find it.
      await cache.put(url, res);
      return true;
    } catch {
      /* try the next address */
    }
  }
  console.warn('[Flora] Model file unavailable:', hash);
  return false;
}

async function fetchManifest(item: { id: number; itemType: ItemType }): Promise<ModelManifest | null> {
  // Bundles have no 3D model of their own; the avatar page shows their parts.
  if (item.itemType !== 'Asset') return null;
  for (let round = 0; round < 4; round++) {
    const res = await get<{ state: string; imageUrl: string | null }>(
      api('thumbnails', `/v1/assets-thumbnail-3d?assetId=${item.id}`),
    );
    if (res.state === 'Completed' && res.imageUrl) {
      const json = await fetch(res.imageUrl).then((r) => r.json());
      return {
        obj: json.obj,
        mtl: json.mtl,
        textures: json.textures ?? [],
        camera: json.camera,
        aabb: json.aabb,
      };
    }
    if (res.state !== 'Pending') return null; // Blocked, Error or no 3D form
    await wait(1500 * (round + 1));
  }
  return null;
}

/**
 * An item's 3D model, with every file stored for offline use. Returns null when
 * the item has no 3D form (classic shirts and pants are flat images).
 */
export async function getItemModel(key: ItemKey): Promise<ModelManifest | null> {
  const hit = await readOne<CachedModel>('models', key);
  if (hit && hit.stored && fresh(hit.fetchedAt, TTL.model)) return hit.manifest;
  if (hit?.state === 'none' && fresh(hit.fetchedAt, TTL.model)) return null;

  const [itemType, id] = key.split(':') as [ItemType, string];
  const manifest = hit?.manifest ?? (await fetchManifest({ itemType, id: Number(id) }));
  if (!manifest) {
    await writeMany('models', [{ key, manifest: null, state: 'none', stored: true, fetchedAt: Date.now() }]);
    return null;
  }
  const cache = await caches.open(MODEL_CACHE);
  const results = await Promise.all(
    [manifest.obj, manifest.mtl, ...manifest.textures].map((h) => storeFile(cache, h)),
  );
  await writeMany('models', [
    { key, manifest, state: 'ready', stored: results.every(Boolean), fetchedAt: Date.now() },
  ]);
  return manifest;
}

/** A stored model file as an object URL (for the 3D viewer), fetching it if needed. */
export async function modelFileUrl(hash: string): Promise<string> {
  const cache = await caches.open(MODEL_CACHE);
  let res = await cache.match(cdnUrl(hash));
  if (!res) {
    await storeFile(cache, hash);
    res = await cache.match(cdnUrl(hash));
  }
  if (!res) throw new Error(`Model file ${hash} is unavailable`);
  return URL.createObjectURL(await res.blob());
}

/* ---------- Background model prefetch ---------- */

const queue: ItemKey[] = [];
const queued = new Set<ItemKey>();
let running = 0;
const MODEL_CONCURRENCY = 2;

/**
 * Stores 3D models for these items in the background, two at a time with a
 * short pause between, so it never competes with what's on screen.
 */
export function prefetchModels(keys: ItemKey[]): void {
  for (const k of keys) {
    if (queued.has(k) || !k.startsWith('Asset:')) continue;
    queued.add(k);
    queue.push(k);
  }
  while (running < MODEL_CONCURRENCY && queue.length) void pump();
}

async function pump(): Promise<void> {
  running++;
  try {
    while (queue.length) {
      const key = queue.shift()!;
      try {
        await getItemModel(key);
      } catch (err) {
        console.warn('[Flora] Model prefetch failed for', key, err);
        queued.delete(key); // try again next time it's asked for
      }
      await wait(250);
    }
  } finally {
    running--;
  }
}

/* ---------- Housekeeping ---------- */

export interface CacheStats {
  items: number;
  models: number;
  modelBytes: number | null;
}

export async function cacheStats(): Promise<CacheStats> {
  try {
    const d = await db();
    const count = (s: StoreName) => done(d.transaction(s).objectStore(s).count());
    const [items, models] = await Promise.all([count('items'), count('models')]);
    let modelBytes: number | null = null;
    try {
      const est = await navigator.storage?.estimate?.();
      modelBytes = est?.usage ?? null;
    } catch {
      /* not available */
    }
    return { items, models, modelBytes };
  } catch {
    return { items: 0, models: 0, modelBytes: null };
  }
}

/** Empties everything: records, lists and model files. */
export async function clearItemCache(): Promise<void> {
  try {
    const d = await db();
    await Promise.all(STORES.map((s) => done(d.transaction(s, 'readwrite').objectStore(s).clear())));
  } catch (err) {
    console.warn('[Flora] Clearing the item cache failed', err);
  }
  await caches.delete(MODEL_CACHE).catch(() => {});
  queued.clear();
}

/* ---------- Warm-up ---------- */

let warmed: number | null = null;

/**
 * Fills the cache with everything you own: the list, each item's details and
 * thumbnail, then (slowly, in the background) its 3D model. Runs once per
 * visit; later visits mostly read what's already stored.
 */
export async function warmOwnedItems(userId: number): Promise<void> {
  if (warmed === userId) return;
  warmed = userId;
  try {
    const owned = await getOwnedItems(userId);
    const keys = [...owned.entries()].filter(([t]) => t !== 'EmoteAnimation').flatMap(([, k]) => k);
    for (const part of chunk(keys, 100)) await getItems(part);
    prefetchModels(keys);
  } catch (err) {
    warmed = null;
    console.warn('[Flora] Warming the item cache failed', err);
  }
}
