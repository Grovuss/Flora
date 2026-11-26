/**
 * DMs and group chats, through Roblox's own chat. Everything you send goes
 * through Roblox (and its filter); Flora only shows it. There's no push
 * connection, so open chats are checked every few seconds and the list
 * every 20.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  getChatMessages,
  getConversations,
  markChatRead,
  openChatWith,
  sendChatMessage,
  type ChatMessage,
  type Conversation,
} from '@/utils/chat';
import { getHeadshots, getUsers, RobloxError, robloxUrl, type UserSummary } from '@/utils/roblox';
import { Avatar } from '../components/Avatar';
import { ErrorState, Skeleton } from '../components/States';
import { FloraBadge, useWantProfiles } from '../flora';
import { useFriends, statusOf } from '../friends';
import { formatAgo } from '../format';
import { useTitle } from '../hooks';
import { useChatWatch } from '../chatWatch';
import { to } from '../router';

const LIST_REFRESH_MS = 20_000;
const THREAD_REFRESH_MS = 4_000;

interface Person {
  name: string;
  displayName: string;
  headshot?: string;
}

/** The tabs over Messages: Chats here, Roblox's inbox folders on the other page. */
export function MessageTabs({ current }: { current: 'chats' | 'Inbox' | 'Sent' | 'Archive' }) {
  const tabs = [
    { id: 'chats', label: 'Chats', href: '/chat' },
    { id: 'Inbox', label: 'Inbox', href: '/my/messages' },
    { id: 'Sent', label: 'Sent', href: '/my/messages?tab=Sent' },
    { id: 'Archive', label: 'Archive', href: '/my/messages?tab=Archive' },
  ] as const;
  return (
    <nav className="tabs" aria-label="Messages">
      {tabs.map((t) => (
        <a key={t.id} className="tab" href={to(t.href)} aria-current={current === t.id ? 'page' : undefined}>
          {t.label}
        </a>
      ))}
    </nav>
  );
}

/** Why chat didn't load, in words. */
function chatError(err: unknown): string {
  if (err instanceof RobloxError && (err.status === 401 || err.status === 403))
    return "Roblox didn't let Flora open your chats. Chat may be off for your account (age or parental settings), or Roblox wants you to check in on its own site first.";
  return "Roblox didn't send your chats. Try again in a moment.";
}

export function Chat({
  me,
  withUser,
  conversationId,
}: {
  me: UserSummary | null | undefined;
  withUser: number | null;
  conversationId: string | null;
}) {
  useTitle('Chats');
  const [list, setList] = useState<Conversation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(conversationId);
  const watch = useChatWatch();
  // The chat on screen isn't popped up or counted as unread.
  useEffect(() => {
    watch.setViewing(openId);
    return () => watch.setViewing(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);
  const [people, setPeople] = useState<Map<number, Person>>(new Map());
  const [query, setQuery] = useState('');
  const friends = useFriends();
  const myId = me?.id;

  /** Names and faces for everyone in your chats, fetched once each. */
  const learn = useCallback(async (ids: number[]) => {
    setPeople((known) => {
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length) {
        void Promise.all([
          getUsers(missing).catch(() => [] as UserSummary[]),
          getHeadshots(missing).catch(() => new Map<number, string>()),
        ]).then(([users, heads]) =>
          setPeople((now) => {
            const next = new Map(now);
            for (const u of users)
              next.set(u.id, { name: u.name, displayName: u.displayName, headshot: heads.get(u.id) });
            return next;
          }),
        );
      }
      return known;
    });
  }, []);

  const loadList = useCallback(async () => {
    try {
      const res = await getConversations();
      setList((prev) => {
        // Keep a chat you just opened even if Roblox doesn't list it yet (no messages).
        const extra = (prev ?? []).filter(
          (c) => !res.items.some((x) => x.id === c.id) && c.id === openIdRef.current,
        );
        return [...extra, ...res.items];
      });
      setError(null);
      void learn(res.items.flatMap((c) => c.participantIds));
    } catch (err) {
      console.warn('[Flora] Chats failed', err);
      setError(chatError(err));
    }
  }, [learn]);

  const openIdRef = useRef<string | null>(null);
  openIdRef.current = openId;

  useEffect(() => {
    if (!myId) return;
    void loadList();
    const t = window.setInterval(() => !document.hidden && void loadList(), LIST_REFRESH_MS);
    return () => window.clearInterval(t);
  }, [myId, loadList]);

  // /chat/{userId}: open (or start) a chat with them.
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    if (!myId || !withUser || withUser === myId) return;
    let alive = true;
    setOpening(true);
    openChatWith(withUser)
      .then((c) => {
        if (!alive) return;
        setList((prev) => (prev?.some((x) => x.id === c.id) ? prev : [c, ...(prev ?? [])]));
        setOpenId(c.id);
        void learn(c.participantIds);
      })
      .catch((err) => alive && setError(chatError(err)))
      .finally(() => alive && setOpening(false));
    return () => {
      alive = false;
    };
  }, [myId, withUser, learn]);

  const others = (c: Conversation) => c.participantIds.filter((id) => id !== myId);
  const titleOf = (c: Conversation) => {
    if (c.name) return c.name;
    const names = others(c).map((id) => people.get(id)?.displayName ?? '…');
    return names.length ? names.join(', ') : 'Just you';
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!list) return [];
    if (!q) return list;
    return list.filter((c) => {
      if (c.name?.toLowerCase().includes(q)) return true;
      return others(c).some((id) => {
        const p = people.get(id);
        return !!p && (p.displayName.toLowerCase().includes(q) || p.name.toLowerCase().includes(q));
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, query, people, myId]);

  useWantProfiles(list ? list.flatMap(others) : []);

  if (me === null) return <ErrorState path="/chat" what="your chats" />;

  const open = list?.find((c) => c.id === openId) ?? null;
  const statusFor = (id: number) => {
    const f = friends.data?.find((x) => x.id === id);
    return f ? statusOf(f) : undefined;
  };

  return (
    <div className="messages-page chat-page">
      <div className="messages-head">
        <h1>Messages</h1>
      </div>
      <MessageTabs current="chats" />

      {error && !list ? (
        <div className="chat-blocked">
          <p className="tab-note">{error}</p>
          <a className="button button-quiet" href={robloxUrl('/home')}>
            Open Roblox
          </a>
        </div>
      ) : (
        <div className={`chat${open ? ' has-open' : ''}`}>
          <div className="chat-list-wrap">
            <input
              className="field"
              type="search"
              placeholder="Find a chat"
              aria-label="Find a chat"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {!list ? (
              <div className="chat-list">
                {Array.from({ length: 7 }, (_, i) => (
                  <Skeleton key={i} height={56} />
                ))}
              </div>
            ) : shown.length === 0 ? (
              <p className="tab-note">
                {query
                  ? `No chats match "${query}".`
                  : "No chats yet. Press Message on a friend's profile to start one."}
              </p>
            ) : (
              <ul className="chat-list">
                {shown.map((c) => {
                  const other = c.kind === 'one_to_one' ? others(c)[0] : undefined;
                  const face = other ? people.get(other)?.headshot : undefined;
                  const last = c.last;
                  const preview = last
                    ? last.hidden
                      ? 'Message hidden by Roblox'
                      : `${last.senderId === myId ? 'You: ' : ''}${last.content}`
                    : 'No messages yet';
                  return (
                    <li key={c.id}>
                      <button
                        className={`chat-row${c.unread ? ' is-unread' : ''}`}
                        aria-current={c.id === openId ? 'true' : undefined}
                        onClick={() => setOpenId(c.id)}
                      >
                        {c.kind === 'group' ? (
                          <span className="chat-group-face" aria-hidden="true">
                            {titleOf(c).slice(0, 1).toUpperCase()}
                          </span>
                        ) : (
                          <Avatar
                            src={face}
                            name={titleOf(c)}
                            size={44}
                            status={other ? statusFor(other) : undefined}
                          />
                        )}
                        <span className="chat-row-text">
                          <span className="chat-row-top">
                            <span className="chat-row-name">{titleOf(c)}</span>
                            {c.updatedAt && <span className="chat-row-time">{formatAgo(c.updatedAt)}</span>}
                          </span>
                          <span className="chat-row-preview">{preview}</span>
                        </span>
                        {c.unread > 0 && (
                          <span className="chat-unread" aria-label={`${c.unread} unread`}>
                            {c.unread > 99 ? '99+' : c.unread}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="chat-thread-wrap">
            {open ? (
              <Thread
                key={open.id}
                conversation={open}
                myId={me?.id ?? 0}
                title={titleOf(open)}
                others={others(open)}
                people={people}
                onBack={() => setOpenId(null)}
                onRead={() => {
                  setList((prev) => prev?.map((c) => (c.id === open.id ? { ...c, unread: 0 } : c)) ?? prev);
                  watch.refresh();
                }}
                onSent={(m) =>
                  setList((prev) => {
                    if (!prev) return prev;
                    const mine = prev.find((c) => c.id === open.id);
                    if (!mine) return prev;
                    return [{ ...mine, last: m, updatedAt: m.createdAt }, ...prev.filter((c) => c !== mine)];
                  })
                }
              />
            ) : (
              <div className="chat-empty">
                <p className="muted">{opening ? 'Opening chat…' : 'Pick a chat to read it.'}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Thread({
  conversation: c,
  myId,
  title,
  others,
  people,
  onBack,
  onRead,
  onSent,
}: {
  conversation: Conversation;
  myId: number;
  title: string;
  others: number[];
  people: Map<number, Person>;
  onBack: () => void;
  onRead: () => void;
  onSent: (m: ChatMessage) => void;
}) {
  /** Oldest first, the way they read. */
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [older, setOlder] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const merge = (incoming: ChatMessage[]) =>
    setMessages((prev) => {
      const byId = new Map((prev ?? []).filter((m) => !m.id.startsWith('local-')).map((m) => [m.id, m]));
      for (const m of incoming) byId.set(m.id, m);
      const pending = (prev ?? []).filter((m) => m.id.startsWith('local-'));
      return [...byId.values()]
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
        .concat(pending);
    });

  useEffect(() => {
    let alive = true;
    const load = async (first: boolean) => {
      try {
        const res = await getChatMessages(c.id);
        if (!alive) return;
        merge(res.items);
        if (first) setOlder(res.next);
        setError(null);
      } catch (err) {
        if (alive && first) setError(chatError(err));
      }
    };
    void load(true).then(() => {
      void markChatRead([c.id]).catch(() => {});
      onRead();
    });
    const t = window.setInterval(() => !document.hidden && void load(false), THREAD_REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);

  // Keep the newest message in view unless you've scrolled up to read.
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const loadOlder = async () => {
    if (!older) return;
    setLoadingOlder(true);
    const el = scroller.current;
    const fromBottom = el ? el.scrollHeight - el.scrollTop : 0;
    try {
      const res = await getChatMessages(c.id, older);
      stick.current = false;
      merge(res.items);
      setOlder(res.next);
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - fromBottom;
      });
    } catch {
      setOlder(null);
    } finally {
      setLoadingOlder(false);
    }
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setSendError(null);
    const local: ChatMessage = {
      id: `local-${Date.now()}`,
      senderId: myId,
      content: text,
      createdAt: new Date().toISOString(),
      hidden: false,
      system: false,
    };
    stick.current = true;
    setMessages((prev) => [...(prev ?? []), local]);
    setDraft('');
    try {
      const sent = await sendChatMessage(c.id, text);
      setMessages((prev) => {
        const rest = (prev ?? []).filter((m) => m.id !== local.id);
        return sent && !rest.some((m) => m.id === sent.id) ? [...rest, sent] : rest;
      });
      onSent(sent ?? local);
    } catch (err) {
      setMessages((prev) => (prev ?? []).filter((m) => m.id !== local.id));
      setDraft(text);
      setSendError(
        err instanceof RobloxError && err.status === 429
          ? "You're sending too fast. Wait a moment."
          : err instanceof Error && err.message && !(err instanceof RobloxError)
            ? err.message
            : "Roblox didn't send that. Try again.",
      );
    } finally {
      setSending(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const single = c.kind === 'one_to_one' ? others[0] : undefined;
  const person = single ? people.get(single) : undefined;

  return (
    <section className="chat-thread" aria-label={`Chat with ${title}`}>
      <header className="chat-thread-head">
        <button className="button button-quiet button-small chat-back" onClick={onBack}>
          ← Chats
        </button>
        {single ? (
          <a className="chat-thread-who" href={to(`/users/${single}/profile`)}>
            <Avatar src={person?.headshot} name={title} size={36} />
            <span className="chat-thread-names">
              <span className="chat-thread-title">
                {title}
                <FloraBadge userId={single} size={14} showUsers />
              </span>
              {person && <span className="muted small">@{person.name}</span>}
            </span>
          </a>
        ) : (
          <span className="chat-thread-names">
            <span className="chat-thread-title">{title}</span>
            <span className="muted small">{others.length + 1} people</span>
          </span>
        )}
      </header>

      <div
        className="chat-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {older && (
          <button
            className="button button-quiet button-small chat-older"
            disabled={loadingOlder}
            onClick={loadOlder}
          >
            {loadingOlder ? 'Loading…' : 'Load older messages'}
          </button>
        )}
        {error ? (
          <p className="tab-note">{error}</p>
        ) : !messages ? (
          <div className="chat-loading">
            <Skeleton height={36} width="60%" />
            <Skeleton height={36} width="45%" />
            <Skeleton height={36} width="55%" />
          </div>
        ) : messages.length === 0 ? (
          <p className="chat-start muted">This is the start of your chat with {title}. Say hi.</p>
        ) : (
          <ol className="chat-messages">
            {messages.map((m, i) => {
              const mine = m.senderId === myId;
              const prev = messages[i - 1];
              const grouped =
                prev &&
                prev.senderId === m.senderId &&
                Date.parse(m.createdAt) - Date.parse(prev.createdAt) < 5 * 60_000;
              if (m.system)
                return (
                  <li key={m.id} className="chat-system">
                    {m.content}
                  </li>
                );
              const sender = people.get(m.senderId);
              return (
                <li
                  key={m.id}
                  className={`chat-message${mine ? ' is-mine' : ''}${grouped ? ' is-grouped' : ''}${m.id.startsWith('local-') ? ' is-pending' : ''}`}
                >
                  {!grouped && c.kind === 'group' && !mine && (
                    <span className="chat-sender">{sender?.displayName ?? 'Someone'}</span>
                  )}
                  <span className="chat-bubble" title={new Date(m.createdAt).toLocaleString()}>
                    {m.hidden ? <em className="muted">Hidden by Roblox</em> : m.content}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <div className="chat-compose">
        {sendError && (
          <p className="setting-error" role="alert">
            {sendError}
          </p>
        )}
        <div className="chat-compose-row">
          <textarea
            className="field chat-input"
            rows={1}
            maxLength={200}
            placeholder={`Message ${title}`}
            aria-label={`Message ${title}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
          />
          <button
            className="button button-accent"
            disabled={!draft.trim() || sending}
            onClick={() => void send()}
          >
            Send
          </button>
        </div>
        <span className="muted small">
          Sent through Roblox chat, which filters messages. Enter sends, Shift+Enter adds a line.
        </span>
      </div>
    </section>
  );
}
