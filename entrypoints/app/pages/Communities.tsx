import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  acceptJoinRequest,
  cancelJoinRequest,
  createForumComment,
  createForumPost,
  declineJoinRequest,
  getJoinRequests,
  removeMember,
  setCommunityDescription,
  setMemberRole,
  setShout,
  ForumsLocked,
  getAffiliates,
  getCommunity,
  getCommunityEvents,
  getCommunityGames,
  getCommunityStore,
  getForumCategories,
  getForumComments,
  getForumPost,
  getForumPosts,
  getLatestAnnouncement,
  getMembers,
  getMembership,
  getMyCommunities,
  getRoles,
  getSocialLinks,
  joinCommunity,
  leaveCommunity,
  removePrimaryCommunity,
  setPrimaryCommunity,
  type Community,
  type CommunityEvent,
  type CommunityTabName,
  type Membership,
  type RelatedCommunity,
} from '@/utils/groups';
import { playUrl, RobloxError, robloxUrl, type UserSummary } from '@/utils/roblox';
import { CartCorner, useCart } from '../cart';
import { Avatar } from '../components/Avatar';
import { ConfirmDialog } from '../components/Bulk';
import { GameCard, GameGrid } from '../components/GameCard';
import { Icon } from '../components/Icon';
import { ItemCard } from '../components/ItemCard';
import { LoadMore, usePaged } from '../components/Paging';
import { ErrorState, Skeleton } from '../components/States';
import { formatAgo, formatCompact, formatDate, formatNumber } from '../format';
import { useAsync, useTitle } from '../hooks';
import { communityPath, searchPath, to, type CommunityView } from '../router';

const TAB_ID: Record<CommunityTabName, CommunityView['tab']> = {
  About: 'about',
  Forums: 'forums',
  Events: 'events',
  Store: 'store',
  Affiliates: 'affiliates',
};

/**
 * Roblox's communities page: your communities down the left, the one you
 * picked on the right. With no pick it opens your primary community.
 */
export function Communities({
  me,
  groupId,
  view,
}: {
  me: UserSummary | null | undefined;
  groupId: number | null;
  view: CommunityView;
}) {
  const mine = useAsync(async () => (me ? getMyCommunities(me.id) : null), [me?.id]);
  const [filter, setFilter] = useState('');
  const picked = groupId ?? mine.data?.[0]?.id ?? null;
  useTitle(groupId ? undefined : 'Communities');

  if (me === undefined) return <Skeleton height={40} width={240} />;
  if (!me && !groupId) return <ErrorState path="/communities" what="your communities" />;

  const shown = (mine.data ?? []).filter((c) => c.name.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <div className={`communities${me ? '' : ' is-solo'}`}>
      {me && (
        <aside className="communities-side" aria-label="Your communities">
          <div className="communities-side-head">
            <h1>Communities</h1>
            <a className="button button-quiet button-xs" href={robloxUrl('/communities/create')}>
              Create
            </a>
          </div>
          <input
            className="field"
            type="search"
            placeholder="Search my communities"
            aria-label="Search my communities"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <nav className="communities-list">
            {mine.loading && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={52} />)}
            {mine.data?.length === 0 && <p className="muted small">You're not in any communities yet.</p>}
            {mine.data && mine.data.length > 0 && shown.length === 0 && (
              <p className="muted small">None of yours match.</p>
            )}
            {shown.map((c) => (
              <a
                key={c.id}
                className="communities-item"
                href={to(communityPath(c.id, undefined, c.name))}
                aria-current={c.id === picked ? 'page' : undefined}
              >
                <span className="communities-item-icon">{c.icon && <img src={c.icon} alt="" />}</span>
                <span className="communities-item-text">
                  <span className="communities-item-name">
                    {c.name}
                    {c.verified && (
                      <span className="verified" title="Verified">
                        <Icon name="verified" size={13} />
                      </span>
                    )}
                  </span>
                  <span className="muted small">
                    {c.isPrimary ? 'Primary · ' : ''}
                    {formatCompact(c.memberCount)} members
                  </span>
                </span>
              </a>
            ))}
          </nav>
          <FindCommunities />
        </aside>
      )}
      <div className="communities-main">
        {picked ? (
          <CommunityPage
            key={picked}
            groupId={picked}
            me={me ?? null}
            view={groupId ? view : { tab: 'about' }}
          />
        ) : mine.loading ? (
          <Skeleton height={300} />
        ) : (
          <div className="notice">
            <h2>Find your people</h2>
            <p>Communities are where players and studios share news, events, forums and items.</p>
            <FindCommunities />
          </div>
        )}
      </div>
    </div>
  );
}

function FindCommunities() {
  const [q, setQ] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim().length >= 2) location.hash = to(searchPath(q.trim(), 'groups'));
  };
  return (
    <form className="communities-find" role="search" onSubmit={submit}>
      <input
        className="field"
        type="search"
        placeholder="Find new communities"
        aria-label="Find new communities"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
    </form>
  );
}

/* ---------- One community ---------- */

function CommunityPage({
  groupId,
  me,
  view,
}: {
  groupId: number;
  me: UserSummary | null;
  view: CommunityView;
}) {
  const state = useAsync(() => getCommunity(groupId), [groupId]);
  const [membership, setMembership] = useState<Membership | null>(null);
  const [membersOpen, setMembersOpen] = useState(false);
  useTitle(state.data?.name);

  useEffect(() => {
    if (!me) return;
    let alive = true;
    getMembership(groupId).then(
      (m) => alive && setMembership(m),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [groupId, me?.id]);

  if (state.error) return <ErrorState path={`/communities/${groupId}`} what="this community" />;
  const c = state.data;

  return (
    <article className="community">
      <div className={`community-cover${c?.cover ? '' : ' is-empty'}`}>
        {c?.cover && <img src={c.cover} alt="" />}
      </div>

      <header className="community-head">
        <span className="community-icon">
          {c?.icon ? <img src={c.icon} alt="" /> : <Skeleton height="100%" round />}
        </span>
        <div className="community-titles">
          {c ? (
            <>
              <h1 className="community-name">
                {c.name}
                {c.verified && (
                  <span className="verified" title="Verified">
                    <Icon name="verified" size={20} />
                  </span>
                )}
              </h1>
              <p className="community-by">
                {c.owner ? (
                  <>
                    By{' '}
                    <a href={to(`/users/${c.owner.id}/profile`)}>
                      {c.owner.displayName}
                      {c.owner.verified && (
                        <span className="verified" title="Verified">
                          <Icon name="verified" size={13} />
                        </span>
                      )}
                    </a>
                  </>
                ) : (
                  'No owner'
                )}
                <button className="community-members-pill" onClick={() => setMembersOpen(true)}>
                  <Icon name="friends" size={14} />
                  {formatCompact(c.memberCount)} members
                </button>
                {membership?.roleName && <span className="pill">{membership.roleName}</span>}
              </p>
            </>
          ) : (
            <>
              <Skeleton height={30} width={260} />
              <Skeleton height={16} width={180} />
            </>
          )}
        </div>
        {c && <CommunityActions community={c} me={me} membership={membership} onChange={setMembership} />}
      </header>

      {c && <Description community={c} signedIn={!!me} />}

      {c && (
        <nav className="tabs community-tabs" aria-label="Community sections">
          {c.tabs.map((t) => {
            const id = TAB_ID[t];
            return (
              <a
                key={t}
                className="tab"
                href={to(communityPath(groupId, { tab: id }, c.name))}
                aria-current={view.tab === id ? 'page' : undefined}
              >
                {t}
              </a>
            );
          })}
          {membership && canManage(membership) && (
            <a
              className="tab"
              href={to(communityPath(groupId, { tab: 'manage' }, c.name))}
              aria-current={view.tab === 'manage' ? 'page' : undefined}
            >
              Manage
            </a>
          )}
        </nav>
      )}

      {c && (
        <div className="community-panel">
          {view.tab === 'about' && <AboutPanel community={c} />}
          {view.tab === 'forums' && <ForumsPanel community={c} me={me} view={view} />}
          {view.tab === 'events' && <EventsPanel groupId={groupId} />}
          {view.tab === 'store' && <StorePanel groupId={groupId} />}
          {view.tab === 'manage' && membership && canManage(membership) && (
            <ManagePanel community={c} membership={membership} />
          )}
          {view.tab === 'affiliates' && (
            <AffiliatesPanel groupId={groupId} enemies={membership?.areEnemiesAllowed ?? true} />
          )}
        </div>
      )}

      {membersOpen && c && <MembersDialog community={c} onClose={() => setMembersOpen(false)} />}
    </article>
  );
}

/** One line of the description, with "more" for the rest, links and old names. */
function Description({ community: c, signedIn }: { community: Community; signedIn: boolean }) {
  const [open, setOpen] = useState(false);
  const links = useAsync(
    async () => (open && signedIn ? getSocialLinks(c.id).catch(() => []) : []),
    [open, signedIn, c.id],
  );
  const text = c.description.trim();
  const hasMore = text.includes('\n') || text.length > 120 || c.previousNames.length > 0 || signedIn;

  return (
    <section className={`community-about${open ? ' is-open' : ''}`}>
      <p className="community-desc">{text || <span className="muted">No description yet.</span>}</p>
      {open && (
        <>
          {links.data && links.data.length > 0 && (
            <ul className="community-links">
              {links.data.map((l) => (
                <li key={l.id}>
                  <a className="chip" href={l.url} target="_blank" rel="noreferrer">
                    <Icon name="external" size={13} />
                    {l.title || l.type}
                  </a>
                </li>
              ))}
            </ul>
          )}
          {c.previousNames.length > 0 && (
            <p className="muted small">Previously {c.previousNames.slice(0, 5).join(', ')}</p>
          )}
        </>
      )}
      {hasMore && (
        <button className="community-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </section>
  );
}

/* ---------- Join, leave and the ⋯ menu ---------- */

function CommunityActions({
  community: c,
  me,
  membership: m,
  onChange,
}: {
  community: Community;
  me: UserSummary | null;
  membership: Membership | null;
  onChange: (m: Membership) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [onRoblox, setOnRoblox] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const page = robloxUrl(`/communities/${c.id}`);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

  const act = async (fn: () => Promise<unknown>, next: Partial<Membership>, challenge = false) => {
    if (!m) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      onChange({ ...m, ...next });
    } catch {
      if (challenge) setOnRoblox(true);
      else setError("Roblox didn't do that. Try again on Roblox.");
    } finally {
      setBusy(false);
      setMenu(false);
    }
  };

  const join = () =>
    act(
      () => joinCommunity(c.id),
      c.publicEntry ? { rank: 1, roleName: 'Member' } : { isPending: true },
      true,
    );

  let main: React.ReactNode = null;
  if (!me) {
    main = (
      <a className="button button-quiet" href={page}>
        View on Roblox
      </a>
    );
  } else if (onRoblox) {
    main = (
      <a className="button button-quiet" href={page} title="Roblox wants to check it's you">
        Finish joining on Roblox
      </a>
    );
  } else if (!m) {
    main = <Skeleton height={38} width={130} />;
  } else if (m.isPending) {
    main = (
      <button
        className="button button-quiet"
        disabled={busy}
        title="Cancel your request"
        onClick={() => act(() => cancelJoinRequest(c.id, me.id), { isPending: false })}
      >
        Request pending
      </button>
    );
  } else if (m.rank === 0) {
    main = (
      <button className="button button-accent" disabled={busy} onClick={join}>
        {busy ? 'Joining…' : c.publicEntry ? 'Join community' : 'Request to join'}
      </button>
    );
  }

  const isMember = !!m && m.rank > 0;
  const isOwner = !!me && c.owner?.id === me.id;

  return (
    <div className="profile-actions community-actions">
      {main}
      <div className="menu-wrap" ref={menuRef}>
        <button
          className="button button-quiet button-icon"
          aria-label="More"
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          ⋯
        </button>
        {menu && (
          <div className="menu" role="menu">
            <button
              role="menuitem"
              className="menu-item"
              onClick={() => {
                void navigator.clipboard.writeText(`https://www.roblox.com/communities/${c.id}`);
                setCopied(true);
                setMenu(false);
                setTimeout(() => setCopied(false), 1600);
              }}
            >
              Copy link
            </button>
            {isMember && m && (
              <button
                role="menuitem"
                className="menu-item"
                disabled={busy}
                onClick={() =>
                  m.isPrimary
                    ? act(removePrimaryCommunity, { isPrimary: false })
                    : act(() => setPrimaryCommunity(c.id), { isPrimary: true })
                }
              >
                {m.isPrimary ? 'Remove as primary' : 'Make primary'}
              </button>
            )}
            {m && canManage(m) && (
              <a
                role="menuitem"
                className="menu-item"
                href={to(communityPath(c.id, { tab: 'manage' }, c.name))}
                onClick={() => setMenu(false)}
              >
                Manage community
              </a>
            )}
            <a
              role="menuitem"
              className="menu-item"
              href={robloxUrl(`/abusereport/group?id=${c.id}`)}
              target="_blank"
              rel="noreferrer"
            >
              Report on Roblox
            </a>
            <a role="menuitem" className="menu-item" href={page}>
              Open on Roblox
            </a>
            {isMember && !isOwner && (
              <button
                role="menuitem"
                className="menu-item menu-item-danger"
                onClick={() => {
                  setMenu(false);
                  setConfirmLeave(true);
                }}
              >
                Leave community
              </button>
            )}
          </div>
        )}
      </div>
      {copied && (
        <span className="muted small" role="status">
          Link copied
        </span>
      )}
      {error && (
        <span className="setting-error small" role="alert">
          {error}
        </span>
      )}
      {confirmLeave && me && (
        <ConfirmDialog
          title={`Leave ${c.name}?`}
          body={
            c.publicEntry
              ? 'You can join again any time.'
              : "This community approves new members, so you'd have to ask to join again."
          }
          confirmLabel="Leave"
          danger
          onCancel={() => setConfirmLeave(false)}
          onConfirm={() => {
            setConfirmLeave(false);
            void act(() => leaveCommunity(c.id, me.id), { rank: 0, roleName: null, isPrimary: false });
          }}
        />
      )}
    </div>
  );
}

/* ---------- About ---------- */

function AboutPanel({ community: c }: { community: Community }) {
  const announcement = useAsync(() => getLatestAnnouncement(c.id).catch(() => null), [c.id]);
  const events = useAsync(
    async () => (c.eventIds.length ? getCommunityEvents(c.id).catch(() => []) : []),
    [c.id],
  );
  const games = usePaged((cursor) => getCommunityGames(c.id, cursor), [c.id]);
  const news = announcement.data;
  const featured = events.data?.[0];

  return (
    <div className="community-sections">
      {(news || c.shout) && (
        <section className="community-card">
          <h2 className="community-card-title">Announcement</h2>
          {news ? (
            <>
              <p className="community-post-meta">
                <strong>{news.author ?? c.name}</strong>
                {news.authorRole && <span className="muted"> · {news.authorRole}</span>}
                <span className="muted"> · {formatAgo(news.createdAt)}</span>
              </p>
              <p className="community-post-body">{news.text}</p>
              {news.reactions.some((r) => r.count > 0) && (
                <p className="muted small">
                  {formatNumber(news.reactions.reduce((n, r) => n + r.count, 0))} reactions
                </p>
              )}
            </>
          ) : (
            c.shout && (
              <>
                <p className="community-post-meta">
                  <strong>{c.shout.poster ?? c.name}</strong>
                  <span className="muted"> · {formatAgo(c.shout.updated)}</span>
                </p>
                <p className="community-post-body">{c.shout.body}</p>
              </>
            )
          )}
        </section>
      )}

      {featured && (
        <section className="community-section">
          <div className="community-section-head">
            <h2>Events</h2>
            {(events.data?.length ?? 0) > 1 && (
              <a className="side-link" href={to(communityPath(c.id, { tab: 'events' }, c.name))}>
                See all {events.data!.length}
              </a>
            )}
          </div>
          <EventCard event={featured} wide />
        </section>
      )}

      <section className="community-section">
        <div className="community-section-head">
          <h2>Experiences</h2>
        </div>
        {games.loading ? (
          <GameGrid>
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} height={200} />
            ))}
          </GameGrid>
        ) : games.error ? (
          <p className="tab-note">Roblox didn't send these back.</p>
        ) : games.data!.length === 0 ? (
          <p className="tab-note">No public experiences yet.</p>
        ) : (
          <>
            <GameGrid>
              {games.data!.map((g) => (
                <GameCard
                  key={g.universeId}
                  placeId={g.placeId}
                  name={g.name}
                  icon={g.icon}
                  visits={g.visits}
                />
              ))}
            </GameGrid>
            <LoadMore list={games} />
          </>
        )}
      </section>
    </div>
  );
}

/* ---------- Events ---------- */

function eventWhen(e: CommunityEvent): { label: string; live: boolean } {
  const now = Date.now();
  const start = Date.parse(e.start);
  const end = Date.parse(e.end);
  if (start <= now && now < end) return { label: `Live now · ends ${formatDate(e.end)}`, live: true };
  const sameDay = formatDate(e.start) === formatDate(e.end);
  return {
    label: sameDay ? formatDate(e.start) : `${formatDate(e.start)} – ${formatDate(e.end)}`,
    live: false,
  };
}

function EventCard({ event: e, wide = false }: { event: CommunityEvent; wide?: boolean }) {
  const when = eventWhen(e);
  return (
    <div className={`event-card${wide ? ' is-wide' : ''}`}>
      <a className="event-card-image" href={to(`/events/${e.id}`)}>
        {e.image && <img src={e.image} alt="" loading="lazy" />}
      </a>
      <div className="event-card-text">
        <span className={`event-card-when${when.live ? ' is-live' : ''}`}>{when.label}</span>
        <h3 className="event-card-title">{e.title}</h3>
        {e.subtitle && <p className="muted small">{e.subtitle}</p>}
        {wide && e.description && <p className="event-card-desc">{e.description}</p>}
        <div className="event-card-actions">
          {when.live && e.placeId && (
            <a className="button button-accent button-xs" href={playUrl(e.placeId)}>
              Play
            </a>
          )}
          <a className="button button-quiet button-xs" href={to(`/events/${e.id}`)}>
            {when.live ? 'Details' : 'Details and reminders'}
          </a>
        </div>
      </div>
    </div>
  );
}

function EventsPanel({ groupId }: { groupId: number }) {
  const events = useAsync(() => getCommunityEvents(groupId), [groupId]);
  if (events.loading)
    return (
      <div className="event-list">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} height={140} />
        ))}
      </div>
    );
  if (events.error) return <p className="tab-note">Roblox didn't send events back.</p>;
  if (!events.data!.length) return <p className="tab-note">No events for now.</p>;
  return (
    <div className="event-list">
      {events.data!.map((e) => (
        <EventCard key={e.id} event={e} />
      ))}
    </div>
  );
}

/* ---------- Store ---------- */

function StorePanel({ groupId }: { groupId: number }) {
  const cart = useCart();
  const items = usePaged((cursor) => getCommunityStore(groupId, cursor), [groupId]);
  if (items.loading)
    return (
      <div className="item-grid">
        {Array.from({ length: 12 }, (_, i) => (
          <Skeleton key={i} height={230} />
        ))}
      </div>
    );
  if (items.error) return <p className="tab-note">Roblox didn't send the store back.</p>;
  if (!items.data!.length) return <p className="tab-note">This community doesn't sell anything yet.</p>;
  return (
    <>
      <div className="item-grid">
        {items.data!.map((i) => (
          <div key={i.key} className="item-card-wrap">
            <ItemCard
              item={i}
              href={to(`/${i.itemType === 'Bundle' ? 'bundles' : 'catalog'}/${i.id}`)}
              owned={cart.owns(i.key)}
            />
            <CartCorner item={i} />
          </div>
        ))}
      </div>
      <LoadMore list={items} />
    </>
  );
}

/* ---------- Affiliates ---------- */

function CommunityCard({ g }: { g: RelatedCommunity }) {
  return (
    <a className="group-card" href={to(communityPath(g.id, undefined, g.name))}>
      <span className="group-icon">{g.icon && <img src={g.icon} alt="" />}</span>
      <span className="group-text">
        <span className="group-name">
          {g.name}
          {g.verified && (
            <span className="verified" title="Verified">
              <Icon name="verified" size={14} />
            </span>
          )}
        </span>
        <span className="group-sub">{formatCompact(g.memberCount)} members</span>
      </span>
    </a>
  );
}

function AffiliateList({ groupId, kind }: { groupId: number; kind: 'allies' | 'enemies' }) {
  const [list, setList] = useState<RelatedCommunity[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [next, setNext] = useState<number | null>(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = (start: number) => {
    setLoading(true);
    getAffiliates(groupId, kind, start).then(
      (r) => {
        setList((prev) => (start ? [...prev, ...r.items] : r.items));
        setTotal(r.total);
        setNext(r.next);
        setLoading(false);
      },
      () => {
        setFailed(true);
        setLoading(false);
      },
    );
  };
  useEffect(() => load(0), [groupId, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const title = kind === 'allies' ? 'Allies' : 'Enemies';
  if (failed) return kind === 'allies' ? <p className="tab-note">Roblox didn't send these back.</p> : null;
  if (total === 0 && kind === 'enemies') return null;
  return (
    <section className="community-section">
      <div className="community-section-head">
        <h2>
          {title}
          {total ? <span className="muted"> · {formatNumber(total)}</span> : null}
        </h2>
      </div>
      {total === null ? (
        <div className="group-grid">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} height={90} />
          ))}
        </div>
      ) : total === 0 ? (
        <p className="tab-note">No allies yet.</p>
      ) : (
        <div className="group-grid">
          {list.map((g) => (
            <CommunityCard key={g.id} g={g} />
          ))}
        </div>
      )}
      {next !== null && total !== null && total > 0 && (
        <button className="button button-quiet load-more" disabled={loading} onClick={() => load(next)}>
          {loading ? 'Loading…' : 'Load more'}
        </button>
      )}
    </section>
  );
}

function AffiliatesPanel({ groupId, enemies }: { groupId: number; enemies: boolean }) {
  return (
    <div className="community-sections">
      <AffiliateList groupId={groupId} kind="allies" />
      {enemies && <AffiliateList groupId={groupId} kind="enemies" />}
    </div>
  );
}

/* ---------- Members ---------- */

function MembersDialog({ community: c, onClose }: { community: Community; onClose: () => void }) {
  const roles = useAsync(() => getRoles(c.id), [c.id]);
  const [roleId, setRoleId] = useState<number | null>(null);
  const members = usePaged((cursor) => getMembers(c.id, roleId, cursor), [c.id, roleId]);
  const ref = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    ref.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const listed = useMemo(
    () => (roles.data ?? []).filter((r) => !r.isBase && r.rank > 0).sort((a, b) => b.rank - a.rank),
    [roles.data],
  );

  return (
    <div className="dialog-scrim" onMouseDown={onClose}>
      <div
        className="dialog dialog-wide members-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="members-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="members-head">
          <h2 id="members-title">
            Members <span className="muted">· {formatNumber(c.memberCount)}</span>
          </h2>
          <button className="toast-close" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        <select
          ref={ref}
          className="field"
          aria-label="Role"
          value={roleId ?? ''}
          onChange={(e) => setRoleId(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">All members</option>
          {listed.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} · {formatCompact(r.memberCount)}
            </option>
          ))}
        </select>
        <div className="members-list">
          {members.loading && Array.from({ length: 8 }, (_, i) => <Skeleton key={i} height={52} />)}
          {!!members.error && <p className="tab-note">Roblox didn't send members back.</p>}
          {members.data?.length === 0 && <p className="tab-note">Nobody has this role.</p>}
          {members.data?.map((m) => (
            <a key={m.id} className="members-row" href={to(`/users/${m.id}/profile`)} onClick={onClose}>
              <Avatar src={m.headshot} name={m.displayName} size={40} />
              <span className="members-row-text">
                <span className="members-row-name">
                  {m.displayName}
                  {m.verified && (
                    <span className="verified" title="Verified">
                      <Icon name="verified" size={13} />
                    </span>
                  )}
                </span>
                <span className="muted small">
                  @{m.name}
                  {m.role ? ` · ${m.role}` : ''}
                </span>
              </span>
            </a>
          ))}
          <LoadMore list={members} />
        </div>
      </div>
    </div>
  );
}

/* ---------- Forums ---------- */

function ForumsLockedNote({ groupId }: { groupId: number }) {
  return (
    <div className="notice">
      <h2>Forums open on Roblox for now</h2>
      <p>
        Roblox only shows community forums to signed-in players who've confirmed their age. Once you have,
        they show here too.
      </p>
      <a className="button button-quiet" href={robloxUrl(`/communities/${groupId}#!/forums`)}>
        Open forums on Roblox
      </a>
    </div>
  );
}

function ForumsPanel({
  community: c,
  me,
  view,
}: {
  community: Community;
  me: UserSummary | null;
  view: Extract<CommunityView, { tab: 'forums' }>;
}) {
  const categories = useAsync(
    () => (me ? getForumCategories(c.id) : Promise.reject(new ForumsLocked())),
    [c.id, !!me],
  );
  if (categories.error instanceof ForumsLocked || !me) return <ForumsLockedNote groupId={c.id} />;
  if (categories.loading) return <Skeleton height={240} />;
  if (categories.error) return <p className="tab-note">Roblox didn't send the forums back.</p>;
  const list = categories.data!;
  if (!list.length) return <p className="tab-note">This community hasn't opened any forums yet.</p>;
  const current = list.find((x) => x.id === view.categoryId) ?? list[0];

  return (
    <div className="forums">
      <nav className="forums-cats" aria-label="Forum categories">
        {list.map((cat) => (
          <a
            key={cat.id}
            className="forums-cat"
            href={to(communityPath(c.id, { tab: 'forums', categoryId: cat.id }, c.name))}
            aria-current={cat.id === current.id ? 'page' : undefined}
          >
            <span className="forums-cat-name">{cat.name || 'Untitled'}</span>
            {cat.description && <span className="muted small">{cat.description}</span>}
          </a>
        ))}
      </nav>
      <div className="forums-main">
        {view.postId ? (
          <ForumThread community={c} categoryId={current.id} postId={view.postId} />
        ) : (
          <ForumPosts community={c} categoryId={current.id} />
        )}
      </div>
    </div>
  );
}

function ForumPosts({ community: c, categoryId }: { community: Community; categoryId: string }) {
  const [order, setOrder] = useState<'new' | 'old'>('new');
  const [writing, setWriting] = useState(false);
  const posts = usePaged((cursor) => getForumPosts(c.id, categoryId, cursor), [c.id, categoryId]);
  const sorted = useMemo(() => {
    const list = [...(posts.data ?? [])];
    if (order === 'old')
      list.sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.createdAt.localeCompare(b.createdAt));
    return list;
  }, [posts.data, order]);

  if (posts.error instanceof ForumsLocked) return <ForumsLockedNote groupId={c.id} />;
  return (
    <>
      <div className="forums-bar">
        <select
          className="field"
          aria-label="Sort posts"
          value={order}
          onChange={(e) => setOrder(e.target.value as 'new' | 'old')}
        >
          <option value="new">Newest to oldest</option>
          <option value="old">Oldest to newest</option>
        </select>
        <button className="button button-accent button-xs" onClick={() => setWriting(!writing)}>
          {writing ? 'Cancel' : 'New post'}
        </button>
      </div>
      {writing && (
        <PostComposer
          onPost={async (title, body) => {
            const id = await createForumPost(c.id, categoryId, title, body);
            setWriting(false);
            if (id)
              location.hash = to(communityPath(c.id, { tab: 'forums', categoryId, postId: id }, c.name));
            else posts.reload();
          }}
        />
      )}
      {posts.loading ? (
        Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height={72} />)
      ) : posts.error ? (
        <p className="tab-note">Roblox didn't send these posts back.</p>
      ) : !sorted.length ? (
        <p className="tab-note">No posts here yet.</p>
      ) : (
        <ul className="forums-posts">
          {sorted.map((p) => (
            <li key={p.id}>
              <a
                className="forums-post"
                href={to(communityPath(c.id, { tab: 'forums', categoryId, postId: p.id }, c.name))}
              >
                <span className="forums-post-title">
                  {p.pinned && <span className="pill">Pinned</span>}
                  {p.locked && <span className="pill">Locked</span>}
                  {p.title || 'Untitled post'}
                </span>
                {p.preview && <span className="forums-post-preview">{p.preview}</span>}
                <span className="muted small">
                  {[
                    p.author.name,
                    p.createdAt && formatAgo(p.createdAt),
                    `${formatNumber(p.comments)} comments`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <LoadMore list={posts} />
    </>
  );
}

function ForumThread({
  community: c,
  categoryId,
  postId,
}: {
  community: Community;
  categoryId: string;
  postId: string;
}) {
  const post = useAsync(() => getForumPost(c.id, categoryId, postId), [c.id, categoryId, postId]);
  const comments = usePaged(
    (cursor) => getForumComments(c.id, categoryId, postId, cursor),
    [c.id, categoryId, postId],
  );
  if (post.error instanceof ForumsLocked) return <ForumsLockedNote groupId={c.id} />;

  return (
    <div className="forums-thread">
      <a className="side-link" href={to(communityPath(c.id, { tab: 'forums', categoryId }, c.name))}>
        ← All posts
      </a>
      {post.loading ? (
        <Skeleton height={60} />
      ) : (
        <h2 className="forums-thread-title">{post.data?.title || 'Post'}</h2>
      )}
      {comments.loading ? (
        Array.from({ length: 4 }, (_, i) => <Skeleton key={i} height={80} />)
      ) : comments.error ? (
        <p className="tab-note">Roblox didn't send the comments back.</p>
      ) : (
        <ol className="forums-comments">
          {comments.data!.map((cm) => (
            <li key={cm.id} className="forums-comment">
              <p className="community-post-meta">
                {cm.author.id ? (
                  <a href={to(`/users/${cm.author.id}/profile`)}>
                    <strong>{cm.author.name || 'Someone'}</strong>
                  </a>
                ) : (
                  <strong>{cm.author.name || 'Someone'}</strong>
                )}
                {cm.createdAt && <span className="muted"> · {formatAgo(cm.createdAt)}</span>}
              </p>
              <p className="community-post-body">{cm.text}</p>
              {cm.replies > 0 && (
                <p className="muted small">
                  {formatNumber(cm.replies)} {cm.replies === 1 ? 'reply' : 'replies'}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
      <LoadMore list={comments} />
      {post.data?.locked ? (
        <p className="muted small">This post is locked, so nobody can reply.</p>
      ) : (
        <ReplyBox
          onReply={async (text) => {
            await createForumComment(c.id, categoryId, postId, text);
            comments.reload();
          }}
        />
      )}
    </div>
  );
}

/* ---------- Writing ---------- */

const writeError = (e: unknown) =>
  e instanceof RobloxError && e.detail
    ? e.detail
    : "Roblox didn't post that. It may have been filtered, or you're posting too fast.";

function PostComposer({ onPost }: { onPost: (title: string, body: string) => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="forums-compose"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onPost(title.trim(), body.trim());
        } catch (err) {
          setError(writeError(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <input
        className="field"
        aria-label="Title"
        placeholder="Title"
        maxLength={100}
        value={title}
        autoFocus
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className="field forums-textarea"
        aria-label="Post"
        placeholder="What do you want to say?"
        rows={5}
        maxLength={5000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      {error && (
        <p className="setting-error" role="alert">
          {error}
        </p>
      )}
      <div className="forums-compose-actions">
        <span className="muted small">Roblox filters posts before anyone sees them.</span>
        <button className="button button-accent" disabled={busy || !title.trim() || !body.trim()}>
          {busy ? 'Posting…' : 'Post'}
        </button>
      </div>
    </form>
  );
}

function ReplyBox({ onReply }: { onReply: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="forums-compose"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onReply(text.trim());
          setText('');
        } catch (err) {
          setError(writeError(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <textarea
        className="field forums-textarea"
        aria-label="Reply"
        placeholder="Write a reply"
        rows={3}
        maxLength={5000}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error && (
        <p className="setting-error" role="alert">
          {error}
        </p>
      )}
      <div className="forums-compose-actions">
        <span />
        <button className="button button-accent" disabled={busy || !text.trim()}>
          {busy ? 'Replying…' : 'Reply'}
        </button>
      </div>
    </form>
  );
}

/* ---------- Manage ---------- */

const canManage = (m: Membership) =>
  m.canConfigure || m.can.acceptRequests || m.can.changeRank || m.can.postShout;

/**
 * The parts of running a community people do most: join requests, ranks,
 * the description and the shout. Roles, permissions and payouts stay on
 * Roblox's configure page.
 */
function ManagePanel({ community: c, membership: m }: { community: Community; membership: Membership }) {
  return (
    <div className="community-sections">
      {m.can.acceptRequests && <JoinRequests groupId={c.id} />}
      {(m.canConfigure || m.can.postShout) && <AboutEditor community={c} membership={m} />}
      {m.can.changeRank && <RankEditor community={c} membership={m} />}
      {m.canConfigure && (
        <p className="muted small">
          Roles, permissions and payouts are set on{' '}
          <a className="side-link" href={robloxUrl(`/communities/configure?id=${c.id}`)}>
            Roblox's configure page
          </a>
          .
        </p>
      )}
    </div>
  );
}

function JoinRequests({ groupId }: { groupId: number }) {
  const list = usePaged((cursor) => getJoinRequests(groupId, cursor), [groupId]);
  const [done, setDone] = useState<Record<number, 'accepted' | 'declined' | 'failed'>>({});
  const decide = async (userId: number, accept: boolean) => {
    try {
      await (accept ? acceptJoinRequest(groupId, userId) : declineJoinRequest(groupId, userId));
      setDone((d) => ({ ...d, [userId]: accept ? 'accepted' : 'declined' }));
    } catch {
      setDone((d) => ({ ...d, [userId]: 'failed' }));
    }
  };
  return (
    <section className="community-section">
      <div className="community-section-head">
        <h2>Join requests</h2>
      </div>
      {list.loading ? (
        <Skeleton height={120} />
      ) : list.error ? (
        <p className="tab-note">Roblox didn't send join requests.</p>
      ) : !list.data!.length ? (
        <p className="tab-note">No one is waiting to join.</p>
      ) : (
        <div className="manage-list">
          {list.data!.map((r) => (
            <div key={r.userId} className="members-row">
              <Avatar src={r.headshot} name={r.displayName} size={40} />
              <a className="members-row-text" href={to(`/users/${r.userId}/profile`)}>
                <span className="members-row-name">{r.displayName}</span>
                <span className="muted small">
                  @{r.name} · asked {formatAgo(r.created)}
                </span>
              </a>
              <span className="manage-actions">
                {done[r.userId] && done[r.userId] !== 'failed' ? (
                  <span className="muted small">
                    {done[r.userId] === 'accepted' ? 'Accepted' : 'Declined'}
                  </span>
                ) : (
                  <>
                    {done[r.userId] === 'failed' && <span className="setting-error small">Didn't work</span>}
                    <button
                      className="button button-accent button-xs"
                      onClick={() => void decide(r.userId, true)}
                    >
                      Accept
                    </button>
                    <button
                      className="button button-quiet button-xs"
                      onClick={() => void decide(r.userId, false)}
                    >
                      Decline
                    </button>
                  </>
                )}
              </span>
            </div>
          ))}
          <LoadMore list={list} />
        </div>
      )}
    </section>
  );
}

function AboutEditor({ community: c, membership: m }: { community: Community; membership: Membership }) {
  const [desc, setDesc] = useState(c.description);
  const [shout, setShoutText] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setNote(null);
    try {
      await fn();
      setNote(ok);
    } catch (e) {
      setNote(writeError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="community-section">
      <div className="community-section-head">
        <h2>About</h2>
      </div>
      {m.canConfigure && (
        <div className="manage-field">
          <textarea
            className="field forums-textarea"
            aria-label="Description"
            rows={5}
            maxLength={1000}
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
          <button
            className="button button-quiet button-small"
            disabled={busy || desc.trim() === c.description.trim()}
            onClick={() => void save(() => setCommunityDescription(c.id, desc.trim()), 'Description saved')}
          >
            Save description
          </button>
        </div>
      )}
      {m.can.postShout && (
        <div className="manage-field">
          <input
            className="field"
            aria-label="Shout"
            placeholder={c.shout?.body || 'Post a shout to everyone in the community'}
            maxLength={255}
            value={shout}
            onChange={(e) => setShoutText(e.target.value)}
          />
          <button
            className="button button-quiet button-small"
            disabled={busy || !shout.trim()}
            onClick={() => void save(() => setShout(c.id, shout.trim()), 'Shout posted')}
          >
            Post shout
          </button>
        </div>
      )}
      {note && (
        <p className="muted small" role="status">
          {note}
        </p>
      )}
    </section>
  );
}

function RankEditor({ community: c, membership: m }: { community: Community; membership: Membership }) {
  const roles = useAsync(() => getRoles(c.id), [c.id]);
  const members = usePaged((cursor) => getMembers(c.id, null, cursor), [c.id]);
  const [changed, setChanged] = useState<Record<number, string>>({});
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  const [failed, setFailed] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<{ id: number; name: string } | null>(null);
  // You can only hand out roles below your own, to people below you.
  const assignable = (roles.data ?? []).filter((r) => !r.isBase && r.rank > 0 && r.rank < m.rank);
  const rankOf = (name?: string) => roles.data?.find((r) => r.name === name)?.rank ?? 0;

  return (
    <section className="community-section">
      <div className="community-section-head">
        <h2>Member ranks</h2>
      </div>
      {members.loading || roles.loading ? (
        <Skeleton height={200} />
      ) : (
        <div className="manage-list">
          {members.data
            ?.filter((p) => !removed.has(p.id))
            .map((p) => {
              const current = changed[p.id] ?? p.role ?? '';
              const editable = rankOf(p.role) < m.rank;
              return (
                <div key={p.id} className="members-row">
                  <Avatar src={p.headshot} name={p.displayName} size={36} />
                  <a className="members-row-text" href={to(`/users/${p.id}/profile`)}>
                    <span className="members-row-name">{p.displayName}</span>
                    <span className="muted small">
                      @{p.name}
                      {failed === p.id ? " · Roblox didn't change that" : ''}
                    </span>
                  </a>
                  <span className="manage-actions">
                    {editable && assignable.length ? (
                      <select
                        className="field"
                        aria-label={`Role for ${p.displayName}`}
                        value={assignable.find((r) => r.name === current)?.id ?? ''}
                        onChange={async (e) => {
                          const role = assignable.find((r) => r.id === Number(e.target.value));
                          if (!role) return;
                          setFailed(null);
                          try {
                            await setMemberRole(c.id, p.id, role.id);
                            setChanged((x) => ({ ...x, [p.id]: role.name }));
                          } catch {
                            setFailed(p.id);
                          }
                        }}
                      >
                        {!assignable.some((r) => r.name === current) && <option value="">{current}</option>}
                        {assignable.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="muted small">{current}</span>
                    )}
                    {editable && m.can.removeMembers && (
                      <button
                        className="button button-quiet button-xs"
                        onClick={() => setConfirm({ id: p.id, name: p.displayName })}
                      >
                        Remove
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          <LoadMore list={members} />
        </div>
      )}
      {confirm && (
        <ConfirmDialog
          title={`Remove ${confirm.name}?`}
          body="They leave the community. They can join again unless it approves new members."
          confirmLabel="Remove"
          danger
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const who = confirm;
            setConfirm(null);
            void removeMember(c.id, who.id).then(
              () => setRemoved((s) => new Set(s).add(who.id)),
              () => setFailed(who.id),
            );
          }}
        />
      )}
    </section>
  );
}
