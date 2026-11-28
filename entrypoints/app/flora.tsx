import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  getProfiles,
  getSession,
  live,
  onSessionChange,
  syncMyFriends,
  type FloraProfile,
  type FloraSession,
  type FloraStatus,
  type LiveConnection,
  type PostEvent,
  type Rank,
  rankInfo,
  refreshMe,
} from '@/utils/flora';
import { logoFilter } from './prefs';
import { useFriends } from './friends';

/** A profile entry: the profile, `null` for someone who doesn't use Flora, or missing while unknown. */
type Entry = FloraProfile | null;

interface FloraStore {
  session: FloraSession | null | undefined;
  /** Profiles we know about. Re-renders when any of them change. */
  profiles: ReadonlyMap<number, Entry>;
  /** Ask for these users' profiles. Batched, and skipped when fresh. */
  want(ids: number[]): void;
  /** Put a change we made ourselves straight into the store. */
  patch(userId: number, change: Partial<FloraProfile>): void;
  /** Hear about new Social posts as they're made. Returns an unsubscribe. */
  onPost(fn: (post: PostEvent) => void): () => void;
  /** Hear when you get a new notification (a mention or reply). Returns an unsubscribe. */
  onNotify(fn: () => void): () => void;
}

const Ctx = createContext<FloraStore>({
  session: undefined,
  profiles: new Map(),
  want: () => {},
  patch: () => {},
  onPost: () => () => {},
  onNotify: () => () => {},
});

const FRESH_MS = 2 * 60 * 1000;
const FRIEND_SYNC_KEY = 'flora.friendsSyncedAt';
const FRIEND_SYNC_MS = 6 * 60 * 60 * 1000;

export function FloraProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<FloraSession | null | undefined>(undefined);
  const [profiles, setProfiles] = useState<ReadonlyMap<number, Entry>>(new Map());
  const fetchedAt = useRef(new Map<number, number>());
  const queue = useRef(new Set<number>());
  const timer = useRef<number | undefined>(undefined);
  const friends = useFriends();
  const conn = useRef<LiveConnection | null>(null);
  const postListeners = useRef(new Set<(post: PostEvent) => void>());
  const notifyListeners = useRef(new Set<() => void>());

  useEffect(() => {
    void getSession().then((s) => {
      setSession(s);
      // Picks up changes made elsewhere, like a new rank (the session listener below hears it).
      if (s) void refreshMe().catch(() => {});
    });
    return onSessionChange((s) => {
      setSession(s);
      // What you can see depends on who you are: start over.
      fetchedAt.current.clear();
      setProfiles(new Map());
    });
  }, []);

  const flush = async () => {
    timer.current = undefined;
    const ids = [...queue.current];
    queue.current.clear();
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      const now = Date.now();
      part.forEach((id) => fetchedAt.current.set(id, now));
      try {
        const got = await getProfiles(part);
        setProfiles((prev) => {
          const next = new Map(prev);
          for (const id of part) next.set(id, got[id] ?? null);
          return next;
        });
      } catch {
        // Server unreachable: show them as non-Flora for now, and try again next time they're asked for.
        part.forEach((id) => fetchedAt.current.delete(id));
        setProfiles((prev) => {
          const next = new Map(prev);
          for (const id of part) if (!next.has(id)) next.set(id, null);
          return next;
        });
      }
    }
  };

  const store = useMemo<FloraStore>(
    () => ({
      session,
      profiles,
      want(ids) {
        const now = Date.now();
        for (const id of ids) {
          if (now - (fetchedAt.current.get(id) ?? 0) > FRESH_MS) queue.current.add(id);
        }
        if (queue.current.size && timer.current === undefined) timer.current = window.setTimeout(flush, 30);
      },
      patch(userId, change) {
        setProfiles((prev) => {
          const next = new Map(prev);
          next.set(userId, {
            status: null,
            backgroundId: null,
            layout: null,
            ...(prev.get(userId) ?? {}),
            ...change,
          });
          return next;
        });
      },
      onPost(fn) {
        postListeners.current.add(fn);
        return () => postListeners.current.delete(fn);
      },
      onNotify(fn) {
        notifyListeners.current.add(fn);
        return () => notifyListeners.current.delete(fn);
      },
    }),
    [session, profiles],
  );

  // Live statuses while signed in to Flora.
  const signedIn = !!session;
  useEffect(() => {
    if (!signedIn) return;
    const c = live(
      (userId: number, status: FloraStatus | null) => {
        setProfiles((prev) => {
          const next = new Map(prev);
          next.set(userId, { backgroundId: null, ...(prev.get(userId) ?? {}), status });
          return next;
        });
      },
      (post) => postListeners.current.forEach((fn) => fn(post)),
      () => notifyListeners.current.forEach((fn) => fn()),
    );
    conn.current = c;
    return () => {
      c.close();
      conn.current = null;
    };
  }, [signedIn]);

  // Watch all your friends, and tell the server who they are now and then.
  const friendIds = useMemo(() => (friends.data ?? []).map((f) => f.id), [friends.data]);
  const friendKey = friendIds.join(',');
  useEffect(() => {
    if (!signedIn || !friendIds.length) return;
    conn.current?.watch(friendIds);
    store.want(friendIds);
    const last = Number(localStorage.getItem(FRIEND_SYNC_KEY) ?? 0);
    if (Date.now() - last > FRIEND_SYNC_MS) {
      void syncMyFriends()
        .then((r) => {
          if (r) localStorage.setItem(FRIEND_SYNC_KEY, String(Date.now()));
          // Newly synced friendships can unlock friends-only statuses.
          fetchedAt.current.clear();
          store.want(friendIds);
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, friendKey]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export const useFlora = () => useContext(Ctx);

/** One user's Flora profile: undefined while loading, null if they don't use Flora. */
export function useFloraProfile(userId: number | undefined): Entry | undefined {
  const { profiles, want } = useContext(Ctx);
  useEffect(() => {
    if (userId) want([userId]);
  }, [userId, want]);
  return userId ? profiles.get(userId) : undefined;
}

/** Ask for many users at once, e.g. a list of friends. Read results with useFlora().profiles. */
export function useWantProfiles(ids: number[]) {
  const { want } = useContext(Ctx);
  const key = ids.join(',');
  useEffect(() => {
    if (ids.length) want(ids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, want]);
}

/** Is this status still current? */
export const statusLive = (s: FloraStatus | null | undefined): s is FloraStatus =>
  !!s && (s.expiresAt == null || s.expiresAt > Date.now());

/** Flora's owner and lead developer (Roblox user Grovusss). Gets the gold flower. */
export const FLORA_OWNER_ID = 11937812;

/**
 * The Flora flower after a name, colored by rank: green for the owner, yellow
 * for beta testers, each staff rank in its color, and grey for members. Members
 * only show where `showUsers` is set; ranked people always do. `rank` is for
 * places that already know it (posts); otherwise it comes from their profile.
 */
export function FloraBadge({
  userId,
  size = 16,
  showUsers = false,
  rank: given,
}: {
  userId: number;
  size?: number;
  showUsers?: boolean;
  rank?: Rank;
}) {
  const { profiles } = useFlora();
  const profile = profiles.get(userId);
  const rank: Rank | undefined =
    userId === FLORA_OWNER_ID ? 'owner' : (given ?? (profile ? (profile.rank ?? 'member') : undefined));
  if (!rank || (rank === 'member' && !showUsers)) return null;
  const info = rankInfo(rank);
  const label = rank === 'owner' ? 'Flora owner and lead developer' : `Flora ${info.label}`;
  return (
    <img
      className="flora-badge"
      src={rank === 'beta' ? '/logo-gold.png' : '/logo.png'}
      width={size}
      height={size}
      alt={label}
      title={label}
      style={rank === 'owner' || rank === 'beta' ? undefined : { filter: logoFilter(info.color) }}
    />
  );
}

/** Someone's Flora status as plain text, for after a name in a tight list. */
export function InlineStatus({ userId }: { userId: number }) {
  const { profiles } = useFlora();
  const status = profiles.get(userId)?.status;
  if (!statusLive(status)) return null;
  return (
    <span className="inline-status" title={status.text}>
      <span className="sr-only">Status: </span>
      {status.emoji && <span aria-hidden="true">{status.emoji} </span>}
      {status.text}
    </span>
  );
}

/**
 * Someone's Flora status as a thought bubble coming off their picture.
 * `place` picks the layout: in a list row it sits above the name, on a
 * profile it floats off the top corner of the big photo.
 */
export function ThoughtBubble({ userId, place = 'row' }: { userId: number; place?: 'row' | 'profile' }) {
  const { profiles } = useFlora();
  const status = profiles.get(userId)?.status;
  if (!statusLive(status)) return null;
  return (
    <span className={`thought thought-${place}`} title={status.text}>
      {status.emoji && (
        <span className="thought-emoji" aria-hidden="true">
          {status.emoji}
        </span>
      )}
      <span className="thought-text">
        <span className="sr-only">Status: </span>
        {status.text}
      </span>
    </span>
  );
}
