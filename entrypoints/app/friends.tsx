import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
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

    const load = async () => {
      const friends = await getFriends(userId);
      ids = friends.map((f) => f.id);
      // Only the list itself is essential. Faces and status come in the same go (one
      // quick round each); anything still missing, and last-online times, fill in after.
      const [presences, headshots] = await Promise.all([
        getPresences(ids).catch(() => new Map<number, Presence>()),
        getHeadshots(ids, '150x150', 1).catch(() => new Map<number, string>()),
      ]);
      return sortFriends(
        friends.map((f) => {
          const presence = presences.get(f.id);
          return {
            ...f,
            presence,
            headshot: headshots.get(f.id),
            lastOnline: presence?.lastOnline ?? undefined,
          };
        }),
      );
    };

    /** Fills in faces Roblox was still drawing, and last-online times, without holding up the list. */
    const fillIn = async (data: Friend[]) => {
      const faceless = data.filter((f) => !f.headshot).map((f) => f.id);
      const [faces, lastOnline] = await Promise.all([
        faceless.length
          ? getHeadshots(faceless).catch(() => new Map<number, string>())
          : new Map<number, string>(),
        getLastOnline(data.map((f) => f.id)).catch(() => new Map<number, string>()),
      ]);
      if (!alive || (!faces.size && !lastOnline.size)) return;
      setState((prev) =>
        prev.data
          ? {
              ...prev,
              data: prev.data.map((f) => ({
                ...f,
                headshot: f.headshot ?? faces.get(f.id),
                // The last-online endpoint is often empty; presence carries it too.
                lastOnline: lastOnline.get(f.id) ?? f.lastOnline,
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
        setState((prev) =>
          prev.data
            ? { ...prev, data: sortFriends(prev.data.map((f) => ({ ...f, presence: presences.get(f.id) }))) }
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
