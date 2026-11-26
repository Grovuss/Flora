/**
 * Small client for Roblox's public web APIs.
 *
 * Requests run from Flora's extension page with the browser's existing
 * roblox.com session (credentials: 'include'). Flora never reads or stores
 * the login cookie itself.
 */
import { BYPASS_PARAM, BYPASS_VALUE } from './redirects';

export const api = (sub: string, path: string) => `https://${sub}.roblox.com${path}`;

export class RobloxError extends Error {
  constructor(
    public status: number,
    url: string,
    /** Roblox's own explanation, when it sent one. */
    public detail?: string,
  ) {
    super(`Roblox request failed (${status}): ${url}${detail ? ` — ${detail}` : ''}`);
  }
}

let csrfToken = '';

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Retries for reads that hit rate limits or hiccups; writes are never retried. */
const MAX_RETRIES = 3;

async function readDetail(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { errors?: { message?: string }[]; message?: string };
    return body.errors?.[0]?.message || body.message || undefined;
  } catch {
    return undefined;
  }
}

export async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const send = () =>
    fetch(url, {
      ...init,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(csrfToken ? { 'x-csrf-token': csrfToken } : {}),
      },
    });
  const isRead = !init.method || init.method === 'GET';
  // Presence and thumbnail lookups are POST/GET reads too; only real writes skip retries.
  const retryable =
    isRead ||
    url.includes('/presence/') ||
    url.includes('/v1/batch') ||
    url.includes('/usernames/users') ||
    /users\.roblox\.com\/v1\/users$/.test(url);

  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await send();
    } catch (err) {
      // Network blip: try again a couple of times before giving up.
      if (retryable && attempt < MAX_RETRIES) {
        await wait(500 * 2 ** attempt);
        continue;
      }
      throw err;
    }

    // Roblox answers the first write request with 403 + a CSRF token to retry with.
    const token = res.headers.get('x-csrf-token');
    if (res.status === 403 && token && token !== csrfToken) {
      csrfToken = token;
      res = await send();
    }

    // Too many requests or a server hiccup: back off and retry.
    if ((res.status === 429 || res.status >= 500) && retryable && attempt < MAX_RETRIES) {
      const after = Number(res.headers.get('retry-after'));
      await wait(after > 0 ? Math.min(after, 5) * 1000 : 600 * 2 ** attempt + Math.random() * 300);
      continue;
    }

    if (!res.ok) throw new RobloxError(res.status, url, await readDetail(res));
    // Some write endpoints answer with an empty body.
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
}

export const get = <T>(url: string) => request<T>(url);
export const post = <T>(url: string, body: unknown) =>
  request<T>(url, { method: 'POST', body: JSON.stringify(body) });

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** One page of a cursor-paged list; `next` is null on the last page. */
export interface Page<T> {
  items: T[];
  next: string | null;
}

const cursorParam = (cursor?: string | null) => (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');

/* ---------- Links ---------- */

/** The same page on roblox.com, flagged so Flora's redirect lets it through once. */
export function robloxUrl(path: string): string {
  const url = new URL(path, 'https://www.roblox.com');
  url.searchParams.set(BYPASS_PARAM, BYPASS_VALUE);
  return url.toString();
}

/**
 * Launches the Roblox app straight from Flora with Roblox's deep link, so
 * there's no detour through roblox.com. With a server ID it joins that exact
 * server (used to join a friend or pick a server).
 */
export const playUrl = (placeId: number, gameInstanceId?: string | null) =>
  `roblox://experiences/start?placeId=${placeId}` +
  (gameInstanceId ? `&gameInstanceId=${encodeURIComponent(gameInstanceId)}` : '');

export const loginUrl = 'https://www.roblox.com/login';

/* ---------- Users ---------- */

export interface UserSummary {
  id: number;
  name: string;
  displayName: string;
  hasVerifiedBadge?: boolean;
}

export interface UserProfile extends UserSummary {
  description: string;
  created: string;
  isBanned: boolean;
}

/** The signed-in user, or null when signed out. */
export async function getAuthenticatedUser(): Promise<UserSummary | null> {
  try {
    return await get<UserSummary>(api('users', '/v1/users/authenticated'));
  } catch (err) {
    if (err instanceof RobloxError && err.status === 401) return null;
    throw err;
  }
}

export const getUser = (userId: number) => get<UserProfile>(api('users', `/v1/users/${userId}`));

export async function getUsers(userIds: number[]): Promise<UserSummary[]> {
  const batches = await Promise.all(
    chunk(userIds, 100).map((ids) =>
      post<{ data: UserSummary[] }>(api('users', '/v1/users'), {
        userIds: ids,
        excludeBannedUsers: false,
      }),
    ),
  );
  return batches.flatMap((b) => b.data);
}

/** Accounts for usernames (lowercased keys); names that don't exist are left out. */
export async function getUsersByName(usernames: string[]): Promise<Map<string, UserSummary>> {
  const map = new Map<string, UserSummary>();
  for (const part of chunk(usernames, 100)) {
    const res = await request<{ data: (UserSummary & { requestedUsername: string })[] }>(
      api('users', '/v1/usernames/users'),
      // A lookup, not a change, so it's safe to retry like a read.
      { method: 'POST', body: JSON.stringify({ usernames: part, excludeBannedUsers: true }) },
    );
    for (const u of res.data) {
      map.set(u.requestedUsername.toLowerCase(), { id: u.id, name: u.name, displayName: u.displayName });
    }
  }
  return map;
}

/** Counts for the top bar. Each is null when Roblox doesn't answer. */
export interface Inbox {
  friendRequests: number | null;
  messages: number | null;
  trades: number | null;
}

export async function getInbox(): Promise<Inbox> {
  const count = (url: string) =>
    get<{ count: number }>(url).then(
      (r) => r.count,
      () => null,
    );
  const [friendRequests, messages, trades] = await Promise.all([
    count(api('friends', '/v1/user/friend-requests/count')),
    count(api('privatemessages', '/v1/messages/unread/count')),
    count(api('trades', '/v1/trades/inbound/count')),
  ]);
  return { friendRequests, messages, trades };
}

/** The signed-in user's Robux balance. */
export async function getRobux(userId: number): Promise<number> {
  const res = await get<{ robux: number }>(api('economy', `/v1/users/${userId}/currency`));
  return res.robux;
}

/* ---------- Friends & presence ---------- */

export async function getFriends(userId: number): Promise<UserSummary[]> {
  type FriendEntry = Partial<UserSummary> & { id: number };
  const list = (await get<{ data: FriendEntry[] }>(api('friends', `/v1/users/${userId}/friends`))).data;

  // The friends endpoint can leave names blank.
  return withNames(list);
}

/**
 * Your friends in the order Roblox's own friends page shows them by default,
 * which is newest friends first. Returns each friend's place in that list.
 */
export async function getFriendOrder(userId: number): Promise<Map<number, number>> {
  const order = new Map<number, number>();
  let cursor = '';
  let limit = 50;
  for (let page = 0; page < 100; page++) {
    let res: { PageItems: { id: number }[]; NextCursor: string | null };
    try {
      res = await get(
        api(
          'friends',
          `/v1/users/${userId}/friends/find?limit=${limit}&cursor=${encodeURIComponent(cursor)}`,
        ),
      );
    } catch (err) {
      // Roblox's own page asks for 36 at a time; fall back to that if 50 is refused.
      if (limit !== 36 && err instanceof RobloxError && err.status === 400) {
        limit = 36;
        page--;
        continue;
      }
      throw err;
    }
    for (const f of res.PageItems ?? []) if (!order.has(f.id)) order.set(f.id, order.size);
    if (!res.NextCursor) break;
    cursor = res.NextCursor;
  }
  return order;
}

/* ---------- Names (Roblox's friends lists come back without them) ---------- */

const NAME_CACHE_KEY = 'flora.names';
const NAME_CACHE_MAX = 5000;

/** Names seen before, so lists show them at once even if a lookup fails. */
let nameCache: Map<number, UserSummary> | null = null;

function names(): Map<number, UserSummary> {
  if (nameCache) return nameCache;
  try {
    const raw = JSON.parse(localStorage.getItem(NAME_CACHE_KEY) ?? '[]') as UserSummary[];
    nameCache = new Map(raw.filter((u) => u && typeof u.id === 'number' && u.name).map((u) => [u.id, u]));
  } catch {
    nameCache = new Map();
  }
  return nameCache;
}

function rememberNames(users: UserSummary[]) {
  if (!users.length) return;
  const cache = names();
  for (const u of users) {
    cache.delete(u.id); // re-insert so the newest stay when trimming
    cache.set(u.id, {
      id: u.id,
      name: u.name,
      displayName: u.displayName,
      hasVerifiedBadge: u.hasVerifiedBadge,
    });
  }
  const all = [...cache.values()].slice(-NAME_CACHE_MAX);
  try {
    localStorage.setItem(NAME_CACHE_KEY, JSON.stringify(all));
  } catch {
    /* storage full or blocked: the in-memory cache still works */
  }
}

/** The profile service roblox.com itself uses for names; a fallback when users.roblox.com fails. */
async function getProfiles(userIds: number[]): Promise<UserSummary[]> {
  const batches = await Promise.all(
    chunk(userIds, 100).map((ids) =>
      post<{
        profileDetails?: {
          userId: number;
          names?: { username?: string; displayName?: string; combinedName?: string };
          isVerified?: boolean;
        }[];
      }>('https://apis.roblox.com/user-profile-api/v1/user/profiles/get-profiles', {
        userIds: ids,
        fields: ['names.username', 'names.displayName', 'names.combinedName', 'isVerified'],
      }),
    ),
  );
  return batches.flatMap((b) =>
    (b.profileDetails ?? [])
      .filter((p) => p.names?.username)
      .map((p) => ({
        id: p.userId,
        name: p.names!.username!,
        displayName: p.names!.displayName || p.names!.combinedName || p.names!.username!,
        hasVerifiedBadge: p.isVerified,
      })),
  );
}

/** Names for these users, trying each source Roblox has until one answers. */
async function lookUpNames(ids: number[]): Promise<Map<number, UserSummary>> {
  // Ask both at once and use whichever answers first, so one slow or rate-limited
  // service doesn't hold the list up while it retries.
  const ask = (source: (ids: number[]) => Promise<UserSummary[]>) =>
    source(ids).then((found) => {
      if (!found.length && ids.length) throw new Error('No names in the answer');
      rememberNames(found);
      return found;
    });
  try {
    const found = await Promise.any([ask(getUsers), ask(getProfiles)]);
    return new Map(found.map((u) => [u.id, u]));
  } catch (err) {
    console.warn('[Flora] Name lookup failed', err);
    return new Map();
  }
}

/** True for an entry whose name couldn't be found (shown as "User 123"). */
export const isNameless = (u: UserSummary) => u.name === String(u.id);

/** Fill in blank names on a list of user entries (friends, followers…). */
async function withNames(list: (Partial<UserSummary> & { id: number })[]): Promise<UserSummary[]> {
  const cache = names();
  const missing = list.filter((f) => !f.name).map((f) => f.id);
  // Names seen before show straight away; only people Flora hasn't met are looked up.
  // (Names rarely change, and the cache is refreshed whenever a lookup does run.)
  const unknown = missing.filter((id) => !cache.has(id));
  const filled = unknown.length ? await lookUpNames(unknown) : new Map<number, UserSummary>();
  for (const id of missing) if (!filled.has(id) && cache.has(id)) filled.set(id, cache.get(id)!);
  rememberNames(list.filter((f): f is UserSummary => !!f.name && !!f.displayName));
  return list.map(
    (f) =>
      filled.get(f.id) ?? {
        id: f.id,
        name: f.name || String(f.id),
        displayName: f.displayName || f.name || `User ${f.id}`,
        hasVerifiedBadge: f.hasVerifiedBadge,
      },
  );
}

/** Followers or followed users, newest first, 100 at a time. */
export async function getFollows(
  userId: number,
  kind: 'followers' | 'followings',
  cursor?: string | null,
): Promise<Page<UserSummary>> {
  const res = await get<{ data: (Partial<UserSummary> & { id: number })[]; nextPageCursor: string | null }>(
    api('friends', `/v1/users/${userId}/${kind}?limit=100&sortOrder=Desc${cursorParam(cursor)}`),
  );
  return { items: await withNames(res.data), next: res.nextPageCursor };
}

export async function getFriendCount(userId: number): Promise<number> {
  return (await get<{ count: number }>(api('friends', `/v1/users/${userId}/friends/count`))).count;
}

/** Past usernames, newest first. */
export async function getUsernameHistory(userId: number): Promise<string[]> {
  const res = await get<{ data: { name: string }[] }>(
    api('users', `/v1/users/${userId}/username-history?limit=50&sortOrder=Desc`),
  );
  return res.data.map((d) => d.name);
}

/** Asset IDs of what the user's avatar is wearing now. */
export async function getCurrentlyWearing(userId: number): Promise<number[]> {
  const res = await get<{ assetIds: number[] }>(api('avatar', `/v1/users/${userId}/currently-wearing`));
  return res.assetIds;
}

/** Catalog names for assets (best effort; returns what Roblox sends back). */
export const ASSET_TYPES: Record<number, string> = {
  2: 'T-Shirt',
  8: 'Hat',
  11: 'Shirt',
  12: 'Pants',
  17: 'Head',
  18: 'Face',
  19: 'Gear',
  27: 'Torso',
  28: 'Right Arm',
  29: 'Left Arm',
  30: 'Left Leg',
  31: 'Right Leg',
  41: 'Hair',
  42: 'Face',
  43: 'Neck',
  44: 'Shoulder',
  45: 'Front',
  46: 'Back',
  47: 'Waist',
  61: 'Emote',
  64: 'T-Shirt',
  65: 'Shirt',
  66: 'Pants',
  67: 'Jacket',
  68: 'Sweater',
  69: 'Shorts',
  70: 'Shoe',
  71: 'Shoe',
  72: 'Skirt',
  76: 'Eyebrows',
  77: 'Eyelashes',
  79: 'Head',
  3: 'Audio',
  9: 'Place',
  10: 'Model',
  13: 'Decal',
  24: 'Animation',
  38: 'Plugin',
  40: 'Mesh',
  48: 'Climb',
  50: 'Fall',
  51: 'Idle',
  52: 'Jump',
  53: 'Run',
  54: 'Swim',
  55: 'Walk',
  56: 'Pose',
  62: 'Video',
};

export interface AssetDetails {
  name: string;
  /** Readable item type, e.g. "Hat" or "Shirt". */
  type?: string;
}

/** Names and types for a mix of assets and bundles, keyed "Asset:123" / "Bundle:45". */
export async function getCatalogDetails(
  items: { id: number; itemType: 'Asset' | 'Bundle' }[],
): Promise<Map<string, CatalogItem>> {
  if (!items.length) return new Map();
  const batches = await Promise.all(
    chunk(items, 100).map((part) =>
      post<{ data: { id: number; itemType: 'Asset' | 'Bundle'; name: string; assetType?: number }[] }>(
        api('catalog', '/v1/catalog/items/details'),
        { items: part.map((i) => ({ itemType: i.itemType, id: i.id })) },
      ),
    ),
  );
  return new Map(
    batches
      .flatMap((b) => b.data)
      .map((d) => [
        `${d.itemType}:${d.id}`,
        {
          id: d.id,
          itemType: d.itemType,
          name: d.name,
          assetType: d.assetType,
          type: d.itemType === 'Bundle' ? 'Bundle' : d.assetType ? ASSET_TYPES[d.assetType] : undefined,
        },
      ]),
  );
}

export async function getAssetDetails(assetIds: number[]): Promise<Map<number, AssetDetails>> {
  if (!assetIds.length) return new Map();
  const batches = await Promise.all(
    chunk(assetIds, 100).map((ids) =>
      post<{ data: { id: number; name: string; assetType?: number }[] }>(
        api('catalog', '/v1/catalog/items/details'),
        { items: ids.map((id) => ({ itemType: 'Asset', id })) },
      ),
    ),
  );
  return new Map(
    batches
      .flatMap((b) => b.data)
      .map((d) => [d.id, { name: d.name, type: d.assetType ? ASSET_TYPES[d.assetType] : undefined }]),
  );
}

export async function getFollowerCount(userId: number): Promise<number> {
  return (await get<{ count: number }>(api('friends', `/v1/users/${userId}/followers/count`))).count;
}

export async function getFollowingCount(userId: number): Promise<number> {
  return (await get<{ count: number }>(api('friends', `/v1/users/${userId}/followings/count`))).count;
}

export const PresenceType = {
  Offline: 0,
  Online: 1,
  InGame: 2,
  InStudio: 3,
  Invisible: 4,
} as const;

export interface Presence {
  userId: number;
  userPresenceType: number;
  lastLocation: string;
  placeId: number | null;
  universeId: number | null;
  /** The server they're in, when their privacy settings allow joining. */
  gameId?: string | null;
  lastOnline?: string | null;
}

/** When each user was last online (best effort; Roblox may not return everyone). */
export async function getLastOnline(userIds: number[]): Promise<Map<number, string>> {
  const batches = await Promise.all(
    chunk(userIds, 50).map((ids) =>
      post<{ lastOnlineTimestamps: { userId: number; lastOnline: string }[] }>(
        api('presence', '/v1/presence/last-online'),
        { userIds: ids },
      ),
    ),
  );
  return new Map(batches.flatMap((b) => b.lastOnlineTimestamps).map((t) => [t.userId, t.lastOnline]));
}

export async function getPresences(userIds: number[]): Promise<Map<number, Presence>> {
  const batches = await Promise.all(
    chunk(userIds, 50).map((ids) =>
      post<{ userPresences: Presence[] }>(api('presence', '/v1/presence/users'), { userIds: ids }),
    ),
  );
  return new Map(batches.flatMap((b) => b.userPresences).map((p) => [p.userId, p]));
}

/* ---------- Thumbnails ---------- */

interface ThumbnailResult {
  targetId: number;
  state: string;
  imageUrl: string | null;
}

async function thumbnails(
  path: string,
  idParam: string,
  ids: number[],
  size: string,
  rounds = 3,
): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  let todo = [...new Set(ids)];
  // Roblox renders thumbnails on demand and answers "Pending" at first; ask again shortly.
  for (let round = 0; todo.length && round < rounds; round++) {
    if (round) await wait(1200 * round);
    const batches = await Promise.all(
      chunk(todo, 100).map((part) =>
        get<{ data: ThumbnailResult[] }>(
          api('thumbnails', `${path}?${idParam}=${part.join(',')}&size=${size}&format=Png&isCircular=false`),
        ),
      ),
    );
    const pending: number[] = [];
    for (const t of batches.flatMap((b) => b.data)) {
      if (t.imageUrl) map.set(t.targetId, t.imageUrl);
      else if (t.state === 'Pending') pending.push(t.targetId);
    }
    todo = pending;
  }
  return map;
}

/** Headshots. `rounds` is how many times to ask again for ones Roblox is still drawing. */
export const getHeadshots = (userIds: number[], size = '150x150', rounds = 3) =>
  thumbnails('/v1/users/avatar-headshot', 'userIds', userIds, size, rounds);

export const getAvatars = (userIds: number[], size = '420x420') =>
  thumbnails('/v1/users/avatar', 'userIds', userIds, size);

export const getGameIcons = (universeIds: number[], size = '256x256') =>
  thumbnails('/v1/games/icons', 'universeIds', universeIds, size);

export const getAssetThumbnails = (assetIds: number[], size = '150x150') =>
  thumbnails('/v1/assets', 'assetIds', assetIds, size);

export const getGroupIcons = (groupIds: number[], size = '150x150') =>
  thumbnails('/v1/groups/icons', 'groupIds', groupIds, size);

export const getBundleThumbnails = (bundleIds: number[], size = '150x150') =>
  thumbnails('/v1/bundles/thumbnails', 'bundleIds', bundleIds, size);

export const getGamePassIcons = (passIds: number[], size = '150x150') =>
  thumbnails('/v1/game-passes', 'gamePassIds', passIds, size);

export const getOutfitThumbnails = (outfitIds: number[], size = '150x150') =>
  thumbnails('/v1/users/outfits', 'userOutfitIds', outfitIds, size);

export const getBadgeIcons = (badgeIds: number[], size = '150x150') =>
  thumbnails('/v1/badges/icons', 'badgeIds', badgeIds, size);

/** First screenshot of each experience, for wide game cards. */
export async function getGameCovers(universeIds: number[]): Promise<Map<number, string>> {
  if (!universeIds.length) return new Map();
  const batches = await Promise.all(
    chunk(universeIds, 50).map((ids) =>
      get<{ data: { universeId: number; thumbnails: ThumbnailResult[] }[] }>(
        api(
          'thumbnails',
          `/v1/games/multiget/thumbnails?universeIds=${ids.join(',')}&countPerUniverse=1&size=768x432&format=Png&isCircular=false`,
        ),
      ),
    ),
  );
  const map = new Map<number, string>();
  for (const u of batches.flatMap((b) => b.data)) {
    const url = u.thumbnails[0]?.imageUrl;
    if (url) map.set(u.universeId, url);
  }
  return map;
}

export async function getGameScreenshots(universeId: number): Promise<string[]> {
  const res = await get<{ data: { thumbnails: ThumbnailResult[] }[] }>(
    api(
      'thumbnails',
      `/v1/games/multiget/thumbnails?universeIds=${universeId}&countPerUniverse=10&size=768x432&format=Png&isCircular=false`,
    ),
  );
  return (res.data[0]?.thumbnails ?? []).flatMap((t) => (t.imageUrl ? [t.imageUrl] : []));
}

/* ---------- Games ---------- */

export interface FavoriteGame {
  id: number; // universe ID
  name: string;
  rootPlace: { id: number };
  placeVisits: number;
}

export async function getFavoriteGames(userId: number): Promise<FavoriteGame[]> {
  const res = await get<{ data: FavoriteGame[] }>(
    api('games', `/v2/users/${userId}/favorite/games?limit=25&sortOrder=Desc`),
  );
  return res.data;
}

/** Public experiences a user made, most visited first. */
export async function getUserGames(userId: number): Promise<FavoriteGame[]> {
  const res = await get<{ data: FavoriteGame[] }>(
    api('games', `/v2/users/${userId}/games?accessFilter=2&limit=50&sortOrder=Desc`),
  );
  return [...res.data].sort((a, b) => (b.placeVisits ?? 0) - (a.placeVisits ?? 0));
}

/* ---------- Groups ---------- */

export interface GroupMembership {
  group: { id: number; name: string; memberCount: number; hasVerifiedBadge?: boolean };
  role: { name: string; rank: number };
  isPrimaryGroup?: boolean;
}

export async function getUserGroups(userId: number): Promise<GroupMembership[]> {
  const res = await get<{ data: GroupMembership[] }>(api('groups', `/v1/users/${userId}/groups/roles`));
  return [...res.data].sort(
    (a, b) =>
      Number(!!b.isPrimaryGroup) - Number(!!a.isPrimaryGroup) || b.group.memberCount - a.group.memberCount,
  );
}

/* ---------- Inventory & badges ---------- */

export async function canViewInventory(userId: number): Promise<boolean> {
  return (await get<{ canView: boolean }>(api('inventory', `/v1/users/${userId}/can-view-inventory`)))
    .canView;
}

export interface InventoryItem {
  assetId: number;
  name: string;
}

/** Owned assets of the given types, newest first, 100 at a time. */
export async function getInventory(
  userId: number,
  assetTypes: string[],
  cursor?: string | null,
): Promise<Page<InventoryItem>> {
  const res = await get<{
    data: { assetId: number; name?: string; assetName?: string }[];
    nextPageCursor: string | null;
  }>(
    api(
      'inventory',
      `/v2/users/${userId}/inventory?assetTypes=${assetTypes.join(',')}&limit=100&sortOrder=Desc${cursorParam(cursor)}`,
    ),
  );
  // Owning several copies lists an asset more than once.
  const seen = new Set<number>();
  const items = res.data.flatMap((item) => {
    if (seen.has(item.assetId)) return [];
    seen.add(item.assetId);
    return [{ assetId: item.assetId, name: item.name ?? item.assetName ?? 'Item' }];
  });
  return { items, next: res.nextPageCursor };
}

export interface NamedItem {
  id: number;
  name: string;
}

/** Bundles (avatar packages, animation packs…) the user owns. */
export async function getOwnedBundles(userId: number, cursor?: string | null): Promise<Page<NamedItem>> {
  const res = await get<{ data: NamedItem[]; nextPageCursor: string | null }>(
    api('catalog', `/v1/users/${userId}/bundles?limit=100&sortOrder=Desc${cursorParam(cursor)}`),
  );
  return { items: res.data, next: res.nextPageCursor };
}

/** Game passes the user owns. Roblox pages these by the last pass ID. */
export async function getOwnedPasses(userId: number, cursor?: string | null): Promise<Page<NamedItem>> {
  const res = await get<{ gamePasses: { gamePassId?: number; id?: number; name: string }[] }>(
    api(
      'apis',
      `/game-passes/v1/users/${userId}/game-passes?count=100${cursor ? `&exclusiveStartId=${cursor}` : ''}`,
    ),
  );
  const items = res.gamePasses
    .map((p) => ({ id: p.gamePassId ?? p.id ?? 0, name: p.name }))
    .filter((p) => p.id);
  return { items, next: items.length === 100 ? String(items[items.length - 1].id) : null };
}

/** Game passes sold in one experience. */
export async function getUniversePasses(universeId: number): Promise<NamedItem[]> {
  try {
    const res = await get<{ gamePasses: { id: number; name: string }[] }>(
      api('apis', `/game-passes/v1/universes/${universeId}/game-passes?passView=Full&pageSize=100`),
    );
    return res.gamePasses;
  } catch {
    const res = await get<{ data: NamedItem[] }>(
      api('games', `/v1/games/${universeId}/game-passes?limit=100&sortOrder=Asc`),
    );
    return res.data;
  }
}

/* ---------- Catalog ---------- */

export interface CatalogItem {
  id: number;
  itemType: 'Asset' | 'Bundle';
  name: string;
  assetType?: number;
  /** Readable type, e.g. "Hat" or "Shirt". */
  type?: string;
}

/** Marketplace items (clothing, accessories, bundles) the user made, 120 at a time. */
export async function getCreatedItems(userId: number, cursor?: string | null): Promise<Page<CatalogItem>> {
  const res = await get<{
    data: { id: number; itemType: 'Asset' | 'Bundle' }[];
    nextPageCursor: string | null;
  }>(
    api(
      'catalog',
      `/v1/search/items?Category=1&CreatorTargetId=${userId}&CreatorType=User&SalesTypeFilter=1&SortType=3&Limit=120${cursorParam(cursor)}`,
    ),
  );
  const details = await getCatalogDetails(res.data);
  const items = res.data.map(
    (d) => details.get(`${d.itemType}:${d.id}`) ?? { id: d.id, itemType: d.itemType, name: 'Item' },
  );
  return { items, next: res.nextPageCursor };
}

/** Favorited marketplace items of one asset type (8 = hats, 11 = shirts…). */
export async function getFavoriteItems(userId: number, assetTypeId: number): Promise<CatalogItem[]> {
  const res = await get<{
    Data?: { Items?: { Item: { AssetId: number; Name: string; AssetType: number } }[] };
  }>(
    api(
      'www',
      `/users/favorites/list-json?assetTypeId=${assetTypeId}&itemsPerPage=100&pageNumber=1&userId=${userId}`,
    ),
  );
  return (res.Data?.Items ?? []).map(({ Item }) => ({
    id: Item.AssetId,
    itemType: 'Asset' as const,
    name: Item.Name,
    assetType: Item.AssetType,
    type: ASSET_TYPES[Item.AssetType],
  }));
}

export interface Badge {
  id: number;
  name: string;
  description: string | null;
  /** The experience that hands out this badge. */
  awardingUniverse?: { id: number; name: string; rootPlaceId: number };
  /** How many players have it; Roblox includes this in most badge lists. */
  statistics?: { winRatePercentage?: number; awardedCount?: number };
}

/** Badges, newest first, 100 at a time. */
export async function getUserBadges(userId: number, cursor?: string | null): Promise<Page<Badge>> {
  const res = await get<{ data: Badge[]; nextPageCursor: string | null }>(
    api('badges', `/v1/users/${userId}/badges?limit=100&sortOrder=Desc${cursorParam(cursor)}`),
  );
  return { items: res.data, next: res.nextPageCursor };
}

/** When the user earned each badge (ISO date). */
export async function getBadgeAwardedDates(userId: number, badgeIds: number[]): Promise<Map<number, string>> {
  if (!badgeIds.length) return new Map();
  const batches = await Promise.all(
    chunk(badgeIds, 100).map((ids) =>
      get<{ data: { badgeId: number; awardedDate: string }[] }>(
        api('badges', `/v1/users/${userId}/badges/awarded-dates?badgeIds=${ids.join(',')}`),
      ),
    ),
  );
  return new Map(batches.flatMap((b) => b.data).map((d) => [d.badgeId, d.awardedDate]));
}

/* ---------- Outfits ---------- */

export interface Outfit {
  id: number;
  name: string;
}

/** Saved outfits the user made (not bundles). */
export async function getOutfits(userId: number): Promise<Outfit[]> {
  const res = await get<{ data: Outfit[] }>(
    api('avatar', `/v2/avatar/users/${userId}/outfits?page=1&itemsPerPage=50&isEditable=true`),
  );
  return res.data;
}

export async function getUniverseId(placeId: number): Promise<number | null> {
  const res = await get<{ universeId: number | null }>(
    api('apis', `/universes/v1/places/${placeId}/universe`),
  );
  return res.universeId;
}

export interface GameDetails {
  id: number;
  rootPlaceId: number;
  name: string;
  description: string | null;
  creator: { id: number; name: string; type: 'User' | 'Group'; hasVerifiedBadge: boolean };
  playing: number;
  visits: number;
  favoritedCount: number;
  maxPlayers: number;
  created: string;
  updated: string;
  genre: string;
  /** Newer genre label, e.g. "Obby & Platformer". */
  genre_l1?: string;
  createVipServersAllowed?: boolean;
}

export async function getGame(universeId: number): Promise<GameDetails | null> {
  const res = await get<{ data: GameDetails[] }>(api('games', `/v1/games?universeIds=${universeId}`));
  return res.data[0] ?? null;
}

export async function getGames(universeIds: number[]): Promise<Map<number, GameDetails>> {
  if (!universeIds.length) return new Map();
  const batches = await Promise.all(
    chunk(universeIds, 50).map((ids) =>
      get<{ data: GameDetails[] }>(api('games', `/v1/games?universeIds=${ids.join(',')}`)),
    ),
  );
  return new Map(batches.flatMap((b) => b.data).map((g) => [g.id, g]));
}

export async function getGameVotes(
  universeId: number,
): Promise<{ upVotes: number; downVotes: number } | null> {
  const res = await get<{ data: { id: number; upVotes: number; downVotes: number }[] }>(
    api('games', `/v1/games/votes?universeIds=${universeId}`),
  );
  return res.data[0] ?? null;
}

/** Up and down votes for many experiences at once. */
export async function getVotes(
  universeIds: number[],
): Promise<Map<number, { upVotes: number; downVotes: number }>> {
  if (!universeIds.length) return new Map();
  const batches = await Promise.all(
    chunk(universeIds, 50).map((ids) =>
      get<{ data: { id: number; upVotes: number; downVotes: number }[] }>(
        api('games', `/v1/games/votes?universeIds=${ids.join(',')}`),
      ),
    ),
  );
  return new Map(batches.flatMap((b) => b.data).map((v) => [v.id, v]));
}

/* ---------- Game page ---------- */

/** The user's like (true), dislike (false) or no vote (null), and whether Roblox lets them vote. */
export interface MyVote {
  vote: boolean | null;
  canVote: boolean;
  /** Roblox's reason code when they can't, e.g. "PlayGame". */
  reason?: string;
}

export async function getMyVote(universeId: number): Promise<MyVote> {
  const res = await get<{ canVote: boolean; userVote: boolean | null; reasonForNotVoteable?: string }>(
    api('games', `/v1/games/${universeId}/votes/user`),
  );
  return { vote: res.userVote, canVote: res.canVote, reason: res.reasonForNotVoteable || undefined };
}

/**
 * Likes (true), dislikes (false) or clears the vote (null). Roblox's site
 * votes through the voting API by place; the older games endpoint is the fallback.
 */
export async function setMyVote(universeId: number, placeId: number, vote: boolean | null): Promise<void> {
  try {
    await request(
      `https://apis.roblox.com/voting-api/vote/asset/${placeId}?vote=${vote === null ? '' : vote}`,
      { method: 'POST' },
    );
  } catch (first) {
    console.warn('[Flora] voting-api refused the vote, trying the games API', first);
    try {
      await request(api('games', `/v1/games/${universeId}/user-votes`), {
        method: 'PATCH',
        body: JSON.stringify({ vote }),
      });
    } catch (second) {
      // Report whichever error says why.
      throw second instanceof RobloxError && second.detail ? second : first;
    }
  }
}

export interface Server {
  id: string;
  playing: number;
  maxPlayers: number;
  ping?: number;
  fps?: number;
  /** Anonymous tokens for the players in it, good only for fetching their headshots. */
  playerTokens?: string[];
}

/** Headshots for server player tokens (Roblox doesn't say who they are). */
export async function getTokenHeadshots(tokens: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(tokens)];
  await Promise.all(
    chunk(unique, 100).map(async (part) => {
      try {
        const res = await post<{ data: { requestId: string; imageUrl: string | null }[] }>(
          api('thumbnails', '/v1/batch'),
          part.map((token) => ({
            requestId: token,
            token,
            type: 'AvatarHeadShot',
            size: '48x48',
            format: 'png',
            isCircular: true,
          })),
        );
        for (const t of res.data) if (t.imageUrl) map.set(t.requestId, t.imageUrl);
      } catch {
        // Missing faces just show as blank circles.
      }
    }),
  );
  return map;
}

/** Public servers of a place, fullest first (or emptiest first). */
export async function getServers(
  placeId: number,
  { fullestFirst = true, hideFull = false } = {},
  cursor?: string | null,
): Promise<Page<Server>> {
  const res = await get<{ data: Server[]; nextPageCursor: string | null }>(
    api(
      'games',
      `/v1/games/${placeId}/servers/0?sortOrder=${fullestFirst ? 2 : 1}&excludeFullGames=${hideFull}&limit=100${cursorParam(cursor)}`,
    ),
  );
  return { items: res.data, next: res.nextPageCursor };
}

export async function getFavorited(universeId: number): Promise<boolean> {
  const res = await get<{ isFavorited: boolean }>(api('games', `/v1/games/${universeId}/favorites`));
  return res.isFavorited;
}

export async function setFavorited(universeId: number, isFavorited: boolean): Promise<void> {
  await post(api('games', `/v1/games/${universeId}/favorites`), { isFavorited });
}

/** Whether the user follows an experience's updates (and whether they can). */
export async function getFollowingGame(
  userId: number,
  universeId: number,
): Promise<{ following: boolean; canFollow: boolean }> {
  const res = await get<{ IsFollowing: boolean; CanFollow: boolean }>(
    api('followings', `/v1/users/${userId}/universes/${universeId}/status`),
  );
  return { following: res.IsFollowing, canFollow: res.CanFollow };
}

export async function setFollowingGame(userId: number, universeId: number, follow: boolean): Promise<void> {
  await request(api('followings', `/v1/users/${userId}/universes/${universeId}`), {
    method: follow ? 'POST' : 'DELETE',
  });
}

export interface GameBadge {
  id: number;
  name: string;
  description: string | null;
  /** Share of players who have it, 0–100. */
  rarity: number | null;
  awardedCount: number;
}

/** Badges an experience hands out (enabled ones only). */
export async function getGameBadges(universeId: number): Promise<GameBadge[]> {
  const out: GameBadge[] = [];
  let cursor: string | null = null;
  // A few pages at most; very few experiences have more than 300 badges.
  for (let i = 0; i < 3; i++) {
    const res: {
      data: {
        id: number;
        name: string;
        description: string | null;
        enabled: boolean;
        statistics?: { awardedCount: number; winRatePercentage: number };
      }[];
      nextPageCursor: string | null;
    } = await get(
      api('badges', `/v1/universes/${universeId}/badges?limit=100&sortOrder=Asc${cursorParam(cursor)}`),
    );
    for (const b of res.data) {
      if (!b.enabled) continue;
      const rate = b.statistics?.winRatePercentage;
      out.push({
        id: b.id,
        name: b.name,
        description: b.description,
        rarity: typeof rate === 'number' ? rate * 100 : null,
        awardedCount: b.statistics?.awardedCount ?? 0,
      });
    }
    cursor = res.nextPageCursor;
    if (!cursor) break;
  }
  return out;
}

export interface GamePass {
  id: number;
  name: string;
  description: string | null;
  /** Robux; null when it isn't for sale. */
  price: number | null;
}

/** Game passes on sale in an experience, with prices. */
export async function getGamePasses(universeId: number): Promise<GamePass[]> {
  type Raw = {
    id?: number;
    gamePassId?: number;
    name?: string;
    displayName?: string;
    description?: string | null;
    displayDescription?: string | null;
    price?: number | null;
    priceInRobux?: number | null;
    isForSale?: boolean;
  };
  const read = (p: Raw): GamePass => ({
    id: p.id ?? p.gamePassId ?? 0,
    name: p.displayName || p.name || 'Game pass',
    description: p.displayDescription ?? p.description ?? null,
    price: p.isForSale === false ? null : (p.price ?? p.priceInRobux ?? null),
  });
  try {
    const res = await get<{ gamePasses: Raw[] }>(
      api('apis', `/game-passes/v1/universes/${universeId}/game-passes?passView=Full&pageSize=100`),
    );
    return res.gamePasses.map(read).filter((p) => p.id);
  } catch {
    const res = await get<{ data: Raw[] }>(
      api('games', `/v1/games/${universeId}/game-passes?limit=100&sortOrder=Asc`),
    );
    return res.data.map(read).filter((p) => p.id);
  }
}

/** Which of these passes the user owns. */
export async function getOwnedPassIds(userId: number, passIds: number[]): Promise<Set<number>> {
  const owned = new Set<number>();
  await Promise.all(
    passIds.map(async (id) => {
      try {
        const res = await get<{ data: unknown[] }>(
          api('inventory', `/v1/users/${userId}/items/GamePass/${id}`),
        );
        if (res.data.length) owned.add(id);
      } catch {
        // Unknown counts as not owned.
      }
    }),
  );
  return owned;
}

export interface GroupDetails {
  id: number;
  name: string;
  memberCount: number;
  hasVerifiedBadge?: boolean;
}

export const getGroup = (groupId: number) => get<GroupDetails>(api('groups', `/v1/groups/${groupId}`));

/** Roblox's age guidance for an experience, e.g. "Minimal" or "9+". */
export async function getAgeRating(universeId: number): Promise<string | null> {
  const res = await post<{
    ageRecommendationDetails?: { summary?: { ageRecommendation?: { displayName?: string } } };
  }>('https://apis.roblox.com/experience-guidelines-api/experience-guidelines/get-age-recommendation', {
    universeId: String(universeId),
  });
  return res.ageRecommendationDetails?.summary?.ageRecommendation?.displayName ?? null;
}

/** Experiences Roblox recommends next to this one. */
export async function getSimilarGames(universeId: number): Promise<GameSummary[]> {
  const res = await get<{
    games: (GameSummary & { placeId?: number })[];
  }>(api('games', `/v1/games/recommendations/game/${universeId}?maxRows=12`));
  return res.games
    .map((g) => ({ ...g, rootPlaceId: g.rootPlaceId ?? g.placeId ?? 0 }))
    .filter((g) => g.universeId && g.rootPlaceId && g.universeId !== universeId && !g.isSponsored);
}

/* ---------- Discover & search ---------- */

/** One session ID per page load, which Roblox's explore and search APIs ask for. */
const sessionId = crypto.randomUUID();

/** The game shape Roblox's explore and search lists share. */
export interface GameSummary {
  universeId: number;
  rootPlaceId: number;
  name: string;
  playerCount: number;
  totalUpVotes: number;
  totalDownVotes: number;
  isSponsored?: boolean;
}

export interface ExploreSort {
  id: string;
  title: string;
  subtitle?: string;
  games: GameSummary[];
}

/** Roblox's Discover rows (Trending, Popular, Up-and-Coming…), without sponsored games. */
export async function getExploreSorts(): Promise<ExploreSort[]> {
  const res = await get<{
    sorts: {
      sortId: string;
      sortDisplayName: string;
      topicLayoutData?: { infoText?: string };
      contentType?: string;
      games?: GameSummary[];
    }[];
  }>(api('apis', `/explore-api/v1/get-sorts?sessionId=${sessionId}&device=computer&country=all`));
  return res.sorts
    .filter((s) => s.games?.length && !/sponsor/i.test(s.sortId))
    .map((s) => ({
      id: s.sortId,
      title: s.sortDisplayName,
      subtitle: s.topicLayoutData?.infoText,
      games: s.games!.filter((g) => !g.isSponsored),
    }))
    .filter((s) => s.games.length > 0);
}

/**
 * Roblox's own Home rows for this user ("Continue", "Recommended For You"…),
 * games only, sponsored ones left out.
 */
export async function getHomeSorts(): Promise<ExploreSort[]> {
  const res = await post<{
    sorts: {
      topic?: string;
      topicId?: number;
      subtitle?: string;
      recommendationList?: { contentType: string; contentId: number }[];
    }[];
    contentMetadata?: { Game?: Record<string, GameSummary & { placeId?: number }> };
  }>('https://apis.roblox.com/discovery-api/omni-recommendation', { pageType: 'Home', sessionId });
  const games = res.contentMetadata?.Game ?? {};
  return (
    res.sorts
      // Favorites is left out: Flora's own "Your favorites" row covers it, with live stats.
      .filter(
        (s) =>
          s.topic && s.recommendationList?.length && !/sponsor|^\s*(your\s+)?favou?rites\s*$/i.test(s.topic),
      )
      .map((s) => ({
        id: `home:${s.topicId ?? s.topic}`,
        title: s.topic === 'Continue' ? 'Jump back in' : s.topic!,
        subtitle: s.subtitle || undefined,
        games: s
          .recommendationList!.filter((r) => r.contentType === 'Game')
          .map((r) => games[String(r.contentId)])
          .filter((g): g is GameSummary & { placeId?: number } => !!g && !g.isSponsored)
          .map((g) => ({ ...g, rootPlaceId: g.rootPlaceId ?? g.placeId ?? 0 }))
          .filter((g) => g.universeId && g.rootPlaceId),
      }))
      .filter((s) => s.games.length > 0)
  );
}

/** Experiences matching a search, best first; `next` pages through more. */
export async function searchGames(query: string, cursor?: string | null): Promise<Page<GameSummary>> {
  const res = await get<{
    searchResults: { contentGroupType: string; contents: (GameSummary & { contentType?: string })[] }[];
    nextPageToken?: string | null;
  }>(
    api(
      'apis',
      `/search-api/omni-search?searchQuery=${encodeURIComponent(query)}&sessionId=${sessionId}&pageType=all${
        cursor ? `&pageToken=${encodeURIComponent(cursor)}` : ''
      }`,
    ),
  );
  const items = res.searchResults
    .filter((r) => r.contentGroupType === 'Game')
    .flatMap((r) => r.contents)
    .filter((g) => g.universeId && !g.isSponsored);
  return { items, next: res.nextPageToken || null };
}

/** People whose username or display name matches. Roblox needs 3+ characters. */
export async function searchUsers(query: string, limit: 10 | 25 | 50 | 100 = 25): Promise<UserSummary[]> {
  const res = await get<{ data: UserSummary[] }>(
    api('users', `/v1/users/search?keyword=${encodeURIComponent(query)}&limit=${limit}`),
  );
  return res.data;
}

export interface GroupSummary {
  id: number;
  name: string;
  memberCount: number;
  hasVerifiedBadge?: boolean;
}

/** Groups (communities) matching a search. Roblox needs 2+ characters. */
export async function searchGroups(query: string, limit: 10 | 25 | 50 | 100 = 25): Promise<GroupSummary[]> {
  const res = await get<{ data: GroupSummary[] }>(
    api(
      'groups',
      `/v1/groups/search?keyword=${encodeURIComponent(query)}&limit=${limit}&prioritizeExactMatch=true`,
    ),
  );
  return res.data;
}

/* ---------- Friends: requests, unfriend, unfollow ---------- */

export interface FriendRequest extends UserSummary {
  /** ISO time the request was sent. */
  sentAt?: string;
  /** Usernames of friends you have in common. */
  mutualFriends: string[];
}

/** Friend requests sent to the signed-in user, newest first. */
export async function getFriendRequests(cursor?: string | null): Promise<Page<FriendRequest>> {
  const res = await get<{
    data: (Partial<UserSummary> & {
      id: number;
      friendRequest?: { sentAt?: string };
      mutualFriendsList?: string[];
    })[];
    nextPageCursor: string | null;
  }>(api('friends', `/v1/my/friends/requests?limit=100&sortOrder=Desc${cursorParam(cursor)}`));
  const named = await withNames(res.data);
  const byId = new Map(res.data.map((r) => [r.id, r]));
  return {
    items: named.map((u) => ({
      ...u,
      sentAt: byId.get(u.id)?.friendRequest?.sentAt,
      mutualFriends: byId.get(u.id)?.mutualFriendsList ?? [],
    })),
    next: res.nextPageCursor,
  };
}

export const acceptFriendRequest = (userId: number) =>
  post(api('friends', `/v1/users/${userId}/accept-friend-request`), {});

export const declineFriendRequest = (userId: number) =>
  post(api('friends', `/v1/users/${userId}/decline-friend-request`), {});

export const unfriend = (userId: number) => post(api('friends', `/v1/users/${userId}/unfriend`), {});

export const unfollow = (userId: number) => post(api('friends', `/v1/users/${userId}/unfollow`), {});

/* ---------- Messages ---------- */

export type MessageTab = 'Inbox' | 'Sent' | 'Archive';

export interface Message {
  id: number;
  sender: UserSummary;
  recipient: UserSummary;
  subject: string;
  body: string;
  created: string;
  isRead: boolean;
  isSystemMessage: boolean;
}

/** One page of the signed-in user's Roblox messages (pages start at 0). */
export async function getMessages(
  tab: MessageTab,
  pageNumber = 0,
  pageSize = 20,
): Promise<{ items: Message[]; totalPages: number; total: number }> {
  const res = await get<{
    collection: Message[];
    totalPages: number;
    totalCollectionSize: number;
  }>(api('privatemessages', `/v1/messages?messageTab=${tab}&pageNumber=${pageNumber}&pageSize=${pageSize}`));
  return {
    items: res.collection ?? [],
    totalPages: res.totalPages ?? 0,
    total: res.totalCollectionSize ?? 0,
  };
}

const messageAction = (action: string) => (messageIds: number[]) =>
  messageIds.length
    ? post(api('privatemessages', `/v1/messages/${action}`), { messageIds })
    : Promise.resolve();

export const markMessagesRead = messageAction('mark-read');
export const markMessagesUnread = messageAction('mark-unread');
export const archiveMessages = messageAction('archive');
export const unarchiveMessages = messageAction('unarchive');

/** Sends a friend request. Roblox may ask for a captcha, which only its own site can show. */
export async function sendFriendRequest(userId: number): Promise<void> {
  await post(api('friends', `/v1/users/${userId}/request-friendship`), {
    friendshipOriginSourceType: 'UserProfile',
  });
}

/* ---------- Profile actions ---------- */

export type FriendshipStatus = 'NotFriends' | 'Friends' | 'RequestSent' | 'RequestReceived';

/** Where you stand with someone: friends, a request either way, or nothing. */
export async function getFriendshipStatus(myId: number, userId: number): Promise<FriendshipStatus> {
  const res = await get<{ data: { id: number; status: FriendshipStatus }[] }>(
    api('friends', `/v1/users/${myId}/friends/statuses?userIds=${userId}`),
  );
  return res.data.find((d) => d.id === userId)?.status ?? 'NotFriends';
}

export async function isFollowing(userId: number): Promise<boolean> {
  const res = await post<{ followings: { userId: number; isFollowing: boolean }[] }>(
    api('friends', '/v1/user/following-exists'),
    { targetUserIds: [userId] },
  );
  return res.followings.find((f) => f.userId === userId)?.isFollowing ?? false;
}

/** Follows someone. Roblox may ask for a captcha, which only its own site can show. */
export const follow = (userId: number) => post(api('friends', `/v1/users/${userId}/follow`), {});

/**
 * Changes your Roblox bio. Returns the bio as Roblox stored it (it may filter
 * words to ###). Throws an Error whose message is Roblox's explanation.
 */
export async function setDescription(description: string): Promise<string> {
  try {
    const res = await post<{ description?: string }>(api('users', '/v1/description'), { description });
    return res.description ?? description;
  } catch (e) {
    throw new Error(e instanceof RobloxError ? (e.detail ?? '') : '');
  }
}

/* ---------- Blocking ---------- */

const blocking = (path: string) => `https://apis.roblox.com/user-blocking-api/v1/users/${path}`;

export async function isBlocked(userId: number): Promise<boolean> {
  const res = await get<boolean | { isBlocked?: boolean }>(blocking(`${userId}/is-blocked`));
  return typeof res === 'boolean' ? res : !!res?.isBlocked;
}

export const blockUser = (userId: number) => post(blocking(`${userId}/block-user`), {});
export const unblockUser = (userId: number) => post(blocking(`${userId}/unblock-user`), {});

/* ---------- Badge pages ---------- */

export interface BadgeDetails {
  id: number;
  name: string;
  description: string;
  enabled: boolean;
  created: string;
  awardedCount: number;
  pastDayAwardedCount: number;
  /** Share of players who have it, 0–100. */
  winRate: number;
  game: { universeId: number; placeId: number; name: string } | null;
  icon?: string;
}

export async function getBadge(badgeId: number): Promise<BadgeDetails> {
  const [b, icons] = await Promise.all([
    get<{
      id: number;
      displayName?: string;
      name: string;
      displayDescription?: string;
      description?: string;
      enabled: boolean;
      created: string;
      statistics?: { awardedCount?: number; pastDayAwardedCount?: number; winRatePercentage?: number };
      awardingUniverse?: { id: number; name: string; rootPlaceId: number };
    }>(api('badges', `/v1/badges/${badgeId}`)),
    getBadgeIcons([badgeId], '150x150').catch(() => new Map<number, string>()),
  ]);
  return {
    id: b.id,
    name: b.displayName || b.name,
    description: b.displayDescription ?? b.description ?? '',
    enabled: b.enabled,
    created: b.created,
    awardedCount: b.statistics?.awardedCount ?? 0,
    pastDayAwardedCount: b.statistics?.pastDayAwardedCount ?? 0,
    winRate: (b.statistics?.winRatePercentage ?? 0) * 100,
    game: b.awardingUniverse
      ? {
          universeId: b.awardingUniverse.id,
          placeId: b.awardingUniverse.rootPlaceId,
          name: b.awardingUniverse.name,
        }
      : null,
    icon: icons.get(badgeId),
  };
}

/* ---------- Badge rarity ---------- */

/**
 * Roblox's own rarity names and where they start, by the share of yesterday's
 * players who earned the badge. Most common first.
 */
export const RARITIES = [
  [90, 'Freebie'],
  [80, 'Cake Walk'],
  [50, 'Easy'],
  [30, 'Moderate'],
  [20, 'Challenging'],
  [10, 'Hard'],
  [5, 'Extreme'],
  [1, 'Insane'],
  [0, 'Impossible'],
] as const;
export type RarityLabel = (typeof RARITIES)[number][1];

export const rarityLabel = (percent: number): RarityLabel =>
  (RARITIES.find(([min]) => percent >= min) ?? RARITIES[RARITIES.length - 1])[1];

/** Roblox sends rarity as a fraction (0.065 is 6.5%). */
export const percentOf = (winRate: number | undefined) =>
  typeof winRate === 'number' && Number.isFinite(winRate) ? winRate * 100 : undefined;

/* ---------- Game pass pages ---------- */

export interface PassDetails {
  id: number;
  productId: number | null;
  name: string;
  description: string;
  price: number | null;
  creator: { id: number; name: string; type: 'User' | 'Group' };
  created: string;
  updated: string;
  icon?: string;
}

export async function getPass(passId: number): Promise<PassDetails> {
  const [p, icons] = await Promise.all([
    get<{
      ProductId?: number;
      Name: string;
      Description?: string;
      PriceInRobux?: number | null;
      IsForSale?: boolean;
      Creator: { Id: number; Name: string; CreatorType: 'User' | 'Group'; CreatorTargetId?: number };
      Created: string;
      Updated: string;
    }>(`https://apis.roblox.com/game-passes/v1/game-passes/${passId}/product-info`),
    getGamePassIcons([passId], '150x150').catch(() => new Map<number, string>()),
  ]);
  return {
    id: passId,
    productId: p.ProductId ?? null,
    name: p.Name,
    description: p.Description ?? '',
    price: p.IsForSale && p.PriceInRobux != null ? p.PriceInRobux : null,
    creator: {
      id: p.Creator.CreatorTargetId ?? p.Creator.Id,
      name: p.Creator.Name,
      type: p.Creator.CreatorType,
    },
    created: p.Created,
    updated: p.Updated,
    icon: icons.get(passId),
  };
}

/** Buys a pass at the price shown. Roblox refuses (and charges nothing) if the price changed. */
export async function buyPass(pass: PassDetails): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!pass.productId || pass.price === null) return { ok: false, reason: 'Not for sale.' };
  try {
    const res = await post<{ purchased?: boolean; reason?: string; errorMsg?: string }>(
      api('economy', `/v1/purchases/products/${pass.productId}`),
      { expectedCurrency: 1, expectedPrice: pass.price, expectedSellerId: pass.creator.id },
    );
    if (res.purchased || res.reason === 'AlreadyOwned') return { ok: true };
    return { ok: false, reason: res.errorMsg || res.reason || "Roblox didn't complete the purchase." };
  } catch (e) {
    return {
      ok: false,
      reason: e instanceof RobloxError && e.detail ? e.detail : "Roblox didn't complete the purchase.",
    };
  }
}

/* ---------- Event pages ---------- */

export interface EventDetails {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  start: string;
  end: string;
  status: string;
  host: { id: number; type: string; name: string; verified: boolean } | null;
  universeId: number | null;
  placeId: number | null;
  images: string[];
  /** Whether you said you're going (signed in only). */
  going: boolean | null;
}

export async function getEvent(eventId: string, signedIn: boolean): Promise<EventDetails> {
  type Raw = {
    id: string;
    displayTitle?: string;
    title: string;
    displaySubtitle?: string;
    subtitle?: string;
    displayDescription?: string;
    description?: string;
    eventTime: { startUtc: string; endUtc: string };
    eventStatus: string;
    host?: { hostId: number; hostType: string; hostName: string; hasVerifiedBadge?: boolean };
    universeId?: number;
    placeId?: number;
    thumbnails?: { mediaId: number; rank: number }[];
    userRsvpStatus?: string;
  };
  const base = 'https://apis.roblox.com/virtual-events/v1/virtual-events';
  const e = signedIn
    ? await get<Raw>(`${base}/${eventId}`).catch(() => get<Raw>(`${base}/public/${eventId}`))
    : await get<Raw>(`${base}/public/${eventId}`);
  const media = [...(e.thumbnails ?? [])].sort((a, b) => a.rank - b.rank).map((t) => t.mediaId);
  const thumbs = await getAssetThumbnails(media, '768x432').catch(() => new Map<number, string>());
  return {
    id: e.id,
    title: e.displayTitle || e.title,
    subtitle: e.displaySubtitle ?? e.subtitle ?? '',
    description: e.displayDescription ?? e.description ?? '',
    start: e.eventTime.startUtc,
    end: e.eventTime.endUtc,
    status: e.eventStatus,
    host: e.host
      ? {
          id: e.host.hostId,
          type: e.host.hostType,
          name: e.host.hostName,
          verified: !!e.host.hasVerifiedBadge,
        }
      : null,
    universeId: e.universeId ?? null,
    placeId: e.placeId ?? null,
    images: media.flatMap((m) => thumbs.get(m) ?? []),
    going: e.userRsvpStatus === undefined ? null : e.userRsvpStatus === 'going',
  };
}

/** Says you're going (Roblox reminds you) or not. */
export const setEventRsvp = (eventId: string, going: boolean) =>
  post(`https://apis.roblox.com/virtual-events/v1/virtual-events/${eventId}/rsvps`, {
    rsvpStatus: going ? 'going' : 'notGoing',
  });

/* ---------- Limiteds someone owns ---------- */

export interface Collectible {
  userAssetId: number;
  assetId: number;
  name: string;
  serial: number | null;
  rap: number | null;
}

/** Limiteds in an inventory (up to 500), when the inventory is public. */
export async function getCollectibles(userId: number): Promise<Collectible[]> {
  const out: Collectible[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 5; page++) {
    const res: {
      data: {
        userAssetId: number;
        assetId: number;
        name: string;
        serialNumber?: number | null;
        recentAveragePrice?: number | null;
      }[];
      nextPageCursor: string | null;
    } = await get(
      api(
        'inventory',
        `/v1/users/${userId}/assets/collectibles?limit=100&sortOrder=Desc${cursorParam(cursor)}`,
      ),
    );
    out.push(
      ...res.data.map((d) => ({
        userAssetId: d.userAssetId,
        assetId: d.assetId,
        name: d.name,
        serial: d.serialNumber ?? null,
        rap: d.recentAveragePrice ?? null,
      })),
    );
    cursor = res.nextPageCursor;
    if (!cursor) break;
  }
  return out;
}
