/**
 * The card that opens beside a friend in the sidebar when you hover or focus
 * them: who they are, what they're doing, and Join, Message, Profile and Pin.
 * Used by both the full list and the collapsed avatar rail.
 */
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { joinHref, statusLine, statusOf, togglePin, type Friend } from '../friends';
import { FloraBadge, InlineStatus } from '../flora';
import { to } from '../router';
import { Avatar } from './Avatar';

interface Anchor {
  friend: Friend;
  rect: DOMRect;
}

const GAP = 8;

/**
 * `delay` holds the card back a moment, so sweeping the mouse down a long
 * list doesn't flash a card for every row.
 */
export function useFriendCard(pins: number[], delay = 0) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const showTimer = useRef<number | undefined>(undefined);
  const hideTimer = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(showTimer.current);
      window.clearTimeout(hideTimer.current);
    },
    [],
  );

  const show = (friend: Friend, el: HTMLElement, now = false) => {
    window.clearTimeout(hideTimer.current);
    window.clearTimeout(showTimer.current);
    const open = () => setAnchor({ friend, rect: el.getBoundingClientRect() });
    // Once a card is up, moving to the next row switches straight away.
    if (now || !delay || anchor) open();
    else showTimer.current = window.setTimeout(open, delay);
  };
  const hideSoon = () => {
    window.clearTimeout(showTimer.current);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setAnchor(null), 150);
  };
  const keep = () => window.clearTimeout(hideTimer.current);

  /** Spread onto the element a friend's card belongs to. */
  const bind = (friend: Friend) => ({
    onMouseEnter: (e: MouseEvent<HTMLElement>) => show(friend, e.currentTarget),
    onMouseLeave: hideSoon,
    onFocus: (e: FocusEvent<HTMLElement>) => show(friend, e.currentTarget, true),
    onBlur: (e: FocusEvent<HTMLElement>) => {
      // Tabbing into the card itself keeps it open.
      if (!(e.relatedTarget as HTMLElement | null)?.closest('.mini-card')) hideSoon();
    },
  });

  // Rendered at the top of the page: inside the sidebar it would sit under the page's own layers.
  const card =
    anchor &&
    createPortal(
      <FriendCard
        anchor={anchor}
        pinned={pins.includes(anchor.friend.id)}
        onEnter={keep}
        onLeave={hideSoon}
        onClose={() => setAnchor(null)}
      />,
      document.body,
    );
  return { bind, card };
}

function FriendCard({
  anchor,
  pinned,
  onEnter,
  onLeave,
  onClose,
}: {
  anchor: Anchor;
  pinned: boolean;
  onEnter: () => void;
  onLeave: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const f = anchor.friend;
  const join = joinHref(f);
  const [style, setStyle] = useState<React.CSSProperties>({ visibility: 'hidden' });

  // Beside the row, on whichever side has room, and kept on screen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const r = anchor.rect;
    const right = r.right + GAP + width <= window.innerWidth - GAP;
    setStyle({
      left: right ? r.right + GAP : Math.max(GAP, r.left - GAP - width),
      right: 'auto',
      top: Math.max(GAP, Math.min(r.top, window.innerHeight - height - GAP)),
    });
  }, [anchor]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    document.addEventListener('scroll', onClose, true);
    return () => {
      document.removeEventListener('keydown', esc);
      document.removeEventListener('scroll', onClose, true);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="mini-card"
      style={style}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onFocus={onEnter}
      onBlur={(e) => !ref.current?.contains(e.relatedTarget as Node) && onLeave()}
    >
      <div className="mini-card-head">
        <Avatar src={f.headshot} name={f.displayName} size={40} status={statusOf(f)} />
        <span className="friend-text">
          <span className="friend-name-line">
            <span className="friend-name">
              {f.displayName}
              <FloraBadge userId={f.id} size={14} showUsers />
            </span>
            <InlineStatus userId={f.id} />
          </span>
          <span className="friend-line">{statusLine(f)}</span>
        </span>
      </div>
      <div className="mini-card-actions">
        {join && (
          <a className="button button-accent button-small" href={join}>
            Join
          </a>
        )}
        <a className="button button-quiet button-small" href={to(`/chat/${f.id}`)} onClick={onClose}>
          Message
        </a>
        <a className="button button-quiet button-small" href={to(`/users/${f.id}/profile`)} onClick={onClose}>
          Profile
        </a>
      </div>
      <button className="button button-quiet button-small mini-card-pin" onClick={() => togglePin(f.id)}>
        {pinned ? 'Unpin' : 'Pin to top'}
      </button>
    </div>
  );
}
