import { useEffect, useState } from 'react';
import {
  archiveMessages,
  getHeadshots,
  getMessages,
  markMessagesRead,
  markMessagesUnread,
  unarchiveMessages,
  type Message,
  type MessageTab,
  type UserSummary,
} from '@/utils/roblox';
import { Avatar } from '../components/Avatar';
import { useSelection } from '../components/Bulk';
import { MessageBody, messageSnippet } from '../components/MessageBody';
import { ErrorState, Skeleton } from '../components/States';
import { formatAgo, formatNumber } from '../format';
import { useAsync, useTitle } from '../hooks';
import { to } from '../router';

const TABS: { id: MessageTab; label: string }[] = [
  { id: 'Inbox', label: 'Inbox' },
  { id: 'Sent', label: 'Sent' },
  { id: 'Archive', label: 'Archive' },
];

async function loadPage(tab: MessageTab, page: number) {
  const res = await getMessages(tab, page);
  const people = res.items.map((m) => (tab === 'Sent' ? m.recipient.id : m.sender.id));
  const heads = await getHeadshots([...new Set(people)]).catch(() => new Map<number, string>());
  return { ...res, heads };
}

/** "Roblox" for system messages, otherwise the other person's display name. */
function otherParty(m: Message, tab: MessageTab): UserSummary {
  return tab === 'Sent' ? m.recipient : m.sender;
}

export function Messages({ me }: { me: UserSummary | null | undefined }) {
  useTitle('Messages');
  const [tab, setTab] = useState<MessageTab>('Inbox');
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);
  const [selecting, setSelecting] = useState(false);
  const selection = useSelection();
  const [busy, setBusy] = useState(false);
  // Local changes so the list updates at once: read state, and messages moved away.
  const [readState, setReadState] = useState<Map<number, boolean>>(new Map());
  const [moved, setMoved] = useState<Set<number>>(new Set());
  const [reloadKey, setReloadKey] = useState(0);

  const data = useAsync(() => loadPage(tab, page), [tab, page, reloadKey]);

  useEffect(() => {
    setOpenId(null);
    setSelecting(false);
    selection.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, page]);

  if (me === null) return <ErrorState path="/my/messages" what="your messages" />;

  const items = (data.data?.items ?? []).filter((m) => !moved.has(m.id));
  const isRead = (m: Message) => readState.get(m.id) ?? m.isRead;
  const open = items.find((m) => m.id === openId) ?? null;
  const picked = [...selection.picked].filter((id) => items.some((m) => m.id === id));

  const setRead = async (ids: number[], read: boolean) => {
    setReadState((s) => {
      const next = new Map(s);
      ids.forEach((id) => next.set(id, read));
      return next;
    });
    try {
      await (read ? markMessagesRead : markMessagesUnread)(ids);
    } catch (err) {
      console.error('[Flora]', err);
      setReadState((s) => {
        const next = new Map(s);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }
  };

  const move = async (ids: number[]) => {
    setBusy(true);
    try {
      await (tab === 'Archive' ? unarchiveMessages : archiveMessages)(ids);
      setMoved((s) => new Set([...s, ...ids]));
      if (openId && ids.includes(openId)) setOpenId(null);
      selection.clear();
      setSelecting(false);
    } catch (err) {
      console.error('[Flora]', err);
    } finally {
      setBusy(false);
    }
  };

  const openMessage = (m: Message) => {
    setOpenId(m.id);
    if (tab === 'Inbox' && !isRead(m)) setRead([m.id], true);
  };

  const totalPages = data.data?.totalPages ?? 0;
  const unread = tab === 'Inbox' ? items.filter((m) => !isRead(m)).length : 0;
  const moveLabel = tab === 'Archive' ? 'Move to inbox' : 'Archive';

  return (
    <div className="messages-page">
      <div className="messages-head">
        <h1>Messages</h1>
      </div>

      <div className="tabs" role="tablist" aria-label="Folders">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            className="tab"
            aria-selected={tab === t.id}
            onClick={() => {
              setTab(t.id);
              setPage(0);
            }}
          >
            {t.label}
            {t.id === 'Inbox' && tab === 'Inbox' && unread > 0 && <span className="tab-num">{unread}</span>}
          </button>
        ))}
      </div>

      <div className="messages">
        <div className="message-list-wrap">
          <div className="tab-bar">
            <span className="tab-count">
              {data.data
                ? `${formatNumber(data.data.total)} ${data.data.total === 1 ? 'message' : 'messages'}`
                : ''}
            </span>
            {items.length > 0 && (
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

          {selecting && (
            <div className="message-bulk">
              <button
                className="section-link section-link-muted"
                onClick={() => selection.setAll(items.map((m) => m.id))}
              >
                Select all ({items.length})
              </button>
              <span className="select-actions">
                {tab === 'Inbox' && (
                  <button
                    className="button button-quiet button-xs"
                    disabled={!picked.length || busy}
                    onClick={() => {
                      setRead(picked, true);
                      selection.clear();
                    }}
                  >
                    Mark read
                  </button>
                )}
                {tab !== 'Sent' && (
                  <button
                    className="button button-accent button-xs"
                    disabled={!picked.length || busy}
                    onClick={() => move(picked)}
                  >
                    {moveLabel}
                    {picked.length ? ` ${picked.length}` : ''}
                  </button>
                )}
              </span>
            </div>
          )}

          {data.error ? (
            <p className="tab-note">Roblox didn't send your messages. Try again in a moment.</p>
          ) : !data.data ? (
            <div className="message-list">
              {Array.from({ length: 6 }, (_, i) => (
                <div className="message-item" key={i}>
                  <Skeleton height={44} />
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <p className="tab-note">
              {tab === 'Inbox'
                ? 'Your inbox is empty.'
                : tab === 'Sent'
                  ? 'No sent messages.'
                  : 'Nothing archived.'}
            </p>
          ) : (
            <div className="message-list" role="list">
              {items.map((m) => {
                const who = otherParty(m, tab);
                const selected = selection.has(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="listitem"
                    className={`message-item${!isRead(m) && tab === 'Inbox' ? ' unread' : ''}${
                      openId === m.id && !selecting ? ' is-open' : ''
                    }${selected ? ' is-selected' : ''}`}
                    aria-pressed={selecting ? selected : undefined}
                    onClick={() => (selecting ? selection.toggle(m.id) : openMessage(m))}
                  >
                    {selecting && <span className="check" aria-hidden="true" />}
                    <Avatar
                      src={m.isSystemMessage ? '/logo.png' : data.data!.heads.get(who.id)}
                      name={m.isSystemMessage ? 'Roblox' : who.displayName}
                      size={40}
                    />
                    <span className="message-item-text">
                      <span className="message-item-top">
                        <span className="message-from">{m.isSystemMessage ? 'Roblox' : who.displayName}</span>
                        <span className="message-date">{formatAgo(m.created)}</span>
                      </span>
                      <span className="message-subject">{m.subject || '(No subject)'}</span>
                      <span className="message-snippet">{messageSnippet(m.body)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {totalPages > 1 && (
            <div className="pager">
              <button
                className="button button-quiet button-small"
                disabled={page === 0}
                onClick={() => setPage((p) => p - 1)}
              >
                Newer
              </button>
              <span className="muted small">
                Page {page + 1} of {totalPages}
              </span>
              <button
                className="button button-quiet button-small"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Older
              </button>
            </div>
          )}
        </div>

        <article className="message-view" aria-live="polite">
          {open ? (
            <>
              <header className="message-view-head">
                <h2>{open.subject || '(No subject)'}</h2>
                <div className="message-view-meta">
                  {open.isSystemMessage ? (
                    <span className="message-from">From Roblox</span>
                  ) : (
                    <a className="mention" href={to(`/users/${otherParty(open, tab).id}/profile`)}>
                      <span className="mention-face">
                        {data.data?.heads.get(otherParty(open, tab).id) && (
                          <img src={data.data.heads.get(otherParty(open, tab).id)} alt="" />
                        )}
                      </span>
                      {tab === 'Sent' ? 'To ' : ''}@{otherParty(open, tab).name}
                    </a>
                  )}
                  <span className="muted small">{new Date(open.created).toLocaleString()}</span>
                </div>
                <div className="message-view-actions">
                  {tab === 'Inbox' && (
                    <button
                      className="button button-quiet button-small"
                      onClick={() => setRead([open.id], false)}
                    >
                      Mark unread
                    </button>
                  )}
                  {tab !== 'Sent' && (
                    <button
                      className="button button-quiet button-small"
                      disabled={busy}
                      onClick={() => move([open.id])}
                    >
                      {moveLabel}
                    </button>
                  )}
                </div>
              </header>
              <div className="message-scroll" key={open.id} tabIndex={0} aria-label="Message text">
                <MessageBody body={open.body} />
              </div>
            </>
          ) : (
            <p className="message-empty muted">
              {items.length
                ? 'Pick a message to read it.'
                : 'Messages from Roblox and other players show up here.'}
            </p>
          )}
        </article>
      </div>
      {!!data.error && (
        <button className="button button-quiet" onClick={() => setReloadKey((k) => k + 1)}>
          Try again
        </button>
      )}
    </div>
  );
}
