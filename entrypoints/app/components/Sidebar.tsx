import { useEffect, useRef, useState } from 'react';
import { joinHref, statusLine, statusOf, useFriends, type Friend } from '../friends';
import { usePrefs } from '../prefs';
import { to } from '../router';
import { Avatar, type Status } from './Avatar';
import { Skeleton } from './States';

/** Matches the .shell transition in layout.css. */
const SLIDE_MS = 220;

const GROUPS: { status: Status; label: string }[] = [
  { status: 'ingame', label: 'In a game' },
  { status: 'studio', label: 'In Studio' },
  { status: 'online', label: 'Online' },
];

function FriendRow({ friend }: { friend: Friend }) {
  const join = joinHref(friend);
  const status = statusOf(friend);
  return (
    <div className="friend-row">
      <a className="friend-main" href={to(`/users/${friend.id}/profile`)}>
        <Avatar src={friend.headshot} name={friend.displayName} size={38} status={status} />
        <span className="friend-text">
          <span className="friend-name">{friend.displayName}</span>
          <span className="friend-line">{statusLine(friend)}</span>
        </span>
      </a>
      {join && (
        <a className="button button-accent button-xs" href={join}>
          Join
        </a>
      )}
    </div>
  );
}

/** Collapsed view: avatars only, with a card on hover or focus. */
function MiniFriends({
  friends,
  offlineCount,
  onExpand,
}: {
  friends: Friend[];
  offlineCount: number;
  onExpand: () => void;
}) {
  const [card, setCard] = useState<{ friend: Friend; top: number } | null>(null);
  const hideTimer = useRef<number | undefined>(undefined);

  const show = (friend: Friend, el: HTMLElement) => {
    window.clearTimeout(hideTimer.current);
    setCard({ friend, top: el.getBoundingClientRect().top });
  };
  const hideSoon = () => {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setCard(null), 150);
  };
  const keep = () => window.clearTimeout(hideTimer.current);

  const join = card && joinHref(card.friend);

  return (
    <>
      <div className="mini-list">
        {friends.map((f) => (
          <a
            key={f.id}
            className="mini-friend"
            href={to(`/users/${f.id}/profile`)}
            aria-label={`${f.displayName}, ${statusLine(f)}`}
            onMouseEnter={(e) => show(f, e.currentTarget)}
            onMouseLeave={hideSoon}
            onFocus={(e) => show(f, e.currentTarget)}
            onBlur={hideSoon}
          >
            <Avatar src={f.headshot} name={f.displayName} size={40} status={statusOf(f)} />
          </a>
        ))}
        {offlineCount > 0 && (
          <>
            <span className="mini-divider" />
            <button className="mini-more" onClick={onExpand} title="Show all friends">
              +{offlineCount}
            </button>
          </>
        )}
      </div>

      {card && (
        <div
          className="mini-card"
          style={{ top: card.top }}
          onMouseEnter={keep}
          onMouseLeave={hideSoon}
          onFocus={keep}
          onBlur={hideSoon}
        >
          <div className="mini-card-head">
            <Avatar
              src={card.friend.headshot}
              name={card.friend.displayName}
              size={40}
              status={statusOf(card.friend)}
            />
            <span className="friend-text">
              <span className="friend-name">{card.friend.displayName}</span>
              <span className="friend-line">{statusLine(card.friend)}</span>
            </span>
          </div>
          <div className="mini-card-actions">
            {join && (
              <a className="button button-accent button-small" href={join}>
                Join
              </a>
            )}
            <a className="button button-quiet button-small" href={to(`/users/${card.friend.id}/profile`)}>
              Profile
            </a>
          </div>
        </div>
      )}
    </>
  );
}

export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const friends = useFriends();
  const prefs = usePrefs();
  const [showOffline, setShowOffline] = useState(prefs.showOffline);

  // "[" toggles the sidebar, like the hint on the button says.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== '[' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      e.preventDefault();
      onToggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onToggle]);

  const list = friends.data ?? [];
  const active = list.filter((f) => statusOf(f));
  const offline = list.filter((f) => !statusOf(f));

  // While the column narrows, keep showing the full list (clipped) and switch to
  // the avatar rail once it has finished, so nothing jumps around mid-slide.
  const [rail, setRail] = useState(collapsed);
  useEffect(() => {
    if (!collapsed) {
      setRail(false);
      return;
    }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => setRail(true), reduce ? 0 : SLIDE_MS);
    return () => window.clearTimeout(timer);
  }, [collapsed]);

  if (rail) {
    return (
      <aside className="sidebar is-collapsed" aria-label="Friends">
        <a className="sidebar-logo" href={to('/home')} aria-label="Flora home">
          <img className="flora-logo" src="/logo.png" alt="" width={32} height={32} />
        </a>
        <MiniFriends
          friends={active}
          offlineCount={offline.length}
          onExpand={() => {
            setShowOffline(true);
            onToggle();
          }}
        />
      </aside>
    );
  }

  return (
    <aside className="sidebar" aria-label="Friends">
      <a className="sidebar-brand" href={to('/home')}>
        <img className="flora-logo" src="/logo.png" alt="" width={30} height={30} />
        <span>Flora</span>
      </a>

      <div className="sidebar-head">
        <h2>
          <a className="sidebar-title-link" href={to('/users/friends')}>
            Friends
          </a>
        </h2>
        {friends.data && <span className="muted">{active.length} online</span>}
      </div>

      <div className="sidebar-scroll">
        {friends.loading &&
          Array.from({ length: 6 }, (_, i) => (
            <div className="friend-row" key={i}>
              <Skeleton height={38} width={38} round />
              <Skeleton height={12} width={120} />
            </div>
          ))}
        {!!friends.error && <p className="sidebar-note">Couldn't load friends.</p>}
        {friends.data && list.length === 0 && <p className="sidebar-note">No friends yet.</p>}

        {GROUPS.map(({ status, label }) => {
          const members = active.filter((f) => statusOf(f) === status);
          if (!members.length) return null;
          return (
            <section className="friend-group" key={label}>
              <h3>
                {label} · {members.length}
              </h3>
              {members.map((f) => (
                <FriendRow key={f.id} friend={f} />
              ))}
            </section>
          );
        })}

        {offline.length > 0 && (
          <section className="friend-group">
            <button
              className="offline-toggle"
              aria-expanded={showOffline}
              onClick={() => setShowOffline((v) => !v)}
            >
              <span>Offline · {offline.length}</span>
              <span>{showOffline ? 'Hide' : 'Show'}</span>
            </button>
            {showOffline && offline.map((f) => <FriendRow key={f.id} friend={f} />)}
          </section>
        )}
      </div>
    </aside>
  );
}
