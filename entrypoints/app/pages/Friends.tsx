import { useEffect, useState } from 'react';
import {
  acceptFriendRequest,
  declineFriendRequest,
  getFriendRequests,
  getHeadshots,
  unfollow,
  unfriend,
  type FriendRequest,
  type UserSummary,
} from '@/utils/roblox';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import { ConfirmDialog, runBulk, useSelection } from '../components/Bulk';
import { LoadMore, usePaged } from '../components/Paging';
import { ErrorState, Skeleton } from '../components/States';
import { formatAgo, formatNumber } from '../format';
import { FloraBadge, ThoughtBubble, useWantProfiles } from '../flora';
import { friendsChanged, joinHref, statusLine, statusOf, togglePin, usePins, type Friend } from '../friends';
import { useTitle } from '../hooks';
import { to } from '../router';
import { matches, SearchField, usePeople } from './ProfileTabs';

type SortId =
  | 'status'
  | 'recentOnline'
  | 'longestOffline'
  | 'recentlyAdded'
  | 'oldestFriends'
  | 'byGame'
  | 'nameAZ'
  | 'nameZA'
  | 'username';

const SORTS: { id: SortId; label: string }[] = [
  { id: 'status', label: 'Online first' },
  { id: 'recentOnline', label: 'Recently online' },
  { id: 'longestOffline', label: 'Longest offline' },
  { id: 'recentlyAdded', label: 'Recently added' },
  { id: 'oldestFriends', label: 'Oldest friends' },
  { id: 'byGame', label: 'By game' },
  { id: 'nameAZ', label: 'Name, A to Z' },
  { id: 'nameZA', label: 'Name, Z to A' },
  { id: 'username', label: 'Username' },
];
const SORT_KEY = 'flora.friendsSort';

const STATUS_RANK: Record<string, number> = { ingame: 0, studio: 1, online: 2 };
const rank = (p: Friend) => STATUS_RANK[statusOf(p) ?? ''] ?? 3;
/** When they were last online: now if they are, null if no one knows. */
const seenAt = (p: Friend): number | null => {
  if (statusOf(p)) return Infinity;
  const last = p.lastOnline ?? p.presence?.lastOnline;
  const t = last ? Date.parse(last) : NaN;
  return Number.isFinite(t) ? t : null;
};
/** Compares numbers that may be ±Infinity (subtracting two of those gives NaN). */
const cmp = (x: number, y: number) => (x === y ? 0 : x < y ? -1 : 1);
const byName = (a: Friend, b: Friend) => a.displayName.localeCompare(b.displayName);
/** People nobody has a time for go last either way. */
const byLastOnline = (dir: 1 | -1) => (a: Friend, b: Friend) => {
  const ta = seenAt(a);
  const tb = seenAt(b);
  if (ta === null || tb === null) return ta === tb ? byName(a, b) : ta === null ? 1 : -1;
  return dir * cmp(ta, tb) || byName(a, b);
};
/**
 * Newest friends first: Roblox's own friends page order (newest first), and
 * Flora's note of anyone who turned up since it started watching.
 */
const added = (a: Friend, b: Friend) =>
  (b.addedAt ?? 0) - (a.addedAt ?? 0) || (a.order ?? Infinity) - (b.order ?? Infinity) || byName(a, b);

const gameOf = (p: Friend) => (statusOf(p) === 'ingame' ? p.presence?.lastLocation || 'A game' : null);

function sortPeople<T extends Friend>(list: T[], sort: SortId): T[] {
  const out = [...list];
  switch (sort) {
    case 'status':
      return out.sort((a, b) => rank(a) - rank(b) || byName(a, b));
    case 'recentOnline':
      return out.sort(byLastOnline(-1));
    case 'longestOffline':
      return out.sort(byLastOnline(1));
    case 'recentlyAdded':
      return out.sort(added);
    case 'oldestFriends':
      return out.sort((a, b) => added(b, a));
    case 'byGame': {
      // The game with the most of your friends first.
      const count = new Map<string, number>();
      for (const p of out) {
        const g = gameOf(p);
        if (g) count.set(g, (count.get(g) ?? 0) + 1);
      }
      return out.sort((a, b) => {
        const ga = gameOf(a);
        const gb = gameOf(b);
        if (ga !== null && gb !== null)
          return (count.get(gb) ?? 0) - (count.get(ga) ?? 0) || ga.localeCompare(gb) || byName(a, b);
        if (ga !== null) return -1;
        if (gb !== null) return 1;
        return rank(a) - rank(b) || byName(a, b);
      });
    }
    case 'nameAZ':
      return out.sort(byName);
    case 'nameZA':
      return out.sort((a, b) => byName(b, a));
    case 'username':
      return out.sort((a, b) => a.name.localeCompare(b.name));
  }
}

const STATUS_HEAD: Record<string, string> = { ingame: 'In a game', studio: 'In Studio', online: 'Online' };

/** Headings that split a sorted list, so it's clear where each part starts. */
function groupOf(p: Friend, sort: SortId): string | null {
  if (sort === 'status') return STATUS_HEAD[statusOf(p) ?? ''] ?? 'Offline';
  if (sort === 'byGame') return gameOf(p) ?? (statusOf(p) ? 'Online, not in a game' : 'Offline');
  if (sort === 'recentOnline' || sort === 'longestOffline') {
    const t = seenAt(p);
    if (t === Infinity) return 'Online now';
    if (t === null) return "Flora hasn't seen them online yet";
    const days = (Date.now() - t) / 86_400_000;
    if (days < 1) return 'Today';
    if (days < 7) return 'This week';
    if (days < 30) return 'This month';
    if (days < 365) return 'This year';
    return 'Over a year ago';
  }
  return null;
}

/** Pins a friend to the top of the sidebar, or unpins them. */
export function PinButton({ id, name, pinned }: { id: number; name: string; pinned: boolean }) {
  return (
    <button
      className={`pin-button${pinned ? ' is-pinned' : ''}`}
      aria-pressed={pinned}
      aria-label={pinned ? `Unpin ${name} from the sidebar` : `Pin ${name} to the top of the sidebar`}
      title={pinned ? 'Unpin from sidebar' : 'Pin to top of sidebar'}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        togglePin(id);
      }}
    >
      <Icon name="pin" size={16} />
    </button>
  );
}

export type FriendsTab = 'friends' | 'requests' | 'followers' | 'following';

/** What a bulk action does, for the button, the dialog and the progress line. */
interface BulkAction {
  id: string;
  label: string;
  verb: string; // "Unfriending"
  run: (userId: number) => Promise<unknown>;
  danger?: boolean;
  confirm?: (n: number) => { title: string; body: string };
}

const plural = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;

const ACTIONS: Record<FriendsTab, BulkAction[]> = {
  friends: [
    {
      id: 'unfriend',
      label: 'Unfriend',
      verb: 'Unfriending',
      run: unfriend,
      danger: true,
      confirm: (n) => ({
        title: `Unfriend ${plural(n, 'person', 'people')}?`,
        body: "They won't be told, but you'd have to send new friend requests to undo this.",
      }),
    },
  ],
  following: [
    {
      id: 'unfollow',
      label: 'Unfollow',
      verb: 'Unfollowing',
      run: unfollow,
      danger: true,
      confirm: (n) => ({
        title: `Unfollow ${plural(n, 'person', 'people')}?`,
        body: "You'll stop seeing their updates. You can follow them again from their profiles.",
      }),
    },
  ],
  requests: [
    { id: 'accept', label: 'Accept', verb: 'Accepting', run: acceptFriendRequest },
    {
      id: 'decline',
      label: 'Decline',
      verb: 'Declining',
      run: declineFriendRequest,
      danger: true,
      confirm: (n) => ({
        title: `Decline ${plural(n, 'request')}?`,
        body: "They won't be told. They can send you a new request later.",
      }),
    },
  ],
  // Roblox has no way to remove someone who follows you, so there's nothing to select.
  followers: [],
};

async function withHeadshots(page: { items: FriendRequest[]; next: string | null }) {
  // One quick round: a face Roblox is still drawing shows initials rather than holding up the list.
  const heads = await getHeadshots(
    page.items.map((u) => u.id),
    '150x150',
    1,
  ).catch(() => new Map<number, string>());
  return { items: page.items.map((u) => ({ ...u, headshot: heads.get(u.id) })), next: page.next };
}

type Person = Friend & Partial<Pick<FriendRequest, 'sentAt' | 'mutualFriends'>>;

function PersonRow({
  person,
  selecting,
  selected,
  onToggle,
  extra,
}: {
  person: Person;
  selecting: boolean;
  selected: boolean;
  onToggle: () => void;
  extra?: React.ReactNode;
}) {
  const join = joinHref(person);
  const request = person.sentAt !== undefined;
  const sub =
    person.sentAt !== undefined
      ? [
          `Sent ${formatAgo(person.sentAt)}`,
          person.mutualFriends?.length ? plural(person.mutualFriends.length, 'mutual friend') : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : statusLine(person);
  const body = (
    <>
      {selecting && <span className="check" aria-hidden="true" />}
      <Avatar
        src={person.headshot}
        name={person.displayName}
        size={request ? 56 : 48}
        status={statusOf(person)}
      />
      <span className="friend-text">
        <ThoughtBubble userId={person.id} />
        <span className="friend-name">
          {person.displayName}
          <FloraBadge userId={person.id} size={14} />
        </span>
        {request ? (
          <>
            <span className="friend-line">@{person.name}</span>
            <span
              className="friend-line"
              title={person.mutualFriends?.length ? `Mutual: ${person.mutualFriends.join(', ')}` : undefined}
            >
              {sub}
            </span>
          </>
        ) : (
          <>
            <span className="friend-line">
              @{person.name} · {sub}
            </span>
          </>
        )}
      </span>
    </>
  );

  if (selecting) {
    return (
      <button
        type="button"
        className={`person-card selectable${request ? ' is-request' : ''}${selected ? ' is-selected' : ''}`}
        aria-pressed={selected}
        onClick={onToggle}
      >
        {body}
      </button>
    );
  }
  return (
    <div className={`person-card${request ? ' is-request' : ''}`}>
      <a className="person-main" href={to(`/users/${person.id}/profile`)}>
        {body}
      </a>
      {extra}
      {join && (
        <a className="button button-accent button-xs" href={join}>
          Join
        </a>
      )}
    </div>
  );
}

export function Friends({ me, initialTab }: { me: UserSummary | null | undefined; initialTab: FriendsTab }) {
  useTitle('Friends');
  if (me === undefined) return <Skeleton height={40} width={240} />;
  if (!me) return <ErrorState path="/users/friends" what="your friends" />;
  return <FriendsView me={me} initialTab={initialTab} />;
}

function FriendsView({ me, initialTab }: { me: UserSummary; initialTab: FriendsTab }) {
  const [tab, setTab] = useState<FriendsTab>(initialTab);
  const [query, setQuery] = useState('');
  const [sort, setSortState] = useState<SortId>(() => {
    try {
      const v = localStorage.getItem(SORT_KEY) as SortId | null;
      return v && SORTS.some((s) => s.id === v) ? v : 'status';
    } catch {
      return 'status';
    }
  });
  const setSort = (v: SortId) => {
    setSortState(v);
    try {
      localStorage.setItem(SORT_KEY, v);
    } catch {
      // Just won't be remembered next time.
    }
  };
  const [selecting, setSelecting] = useState(false);
  const selection = useSelection();
  const [pending, setPending] = useState<BulkAction | null>(null);
  const [progress, setProgress] = useState<{ action: BulkAction; done: number; total: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // People removed this visit, hidden at once instead of waiting for a reload.
  const [gone, setGone] = useState<Set<number>>(new Set());

  const friends = usePeople(me.id, 'friends', true);
  const followers = usePeople(me.id, 'followers', true);
  const following = usePeople(me.id, 'followings', true);
  const requests = usePaged<Person>(
    async (cursor) => withHeadshots(await getFriendRequests(cursor)),
    [me.id],
  );

  const lists = { friends, followers, following, requests };
  const list = lists[tab];
  const all = (list.data ?? []).filter((p) => !gone.has(p.id));
  const matching = all.filter((p) => matches(query, p.displayName, p.name));
  const shown = tab === 'friends' ? sortPeople(matching, sort) : matching;
  const pins = usePins();
  const groups: { label: string | null; people: typeof shown }[] = [];
  for (const p of shown) {
    const label = tab === 'friends' ? groupOf(p, sort) : null;
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.people.push(p);
    else groups.push({ label, people: [p] });
  }
  const actions = ACTIONS[tab];
  const count = (t: FriendsTab) =>
    lists[t].data ? lists[t].data!.filter((p) => !gone.has(p.id)).length : null;
  useWantProfiles(shown.map((p) => p.id));

  const switchTab = (t: FriendsTab) => {
    setTab(t);
    setSelecting(false);
    selection.clear();
    setNotice(null);
    history.replaceState(null, '', to(t === 'friends' ? '/users/friends' : `/users/friends?tab=${t}`));
  };

  const start = async (action: BulkAction, ids: number[]) => {
    setPending(null);
    setNotice(null);
    setProgress({ action, done: 0, total: ids.length });
    const { ok, failed } = await runBulk(ids, action.run, (done) =>
      setProgress({ action, done, total: ids.length }),
    );
    setProgress(null);
    setGone((g) => new Set([...g, ...ok]));
    selection.clear();
    setSelecting(false);
    if (ok.length && (tab === 'friends' || tab === 'requests')) friendsChanged();
    setNotice(
      failed.length
        ? `${action.label}: ${formatNumber(ok.length)} done, ${formatNumber(failed.length)} didn't go through. Try those again in a minute.`
        : `${action.label}: done for ${plural(ok.length, 'person', 'people')}.`,
    );
  };

  // Results show as a toast at the bottom and go away on their own.
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const ask = (action: BulkAction, ids: number[]) => {
    if (!ids.length) return;
    if (action.confirm) setPending(action);
    else start(action, ids);
  };

  const picked = [...selection.picked].filter((id) => all.some((p) => p.id === id));
  const tabs: { id: FriendsTab; label: string }[] = [
    { id: 'friends', label: 'Friends' },
    { id: 'requests', label: 'Requests' },
    { id: 'followers', label: 'Followers' },
    { id: 'following', label: 'Following' },
  ];

  return (
    <div className="people-page">
      <h1>Friends</h1>

      <div className="tabs" role="tablist" aria-label="People">
        {tabs.map((t) => {
          const n = count(t.id);
          return (
            <button
              key={t.id}
              role="tab"
              className="tab"
              aria-selected={tab === t.id}
              onClick={() => switchTab(t.id)}
            >
              {t.label}
              {n !== null && <span className="tab-num">{formatNumber(n)}</span>}
            </button>
          );
        })}
      </div>

      <div className="tab-bar">
        <SearchField value={query} onChange={setQuery} label="Filter by name" />
        {tab === 'friends' && (
          <label className="sort-field">
            <span className="muted small">Sort</span>
            <select className="field" value={sort} onChange={(e) => setSort(e.target.value as SortId)}>
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="tab-count">
          {list.data
            ? query
              ? `${formatNumber(shown.length)} of ${formatNumber(all.length)}`
              : ''
            : 'Loading…'}
        </span>
        {actions.length > 0 && all.length > 0 && !progress && (
          <button
            className="button button-quiet button-small"
            aria-pressed={selecting}
            onClick={() => {
              setSelecting((v) => !v);
              selection.clear();
            }}
          >
            {selecting ? 'Done' : 'Select'}
          </button>
        )}
      </div>

      {tab === 'followers' && (
        <p className="muted small">
          Roblox doesn't let you remove followers. Blocking someone on Roblox is the only way.
        </p>
      )}

      {list.error ? (
        <p className="tab-note">Roblox didn't send this list. Try again in a moment.</p>
      ) : !list.data ? (
        <div className="people-grid">
          {Array.from({ length: 9 }, (_, i) => (
            <Skeleton key={i} height={74} />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="tab-note">
          {query
            ? `No one matches "${query}".`
            : tab === 'requests'
              ? 'No friend requests right now.'
              : tab === 'friends'
                ? 'No friends yet.'
                : tab === 'followers'
                  ? 'No followers yet.'
                  : "You aren't following anyone."}
        </p>
      ) : (
        <div className="people-groups">
          {groups.map((g) => (
            <section key={g.label ?? 'all'} className="people-group">
              {g.label && (
                <h2 className="people-group-head">
                  {g.label} <span className="muted">· {formatNumber(g.people.length)}</span>
                </h2>
              )}
              <div className="people-grid">
                {g.people.map((p) => (
                  <PersonRow
                    key={p.id}
                    person={p}
                    selecting={selecting}
                    selected={selection.has(p.id)}
                    onToggle={() => selection.toggle(p.id)}
                    extra={
                      tab === 'requests' && !progress ? (
                        <span className="request-actions">
                          <button
                            className="button button-accent button-xs"
                            onClick={() => start(ACTIONS.requests[0], [p.id])}
                          >
                            Accept
                          </button>
                          <button
                            className="button button-quiet button-xs"
                            onClick={() => start(ACTIONS.requests[1], [p.id])}
                          >
                            Decline
                          </button>
                        </span>
                      ) : tab === 'friends' && !selecting ? (
                        <PinButton id={p.id} name={p.displayName} pinned={pins.includes(p.id)} />
                      ) : undefined
                    }
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
      <LoadMore list={list} />

      {notice && !progress && !selecting && (
        <div className="toast" role="status">
          <span>{notice}</span>
          <button className="toast-close" aria-label="Dismiss" onClick={() => setNotice(null)}>
            ✕
          </button>
        </div>
      )}
      {(selecting || progress) && (
        <div className="select-bar" role="region" aria-label="Selection">
          {progress ? (
            <span className="select-count">
              {progress.action.verb} {formatNumber(progress.done)} of {formatNumber(progress.total)}…
            </span>
          ) : (
            <>
              <span className="select-count">{formatNumber(picked.length)} selected</span>
              <button
                className="section-link section-link-muted"
                onClick={() => selection.setAll(shown.map((p) => p.id))}
              >
                Select all {query ? 'shown' : ''} ({formatNumber(shown.length)})
              </button>
              {picked.length > 0 && (
                <button className="section-link section-link-muted" onClick={selection.clear}>
                  Clear
                </button>
              )}
              <span className="select-actions">
                {actions.map((a) => (
                  <button
                    key={a.id}
                    className={`button button-small ${a.danger ? 'button-danger' : 'button-accent'}`}
                    disabled={!picked.length}
                    onClick={() => ask(a, picked)}
                  >
                    {a.label}
                    {picked.length ? ` ${formatNumber(picked.length)}` : ''}
                  </button>
                ))}
              </span>
            </>
          )}
        </div>
      )}

      {pending && pending.confirm && (
        <ConfirmDialog
          {...pending.confirm(picked.length)}
          confirmLabel={`${pending.label} ${formatNumber(picked.length)}`}
          danger={pending.danger}
          onConfirm={() => start(pending, picked)}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
