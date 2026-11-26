/**
 * Keeps an eye on your Roblox chats from anywhere in Flora: counts what's
 * unread (for the message icon) and pops up new messages as they arrive,
 * unless you're already looking at that chat.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { getConversations, type Conversation } from '@/utils/chat';
import { getHeadshots, getUsers, type UserSummary } from '@/utils/roblox';
import { Avatar } from './components/Avatar';
import { to } from './router';

const VISIBLE_MS = 8_000;
const HIDDEN_MS = 30_000;
const POPUP_MS = 8_000;
const MAX_POPUPS = 3;

interface Popup {
  conversationId: string;
  messageId: string;
  senderId: number;
  senderName: string;
  headshot?: string;
  /** For group chats: the chat's name. */
  where: string | null;
  text: string;
  href: string;
}

interface ChatWatch {
  /** Unread messages across your chats. */
  unread: number;
  /** Tell the watcher which chat is on screen, so it isn't popped up or counted. */
  setViewing: (conversationId: string | null) => void;
  /** Check again now (after reading a chat, say). */
  refresh: () => void;
}

const Ctx = createContext<ChatWatch>({ unread: 0, setViewing: () => {}, refresh: () => {} });
export const useChatWatch = () => useContext(Ctx);

/** Where a chat opens in Flora. */
export const chatHref = (c: Conversation, myId: number) => {
  const others = c.participantIds.filter((id) => id !== myId);
  return c.kind === 'one_to_one' && others[0] ? `/chat/${others[0]}` : `/chat?c=${encodeURIComponent(c.id)}`;
};

export function ChatWatchProvider({
  me,
  children,
}: {
  me: UserSummary | null | undefined;
  children: ReactNode;
}) {
  const myId = me?.id;
  const [list, setList] = useState<Conversation[]>([]);
  const [viewing, setViewingState] = useState<string | null>(null);
  const viewingRef = useRef<string | null>(null);
  const [popups, setPopups] = useState<Popup[]>([]);
  /** The last message seen in each chat. Unset until the first check, so old messages don't pop up. */
  const lastSeen = useRef<Map<string, string> | null>(null);
  const names = useRef(new Map<number, { name: string; headshot?: string }>());
  const checkRef = useRef<() => void>(() => {});

  const setViewing = useCallback((id: string | null) => {
    viewingRef.current = id;
    setViewingState(id);
    if (id) setPopups((p) => p.filter((x) => x.conversationId !== id));
  }, []);

  useEffect(() => {
    lastSeen.current = null;
    setList([]);
    setPopups([]);
    if (!myId) return;
    let alive = true;
    let timer = 0;

    const check = async () => {
      window.clearTimeout(timer);
      try {
        const { items } = await getConversations();
        if (!alive) return;
        setList(items);
        const seen = lastSeen.current;
        const fresh = items.filter(
          (c) =>
            seen &&
            c.last &&
            !c.last.system &&
            !c.last.hidden &&
            c.last.senderId !== myId &&
            seen.get(c.id) !== c.last.id &&
            !(c.id === viewingRef.current && !document.hidden),
        );
        lastSeen.current = new Map(items.flatMap((c) => (c.last ? [[c.id, c.last.id] as const] : [])));
        if (fresh.length) {
          const unknown = [...new Set(fresh.map((c) => c.last!.senderId))].filter(
            (id) => !names.current.has(id),
          );
          if (unknown.length) {
            const [users, heads] = await Promise.all([
              getUsers(unknown).catch(() => [] as UserSummary[]),
              getHeadshots(unknown).catch(() => new Map<number, string>()),
            ]);
            for (const u of users)
              names.current.set(u.id, { name: u.displayName, headshot: heads.get(u.id) });
          }
          if (!alive) return;
          const add: Popup[] = fresh.map((c) => {
            const who = names.current.get(c.last!.senderId);
            return {
              conversationId: c.id,
              messageId: c.last!.id,
              senderId: c.last!.senderId,
              senderName: who?.name ?? 'Someone',
              headshot: who?.headshot,
              where: c.kind === 'group' ? c.name : null,
              text: c.last!.content,
              href: chatHref(c, myId),
            };
          });
          setPopups((prev) =>
            [...prev.filter((p) => !add.some((a) => a.conversationId === p.conversationId)), ...add].slice(
              -MAX_POPUPS,
            ),
          );
        }
      } catch (err) {
        console.debug('[Flora] Chat check failed', err);
      } finally {
        if (alive) timer = window.setTimeout(check, document.hidden ? HIDDEN_MS : VISIBLE_MS);
      }
    };
    checkRef.current = () => void check();
    void check();
    // Coming back to the tab: look straight away rather than waiting out the slow timer.
    const onVisible = () => !document.hidden && void check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [myId]);

  const refresh = useCallback(() => checkRef.current(), []);
  const unread = list.reduce((n, c) => n + (c.id === viewing ? 0 : c.unread), 0);

  return (
    <Ctx.Provider value={{ unread, setViewing, refresh }}>
      {children}
      {popups.length > 0 && (
        <div className="chat-popups" role="region" aria-label="New messages" aria-live="polite">
          {popups.map((p) => (
            <ChatPopup
              key={p.messageId}
              popup={p}
              onClose={() => setPopups((prev) => prev.filter((x) => x.messageId !== p.messageId))}
            />
          ))}
        </div>
      )}
    </Ctx.Provider>
  );
}

function ChatPopup({ popup: p, onClose }: { popup: Popup; onClose: () => void }) {
  const [hover, setHover] = useState(false);
  // The parent re-renders on every check, so hold onClose in a ref: the timer shouldn't restart.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (hover) return;
    const t = window.setTimeout(() => close.current(), POPUP_MS);
    return () => window.clearTimeout(t);
  }, [hover]);

  return (
    <div className="chat-popup" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <a className="chat-popup-main" href={to(p.href)} onClick={onClose}>
        <Avatar src={p.headshot} name={p.senderName} size={40} />
        <span className="chat-popup-text">
          <span className="chat-popup-name">
            {p.senderName}
            {p.where && <span className="muted"> in {p.where}</span>}
          </span>
          <span className="chat-popup-message">{p.text}</span>
        </span>
      </a>
      <span className="chat-popup-actions">
        <a className="button button-accent button-xs" href={to(p.href)} onClick={onClose}>
          Reply
        </a>
        <button className="toast-close" aria-label="Dismiss" onClick={onClose}>
          ✕
        </button>
      </span>
    </div>
  );
}
