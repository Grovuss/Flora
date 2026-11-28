/**
 * Flora's own server: "Sign in with Roblox", custom statuses and live updates.
 *
 * The server never sees Roblox cookies. Sign-in goes through Roblox's OAuth
 * page, which only tells Flora who you are (openid + profile).
 */

import { getAuthenticatedUser, getFriends } from './roblox';

export const FLORA_API = 'https://flora-api.grovuss.workers.dev';
const ROBLOX_CLIENT_ID = '7973698252304942457';
const AUTHORIZE = 'https://apis.roblox.com/oauth/v1/authorize';
/**
 * Where Roblox sends you after you approve. Nothing needs to run there: Flora
 * watches its sign-in window and reads the code from the address as soon as
 * Roblox heads to it, then closes the window. Must match a redirect URL on
 * the Roblox OAuth app exactly.
 */
export const REDIRECT_URI = 'http://localhost/flora-signin';
const SESSION_KEY = 'flora.session';

export type Visibility = 'everyone' | 'friends' | 'nobody';

/** Flora ranks, highest first, with their names and colors. Matches the server. */
export const RANKS = [
  { id: 'owner', label: 'Owner', color: '#E6B85C' },
  { id: 'admin', label: 'Administrator', color: '#E05B67' },
  { id: 'moderator', label: 'Moderator', color: '#E58B63' },
  { id: 'developer', label: 'Developer', color: '#58B9D8' },
  { id: 'beta', label: 'Beta Tester', color: '#6495ED' },
  { id: 'bughunter', label: 'Bug Hunter', color: '#F08C46' },
  { id: 'member', label: 'Member', color: '#9AA39B' },
] as const;
export type Rank = (typeof RANKS)[number]['id'];
export const rankInfo = (rank: Rank | undefined) =>
  RANKS.find((r) => r.id === rank) ?? RANKS[RANKS.length - 1];

const power = (r: Rank | undefined) => (r ? RANKS.length - RANKS.findIndex((x) => x.id === r) : 0);

/** Staff: the ranks that can ban and remove posts. */
export const isStaff = (r: Rank | undefined) => r === 'owner' || r === 'admin' || r === 'moderator';

/**
 * Can someone ranked `mine` moderate someone ranked `theirs`? Only for showing
 * the right buttons: the server checks again on every request.
 */
export const outranks = (mine: Rank | undefined, theirs: Rank | undefined) =>
  isStaff(mine) && theirs !== 'owner' && power(mine) > power(theirs ?? 'member');

/** Ranks someone ranked `mine` may give: everything below their own (never owner). */
export const givableRanks = (mine: Rank | undefined): Rank[] =>
  mine === 'owner' || mine === 'admin'
    ? RANKS.filter((r) => r.id !== 'owner' && power(r.id) < power(mine)).map((r) => r.id)
    : [];

export interface FloraUser {
  id: number;
  username: string;
  displayName: string;
  visibility: Visibility;
  /** Roblox Image or Decal ID shown behind your profile. */
  backgroundId: number | null;
  /** Older sessions saved before ranks leave it out. */
  rank?: Rank;
  /** When you may post on Social again; null or missing when you can now. */
  postingBannedUntil?: number | null;
  /** The Social rules version you agreed to (0 or missing: not yet). */
  rulesVersion?: number;
}

/** What Flora adds to someone's Roblox profile. Only people who use Flora have one. */
export interface FloraProfile {
  status: FloraStatus | null;
  backgroundId: number | null;
  /** Their Overview sections, or null for the default. Older servers leave it out. */
  layout?: ProfileSection[] | null;
  /** Their Flora rank. Older servers leave it out. */
  rank?: Rank;
}

/** Section types and how many things each can pin (0: it fills itself). Matches the server. */
export const SECTION_LIMITS = {
  showcase: 0,
  wearing: 0,
  favoriteGames: 8,
  rotation: 8,
  badges: 12,
  limiteds: 12,
  forSale: 12,
  communities: 6,
  outfits: 6,
  note: 0,
} as const;
export type SectionType = keyof typeof SECTION_LIMITS;
export const MAX_SECTIONS = 12;

export interface ProfileSection {
  type: SectionType;
  ids?: number[];
  title?: string;
  text?: string;
}

/** What a profile shows before its owner changes anything. */
export const DEFAULT_LAYOUT: ProfileSection[] = [{ type: 'showcase' }, { type: 'wearing' }];

export interface FloraStatus {
  text: string;
  emoji: string | null;
  expiresAt: number | null;
  updatedAt: number;
}

export interface FloraSession {
  token: string;
  user: FloraUser;
  expiresAt: number;
}

export class FloraError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/* ---------- Session ---------- */

export async function getSession(): Promise<FloraSession | null> {
  const s = (await browser.storage.local.get(SESSION_KEY))[SESSION_KEY] as FloraSession | undefined;
  if (!s || s.expiresAt < Date.now()) return null;
  return s;
}

async function saveSession(s: FloraSession | null) {
  if (s) await browser.storage.local.set({ [SESSION_KEY]: s });
  else await browser.storage.local.remove(SESSION_KEY);
}

/** Calls `fn` whenever you sign in, sign out, or your profile changes. Returns an unsubscribe. */
export function onSessionChange(fn: (s: FloraSession | null) => void) {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && SESSION_KEY in changes)
      fn((changes[SESSION_KEY].newValue as FloraSession) ?? null);
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

/* ---------- Sign in ---------- */

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const randomString = (n = 32) => base64url(crypto.getRandomValues(new Uint8Array(n)));

/**
 * Opens Roblox's sign-in page in a small window and resolves with the address
 * Roblox redirects to. Closing the window cancels.
 */
async function signInWindow(url: string, redirectUri: string): Promise<string> {
  const win = await browser.windows.create({ url, type: 'popup', width: 520, height: 760, focused: true });
  const tabId = win?.tabs?.[0]?.id;
  if (win?.id == null || tabId == null) throw new FloraError(0, "Couldn't open the sign-in window.");
  const winId = win.id;

  return new Promise((resolve, reject) => {
    const done = () => {
      browser.tabs.onUpdated.removeListener(onUpdated);
      browser.windows.onRemoved.removeListener(onRemoved);
    };
    const onUpdated = (id: number, change: { url?: string }) => {
      if (id !== tabId || !change.url?.startsWith(redirectUri)) return;
      done();
      void browser.windows.remove(winId).catch(() => {});
      resolve(change.url);
    };
    const onRemoved = (id: number) => {
      if (id !== winId) return;
      done();
      reject(new FloraError(0, 'Sign-in was cancelled.'));
    };
    browser.tabs.onUpdated.addListener(onUpdated);
    browser.windows.onRemoved.addListener(onRemoved);
  });
}

/** Opens Roblox's sign-in window and returns the new Flora session. */
export async function signIn(): Promise<FloraSession> {
  const verifier = randomString(48);
  const challenge = base64url(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  );
  const state = randomString(16);
  const redirectUri = REDIRECT_URI;

  const url = new URL(AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: ROBLOX_CLIENT_ID,
    redirect_uri: redirectUri,
    scope: 'openid profile',
    response_type: 'code',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();

  const back = await signInWindow(url.toString(), redirectUri);
  const params = new URL(back).searchParams;
  if (params.get('error')) {
    throw new FloraError(0, params.get('error_description') ?? `Roblox said: ${params.get('error')}`);
  }
  if (params.get('state') !== state) throw new FloraError(0, 'Sign-in got mixed up. Try again.');
  const code = params.get('code');
  if (!code) throw new FloraError(0, "Roblox didn't send a sign-in code. Try again.");

  const session = await call<FloraSession>('/auth/roblox', {
    method: 'POST',
    body: { code, codeVerifier: verifier, redirectUri },
    anonymous: true,
  });
  await saveSession(session);
  void syncMyFriends().catch((err) => console.warn('[Flora] Could not sync friends', err));
  return session;
}

export async function signOut() {
  await call('/auth/signout', { method: 'POST' }).catch(() => {});
  await saveSession(null);
}

/** Removes your Flora account and everything stored with it. */
export async function deleteFloraAccount() {
  await call('/me', { method: 'DELETE' });
  await saveSession(null);
}

/* ---------- API ---------- */

export async function call<T = unknown>(
  path: string,
  {
    method = 'GET',
    body,
    anonymous = false,
    optional = false,
  }: { method?: string; body?: unknown; anonymous?: boolean; optional?: boolean } = {},
): Promise<T> {
  const session = anonymous ? null : await getSession();
  if (!anonymous && !optional && !session) throw new FloraError(401, 'Sign in to Flora first.');
  let res: Response;
  try {
    res = await fetch(FLORA_API + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new FloraError(0, "Couldn't reach Flora's server. Check your connection.");
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 401 && session) await saveSession(null);
  if (!res.ok) throw new FloraError(res.status, data.error ?? `Flora's server answered ${res.status}.`);
  return data as T;
}

/** Refreshes your profile from the server. */
export async function refreshMe() {
  const { user } = await call<{ user: FloraUser }>('/me');
  const s = await getSession();
  // Saving tells every open page the session changed, so only do it when something did.
  if (s && JSON.stringify(s.user) !== JSON.stringify(user)) await saveSession({ ...s, user });
  return user;
}

export async function setVisibility(visibility: Visibility) {
  const { user } = await call<{ user: FloraUser }>('/me', { method: 'PATCH', body: { visibility } });
  const s = await getSession();
  if (s) await saveSession({ ...s, user });
  return user;
}

/** Tells the server who your Roblox friends are, so friends-only statuses work. */
export const syncFriends = (ids: number[]) =>
  call<{ count: number }>('/friends', { method: 'PUT', body: { ids } });

/**
 * Reads your friends from Roblox (in the browser, with your own session) and
 * sends just their IDs. Skipped when Roblox is signed in as someone else.
 */
export async function syncMyFriends() {
  const s = await getSession();
  const me = await getAuthenticatedUser();
  if (!s || !me || me.id !== s.user.id) return null;
  const friends = await getFriends(me.id);
  return syncFriends(friends.map((f) => f.id));
}

/** `expiresIn` is in milliseconds; leave it out to keep the status until you clear it. */
export const setStatus = (text: string, emoji?: string | null, expiresIn?: number) =>
  call<{ status: FloraStatus }>('/status', { method: 'PUT', body: { text, emoji, expiresIn } }).then(
    (r) => r.status,
  );

export const clearStatus = () => call('/status', { method: 'DELETE' });

/** Statuses for up to 200 users at once, only the ones you're allowed to see. */
export const getStatuses = (ids: number[]) =>
  call<{ statuses: Record<string, FloraStatus> }>('/statuses', { method: 'POST', body: { ids } }).then(
    (r) => r.statuses,
  );

/**
 * Flora profiles for up to 200 users, keyed by ID; people who don't use Flora
 * are left out. Works without signing in to Flora, but then only statuses
 * shared with everyone come back.
 */
export const getProfiles = (ids: number[]) =>
  call<{ profiles: Record<string, FloraProfile> }>('/profiles', {
    method: 'POST',
    body: { ids },
    optional: true,
  }).then((r) => r.profiles);

/** Sets your profile background to a Roblox decal or image ID, or clears it with null. */
export async function setBackground(backgroundId: number | null) {
  const r = await call<{ backgroundId: number | null }>('/me/background', {
    method: 'PUT',
    body: { backgroundId },
  });
  const s = await getSession();
  if (s) await saveSession({ ...s, user: { ...s.user, backgroundId: r.backgroundId } });
  return r.backgroundId;
}

/* ---------- Staff tools (the server checks every one) ---------- */

export interface StaffInfo {
  rank: Rank;
  bannedUntil: number | null;
  permanent: boolean;
  posts: number;
  canModerate: boolean;
  canRank: boolean;
  log: { actorId: number; actorName: string | null; action: string; detail: unknown; at: number }[];
}

export const getStaffInfo = (userId: number) => call<StaffInfo>(`/users/${userId}/staff`);

/** Gives someone a Flora rank (owner and admins, below their own). */
export const setRank = (userId: number, rank: Rank) =>
  call<{ rank: Rank }>(`/users/${userId}/rank`, { method: 'PUT', body: { rank } }).then((r) => r.rank);

/** Bans someone from posting for `days` (1, 3, 7 or 30), or until lifted with null. */
export const banFromPosting = (userId: number, days: 1 | 3 | 7 | 30 | null) =>
  call<{ bannedUntil: number }>(`/users/${userId}/ban`, { method: 'PUT', body: { days } });

export const liftPostingBan = (userId: number) => call(`/users/${userId}/ban`, { method: 'DELETE' });

/** Removes every post, reply and repost someone made. */
export const deleteAllPosts = (userId: number) =>
  call<{ deleted: number }>(`/users/${userId}/posts`, { method: 'DELETE' });

/** Saves your profile layout; null goes back to the default. */
export async function setLayout(layout: ProfileSection[] | null) {
  return (await call<{ layout: ProfileSection[] | null }>('/me/layout', { method: 'PUT', body: { layout } }))
    .layout;
}

/* ---------- Backgrounds ---------- */

const BG_KEY = 'flora.backgrounds';
const BG_TTL = 12 * 60 * 60 * 1000;
const bgMemo = new Map<number, Promise<string | null>>();

function readBgCache(): Record<string, { url: string | null; at: number }> {
  try {
    return JSON.parse(localStorage.getItem(BG_KEY) ?? '{}');
  } catch {
    return {};
  }
}

/** Pulls an image asset ID out of a decal file (it stores "rbxassetid://123" or ".../asset/?id=123"). */
const imageIdIn = (text: string) =>
  Number(text.match(/(?:rbxassetid:\/\/|asset\/?\?id=)(\d+)/i)?.[1]) || null;

async function resolveBackground(id: number): Promise<string | null> {
  const details = await fetch(`https://economy.roblox.com/v2/assets/${id}/details`)
    .then((r) => (r.ok ? (r.json() as Promise<{ AssetTypeId?: number }>) : null))
    .catch(() => null);
  const isDecal = details?.AssetTypeId === 13;

  // Full size: the image file itself, through Roblox's asset delivery (uses your Roblox session).
  try {
    let imageId: number | null = id;
    if (isDecal) {
      const res = await fetch(`https://assetdelivery.roblox.com/v1/asset/?id=${id}`, {
        credentials: 'include',
      });
      imageId = res.ok ? imageIdIn(new TextDecoder('latin1').decode(await res.arrayBuffer())) : null;
    }
    if (imageId) {
      const res = await fetch(`https://assetdelivery.roblox.com/v2/asset/?id=${imageId}`, {
        credentials: 'include',
      });
      const loc = res.ok ? ((await res.json()) as { locations?: { location?: string }[] }) : null;
      const url = loc?.locations?.[0]?.location;
      if (url) return url;
    }
  } catch {
    // Fall back to a thumbnail below.
  }

  // Smaller, but always available: Roblox's thumbnail of the decal or image.
  const size = isDecal ? '700x700' : '768x432';
  const thumb = await fetch(`https://thumbnails.roblox.com/v1/assets?assetIds=${id}&size=${size}&format=Png`)
    .then((r) => (r.ok ? (r.json() as Promise<{ data?: { state: string; imageUrl?: string }[] }>) : null))
    .catch(() => null);
  const t = thumb?.data?.[0];
  return t?.state === 'Completed' && t.imageUrl ? t.imageUrl : null;
}

/**
 * The picture for a background ID, or null when Roblox has none (wrong ID,
 * still in moderation, or removed). Cached for 12 hours.
 */
export function backgroundUrl(id: number): Promise<string | null> {
  const hit = readBgCache()[id];
  if (hit && Date.now() - hit.at < BG_TTL) return Promise.resolve(hit.url);
  let p = bgMemo.get(id);
  if (!p) {
    p = resolveBackground(id).then((url) => {
      try {
        const all = readBgCache();
        all[id] = { url, at: Date.now() };
        localStorage.setItem(BG_KEY, JSON.stringify(all));
      } catch {
        // Storage full or blocked: the in-memory copy still works.
      }
      return url;
    });
    bgMemo.set(id, p);
  }
  return p;
}

/* ---------- Live ---------- */

export interface LiveConnection {
  /** Replaces the list of users to hear about. Only mutual friends are accepted. */
  watch(ids: number[]): void;
  close(): void;
}

/**
 * Opens the live connection and keeps it open, reconnecting with backoff.
 * `onStatus` gets every change for the people you watch (and yourself).
 */
export interface PostEvent {
  id: number;
  userId: number;
  replyTo: number | null;
}

export function live(
  onStatus: (userId: number, status: FloraStatus | null) => void,
  onPost?: (post: PostEvent) => void,
  onNotify?: () => void,
): LiveConnection {
  let ws: WebSocket | null = null;
  let watching: number[] = [];
  let closed = false;
  let retry = 0;
  let ping: number | undefined;
  let timer: number | undefined;

  const send = (msg: unknown) => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };

  const open = async () => {
    const s = await getSession();
    if (closed || !s) return;
    ws = new WebSocket(`${FLORA_API.replace(/^http/, 'ws')}/live`, ['flora', s.token]);
    ws.onopen = () => {
      retry = 0;
      if (watching.length) send({ type: 'subscribe', ids: watching });
      ping = window.setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send('ping'), 30_000);
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string' || e.data === 'pong') return;
      try {
        const msg = JSON.parse(e.data) as {
          type: string;
          id?: number;
          userId?: number;
          replyTo?: number | null;
          status?: FloraStatus | null;
        };
        if (msg.type === 'status' && msg.userId) onStatus(msg.userId, msg.status ?? null);
        if (msg.type === 'notification') onNotify?.();
        if (msg.type === 'post' && msg.id && msg.userId)
          onPost?.({ id: msg.id, userId: msg.userId, replyTo: msg.replyTo ?? null });
      } catch {
        // Ignore anything that isn't ours.
      }
    };
    ws.onclose = () => {
      window.clearInterval(ping);
      ws = null;
      if (closed) return;
      const wait = Math.min(60_000, 1000 * 2 ** retry++) + Math.random() * 1000;
      timer = window.setTimeout(open, wait);
    };
  };
  void open();

  return {
    watch(ids) {
      watching = [...new Set(ids)];
      send({ type: 'subscribe', ids: watching });
    },
    close() {
      closed = true;
      window.clearTimeout(timer);
      window.clearInterval(ping);
      ws?.close(1000);
    },
  };
}
