/**
 * The Staff button on a profile, for Flora's owner, admins and moderators:
 * change someone's rank, ban them from posting, or remove all their posts.
 * It only shows for people you outrank. The server checks every action
 * again, so hiding or showing this is just convenience, not the protection.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  banFromPosting,
  deleteAllPosts,
  getStaffInfo,
  givableRanks,
  liftPostingBan,
  outranks,
  rankInfo,
  RANKS,
  setRank,
  type Rank,
  type StaffInfo,
} from '@/utils/flora';
import { useFlora } from '../flora';
import { formatNumber } from '../format';
import { Icon } from './Icon';

const BANS: { days: 1 | 3 | 7 | 30 | null; label: string }[] = [
  { days: 1, label: '1 day' },
  { days: 3, label: '3 days' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: null, label: 'Until lifted' },
];

const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function describe(entry: StaffInfo['log'][number]): string {
  const d = (entry.detail ?? {}) as Record<string, unknown>;
  switch (entry.action) {
    case 'rank':
      return `Rank changed from ${rankInfo(d.from as Rank).label} to ${rankInfo(d.to as Rank).label}`;
    case 'ban':
      return d.days
        ? `Banned from posting for ${d.days} day${d.days === 1 ? '' : 's'}`
        : 'Banned from posting until lifted';
    case 'unban':
      return 'Posting ban lifted';
    case 'delete_post':
      return 'A post was removed';
    case 'delete_all_posts':
      return `All posts removed (${formatNumber(Number(d.count ?? 0))})`;
    default:
      return entry.action;
  }
}

export function StaffTools({ userId, name, rank }: { userId: number; name: string; rank: Rank | undefined }) {
  const { session, patch } = useFlora();
  const [open, setOpen] = useState(false);
  const myRank = session?.user.rank;
  if (!session || session.user.id === userId || !outranks(myRank, rank)) return null;

  return (
    <>
      <button className="button button-quiet" onClick={() => setOpen(true)} title="Flora staff tools">
        <Icon name="settings" size={16} />
        Staff
      </button>
      {open && (
        <StaffDialog
          userId={userId}
          name={name}
          myRank={myRank}
          onRank={(r) => patch(userId, { rank: r })}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function StaffDialog({
  userId,
  name,
  myRank,
  onRank,
  onClose,
}: {
  userId: number;
  name: string;
  myRank: Rank | undefined;
  onRank: (rank: Rank) => void;
  onClose: () => void;
}) {
  const [info, setInfo] = useState<StaffInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wipe, setWipe] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      setInfo(await getStaffInfo(userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load their staff details.");
    }
  }, [userId]);

  useEffect(() => {
    void load();
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [load, onClose]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
      setWipe(false);
    }
  };

  const givable = givableRanks(myRank);

  return (
    <div className="dialog-scrim" onMouseDown={onClose}>
      <div
        className="dialog dialog-wide staff"
        role="dialog"
        aria-modal="true"
        aria-labelledby="staff-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="staff-head">
          <h2 id="staff-title">Staff tools: {name}</h2>
          <button ref={closeRef} className="signin-banner-close" onClick={onClose} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </div>

        {error && (
          <p className="setting-error" role="alert">
            {error}
          </p>
        )}
        {!info && !error && <p className="muted">Loading…</p>}

        {info && !info.canModerate && (
          <p className="muted">They're ranked at or above you, so you can't change anything here.</p>
        )}

        {info?.canModerate && (
          <>
            <section className="staff-group" aria-labelledby="staff-rank">
              <h3 id="staff-rank">Rank</h3>
              {info.canRank ? (
                <select
                  className="field"
                  value={info.rank}
                  disabled={busy}
                  aria-labelledby="staff-rank"
                  onChange={(e) => {
                    const next = e.target.value as Rank;
                    void run(async () => onRank(await setRank(userId, next)));
                  }}
                >
                  {RANKS.filter((r) => givable.includes(r.id) || r.id === info.rank).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="muted">
                  {rankInfo(info.rank).label}. Only the owner and admins can change ranks.
                </p>
              )}
            </section>

            <section className="staff-group" aria-labelledby="staff-ban">
              <h3 id="staff-ban">Posting</h3>
              <p className="muted">
                {info.bannedUntil === null
                  ? 'They can post, reply and repost.'
                  : info.permanent
                    ? 'Banned from posting until lifted.'
                    : `Banned from posting until ${when(info.bannedUntil)}.`}
              </p>
              <div className="staff-buttons">
                {BANS.map((b) => (
                  <button
                    key={b.label}
                    className="button button-quiet button-small"
                    disabled={busy}
                    onClick={() => void run(() => banFromPosting(userId, b.days))}
                  >
                    Ban {b.label.toLowerCase()}
                  </button>
                ))}
                {info.bannedUntil !== null && (
                  <button
                    className="button button-accent button-small"
                    disabled={busy}
                    onClick={() => void run(() => liftPostingBan(userId))}
                  >
                    Lift ban
                  </button>
                )}
              </div>
            </section>

            <section className="staff-group" aria-labelledby="staff-posts">
              <h3 id="staff-posts">Posts</h3>
              <p className="muted">
                {info.posts === 1 ? '1 post or reply' : `${formatNumber(info.posts)} posts and replies`}.
              </p>
              {wipe ? (
                <div className="staff-buttons">
                  <span>Remove every post, reply and repost they've made? This can't be undone.</span>
                  <button
                    className="button button-danger button-small"
                    disabled={busy}
                    onClick={() => void run(() => deleteAllPosts(userId))}
                  >
                    Remove all
                  </button>
                  <button className="button button-quiet button-small" onClick={() => setWipe(false)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="staff-buttons">
                  <button
                    className="button button-quiet button-small"
                    disabled={busy || !info.posts}
                    onClick={() => setWipe(true)}
                  >
                    Remove all posts
                  </button>
                </div>
              )}
            </section>
          </>
        )}

        {info && info.log.length > 0 && (
          <section className="staff-group" aria-labelledby="staff-log">
            <h3 id="staff-log">History</h3>
            <ul className="staff-log">
              {info.log.map((l, i) => (
                <li key={i}>
                  <span>{describe(l)}</span>
                  <span className="muted">
                    {l.actorName ?? 'Staff'} · {when(l.at)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
