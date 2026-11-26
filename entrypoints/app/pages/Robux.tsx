import { useState } from 'react';
import {
  getTotals,
  getTransactions,
  TRANSACTION_TYPES,
  type TimeFrame,
  type TransactionType,
} from '@/utils/robux';
import { getRobux, robloxUrl, type UserSummary } from '@/utils/roblox';
import { Icon } from '../components/Icon';
import { LoadMore, usePaged } from '../components/Paging';
import { ErrorState, Skeleton } from '../components/States';
import { formatDate, formatNumber } from '../format';
import { useAsync, useTitle } from '../hooks';
import { communityPath, to } from '../router';

const FRAMES: { id: TimeFrame; label: string }[] = [
  { id: 'Day', label: 'Past day' },
  { id: 'Week', label: 'Past week' },
  { id: 'Month', label: 'Past month' },
  { id: 'Year', label: 'Past year' },
];

/** Your balance, a summary, and every transaction (Roblox's /transactions). */
export function Robux({ me }: { me: UserSummary | null | undefined }) {
  useTitle('Robux');
  const [frame, setFrame] = useState<TimeFrame>('Month');
  const [type, setType] = useState<TransactionType>('Purchase');
  const balance = useAsync(async () => (me ? getRobux(me.id) : null), [me?.id]);
  const totals = useAsync(async () => (me ? getTotals(me.id, frame) : null), [me?.id, frame]);
  const list = usePaged(
    (cursor) => (me ? getTransactions(me.id, type, cursor) : Promise.resolve({ items: [], next: null })),
    [me?.id, type],
  );

  if (me === undefined) return <Skeleton height={400} />;
  if (!me) return <ErrorState path="/transactions" what="your Robux" />;

  return (
    <div className="robux-page">
      <header className="robux-head">
        <div>
          <span className="muted small">Your balance</span>
          <p className="robux-balance">
            <Icon name="robux" size={28} />
            {balance.data != null ? formatNumber(balance.data) : '…'}
          </p>
        </div>
        {/* Buying Robux is a real-money payment, which only Roblox can take. */}
        <a
          className="button button-accent"
          href={robloxUrl('/upgrades/robux')}
          target="_blank"
          rel="noreferrer"
        >
          Buy Robux on Roblox
          <Icon name="external" size={15} />
        </a>
      </header>

      <section className="robux-summary">
        <div className="robux-summary-head">
          <h2>Summary</h2>
          <select
            className="field"
            aria-label="Time frame"
            value={frame}
            onChange={(e) => setFrame(e.target.value as TimeFrame)}
          >
            {FRAMES.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        {totals.loading ? (
          <Skeleton height={120} />
        ) : totals.data ? (
          <>
            <dl className="robux-totals">
              <div>
                <dt>In</dt>
                <dd className="is-in">+{formatNumber(totals.data.incoming)}</dd>
              </div>
              <div>
                <dt>Out</dt>
                <dd>{formatNumber(Math.abs(totals.data.outgoing))}</dd>
              </div>
              <div>
                <dt>Pending</dt>
                <dd>{formatNumber(totals.data.pending)}</dd>
              </div>
            </dl>
            {totals.data.lines.length > 0 && (
              <table className="robux-lines">
                <tbody>
                  {totals.data.lines.map((l) => (
                    <tr key={l.label}>
                      <th scope="row">{l.label}</th>
                      <td>{formatNumber(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        ) : (
          <p className="tab-note">Roblox didn't send a summary.</p>
        )}
      </section>

      <section className="robux-history">
        <div className="robux-summary-head">
          <h2>Transactions</h2>
          <div className="chips" role="group" aria-label="Kind">
            {TRANSACTION_TYPES.map((t) => (
              <button key={t.id} className="chip" aria-pressed={type === t.id} onClick={() => setType(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
        {list.loading ? (
          <Skeleton height={240} />
        ) : list.error ? (
          <p className="tab-note">Roblox didn't send these.</p>
        ) : !list.data!.length ? (
          <p className="tab-note">Nothing here yet.</p>
        ) : (
          <table className="robux-table">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">With</th>
                <th scope="col">For</th>
                <th scope="col" className="num">
                  Robux
                </th>
              </tr>
            </thead>
            <tbody>
              {list.data!.map((t) => (
                <tr key={t.id}>
                  <td>{formatDate(t.created)}</td>
                  <td>
                    {t.agent ? (
                      <a
                        href={to(
                          t.agent.type === 'Group'
                            ? communityPath(t.agent.id)
                            : `/users/${t.agent.id}/profile`,
                        )}
                      >
                        {t.agent.name}
                      </a>
                    ) : (
                      'Roblox'
                    )}
                  </td>
                  <td>
                    {t.details ? (
                      t.details.type === 'Asset' || t.details.type === 'Bundle' ? (
                        <a
                          href={to(`/${t.details.type === 'Bundle' ? 'bundles' : 'catalog'}/${t.details.id}`)}
                        >
                          {t.details.name}
                        </a>
                      ) : t.details.type === 'GamePass' ? (
                        <a href={to(`/game-pass/${t.details.id}`)}>{t.details.name}</a>
                      ) : (
                        t.details.name
                      )
                    ) : (
                      <span className="muted">—</span>
                    )}
                    {t.pending && <span className="pill">Pending</span>}
                  </td>
                  <td className={`num${t.amount > 0 ? ' is-in' : ''}`}>
                    {t.amount > 0 ? '+' : ''}
                    {formatNumber(t.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <LoadMore list={list} />
      </section>
    </div>
  );
}
