/**
 * The marketplace cart. It lives in extension storage, so it's the same in
 * every Flora tab and survives restarts, and Avatar → Dress up reads it too.
 */
import { buyItem, sellsOriginals } from './avatar';
import { addOwned, type CachedItem, type ItemKey } from './itemCache';

const KEY = 'flora.cart';
/** Roblox doesn't limit this, but a cart this big is almost certainly a mistake. */
export const CART_LIMIT = 100;

export interface CartEntry {
  item: CachedItem;
  addedAt: number;
}

export async function getCart(): Promise<CartEntry[]> {
  const raw = (await browser.storage.local.get(KEY))[KEY];
  return Array.isArray(raw) ? (raw as CartEntry[]).filter((e) => e?.item?.key) : [];
}

async function saveCart(list: CartEntry[]) {
  await browser.storage.local.set({ [KEY]: list });
}

/** Calls `fn` with the new cart whenever it changes, in this tab or another. */
export function onCartChange(fn: (list: CartEntry[]) => void) {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && KEY in changes) {
      const v = changes[KEY].newValue;
      fn(Array.isArray(v) ? (v as CartEntry[]) : []);
    }
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

/** Adds items (skipping ones already in the cart). Returns how many were added. */
export async function addToCart(items: CachedItem[]): Promise<number> {
  const list = await getCart();
  const have = new Set(list.map((e) => e.item.key));
  const fresh = items.filter((i) => !have.has(i.key)).slice(0, Math.max(0, CART_LIMIT - list.length));
  if (fresh.length) await saveCart([...list, ...fresh.map((item) => ({ item, addedAt: Date.now() }))]);
  return fresh.length;
}

export async function removeFromCart(keys: ItemKey[]) {
  const drop = new Set(keys);
  await saveCart((await getCart()).filter((e) => !drop.has(e.item.key)));
}

/** Refreshes stored copies (e.g. after prices were re-fetched). */
export async function updateCartItems(items: CachedItem[]) {
  const byKey = new Map(items.map((i) => [i.key, i]));
  const list = await getCart();
  if (!list.some((e) => byKey.has(e.item.key))) return;
  await saveCart(list.map((e) => ({ ...e, item: byKey.get(e.item.key) ?? e.item })));
}

export const clearCart = () => saveCart([]);

/**
 * Can the cart buy this one? Limiteds sold only by resellers are bought one
 * copy at a time on the item page, where you pick the seller.
 */
export const checkoutable = (i: CachedItem) => i.price !== null && (!i.isLimited || sellsOriginals(i));

export interface CheckoutResult {
  bought: CachedItem[];
  onRoblox: CachedItem[];
  failed: { item: CachedItem; reason: string }[];
}

/**
 * Buys each item in turn at the price shown. Roblox checks every price and
 * seller, so nothing is charged for an item whose price changed. Bought items
 * leave the cart and join your inventory.
 */
export async function checkout(
  userId: number,
  items: CachedItem[],
  onProgress?: (done: number, total: number) => void,
): Promise<CheckoutResult> {
  const result: CheckoutResult = { bought: [], onRoblox: [], failed: [] };
  for (const [n, item] of items.entries()) {
    onProgress?.(n, items.length);
    const res = await buyItem(item);
    if (res.ok) result.bought.push(item);
    else if (res.onRoblox) result.onRoblox.push(item);
    else result.failed.push({ item, reason: res.reason });
  }
  onProgress?.(items.length, items.length);
  if (result.bought.length) {
    await addOwned(userId, result.bought).catch(() => {});
    await removeFromCart(result.bought.map((i) => i.key));
  }
  return result;
}
