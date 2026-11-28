/**
 * Social notifications: the bell's count and a popup when someone mentions
 * you or replies to you. Nothing polls: the count loads once, then Flora's
 * live connection says when there's something new.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { getHeadshots } from '@/utils/roblox';
import {
  getNotifications,
  getUnseenCount,
  markNotificationsSeen,
  type FloraNotification,
} from '@/utils/social';
import { Avatar } from './components/Avatar';
import { useFlora } from './flora';
import { postPath, to } from './router';

const POPUP_MS = 8_000;

interface SocialWatch {
  /** Unseen mentions and replies. */
  unseen: number;
  /** Marks them all seen (the notifications page does this). */
  clear: () => void;
}

const Ctx = createContext<SocialWatch>({ unseen: 0, clear: () => {} });
export const useSocialWatch = () => useContext(Ctx);

interface Popup {
  n: FloraNotification;
  face?: string;
}

export function SocialWatchProvider({
  children,
  onNotificationsPage,
}: {
  children: ReactNode;
  onNotificationsPage: boolean;
}) {
  const { session, onNotify } = useFlora();
  const signedIn = !!session;
  const [unseen, setUnseen] = useState(0);
  const [popups, setPopups] = useState<Popup[]>([]);
  const newest = useRef(0);
  const here = useRef(onNotificationsPage);
  here.current = onNotificationsPage;

  useEffect(() => {
    if (!signedIn) {
      setUnseen(0);
      return;
    }
    let alive = true;
    void getUnseenCount()
      .then((n) => alive && setUnseen(n))
      .catch(() => {});
    void getNotifications()
      .then((r) => (newest.current = r.items[0]?.id ?? 0))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [signedIn]);

  useEffect(
    () =>
      onNotify(() => {
        void (async () => {
          const page = await getNotifications().catch(() => null);
          if (!page) return;
          const fresh = page.items.filter((n) => n.id > newest.current && !n.seen);
          newest.current = Math.max(newest.current, page.items[0]?.id ?? 0);
          if (here.current) return; // That page shows them itself.
          setUnseen(await getUnseenCount().catch(() => page.items.filter((n) => !n.seen).length));
          if (!fresh.length) return;
          const faces = await getHeadshots(
            fresh.map((n) => n.actor.id),
            '150x150',
          ).catch(() => new Map<number, string>());
          setPopups((prev) =>
            [...prev, ...fresh.slice(0, 3).map((n) => ({ n, face: faces.get(n.actor.id) }))].slice(-3),
          );
        })();
      }),
    [onNotify],
  );

  const clear = useCallback(() => {
    setUnseen(0);
    void markNotificationsSeen().catch(() => {});
  }, []);

  return (
    <Ctx.Provider value={{ unseen, clear }}>
      {children}
      {popups.length > 0 && (
        <div
          className="chat-popups social-popups"
          role="region"
          aria-label="Social notifications"
          aria-live="polite"
        >
          {popups.map((p) => (
            <NotifyPopup
              key={p.n.id}
              popup={p}
              onClose={() => setPopups((prev) => prev.filter((x) => x.n.id !== p.n.id))}
            />
          ))}
        </div>
      )}
    </Ctx.Provider>
  );
}

function NotifyPopup({ popup: { n, face }, onClose }: { popup: Popup; onClose: () => void }) {
  const [hover, setHover] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (hover) return;
    const t = window.setTimeout(() => close.current(), POPUP_MS);
    return () => window.clearTimeout(t);
  }, [hover]);

  return (
    <div className="chat-popup" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <a className="chat-popup-main" href={to(postPath(n.postId))} onClick={onClose}>
        <Avatar src={face} name={n.actor.displayName} size={40} />
        <span className="chat-popup-text">
          <span className="chat-popup-name">
            {n.actor.displayName}
            <span className="muted">
              {' '}
              {n.kind === 'reply' ? 'replied to you' : n.kind === 'quote' ? 'quoted you' : 'mentioned you'}
            </span>
          </span>
          {n.text && <span className="chat-popup-message">{n.text}</span>}
        </span>
      </a>
      <span className="chat-popup-actions">
        <a className="button button-accent button-xs" href={to(postPath(n.postId))} onClick={onClose}>
          View
        </a>
        <button className="toast-close" aria-label="Dismiss" onClick={onClose}>
          ✕
        </button>
      </span>
    </div>
  );
}
