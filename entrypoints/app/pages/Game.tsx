import { useEffect, useRef, useState } from 'react';
import {
  getAgeRating,
  getBadgeAwardedDates,
  getBadgeIcons,
  getExploreSorts,
  getFavorited,
  getFollowingGame,
  getGame,
  getGameBadges,
  getGameCovers,
  getGameIcons,
  getGamePassIcons,
  getGamePasses,
  getGames,
  getGameScreenshots,
  getGameVotes,
  getMyVote,
  getGroup,
  getGroupIcons,
  getHeadshots,
  getOwnedPassIds,
  getServers,
  getSimilarGames,
  getTokenHeadshots,
  getUniverseId,
  playUrl,
  robloxUrl,
  RobloxError,
  setFavorited,
  setFollowingGame,
  setMyVote,
  type GameBadge,
  type GameDetails,
  type GamePass,
  type GameSummary,
  type Server,
  type UserSummary,
  rarityLabel,
} from '@/utils/roblox';
import { Avatar } from '../components/Avatar';
import { GameTile, useFriendsByUniverse } from '../components/GameTile';
import { Icon } from '../components/Icon';
import { Mentions } from '../components/Mentions';
import { LoadMore, usePaged } from '../components/Paging';
import { ErrorState, Skeleton } from '../components/States';
import { formatAgo, formatCompact, formatDate, formatNumber } from '../format';
import { joinHref, statusLine, type Friend } from '../friends';
import { useAsync, useTitle, type AsyncState } from '../hooks';
import { to } from '../router';
import {
  createPrivateServer,
  getOwnedServer,
  getPrivateServerPrice,
  getPrivateServers,
  newServerLink,
  privateJoinUrl,
  privateServersEnabled,
  setServerActive,
  setServerFriends,
  setServerRenewal,
  type OwnedServerDetails,
  type PrivateServer,
} from '@/utils/privateServers';

type Tab = 'about' | 'servers' | 'private' | 'store' | 'badges';

async function loadGame(placeId: number) {
  const universeId = await getUniverseId(placeId);
  if (!universeId) throw new Error(`No experience found for place ${placeId}`);
  const [game, screenshots, votes, icons] = await Promise.all([
    getGame(universeId),
    getGameScreenshots(universeId).catch(() => []),
    getGameVotes(universeId).catch(() => null),
    getGameIcons([universeId], '512x512').catch(() => new Map<number, string>()),
  ]);
  if (!game) throw new Error(`No details for universe ${universeId}`);
  return { game, screenshots, votes, icon: icons.get(universeId) };
}

const genreOf = (g: GameDetails) => g.genre_l1 || (g.genre && g.genre !== 'All' ? g.genre : '');

/** "8.1%", "0.6%", "<0.1%" */
function formatRarity(r: number | null): string {
  if (r === null) return '';
  const shown = r > 0 && r < 0.1 ? '<0.1%' : `${r < 10 ? r.toFixed(1) : Math.round(r)}%`;
  return `${rarityLabel(r)} · ${shown}`;
}

export function Game({
  placeId,
  path,
  me,
}: {
  placeId: number;
  path: string;
  me: UserSummary | null | undefined;
}) {
  const state = useAsync(() => loadGame(placeId), [placeId]);
  useTitle(state.data?.game.name);

  if (state.error) return <ErrorState path={path} what="this experience" />;
  if (!state.data) {
    return (
      <div className="game">
        <Skeleton height={16} width={140} />
        <div className="game-hero">
          <Skeleton height={480} />
          <div className="game-side">
            <Skeleton height={38} width={300} />
            <Skeleton height={18} width={240} />
            <Skeleton height={54} />
            <Skeleton height={160} />
          </div>
        </div>
      </div>
    );
  }
  return <GameView {...state.data} placeId={placeId} me={me ?? null} />;
}

/* ---------- Page ---------- */

function GameView({
  game,
  screenshots,
  votes,
  icon,
  placeId,
  me,
}: Awaited<ReturnType<typeof loadGame>> & { placeId: number; me: UserSummary | null }) {
  const [tab, setTab] = useState<Tab>('about');
  const friendsHere = useFriendsByUniverse().get(game.id) ?? [];
  const genre = genreOf(game);

  const badges = useAsync(async () => {
    const list = await getGameBadges(game.id);
    const ids = list.map((b) => b.id);
    const [icons, earned] = await Promise.all([
      getBadgeIcons(ids).catch(() => new Map<number, string>()),
      me
        ? getBadgeAwardedDates(me.id, ids).catch(() => new Map<number, string>())
        : new Map<number, string>(),
    ]);
    return list.map((b) => ({ ...b, icon: icons.get(b.id), earned: earned.get(b.id) }));
  }, [game.id, me?.id]);

  const passes = useAsync(async () => {
    const list = await getGamePasses(game.id);
    const ids = list.map((p) => p.id);
    const [icons, owned] = await Promise.all([
      getGamePassIcons(ids).catch(() => new Map<number, string>()),
      me ? getOwnedPassIds(me.id, ids) : new Set<number>(),
    ]);
    return list.map((p) => ({ ...p, icon: icons.get(p.id), owned: owned.has(p.id) }));
  }, [game.id, me?.id]);

  // Private servers: shown when the experience sells them or you can already join one.
  const privates = useAsync(async () => {
    if (!me) return null;
    const [enabled, first] = await Promise.all([
      privateServersEnabled(game.id).catch(() => false),
      getPrivateServers(game.rootPlaceId).catch(() => null),
    ]);
    return {
      enabled: enabled || !!game.createVipServersAllowed,
      count: first?.items.length ?? 0,
      more: !!first?.next,
    };
  }, [game.id, me?.id]);
  const showPrivate = !!privates.data && (privates.data.enabled || privates.data.count > 0);

  const tabs: { id: Tab; label: string }[] = [
    { id: 'about', label: 'About' },
    { id: 'servers', label: 'Servers' },
    ...(showPrivate
      ? [
          {
            id: 'private' as const,
            label: privates.data!.count
              ? `Private servers · ${privates.data!.count}${privates.data!.more ? '+' : ''}`
              : 'Private servers',
          },
        ]
      : []),
    { id: 'store', label: passes.data ? `Store · ${passes.data.length}` : 'Store' },
    { id: 'badges', label: badges.data ? `Badges · ${badges.data.length}` : 'Badges' },
  ];

  return (
    <div className="game">
      <nav className="crumbs" aria-label="Breadcrumb">
        <a href={to('/charts')}>Games</a>
        {genre && (
          <>
            <span aria-hidden="true">/</span>
            <span>{genre}</span>
          </>
        )}
      </nav>

      <div className="game-hero">
        <Media screenshots={screenshots} icon={icon} />
        <GameSide
          game={game}
          votes={votes}
          me={me}
          friendsHere={friendsHere}
          genre={genre}
          placeId={placeId}
        />
      </div>

      <div className="game-tabs">
        <div className="tabs" role="tablist" aria-label="Experience">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              className="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="tab-panel" role="tabpanel">
          {tab === 'about' && (
            <AboutTab
              game={game}
              badges={badges}
              friendsHere={friendsHere}
              onBadges={() => setTab('badges')}
              me={me}
            />
          )}
          {tab === 'servers' && <ServersTab game={game} friendsHere={friendsHere} />}
          {tab === 'private' && showPrivate && me && (
            <PrivateServersTab game={game} me={me} canCreate={privates.data!.enabled} />
          )}
          {tab === 'store' && <StoreTab passes={passes} me={me} />}
          {tab === 'badges' && <BadgesTab badges={badges} me={me} />}
        </div>
      </div>

      <SimilarGames game={game} genre={genre} />
    </div>
  );
}

/* ---------- Media ---------- */

function Media({ screenshots, icon }: { screenshots: string[]; icon?: string }) {
  const [shot, setShot] = useState(0);
  return (
    <div className="game-media">
      <div className="media">
        {screenshots[shot] ? (
          <img src={screenshots[shot]} alt="" />
        ) : (
          icon && <img src={icon} alt="" className="media-icon" />
        )}
      </div>
      {screenshots.length > 1 && (
        <div className="media-strip">
          {screenshots.map((src, i) => (
            <button
              key={src}
              className="media-thumb"
              aria-pressed={i === shot}
              aria-label={`Screenshot ${i + 1}`}
              onClick={() => setShot(i)}
            >
              <img src={src} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- Title, Play, actions, stats ---------- */

/** A two-state button backed by a Roblox read and write; flips at once and rolls back on failure. */
function useToggle(read: () => Promise<boolean>, write: (on: boolean) => Promise<void>, deps: unknown[]) {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    setOn(null);
    read().then(
      (v) => alive && setOn(v),
      () => alive && setOn(null),
    );
    return () => {
      alive = false;
    };
  }, deps);
  const flip = async () => {
    if (on === null || busy) return;
    const next = !on;
    setOn(next);
    setBusy(true);
    try {
      await write(next);
    } catch (err) {
      console.error('[Flora]', err);
      setOn(!next);
    } finally {
      setBusy(false);
    }
  };
  return { on, busy, flip };
}

function MoreMenu({ placeId }: { placeId: number }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`https://www.roblox.com/games/${placeId}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked; nothing to do.
    }
  };

  return (
    <div className="more" ref={root}>
      <button
        className="game-action game-action-more"
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        ···
      </button>
      {open && (
        <div className="menu" role="menu">
          <button role="menuitem" className="menu-item" onClick={copy}>
            {copied ? 'Link copied' : 'Copy link'}
          </button>
          <a role="menuitem" className="menu-item" href={robloxUrl(`/games/${placeId}`)}>
            <Icon name="external" size={18} />
            View on Roblox
          </a>
        </div>
      )}
    </div>
  );
}

function GameSide({
  game,
  votes,
  me,
  friendsHere,
  genre,
  placeId,
}: {
  game: GameDetails;
  votes: { upVotes: number; downVotes: number } | null;
  me: UserSummary | null;
  friendsHere: Friend[];
  genre: string;
  placeId: number;
}) {
  const fav = useToggle(
    () => getFavorited(game.id),
    (on) => setFavorited(game.id, on),
    [game.id],
  );
  const followStatus = useAsync(
    () => (me ? getFollowingGame(me.id, game.id) : Promise.resolve(null)),
    [me?.id, game.id],
  );
  const follow = useToggle(
    async () => (me ? (await getFollowingGame(me.id, game.id)).following : false),
    (on) => (me ? setFollowingGame(me.id, game.id, on) : Promise.resolve()),
    [me?.id, game.id],
  );
  const creatorIcon = useAsync(
    async () =>
      game.creator.type === 'User'
        ? (await getHeadshots([game.creator.id])).get(game.creator.id)
        : (await getGroupIcons([game.creator.id])).get(game.creator.id),
    [game.creator.id],
  );

  const creatorHref =
    game.creator.type === 'User'
      ? to(`/users/${game.creator.id}/profile`)
      : to(`/communities/${game.creator.id}`);
  const stats: [string, string][] = [
    [formatCompact(game.playing), 'Playing now'],
    [formatCompact(game.visits), 'Visits'],
    [formatCompact(game.favoritedCount), 'Favorites'],
    [String(game.maxPlayers), 'Max per server'],
    [formatDate(game.created), 'Created'],
    [formatAgo(game.updated), 'Updated'],
  ];

  const first = friendsHere[0];
  const join = first ? joinHref(first) : null;

  return (
    <div className="game-side">
      <div className="game-title">
        <h1>{game.name}</h1>
        <p className="game-byline">
          <span>by</span>
          <a className="creator-chip" href={creatorHref}>
            <span className={`creator-chip-icon${game.creator.type === 'User' ? ' round' : ''}`}>
              {creatorIcon.data && <img src={creatorIcon.data} alt="" />}
            </span>
            {game.creator.name}
            {game.creator.hasVerifiedBadge && (
              <span className="verified" title="Verified">
                <Icon name="verified" size={14} />
              </span>
            )}
          </a>
          <span>
            {genre && `· ${genre} `}· Updated {formatAgo(game.updated)}
          </span>
        </p>
      </div>

      <a className="button button-accent game-play" href={playUrl(game.rootPlaceId)}>
        Play
      </a>

      <div className="game-actions">
        <button
          className="game-action"
          aria-pressed={fav.on === true}
          disabled={fav.on === null}
          onClick={fav.flip}
        >
          {fav.on ? '★ Favorited' : '☆ Favorite'}
        </button>
        {me && (
          <button
            className="game-action"
            aria-pressed={follow.on === true}
            disabled={follow.on === null || (followStatus.data?.canFollow === false && !follow.on)}
            title={
              followStatus.data?.canFollow === false && !follow.on
                ? "You're following as many experiences as Roblox allows"
                : undefined
            }
            onClick={follow.flip}
          >
            {follow.on ? 'Following updates' : 'Follow updates'}
          </button>
        )}
        <MoreMenu placeId={placeId} />
      </div>

      {first && (
        <div className="friends-in">
          <span className="avatar-stack">
            {friendsHere.slice(0, 3).map((f) => (
              <Avatar key={f.id} src={f.headshot} name={f.displayName} size={34} />
            ))}
          </span>
          <div className="friends-in-text">
            <span className="friends-in-name">
              <span className="status-dot status-ingame" />
              {friendsHere.length === 1
                ? `${first.displayName} is playing`
                : `${first.displayName} and ${friendsHere.length - 1} more are playing`}
            </span>
            <span className="muted friends-in-sub">
              {friendsHere.length > 1
                ? friendsHere
                    .slice(1, 4)
                    .map((f) => f.displayName)
                    .join(', ')
                : 'Join to play together'}
            </span>
          </div>
          {join && (
            <a className="button button-quiet button-small" href={join}>
              Join server
            </a>
          )}
        </div>
      )}

      <dl className="game-stats">
        {stats.map(([v, k]) => (
          <div key={k}>
            <dd>{v}</dd>
            <dt>{k}</dt>
          </div>
        ))}
      </dl>

      <Votes universeId={game.id} placeId={game.rootPlaceId} votes={votes} signedIn={!!me} />
    </div>
  );
}

const VOTE_REASONS: Record<string, string> = {
  PlayGame: 'Play this experience before voting',
  FloodCheckThresholdMet: "You're voting too fast; try again in a moment",
  UseCaseNotVotable: "This experience can't be voted on",
};

/** Like / dislike buttons around the liked bar. Counts update as soon as you vote. */
function Votes({
  universeId,
  placeId,
  votes,
  signedIn,
}: {
  universeId: number;
  placeId: number;
  votes: { upVotes: number; downVotes: number } | null;
  signedIn: boolean;
}) {
  const mine = useAsync(
    () => (signedIn ? getMyVote(universeId) : Promise.resolve(null)),
    [universeId, signedIn],
  );
  const [vote, setVote] = useState<boolean | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const original = mine.data?.vote ?? null;
  const current = vote === undefined ? original : vote;
  // Roblox's counts include the vote you had when the page loaded; swap it for the current one.
  const up = (votes?.upVotes ?? 0) - (original === true ? 1 : 0) + (current === true ? 1 : 0);
  const down = (votes?.downVotes ?? 0) - (original === false ? 1 : 0) + (current === false ? 1 : 0);
  const total = up + down;
  const liked = total ? Math.round((up / total) * 100) : null;

  const blocked = mine.data && !mine.data.canVote && current === null;
  const why = blocked
    ? (VOTE_REASONS[mine.data!.reason ?? ''] ?? "Roblox isn't letting you vote here")
    : undefined;
  const disabled = !mine.data || busy || !!blocked;

  const cast = async (next: boolean) => {
    const value = current === next ? null : next; // pressing it again clears it
    const before = current;
    setVote(value);
    setBusy(true);
    setError(null);
    try {
      await setMyVote(universeId, placeId, value);
    } catch (err) {
      console.error('[Flora]', err);
      setVote(before);
      setError(
        err instanceof RobloxError && err.detail
          ? `Roblox: ${err.detail}`
          : "Roblox didn't take the vote. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (liked === null && !signedIn) return null;

  return (
    <div className="like-meter">
      <div className="like-meter-text">
        <span>
          {liked === null ? (
            'No votes yet'
          ) : (
            <>
              <b>{liked}%</b> liked
            </>
          )}
        </span>
        <span>{formatCompact(total)} votes</span>
      </div>
      <div className="vote-row">
        {signedIn && (
          <button
            className="vote-button"
            aria-label="Like"
            aria-pressed={current === true}
            disabled={disabled}
            title={why ?? 'Like'}
            onClick={() => cast(true)}
          >
            <Icon name="like" size={18} />
          </button>
        )}
        <div
          className="meter"
          role="meter"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={liked ?? 0}
          aria-label="Liked"
        >
          <span style={{ width: `${liked ?? 0}%` }} />
        </div>
        {signedIn && (
          <button
            className="vote-button"
            aria-label="Dislike"
            aria-pressed={current === false}
            disabled={disabled}
            title={why ?? 'Dislike'}
            onClick={() => cast(false)}
          >
            <Icon name="dislike" size={18} />
          </button>
        )}
      </div>
      {(error || why) && <span className="muted small">{error ?? why}</span>}
    </div>
  );
}

/* ---------- About ---------- */

type BadgeRow = GameBadge & { icon?: string; earned?: string };

function BadgeIcon({ badge, size }: { badge: BadgeRow; size: number }) {
  return (
    <span className={`game-badge-icon${badge.earned ? ' earned' : ''}`} style={{ width: size, height: size }}>
      {badge.icon && <img src={badge.icon} alt="" loading="lazy" />}
    </span>
  );
}

function AboutTab({
  game,
  badges,
  friendsHere,
  onBadges,
  me,
}: {
  game: GameDetails;
  badges: AsyncState<BadgeRow[]>;
  friendsHere: Friend[];
  onBadges: () => void;
  me: UserSummary | null;
}) {
  const age = useAsync(() => getAgeRating(game.id).catch(() => null), [game.id]);
  const genre = genreOf(game);
  const tags = [genre, `Up to ${game.maxPlayers} players`, age.data].filter(Boolean) as string[];
  const earned = badges.data?.filter((b) => b.earned).length ?? 0;

  return (
    <div className="game-about">
      <div className="game-about-main">
        <section className="block">
          <h2>About</h2>
          <p className="description">
            {game.description?.trim() ? <Mentions text={game.description.trim()} /> : 'No description.'}
          </p>
          {tags.length > 0 && (
            <div className="tags">
              {tags.map((t) => (
                <span key={t} className="tag">
                  {t}
                </span>
              ))}
            </div>
          )}
        </section>

        {badges.data && badges.data.length > 0 && (
          <section className="block">
            <div className="section-head">
              <h2>Badges</h2>
              {me && (
                <span className="muted section-sub">
                  You have {earned} of {badges.data.length}
                </span>
              )}
              <button className="section-link section-link-muted" onClick={onBadges}>
                See all
              </button>
            </div>
            <div className="badge-preview">
              {badges.data.slice(0, 6).map((b) => (
                <div
                  key={b.id}
                  className={`badge-preview-item${b.earned || !me ? '' : ' locked'}`}
                  title={b.description ?? undefined}
                >
                  <BadgeIcon badge={b} size={64} />
                  <span className="badge-preview-name">{b.name}</span>
                  <span className="muted badge-preview-rarity">{formatRarity(b.rarity)}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      <aside className="game-about-side">
        <section className="block game-friends">
          <h3>Friends playing</h3>
          {friendsHere.length ? (
            friendsHere.map((f) => (
              <a key={f.id} className="friend-row" href={to(`/users/${f.id}/profile`)}>
                <Avatar src={f.headshot} name={f.displayName} size={36} status="ingame" />
                <span className="friend-row-text">
                  <span className="friend-row-name">{f.displayName}</span>
                  <span className="muted friend-row-sub">{statusLine(f)}</span>
                </span>
              </a>
            ))
          ) : (
            <p className="muted small">None of your friends are playing right now.</p>
          )}
        </section>
        <CreatorCard game={game} />
      </aside>
    </div>
  );
}

function CreatorCard({ game }: { game: GameDetails }) {
  const { creator } = game;
  const info = useAsync(async () => {
    if (creator.type === 'Group') {
      const [group, icons] = await Promise.all([getGroup(creator.id), getGroupIcons([creator.id])]);
      return { icon: icons.get(creator.id), sub: `Group · ${formatCompact(group.memberCount)} members` };
    }
    const icons = await getHeadshots([creator.id]);
    return { icon: icons.get(creator.id), sub: 'Creator' };
  }, [creator.id]);
  const href =
    creator.type === 'User' ? to(`/users/${creator.id}/profile`) : to(`/communities/${creator.id}`);

  return (
    <a className="creator-card" href={href}>
      <span className={`creator-card-icon${creator.type === 'User' ? ' round' : ''}`}>
        {info.data?.icon && <img src={info.data.icon} alt="" />}
      </span>
      <span className="creator-card-text">
        <span className="creator-card-name">{creator.name}</span>
        <span className="muted creator-card-sub">
          {info.data?.sub ?? (creator.type === 'Group' ? 'Group' : 'Creator')}
        </span>
      </span>
      <span className="button button-quiet button-small">View</span>
    </a>
  );
}

/* ---------- Servers ---------- */

interface ServerRow {
  server?: Server;
  id: string;
  friends: Friend[];
}

type ServerSort = 'fullest' | 'emptiest' | 'space' | 'ping' | 'fps';

const SERVER_SORTS: { id: ServerSort; label: string }[] = [
  { id: 'fullest', label: 'Most players' },
  { id: 'emptiest', label: 'Fewest players' },
  { id: 'space', label: 'Most open spots' },
  { id: 'ping', label: 'Lowest ping' },
  { id: 'fps', label: 'Smoothest (FPS)' },
];

/** Faces shown per server before "+N". */
const FACES = 6;

function ServersTab({ game, friendsHere }: { game: GameDetails; friendsHere: Friend[] }) {
  const [sort, setSort] = useState<ServerSort>('fullest');
  const [hideFull, setHideFull] = useState(false);
  const [friendsOnly, setFriendsOnly] = useState(false);
  // Roblox can only sort by player count; the other orders are applied to what's loaded.
  const fullestFirst = sort !== 'emptiest' && sort !== 'space';
  const servers = usePaged(
    (cursor) => getServers(game.rootPlaceId, { fullestFirst, hideFull }, cursor),
    [game.rootPlaceId, fullestFirst, hideFull],
  );

  // Friends' servers go first, whether or not they're on the loaded pages.
  const byServer = new Map<string, Friend[]>();
  for (const f of friendsHere) {
    const id = f.presence?.gameId;
    if (id) byServer.set(id, [...(byServer.get(id) ?? []), f]);
  }
  const list = [...(servers.data ?? [])];
  if (sort === 'ping') list.sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999));
  if (sort === 'fps') list.sort((a, b) => (b.fps ?? 0) - (a.fps ?? 0));
  if (sort === 'space') list.sort((a, b) => b.maxPlayers - b.playing - (a.maxPlayers - a.playing));
  const known = new Map(list.map((s) => [s.id, s]));
  const rows: ServerRow[] = [
    ...[...byServer].map(([id, friends]) => ({ id, friends, server: known.get(id) })),
    ...(friendsOnly
      ? []
      : list.filter((s) => !byServer.has(s.id)).map((s) => ({ id: s.id, server: s, friends: [] }))),
  ];
  const hiddenFriends = friendsHere.filter((f) => !f.presence?.gameId);

  // Faces for the players in each loaded server.
  const tokens = list.flatMap((s) => (s.playerTokens ?? []).slice(0, FACES));
  const faces = useAsync(() => getTokenHeadshots(tokens), [tokens.join(',')]);

  return (
    <>
      <div className="tab-bar">
        <span className="tab-count">
          {servers.loading ? (
            'Loading servers…'
          ) : (
            <>
              <strong>{formatNumber(list.length)}</strong>
              {servers.hasMore ? '+' : ''} servers{byServer.size > 0 && " · Friends' servers first"}
            </>
          )}
        </span>
        <select
          className="select"
          aria-label="Sort servers"
          value={sort}
          onChange={(e) => setSort(e.target.value as ServerSort)}
        >
          {SERVER_SORTS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <button className="chip" aria-pressed={hideFull} onClick={() => setHideFull((v) => !v)}>
          Has space
        </button>
        {byServer.size > 0 && (
          <button className="chip" aria-pressed={friendsOnly} onClick={() => setFriendsOnly((v) => !v)}>
            Friends only
          </button>
        )}
      </div>

      {hiddenFriends.length > 0 && (
        <p className="muted small">
          {hiddenFriends.map((f) => f.displayName).join(', ')} {hiddenFriends.length === 1 ? 'is' : 'are'}{' '}
          playing, but Roblox doesn't share which server.
        </p>
      )}

      {servers.error ? (
        <p className="tab-note">Roblox didn't send the server list. Try again in a moment.</p>
      ) : servers.loading ? (
        <div className="server-list">
          {Array.from({ length: 6 }, (_, i) => (
            <div className="server-row" key={i}>
              <Skeleton height={30} />
            </div>
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="tab-note">No public servers are running right now. Press Play to start one.</p>
      ) : (
        <div className="server-list">
          {rows.map((r) => (
            <ServerLine
              key={r.id}
              row={r}
              faces={faces.data}
              placeId={game.rootPlaceId}
              max={game.maxPlayers}
            />
          ))}
        </div>
      )}
      {!friendsOnly && <LoadMore list={servers} />}

      {game.createVipServersAllowed && <CreatePrivateServer game={game} title="Private server" />}
    </>
  );
}

function ServerLine({
  row,
  faces,
  placeId,
  max,
}: {
  row: ServerRow;
  faces?: Map<string, string>;
  placeId: number;
  max: number;
}) {
  const { server, friends } = row;
  const playing = server?.playing;
  const cap = server?.maxPlayers ?? max;
  const full = playing !== undefined && playing >= cap;
  const pct = playing !== undefined && cap ? Math.round((playing / cap) * 100) : 0;
  const isFriend = friends.length > 0;
  const who =
    friends.length === 1
      ? `${friends[0].displayName} is here`
      : friends.length > 1
        ? `${friends[0].displayName} and ${friends.length - 1} more are here`
        : '';

  // Friends first (ringed), then the anonymous faces Roblox gives for everyone else.
  const friendFaces = friends.slice(0, FACES);
  const tokens = (server?.playerTokens ?? []).slice(0, Math.max(0, FACES - friendFaces.length));
  const more = (playing ?? friends.length) - friendFaces.length - tokens.length;

  return (
    <div className={`server-row${isFriend ? ' friend' : ''}`}>
      <div className="server-people">
        <span className="server-faces">
          {friendFaces.map((f) => (
            <Avatar key={f.id} src={f.headshot} name={f.displayName} size={30} status="ingame" />
          ))}
          {tokens.map((t, i) => (
            <span key={`${t}${i}`} className="server-face">
              {faces?.get(t) && <img src={faces.get(t)} alt="" loading="lazy" />}
            </span>
          ))}
          {more > 0 && <span className="server-face server-more">+{more}</span>}
        </span>
        {who && <span className="server-who">{who}</span>}
      </div>
      <div className="server-fill">
        <div className="meter">
          <span className={full ? 'full' : undefined} style={{ width: `${pct}%` }} />
        </div>
        <span className="server-count">{playing === undefined ? '—' : `${playing}/${cap}`}</span>
      </div>
      <span className="muted server-ping" title="Ping · frames per second">
        {server?.ping ? `${server.ping} ms` : ''}
        {server?.fps ? ` · ${Math.round(server.fps)} fps` : ''}
      </span>
      {full && !isFriend ? (
        <span className="server-full">Full</span>
      ) : (
        <a
          className={`button button-small ${isFriend ? 'button-accent' : 'button-quiet'}`}
          href={playUrl(placeId, row.id)}
        >
          Join
        </a>
      )}
    </div>
  );
}

/* ---------- Private servers ---------- */

/** Buy a private server here: name it, see the monthly price, confirm. */
function CreatePrivateServer({
  game,
  title,
  onMade,
}: {
  game: GameDetails;
  title: string;
  onMade?: () => void;
}) {
  const price = useAsync(() => getPrivateServerPrice(game.rootPlaceId).catch(() => null), [game.rootPlaceId]);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const p = price.data;

  return (
    <div className="private-server">
      <div className="private-server-text">
        <span className="private-server-title">{title}</span>
        <span className="muted">
          Play with just the people you invite.{' '}
          {p != null ? `${p ? `${formatNumber(p)} Robux a month` : 'Free'}, renewing until you stop it.` : ''}
        </span>
        {note && (
          <span className="muted small" role="status">
            {note}
          </span>
        )}
      </div>
      {price.loading ? (
        <Skeleton height={32} width={110} />
      ) : p == null ? (
        // Flora couldn't read the price, so let Roblox show it rather than guess.
        <a
          className="button button-quiet button-small"
          href={robloxUrl(`/games/${game.rootPlaceId}#!/game-instances`)}
        >
          Create on Roblox
        </a>
      ) : (
        <button className="button button-quiet button-small" disabled={busy} onClick={() => setOpen(true)}>
          {busy ? 'Making…' : 'Create'}
        </button>
      )}
      {open && p != null && (
        <div className="dialog-scrim" onMouseDown={() => setOpen(false)}>
          <form
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ps-title"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              setOpen(false);
              setBusy(true);
              const res = await createPrivateServer(game.id, name.trim() || 'Private server', p);
              setBusy(false);
              if (res.ok) {
                setNote('Your private server is ready.');
                onMade?.();
              } else setNote(res.reason);
            }}
          >
            <h2 id="ps-title">New private server</h2>
            <input
              className="field"
              aria-label="Server name"
              placeholder="Server name"
              maxLength={50}
              value={name}
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
            <p className="muted small">
              {p
                ? `${formatNumber(p)} Robux now, then every month until you stop renewing. Roblox checks the price first.`
                : "It's free."}
            </p>
            <div className="dialog-actions">
              <button type="button" className="button button-quiet" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="button button-accent">
                {p ? `Buy for ${formatNumber(p)} Robux` : 'Create'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function PrivateServersTab({
  game,
  me,
  canCreate,
}: {
  game: GameDetails;
  me: UserSummary;
  canCreate: boolean;
}) {
  const servers = usePaged((cursor) => getPrivateServers(game.rootPlaceId, cursor), [game.rootPlaceId]);
  const list = servers.data ?? [];
  const mine = list.filter((s) => s.owner?.id === me.id);
  const others = list.filter((s) => s.owner?.id !== me.id);
  const ids = [...new Set(list.flatMap((s) => [...s.players.map((p) => p.id), s.owner?.id ?? 0]))].filter(
    Boolean,
  );
  const faces = useAsync(() => getHeadshots(ids), [ids.join(',')]);

  const createLink = (
    <CreatePrivateServer
      game={game}
      title={mine.length ? 'Another private server' : 'Get a private server'}
      onMade={() => location.reload()}
    />
  );

  if (servers.error)
    return <p className="tab-note">Roblox didn't send your private servers. Try again in a moment.</p>;
  if (servers.loading) return <Skeleton height={160} />;

  return (
    <>
      {list.length === 0 ? (
        <p className="tab-note">
          You don't have a private server here, and nobody has let you into theirs.
          {canCreate ? '' : " This experience doesn't sell new ones."}
        </p>
      ) : (
        <>
          {mine.length > 0 && (
            <section className="private-group">
              <h3>Yours</h3>
              <div className="server-list">
                {mine.map((s) => (
                  <PrivateServerLine
                    key={s.id}
                    server={s}
                    placeId={game.rootPlaceId}
                    faces={faces.data}
                    owned
                  />
                ))}
              </div>
            </section>
          )}
          {others.length > 0 && (
            <section className="private-group">
              <h3>You can join</h3>
              <div className="server-list">
                {others.map((s) => (
                  <PrivateServerLine key={s.id} server={s} placeId={game.rootPlaceId} faces={faces.data} />
                ))}
              </div>
            </section>
          )}
          <LoadMore list={servers} />
        </>
      )}
      {canCreate && createLink}
    </>
  );
}

function PrivateServerLine({
  server,
  placeId,
  faces,
  owned = false,
}: {
  server: PrivateServer;
  placeId: number;
  faces?: Map<number, string>;
  owned?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const cap = server.maxPlayers;
  const pct = cap ? Math.round((server.playing / cap) * 100) : 0;
  const full = !!cap && server.playing >= cap;
  const shown = server.players.slice(0, FACES);
  const more = server.playing - shown.length;

  return (
    <div className={`private-row${open ? ' is-open' : ''}`}>
      <div className="server-row">
        <div className="server-people">
          <span className="server-faces">
            {shown.map((p) => (
              <Avatar key={p.id} src={faces?.get(p.id)} name={p.displayName ?? p.name} size={30} />
            ))}
            {more > 0 && <span className="server-face server-more">+{more}</span>}
          </span>
          <span className="private-name">
            <span className="server-who">{server.name}</span>
            <span className="muted small">
              {owned
                ? 'Your server'
                : server.owner
                  ? `${server.owner.displayName ?? server.owner.name}'s server`
                  : ''}
              {server.playing === 0 ? ' · Empty' : ''}
            </span>
          </span>
        </div>
        <div className="server-fill">
          <div className="meter">
            <span className={full ? 'full' : undefined} style={{ width: `${pct}%` }} />
          </div>
          <span className="server-count">{cap ? `${server.playing}/${cap}` : server.playing}</span>
        </div>
        {owned ? (
          <button
            className="button button-quiet button-small"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            Settings
          </button>
        ) : (
          <span />
        )}
        {server.accessCode ? (
          full ? (
            <span className="server-full">Full</span>
          ) : (
            <a
              className="button button-small button-accent"
              href={privateJoinUrl(placeId, server.accessCode)}
            >
              Join
            </a>
          )
        ) : (
          <span className="muted small" title="Roblox didn't send a way in. The server may be turned off.">
            Closed
          </span>
        )}
      </div>
      {owned && open && <OwnedServerSettings id={server.id} placeId={placeId} />}
    </div>
  );
}

function OwnedServerSettings({ id, placeId }: { id: number; placeId: number }) {
  const [n, setN] = useState(0);
  const details = useAsync(() => getOwnedServer(id), [id, n]);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const run = async (label: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(label);
    setNote(null);
    try {
      await fn();
      setNote(done);
      setN((x) => x + 1);
    } catch {
      setNote("Roblox didn't save that. Try again in a moment.");
    } finally {
      setBusy(null);
    }
  };

  if (details.loading && !details.data)
    return (
      <div className="private-settings">
        <Skeleton height={80} />
      </div>
    );
  const d: OwnedServerDetails | undefined = details.data;
  if (!d)
    return (
      <div className="private-settings">
        <p className="tab-note">Roblox didn't send this server's settings.</p>
      </div>
    );

  const copy = async () => {
    if (!d.link) return;
    try {
      await navigator.clipboard.writeText(d.link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };

  return (
    <div className="private-settings">
      <div className="private-setting">
        <div>
          <span className="private-setting-title">Server is {d.active ? 'on' : 'off'}</span>
          <span className="muted small">
            {d.active ? 'People you let in can join.' : "Nobody can join until it's turned back on."}
          </span>
        </div>
        <button
          className="button button-quiet button-small"
          disabled={!!busy}
          onClick={() =>
            run(
              'active',
              () => setServerActive(id, !d.active),
              d.active ? 'Server turned off' : 'Server turned on',
            )
          }
        >
          {busy === 'active' ? 'Saving…' : d.active ? 'Turn off' : 'Turn on'}
        </button>
      </div>

      <div className="private-setting">
        <div>
          <span className="private-setting-title">Friends {d.friendsAllowed ? 'can' : "can't"} join</span>
          <span className="muted small">
            {d.friendsAllowed
              ? 'All your friends can join without an invite.'
              : 'Only people with the link or an invite.'}
          </span>
        </div>
        <button
          className="button button-quiet button-small"
          disabled={!!busy}
          onClick={() =>
            run(
              'friends',
              () => setServerFriends(id, !d.friendsAllowed),
              d.friendsAllowed ? 'Friends now need an invite' : 'Friends can join now',
            )
          }
        >
          {busy === 'friends' ? 'Saving…' : d.friendsAllowed ? 'Turn off' : 'Turn on'}
        </button>
      </div>

      <div className="private-setting">
        <div>
          <span className="private-setting-title">Invite link</span>
          <span className="muted small private-link">{d.link ?? 'No link yet.'}</span>
        </div>
        <div className="private-setting-actions">
          {d.link && (
            <button className="button button-quiet button-small" onClick={copy}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          )}
          <button
            className="button button-quiet button-small"
            disabled={!!busy}
            onClick={() =>
              run(
                'link',
                () => newServerLink(id),
                d.link ? 'New link made. The old one no longer works.' : 'Link made',
              )
            }
          >
            {busy === 'link' ? 'Making…' : d.link ? 'New link' : 'Make link'}
          </button>
        </div>
      </div>

      <div className="private-setting">
        <div>
          <span className="private-setting-title">{d.renews ? 'Renews automatically' : 'Not renewing'}</span>
          <span className="muted small">
            {d.expires
              ? `${d.renews ? 'Next payment' : 'Ends'} ${formatDate(d.expires)}${d.price ? ` · ${formatNumber(d.price)} Robux a month` : ''}`
              : ''}
          </span>
        </div>
        <button
          className="button button-quiet button-small"
          disabled={!!busy}
          onClick={() =>
            run(
              'renew',
              () => setServerRenewal(id, !d.renews, d.price),
              d.renews
                ? "It won't renew. You keep it until the paid month ends."
                : 'It renews each month again',
            )
          }
        >
          {busy === 'renew' ? 'Saving…' : d.renews ? 'Stop renewing' : 'Renew monthly'}
        </button>
      </div>
      {note && (
        <p className="muted small" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

/* ---------- Store ---------- */

type PassRow = GamePass & { icon?: string; owned: boolean };

function StoreTab({ passes, me }: { passes: AsyncState<PassRow[]>; me: UserSummary | null }) {
  if (passes.error) return <p className="tab-note">Roblox didn't send this experience's store.</p>;
  if (!passes.data) {
    return (
      <div className="pass-grid">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} height={300} />
        ))}
      </div>
    );
  }
  if (!passes.data.length) return <p className="tab-note">This experience doesn't sell any passes.</p>;
  const owned = passes.data.filter((p) => p.owned).length;

  return (
    <>
      <span className="tab-count">Passes sold by the creator.{me && owned > 0 && ` You own ${owned}.`}</span>
      <div className="pass-grid">
        {passes.data.map((p) => (
          <a key={p.id} className="pass-card" href={to(`/game-pass/${p.id}`)}>
            <span className="pass-icon">{p.icon && <img src={p.icon} alt="" loading="lazy" />}</span>
            <span className="pass-text">
              <span className="pass-name">{p.name}</span>
              {p.description && <span className="muted pass-desc">{p.description}</span>}
            </span>
            <span className={`pass-price${p.owned ? ' owned' : p.price === null ? ' off' : ''}`}>
              {p.owned ? 'Owned' : p.price === null ? 'Not for sale' : `${formatNumber(p.price)} Robux`}
            </span>
          </a>
        ))}
      </div>
    </>
  );
}

/* ---------- Badges ---------- */

function BadgesTab({ badges, me }: { badges: AsyncState<BadgeRow[]>; me: UserSummary | null }) {
  if (badges.error) return <p className="tab-note">Roblox didn't send this experience's badges.</p>;
  if (!badges.data) {
    return (
      <div className="game-badge-list">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} height={78} />
        ))}
      </div>
    );
  }
  if (!badges.data.length) return <p className="tab-note">This experience has no badges.</p>;
  const earned = badges.data.filter((b) => b.earned).length;

  return (
    <>
      <span className="tab-count">
        {me && (
          <>
            You've earned{' '}
            <strong>
              {earned} of {badges.data.length}
            </strong>
            .{' '}
          </>
        )}
        Percentages show how many players have each one.
      </span>
      <div className="game-badge-list">
        {badges.data.map((b) => (
          <div key={b.id} className={`game-badge${b.earned || !me ? '' : ' locked'}`}>
            <BadgeIcon badge={b} size={52} />
            <span className="game-badge-text">
              <span className="game-badge-name">{b.name}</span>
              {b.description && <span className="muted game-badge-desc">{b.description}</span>}
            </span>
            <span className="game-badge-meta">
              <strong>{formatRarity(b.rarity)}</strong>
              {me && (
                <span className={b.earned ? 'earned' : 'muted'}>
                  {b.earned ? `Earned ${formatDate(b.earned)}` : 'Not yet'}
                </span>
              )}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---------- Similar games ---------- */

const toSummary = (g: GameDetails): GameSummary => ({
  universeId: g.id,
  rootPlaceId: g.rootPlaceId,
  name: g.name,
  playerCount: g.playing,
  totalUpVotes: 0,
  totalDownVotes: 0,
});

function SimilarGames({ game, genre }: { game: GameDetails; genre: string }) {
  const friendsIn = useFriendsByUniverse();
  const similar = useAsync(async () => {
    let source: 'recommended' | 'genre' = 'recommended';
    let games = await getSimilarGames(game.id).catch(() => [] as GameSummary[]);
    // Without recommendations, fall back to popular games in the same genre.
    if (!games.length && genre) {
      source = 'genre';
      const sorts = await getExploreSorts();
      const ids = [...new Set(sorts.flatMap((s) => s.games.map((g) => g.universeId)))].filter(
        (id) => id !== game.id,
      );
      const details = await getGames(ids);
      games = [...details.values()]
        .filter((d) => genreOf(d) === genre)
        .sort((a, b) => b.playing - a.playing)
        .map(toSummary);
    }
    games = games.slice(0, 6);
    const covers = await getGameCovers(games.map((g) => g.universeId)).catch(() => new Map<number, string>());
    return { games, covers, source };
  }, [game.id]);

  if (!similar.data?.games.length) return null;
  const { games, covers, source } = similar.data;

  return (
    <section className="block">
      <div className="section-head">
        <h2>Similar games</h2>
        <span className="muted section-sub">
          {source === 'recommended' ? 'What people play after this one' : `Popular in ${genre} right now`}
        </span>
      </div>
      <div className="game-tile-grid game-tile-row">
        {games.map((g) => (
          <GameTile
            key={g.universeId}
            game={g}
            cover={covers.get(g.universeId)}
            friends={friendsIn.get(g.universeId)}
            playable
          />
        ))}
      </div>
    </section>
  );
}
