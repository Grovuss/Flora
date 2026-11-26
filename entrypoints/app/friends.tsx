import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  getFriendOrder,
  getFriends,
  getHeadshots,
  getLastOnline,
  getPresences,
  isNameless,
  playUrl,
  PresenceType,
  type Presence,
  type UserSummary,
} from '@/utils/roblox';
import { presenceStatus } from './components/Avatar';
import { formatAgo } from './format';
import type { AsyncState } from './hooks';

export interface Friend extends UserSummary {
  presence?: Presence;
  headshot?: string;
  /** ISO time they were last online, when Roblox shares it. */
  lastOnline?: string;
  /** Where they are in Roblox's own friends list, newest friends first. */
  order?: number;
  /** When Flora first saw them in your list. 0: they were already friends when Flora started keeping track. */
  addedAt?: number;
}

const SEEN_KEY = 'flora.friendsSeen';

/**
 * Roblox doesn't say when you became friends, so Flora notes the first time
 * it sees each friend. The first time it ever looks, everyone gets 0.
 */
function firstSeen(userId: number, ids: number[]): Map<number, number> {
  const key = `${SEEN_KEY}.${userId}`;
  let seen: Record<string, number> | null = null;
  try {
    seen = JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    seen = null;
  }
  const fresh = !seen;
  const map: Record<string, number> = {};
  const now = Date.now();
  for (const id of ids) map[id] = seen?.[id] ?? (fresh ? 0 : now);
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    // Storage full or blocked: sorting by date added just falls back to Roblox's order.
  }
  return new Map(ids.map((id) => [id, map[id]]));
}

export function statusOf(f: Friend) {
  return presenceStatus(f.presence?.userPresenceType);
}

/** "In Tower Sprint", "Editing Studio", "Last online 2h ago"… */
export function statusLine(f: Friend): string {
  const status = statusOf(f);
  const where = f.presence?.lastLocation;
  if (status === 'ingame') return where ? `In ${where}` : 'In a game';
  if (status === 'studio') return where ? `Editing ${where}` : 'In Studio';
  if (status === 'online') return 'Online';
  const last = f.lastOnline ?? f.presence?.lastOnline;
  return last ? `Last online ${formatAgo(last)}` : 'Offline';
}

/** A join link when the friend is in a game Roblox lets us launch. */
export function joinHref(f: Friend): string | null {
  if (statusOf(f) !== 'ingame' || !f.presence?.placeId) return null;
  return playUrl(f.presence.placeId, f.presence.gameId);
}

const ONLINE_KEY = 'flora.friendsOnline';

/**
 * Roblox rarely says when someone was last online any more, so Flora notes
 * it itself: each time it sees a friend online, that time is kept.
 */
function noteOnline(userId: number, list: { id: number; presence?: Presence }[]): Map<number, number> {
  const key = `${ONLINE_KEY}.${userId}`;
  let seen: Record<string, number> = {};
  try {
    seen = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {};
  } catch {
    seen = {};
  }
  const now = Date.now();
  for (const f of list) if (presenceStatus(f.presence?.userPresenceType)) seen[f.id] = now;
  try {
    localStorage.setItem(key, JSON.stringify(seen));
  } catch {
    // Not remembered this time.
  }
  return new Map(Object.entries(seen).map(([id, t]) => [Number(id), t]));
}

/** The later of two times, as ISO, ignoring missing ones. */
function latest(a: string | undefined | null, b: number | undefined): string | undefined {
  const ta = a ? Date.parse(a) : NaN;
  // Roblox sends year 1 or similar when it doesn't know.
  const okA = Number.isFinite(ta) && ta > Date.UTC(2006, 0, 1);
  if (!okA && !b) return undefined;
  return new Date(Math.max(okA ? ta : 0, b ?? 0)).toISOString();
}

/* ---------- Pinned friends ---------- */

const PIN_KEY = 'flora.pinnedFriends';
const PINS_CHANGED = 'flora:pins-changed';

export function getPins(): number[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PIN_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((n) => typeof n === 'number') : [];
  } catch {
    return [];
  }
}

export function togglePin(id: number) {
  const pins = getPins();
  const next = pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id];
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify(next));
  } catch {
    // Couldn't be saved.
  }
  window.dispatchEvent(new Event(PINS_CHANGED));
}

/** Friends you pinned to the top of the sidebar, in the order you pinned them. */
export function usePins(): number[] {
  const [pins, setPins] = useState(getPins);
  useEffect(() => {
    const on = () => setPins(getPins());
    window.addEventListener(PINS_CHANGED, on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener(PINS_CHANGED, on);
      window.removeEventListener('storage', on);
    };
  }, []);
  return pins;
}

const PRESENCE_REFRESH_MS = 60_000;

const CHANGED = 'flora:friends-changed';

/** Call after adding or removing friends so the sidebar and every list reload. */
export const friendsChanged = () => window.dispatchEvent(new Event(CHANGED));

const ORDER: Record<number, number> = {
  [PresenceType.InGame]: 0,
  [PresenceType.InStudio]: 1,
  [PresenceType.Online]: 2,
};

function sortFriends(list: Friend[]): Friend[] {
  return [...list].sort(
    (a, b) =>
      (ORDER[a.presence?.userPresenceType ?? -1] ?? 9) - (ORDER[b.presence?.userPresenceType ?? -1] ?? 9) ||
      a.displayName.localeCompare(b.displayName),
  );
}

const FriendsContext = createContext<AsyncState<Friend[]>>({ loading: true });

/** Loads the signed-in user's friends once and keeps their presence fresh. */
export function FriendsProvider({
  me,
  children,
}: {
  me: UserSummary | null | undefined;
  children: ReactNode;
}) {
  const [state, setState] = useState<AsyncState<Friend[]>>({ loading: true });
  const userId = me?.id;

  useEffect(() => {
    if (me === undefined) return; // still finding out who's signed in
    if (!userId) {
      setState({ loading: false, data: [] });
      return;
    }

    let alive = true;
    let ids: number[] = [];
    /** Roblox's newest-first order, once it's in. */
    let order = new Map<number, number>();

    const load = async () => {
      const friends = await getFriends(userId);
      ids = friends.map((f) => f.id);
      const added = firstSeen(userId, ids);
      // Only the list itself is essential. Faces and status come in the same go (one
      // quick round each); anything still missing, and last-online times, fill in after.
      const [presences, headshots] = await Promise.all([
        getPresences(ids).catch(() => new Map<number, Presence>()),
        getHeadshots(ids, '150x150', 1).catch(() => new Map<number, string>()),
      ]);
      const seen = noteOnline(
        userId,
        [...presences.values()].map((p) => ({ id: p.userId, presence: p })),
      );
      return sortFriends(
        friends.map((f) => {
          const presence = presences.get(f.id);
          return {
            ...f,
            order: order.get(f.id),
            addedAt: added.get(f.id),
            presence,
            headshot: headshots.get(f.id),
            lastOnline: latest(presence?.lastOnline, seen.get(f.id)),
          };
        }),
      );
    };

    /** Fills in faces Roblox was still drawing, and last-online times, without holding up the list. */
    const fillIn = async (data: Friend[]) => {
      const faceless = data.filter((f) => !f.headshot).map((f) => f.id);
      const [faces, lastOnline, newOrder] = await Promise.all([
        faceless.length
          ? getHeadshots(faceless).catch(() => new Map<number, string>())
          : new Map<number, string>(),
        getLastOnline(data.map((f) => f.id)).catch(() => new Map<number, string>()),
        getFriendOrder(userId).catch((err) => {
          console.warn('[Flora] Friend order failed', err);
          return new Map<number, number>();
        }),
      ]);
      if (newOrder.size) order = newOrder;
      if (!alive || (!faces.size && !lastOnline.size && !newOrder.size)) return;
      setState((prev) =>
        prev.data
          ? {
              ...prev,
              data: prev.data.map((f) => ({
                ...f,
                headshot: f.headshot ?? faces.get(f.id),
                order: order.get(f.id) ?? f.order,
                lastOnline: latest(lastOnline.get(f.id), f.lastOnline ? Date.parse(f.lastOnline) : undefined),
              })),
            }
          : prev,
      );
    };

    const refreshPresence = async () => {
      if (!ids.length) return;
      try {
        const presences = await getPresences(ids);
        if (!alive) return;
        const seen = noteOnline(
          userId,
          [...presences.values()].map((p) => ({ id: p.userId, presence: p })),
        );
        setState((prev) =>
          prev.data
            ? {
                ...prev,
                data: sortFriends(
                  prev.data.map((f) => ({
                    ...f,
                    presence: presences.get(f.id),
                    lastOnline: latest(f.lastOnline, seen.get(f.id)),
                  })),
                ),
              }
            : prev,
        );
      } catch (err) {
        console.warn('[Flora] Presence refresh failed', err);
      }
    };

    // If some names didn't come through, look again in a bit (quietly, keeping the list up).
    let nameTries = 0;
    let nameTimer = 0;
    const fixNames = (data: Friend[]) => {
      if (!alive || nameTries >= 5 || !data.some(isNameless)) return;
      nameTimer = window.setTimeout(
        () =>
          load().then(
            (next) => {
              if (!alive) return;
              setState({ loading: false, data: next });
              fixNames(next);
            },
            () => fixNames(data),
          ),
        [3000, 8000, 15000, 30000, 60000][nameTries++],
      );
    };

    setState({ loading: true });
    // Roblox's friends API often fails for a moment (rate limits, hiccups), so keep
    // trying: quickly at first, then every 30 seconds, until the list comes back.
    let retry = 0;
    let retryTimer = 0;
    const first = () =>
      load().then(
        (data) => {
          if (!alive) return;
          setState({ loading: false, data });
          fixNames(data);
          fillIn(data);
        },
        (error) => {
          console.error('[Flora]', error);
          if (!alive) return;
          setState({ loading: false, error });
          retryTimer = window.setTimeout(first, [2000, 5000, 10000][retry++] ?? 30000);
        },
      );
    first();
    const timer = window.setInterval(refreshPresence, PRESENCE_REFRESH_MS);

    // Reload the whole list (quietly, keeping the old one on screen) after a change.
    const onChanged = () =>
      load().then(
        (data) => alive && setState({ loading: false, data }),
        (error) => console.warn('[Flora] Friends reload failed', error),
      );
    window.addEventListener(CHANGED, onChanged);

    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearTimeout(retryTimer);
      window.clearTimeout(nameTimer);
      window.removeEventListener(CHANGED, onChanged);
    };
  }, [me, userId]);

  return <FriendsContext.Provider value={state}>{children}</FriendsContext.Provider>;
}

export const useFriends = () => useContext(FriendsContext);
