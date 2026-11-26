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
import { ConfirmDialog, runBulk, useSelection } from '../components/Bulk';
import { LoadMore, usePaged } from '../components/Paging';
import { ErrorState, Skeleton } from '../components/States';
import { formatAgo, formatNumber } from '../format';
import { FloraBadge, ThoughtBubble, useWantProfiles } from '../flora';
import { friendsChanged, joinHref, statusLine, statusOf, type Friend } from '../friends';
import { useTitle } from '../hooks';
import { to } from '../router';
import { matches, SearchField, usePeople } from './ProfileTabs';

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
  const shown = all.filter((p) => matches(query, p.displayName, p.name));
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
        <div className="people-grid">
          {shown.map((p) => (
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
                ) : undefined
              }
            />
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
