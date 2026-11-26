/** Small pages Roblox gives their own URL: a badge, a game pass and an event. */
import { useState } from 'react';
import {
  buyPass,
  getBadge,
  getBadgeAwardedDates,
  getEvent,
  getOwnedPassIds,
  getPass,
  getRobux,
  playUrl,
  setEventRsvp,
  type UserSummary,
} from '@/utils/roblox';
import { ConfirmDialog } from '../components/Bulk';
import { Icon } from '../components/Icon';
import { ErrorState, Skeleton } from '../components/States';
import { formatDate, formatNumber } from '../format';
import { useAsync, useTitle } from '../hooks';
import { communityPath, profilePath, to } from '../router';

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="detail-facts">
      {rows
        .filter(([, v]) => v !== null && v !== undefined && v !== '')
        .map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
    </dl>
  );
}

/* ---------- Badge ---------- */

export function BadgePage({ id, me }: { id: number; me: UserSummary | null | undefined }) {
  const badge = useAsync(() => getBadge(id), [id]);
  const earned = useAsync(
    async () => (me ? ((await getBadgeAwardedDates(me.id, [id])).get(id) ?? null) : null),
    [id, me?.id],
  );
  useTitle(badge.data?.name ?? 'Badge');
  if (badge.loading) return <Skeleton height={320} />;
  if (!badge.data) return <ErrorState path={`/badges/${id}`} what="this badge" />;
  const b = badge.data;

  return (
    <div className="detail-page">
      <div className="detail-top">
        <span className="detail-icon is-round">{b.icon && <img src={b.icon} alt="" />}</span>
        <div className="detail-text">
          <span className="muted small">Badge</span>
          <h1>{b.name}</h1>
          {b.game && (
            <a className="detail-sub" href={to(`/games/${b.game.placeId}`)}>
              From {b.game.name}
            </a>
          )}
          <p className={`detail-status${earned.data ? ' is-good' : ''}`}>
            {earned.data
              ? `You earned this on ${formatDate(earned.data)}`
              : me
                ? "You haven't earned this yet"
                : null}
          </p>
          {b.description && <p className="detail-desc">{b.description}</p>}
          {b.game && (
            <div className="detail-actions">
              <a className="button button-accent" href={playUrl(b.game.placeId)}>
                Play to earn it
              </a>
            </div>
          )}
        </div>
      </div>
      <Facts
        rows={[
          ['Rarity', `${b.winRate < 0.1 ? b.winRate.toFixed(2) : b.winRate.toFixed(1)}% of players`],
          ['Won yesterday', formatNumber(b.pastDayAwardedCount)],
          ['Won ever', formatNumber(b.awardedCount)],
          ['Created', formatDate(b.created)],
          ['Status', b.enabled ? 'Can be earned' : 'No longer awarded'],
        ]}
      />
    </div>
  );
}

/* ---------- Game pass ---------- */

export function PassPage({ id, me }: { id: number; me: UserSummary | null | undefined }) {
  const pass = useAsync(() => getPass(id), [id]);
  const [ownedNow, setOwnedNow] = useState(false);
  const owned = useAsync(
    async () => (me ? (await getOwnedPassIds(me.id, [id])).has(id) : false),
    [id, me?.id],
  );
  const balance = useAsync(async () => (me ? getRobux(me.id) : null), [me?.id, ownedNow]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useTitle(pass.data?.name ?? 'Pass');

  if (pass.loading) return <Skeleton height={320} />;
  if (!pass.data) return <ErrorState path={`/game-pass/${id}`} what="this pass" />;
  const p = pass.data;
  const mine = ownedNow || !!owned.data;
  const short = balance.data != null && p.price !== null && balance.data < p.price;

  return (
    <div className="detail-page">
      <div className="detail-top">
        <span className="detail-icon is-round">{p.icon && <img src={p.icon} alt="" />}</span>
        <div className="detail-text">
          <span className="muted small">Game pass</span>
          <h1>{p.name}</h1>
          <a
            className="detail-sub"
            href={to(p.creator.type === 'Group' ? communityPath(p.creator.id) : profilePath(p.creator.id))}
          >
            By {p.creator.name}
          </a>
          <p className="detail-price">
            {mine ? (
              <span className="is-good">You own this</span>
            ) : p.price === null ? (
              'Not for sale'
            ) : (
              <>
                <Icon name="robux" size={18} />
                {formatNumber(p.price)}
              </>
            )}
          </p>
          {p.description && <p className="detail-desc">{p.description}</p>}
          {me && !mine && p.price !== null && (
            <div className="detail-actions">
              <button
                className="button button-accent"
                disabled={busy || short}
                onClick={() => setConfirm(true)}
              >
                {busy ? 'Buying…' : short ? 'Not enough Robux' : `Buy for ${formatNumber(p.price)} Robux`}
              </button>
            </div>
          )}
          {note && (
            <p className="setting-error" role="alert">
              {note}
            </p>
          )}
        </div>
      </div>
      <Facts
        rows={[
          ['Created', formatDate(p.created)],
          ['Updated', p.updated !== p.created ? formatDate(p.updated) : null],
        ]}
      />
      {confirm && (
        <ConfirmDialog
          title={`Buy ${p.name}?`}
          body={`${formatNumber(p.price ?? 0)} Robux will be taken from your balance${balance.data != null ? ` (you have ${formatNumber(balance.data)})` : ''}. Roblox checks the price first, so nothing is charged if it changed.`}
          confirmLabel={`Buy for ${formatNumber(p.price ?? 0)} Robux`}
          onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            setConfirm(false);
            setBusy(true);
            setNote(null);
            const res = await buyPass(p);
            setBusy(false);
            if (res.ok) setOwnedNow(true);
            else setNote(res.reason);
          }}
        />
      )}
    </div>
  );
}

/* ---------- Event ---------- */

export function EventPage({ id, me }: { id: string; me: UserSummary | null | undefined }) {
  const event = useAsync(() => getEvent(id, !!me), [id, !!me]);
  const [going, setGoing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useTitle(event.data?.title ?? 'Event');

  if (event.loading || me === undefined) return <Skeleton height={420} />;
  if (!event.data) return <ErrorState path={`/events/${id}`} what="this event" />;
  const e = event.data;
  const now = Date.now();
  const live = Date.parse(e.start) <= now && now < Date.parse(e.end);
  const over = Date.parse(e.end) <= now;
  const isGoing = going ?? e.going ?? false;

  const rsvp = async () => {
    setBusy(true);
    setNote(null);
    try {
      await setEventRsvp(e.id, !isGoing);
      setGoing(!isGoing);
    } catch {
      setNote("Roblox didn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="detail-page event-page">
      {e.images[0] && (
        <div className="event-hero">
          <img src={e.images[0]} alt="" />
        </div>
      )}
      <div className="detail-text">
        <span className={`event-card-when${live ? ' is-live' : ''}`}>
          {live
            ? `Live now · ends ${formatDate(e.end)}`
            : over
              ? `Ended ${formatDate(e.end)}`
              : `${formatDate(e.start)} – ${formatDate(e.end)}`}
        </span>
        <h1>{e.title}</h1>
        {e.subtitle && <p className="detail-sub">{e.subtitle}</p>}
        {e.host && (
          <a
            className="detail-sub"
            href={to(e.host.type === 'group' ? communityPath(e.host.id) : profilePath(e.host.id))}
          >
            Hosted by {e.host.name}
          </a>
        )}
        <div className="detail-actions">
          {e.placeId && (live || !over) && (
            <a className={`button ${live ? 'button-accent' : 'button-quiet'}`} href={playUrl(e.placeId)}>
              {live ? 'Play now' : 'Open the game'}
            </a>
          )}
          {me && !over && !live && (
            <button
              className={`button ${isGoing ? 'button-quiet' : 'button-accent'}`}
              aria-pressed={isGoing}
              disabled={busy}
              onClick={() => void rsvp()}
            >
              {isGoing ? "You're going · cancel" : 'Notify me'}
            </button>
          )}
        </div>
        {note && (
          <p className="setting-error" role="alert">
            {note}
          </p>
        )}
        {e.description && <p className="detail-desc">{e.description}</p>}
      </div>
      {e.images.length > 1 && (
        <div className="event-gallery">
          {e.images.slice(1).map((src) => (
            <img key={src} src={src} alt="" loading="lazy" />
          ))}
        </div>
      )}
    </div>
  );
}
