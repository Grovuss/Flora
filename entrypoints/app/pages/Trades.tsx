import { useEffect, useState } from 'react';
import {
  acceptTrade,
  declineTrade,
  getTrade,
  getTrades,
  TRADE_TABS,
  type TradeDetails,
  type TradeOffer,
  type TradeTab,
} from '@/utils/trades';
import { getHeadshots, robloxUrl, type UserSummary } from '@/utils/roblox';
import { Avatar } from '../components/Avatar';
import { ConfirmDialog } from '../components/Bulk';
import { Icon } from '../components/Icon';
import { LoadMore, usePaged } from '../components/Paging';
import { ErrorState, Skeleton } from '../components/States';
import { formatAgo, formatDate, formatNumber } from '../format';
import { useAsync, useTitle } from '../hooks';
import { to } from '../router';

const TAB_LABEL: Record<TradeTab, string> = {
  Inbound: 'Received',
  Outbound: 'Sent',
  Completed: 'Completed',
  Inactive: 'Inactive',
};

/** Trade offers you got and sent, and the ones that are over. */
export function Trades({ me }: { me: UserSummary | null | undefined }) {
  useTitle('Trades');
  const [tab, setTab] = useState<TradeTab>('Inbound');
  const [open, setOpen] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const list = usePaged((cursor) => getTrades(tab, cursor), [tab, tick]);
  const heads = useAsync(
    async () => getHeadshots([...new Set((list.data ?? []).map((t) => t.user.id))]),
    [list.data],
  );

  useEffect(() => setOpen(null), [tab]);
  useEffect(() => {
    if (open === null && list.data?.length) setOpen(list.data[0].id);
  }, [list.data, open]);

  if (me === undefined) return <Skeleton height={400} />;
  if (!me) return <ErrorState path="/trades" what="your trades" />;

  return (
    <div className="trades">
      <header className="discover-head">
        <h1>Trades</h1>
      </header>
      <div className="tabs" role="tablist" aria-label="Trades">
        {TRADE_TABS.map((t) => (
          <button key={t} role="tab" className="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {TAB_LABEL[t]}
          </button>
        ))}
      </div>

      <div className="trades-layout">
        <nav className="trades-list" aria-label={`${TAB_LABEL[tab]} trades`}>
          {list.loading && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={56} />)}
          {!!list.error && <p className="tab-note">Roblox didn't send your trades back.</p>}
          {list.data?.length === 0 && <p className="tab-note">No {TAB_LABEL[tab].toLowerCase()} trades.</p>}
          {list.data?.map((t) => (
            <button
              key={t.id}
              className="trades-row"
              aria-current={open === t.id ? 'true' : undefined}
              onClick={() => setOpen(t.id)}
            >
              <Avatar src={heads.data?.get(t.user.id)} name={t.user.displayName} size={40} />
              <span className="trades-row-text">
                <span className="trades-row-name">{t.user.displayName}</span>
                <span className="muted small">
                  {t.status} · {formatAgo(t.created)}
                </span>
              </span>
            </button>
          ))}
          <LoadMore list={list} />
        </nav>
        <div className="trades-detail">
          {open ? (
            <TradeView
              key={open}
              id={open}
              me={me}
              tab={tab}
              onDone={() => {
                setOpen(null);
                setTick((n) => n + 1);
              }}
            />
          ) : (
            !list.loading && <p className="tab-note">Pick a trade to see what's in it.</p>
          )}
        </div>
      </div>
    </div>
  );
}

const value = (o: TradeOffer) => o.items.reduce((n, i) => n + (i.rap ?? 0), 0);

function OfferSide({ title, offer }: { title: string; offer: TradeOffer }) {
  return (
    <section className="trade-side">
      <h2 className="trade-side-title">{title}</h2>
      <ul className="trade-items">
        {offer.items.map((i, n) => (
          <li key={`${i.assetId}-${n}`}>
            <a className="trade-item" href={to(`/catalog/${i.assetId}`)}>
              <span className="trade-item-thumb">{i.thumb && <img src={i.thumb} alt="" />}</span>
              <span className="trade-item-name">{i.name}</span>
              <span className="muted small">
                {[
                  i.serial ? `#${formatNumber(i.serial)}` : null,
                  i.rap != null ? `RAP ${formatNumber(i.rap)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </a>
          </li>
        ))}
        {offer.items.length === 0 && <li className="muted small">No items</li>}
      </ul>
      <dl className="trade-totals">
        <div>
          <dt>Robux</dt>
          <dd>{formatNumber(offer.robux)}</dd>
        </div>
        <div>
          <dt>Total RAP</dt>
          <dd>{formatNumber(value(offer))}</dd>
        </div>
      </dl>
    </section>
  );
}

function TradeView({
  id,
  me,
  tab,
  onDone,
}: {
  id: number;
  me: UserSummary;
  tab: TradeTab;
  onDone: () => void;
}) {
  const trade = useAsync(() => getTrade(id, me.id), [id, me.id]);
  const [confirm, setConfirm] = useState<'accept' | 'decline' | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; onRoblox?: boolean } | null>(null);

  if (trade.loading) return <Skeleton height={360} />;
  if (trade.error || !trade.data) return <p className="tab-note">Roblox didn't send this trade.</p>;
  const t: TradeDetails = trade.data;
  const open = t.isActive && (tab === 'Inbound' || tab === 'Outbound');
  const give = value(t.mine) + t.mine.robux;
  const get = value(t.theirs) + t.theirs.robux;

  const run = async (what: 'accept' | 'decline') => {
    setConfirm(null);
    setBusy(true);
    const res = what === 'accept' ? await acceptTrade(id) : await declineTrade(id);
    setBusy(false);
    if (res.ok) onDone();
    else setNote({ text: res.reason, onRoblox: res.onRoblox });
  };

  return (
    <div className="trade-view">
      <div className="trade-head">
        <a className="trade-with" href={to(`/users/${t.theirs.user.id}/profile`)}>
          Trade with <strong>{t.theirs.user.displayName}</strong>
        </a>
        <span className="muted small">
          {t.status}
          {t.created ? ` · sent ${formatDate(t.created)}` : ''}
          {open && t.expiration ? ` · expires ${formatDate(t.expiration)}` : ''}
        </span>
      </div>
      <div className="trade-sides">
        <OfferSide title="You give" offer={t.mine} />
        <span className="trade-arrow" aria-hidden="true">
          <Icon name="trade" size={20} />
        </span>
        <OfferSide title="You get" offer={t.theirs} />
      </div>
      <p className="muted small">
        By recent average price you'd {get >= give ? 'gain' : 'lose'} about{' '}
        <strong>{formatNumber(Math.abs(get - give))}</strong> Robux of value. RAP is a guide, not a promise.
      </p>
      {open && (
        <div className="trade-actions">
          {tab === 'Inbound' && (
            <button className="button button-accent" disabled={busy} onClick={() => setConfirm('accept')}>
              Accept
            </button>
          )}
          <button className="button button-quiet" disabled={busy} onClick={() => setConfirm('decline')}>
            {tab === 'Inbound' ? 'Decline' : 'Cancel offer'}
          </button>
        </div>
      )}
      {note && (
        <p className="setting-error" role="alert">
          {note.text}{' '}
          {note.onRoblox && (
            <a href={robloxUrl('/trades')} className="side-link">
              Roblox wants to check it's you: finish on Roblox
            </a>
          )}
        </p>
      )}
      {confirm && (
        <ConfirmDialog
          title={
            confirm === 'accept' ? `Accept trade with ${t.theirs.user.displayName}?` : 'Decline this trade?'
          }
          body={
            confirm === 'accept'
              ? `You give ${t.mine.items.length} item${t.mine.items.length === 1 ? '' : 's'}${t.mine.robux ? ` and ${formatNumber(t.mine.robux)} Robux` : ''}, and get ${t.theirs.items.length}${t.theirs.robux ? ` plus ${formatNumber(t.theirs.robux)} Robux` : ''}. Trades can't be undone.`
              : 'The offer goes away for both of you.'
          }
          confirmLabel={
            confirm === 'accept' ? 'Accept trade' : tab === 'Inbound' ? 'Decline' : 'Cancel offer'
          }
          danger={confirm === 'decline'}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void run(confirm)}
        />
      )}
    </div>
  );
}
