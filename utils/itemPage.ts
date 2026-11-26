/**
 * Everything the item page shows beyond the cached item: description, dates,
 * favorites, what's in a bundle, price history and resellers for limiteds, and
 * items like it. Item records themselves still live in the item cache.
 */
import { api, get, post, RobloxError } from './roblox';
import { absorbRow, getItems, itemKey, type CachedItem, type ItemKey } from './itemCache';

export interface ItemPage {
  item: CachedItem;
  description: string;
  created?: string;
  updated?: string;
  favorites?: number;
  /** Roblox says you own it (only when signed in). */
  owned?: boolean;
  /** Where it's sold, when not in the shop. */
  experiencesOnly: boolean;
  /** Timed items: when they go off sale. */
  offSaleAt?: string;
  /** What a bundle holds. */
  contents: ItemKey[];
}

interface DetailsResponse {
  description?: string;
  itemCreatedUtc?: string;
  favoriteCount?: number;
  owned?: boolean;
  saleLocationType?: string;
  offSaleDeadline?: string | null;
  bundledItems?: { id: number; type: string }[];
}

export async function getItemPage(key: ItemKey): Promise<ItemPage> {
  const [itemType, raw] = key.split(':') as ['Asset' | 'Bundle', string];
  const id = Number(raw);
  const [details, economy] = await Promise.all([
    get<DetailsResponse & Record<string, unknown>>(
      api('catalog', `/v1/catalog/items/${id}/details?itemType=${itemType}`),
    ),
    itemType === 'Asset'
      ? get<{ Updated?: string; Created?: string }>(api('economy', `/v2/assets/${id}/details`)).catch(
          () => null,
        )
      : Promise.resolve(null),
  ]);
  const item = await absorbRow({ ...details, id, itemType });
  const contents = (details.bundledItems ?? [])
    .filter((b) => b.type === 'Asset')
    .map((b) => itemKey('Asset', b.id));
  return {
    item,
    description: (details.description ?? '').trim(),
    created: details.itemCreatedUtc ?? economy?.Created,
    updated: economy?.Updated,
    favorites: details.favoriteCount,
    owned: details.owned,
    experiencesOnly:
      !!details.saleLocationType && !/^(ShopOnly|ShopAndAllExperiences)$/.test(details.saleLocationType),
    offSaleAt: details.offSaleDeadline ?? undefined,
    contents,
  };
}

/* ---------- Limiteds ---------- */

export interface ResaleData {
  /** Recent average price (RAP). */
  rap: number | null;
  sales: number | null;
  remaining: number | null;
  original: number | null;
  /** Oldest first. */
  points: { date: string; price: number }[];
}

/** Price history for a limited. Classic limiteds use the economy API; UGC limiteds the marketplace one. */
export async function getResaleData(item: CachedItem): Promise<ResaleData | null> {
  if (!item.limited) return null;
  const url =
    item.limited === 'ugc' && item.collectibleItemId
      ? api('apis', `/marketplace-sales/v1/item/${item.collectibleItemId}/resale-data`)
      : item.itemType === 'Asset'
        ? api('economy', `/v1/assets/${item.id}/resale-data`)
        : null;
  if (!url) return null;
  const res = await get<{
    recentAveragePrice?: number | null;
    sales?: number | null;
    numberRemaining?: number | null;
    originalPrice?: number | null;
    priceDataPoints?: { value: number; date: string }[];
  }>(url);
  return {
    rap: res.recentAveragePrice ?? null,
    sales: res.sales ?? null,
    remaining: res.numberRemaining ?? null,
    original: res.originalPrice ?? null,
    points: (res.priceDataPoints ?? [])
      .filter((p) => p.value > 0)
      .map((p) => ({ date: p.date, price: p.value }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export interface Reseller {
  sellerName: string;
  sellerId?: number;
  sellerType?: string;
  price: number;
  serial?: number | null;
  /** What Roblox needs to sell you this exact copy. */
  collectibleProductId?: string;
  collectibleItemInstanceId?: string;
  userAssetId?: number;
}

/** The cheapest copies for sale by other players. */
export async function getResellers(item: CachedItem): Promise<Reseller[]> {
  if (!item.limited) return [];
  if (item.limited === 'ugc' && item.collectibleItemId) {
    const res = await get<{
      data?: {
        price: number;
        serialNumber?: number | null;
        seller?: { sellerId?: number; name?: string; sellerType?: string };
        collectibleProductId?: string;
        collectibleItemInstanceId?: string;
      }[];
    }>(api('apis', `/marketplace-sales/v1/item/${item.collectibleItemId}/resellers?limit=10`));
    return (res.data ?? []).map((r) => ({
      sellerName: r.seller?.name ?? 'A player',
      sellerId: r.seller?.sellerId,
      sellerType: r.seller?.sellerType ?? 'User',
      price: r.price,
      serial: r.serialNumber,
      collectibleProductId: r.collectibleProductId,
      collectibleItemInstanceId: r.collectibleItemInstanceId,
    }));
  }
  if (item.itemType !== 'Asset') return [];
  const res = await get<{
    data?: {
      price: number;
      serialNumber?: number | null;
      seller?: { id?: number; name?: string };
      userAssetId?: number;
    }[];
  }>(api('economy', `/v1/assets/${item.id}/resellers?limit=10`));
  return (res.data ?? []).map((r) => ({
    sellerName: r.seller?.name ?? 'A player',
    sellerId: r.seller?.id,
    price: r.price,
    serial: r.serialNumber,
    userAssetId: r.userAssetId,
  }));
}

/**
 * Buys one reseller's copy at the price shown. Roblox checks the price,
 * seller and copy, so nothing is charged if any of them changed.
 */
export async function buyResale(
  item: CachedItem,
  r: Reseller,
  myId: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    if (item.collectibleItemId && r.collectibleProductId && r.collectibleItemInstanceId) {
      const res = await post<{ purchased?: boolean; purchaseResult?: string; errorMessage?: string }>(
        api('apis', `/marketplace-sales/v1/item/${item.collectibleItemId}/purchase-resale`),
        {
          collectibleItemId: item.collectibleItemId,
          collectibleItemInstanceId: r.collectibleItemInstanceId,
          collectibleProductId: r.collectibleProductId,
          expectedCurrency: 1,
          expectedPrice: r.price,
          expectedPurchaserId: String(myId),
          expectedPurchaserType: 'User',
          expectedSellerId: r.sellerId ?? 0,
          expectedSellerType: r.sellerType ?? 'User',
          idempotencyKey: crypto.randomUUID(),
        },
      );
      if (res.purchased) return { ok: true };
      return {
        ok: false,
        reason: res.errorMessage || res.purchaseResult || "Roblox didn't complete the purchase.",
      };
    }
    if (item.productId && r.userAssetId) {
      const res = await post<{ purchased?: boolean; reason?: string; errorMsg?: string }>(
        api('economy', `/v1/purchases/products/${item.productId}`),
        {
          expectedCurrency: 1,
          expectedPrice: r.price,
          expectedSellerId: r.sellerId ?? 0,
          userAssetId: r.userAssetId,
        },
      );
      if (res.purchased) return { ok: true };
      return { ok: false, reason: res.errorMsg || res.reason || "Roblox didn't complete the purchase." };
    }
    return { ok: false, reason: "Roblox didn't say which copy this is. Try again in a moment." };
  } catch (e) {
    return {
      ok: false,
      reason: e instanceof RobloxError && e.detail ? e.detail : "Roblox didn't complete the purchase.",
    };
  }
}

/* ---------- Related items ---------- */

/** Items Roblox recommends alongside this one. */
export async function getSimilarItems(item: CachedItem): Promise<CachedItem[]> {
  let keys: ItemKey[] = [];
  if (item.itemType === 'Bundle') {
    const res = await get<{ data?: { id: number }[] }>(
      api('catalog', `/v1/bundles/${item.id}/recommendations?numItems=12`),
    );
    keys = (res.data ?? []).map((b) => itemKey('Bundle', b.id));
  } else if (item.assetType) {
    const res = await get<{ data?: number[] }>(
      api(
        'catalog',
        `/v2/recommendations/assets?assetTypeId=${item.assetType}&contextAssetId=${item.id}&numItems=12`,
      ),
    );
    keys = (res.data ?? []).map((id) => itemKey('Asset', id));
  }
  keys = keys.filter((k) => k !== item.key);
  const found = await getItems(keys);
  return keys.flatMap((k) => found.get(k) ?? []);
}

/** Bundles that include this asset. */
export async function getBundlesWith(item: CachedItem): Promise<CachedItem[]> {
  if (item.itemType !== 'Asset') return [];
  const res = await get<{ data?: { id: number }[] }>(
    api('catalog', `/v1/assets/${item.id}/bundles?limit=10`),
  );
  const keys = (res.data ?? []).map((b) => itemKey('Bundle', b.id));
  const found = await getItems(keys);
  return keys.flatMap((k) => found.get(k) ?? []);
}
