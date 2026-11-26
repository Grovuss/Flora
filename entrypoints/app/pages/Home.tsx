import { useState, type ReactNode } from 'react';
import {
  getFavoriteGames,
  getHomeSorts,
  getVotes,
  type GameDetails,
  getGameCovers,
  getGames,
  getHeadshots,
  playUrl,
  type UserSummary,
} from '@/utils/roblox';
import { Avatar, presenceStatus } from '../components/Avatar';
import { GameTile, useFriendsByUniverse } from '../components/GameTile';
import { Skeleton } from '../components/States';
import { formatCompact } from '../format';
import { useFriends, type Friend } from '../friends';
import { useAsync, useTitle } from '../hooks';
import { to } from '../router';

type Activity = 'ingame' | 'studio';

interface Gathering {
  key: string;
  activity: Activity;
  universeId: number;
  placeId: number | null;
  gameId: string | null;
  name: string;
  cover?: string;
  /** People in the experience right now, everyone not just friends. */
  playing?: number;
  friends: Friend[];
}

/** Friends in a game or in Studio, grouped by experience. */
function groupFriends(friends: Friend[]) {
  const groups = new Map<string, { activity: Activity; universeId: number; friends: Friend[] }>();
  for (const f of friends) {
    const status = presenceStatus(f.presence?.userPresenceType);
    const universeId = f.presence?.universeId;
    if ((status !== 'ingame' && status !== 'studio') || !universeId) continue;
    const key = `${status}:${universeId}`;
    const group = groups.get(key) ?? { activity: status, universeId, friends: [] };
    group.friends.push(f);
    groups.set(key, group);
  }
  return groups;
}

async function loadGatherings(groups: ReturnType<typeof groupFriends>): Promise<Gathering[]> {
  const ids = [...new Set([...groups.values()].map((g) => g.universeId))];
  const [covers, games] = await Promise.all([getGameCovers(ids), getGames(ids)]);
  return [...groups.entries()]
    .map(([key, g]) => {
      const game = games.get(g.universeId);
      const first = g.friends[0].presence;
      return {
        key,
        activity: g.activity,
        universeId: g.universeId,
        placeId: first?.placeId ?? game?.rootPlaceId ?? null,
        gameId: first?.gameId ?? null,
        name: game?.name ?? first?.lastLocation ?? 'An experience',
        cover: covers.get(g.universeId),
        playing: game?.playing,
        friends: g.friends,
      };
    })
    .sort(
      (a, b) =>
        Number(a.activity === 'studio') - Number(b.activity === 'studio') ||
        b.friends.length - a.friends.length,
    );
}

async function loadFavorites(userId: number) {
  const games = await getFavoriteGames(userId);
  const ids = games.map((g) => g.id);
  const [covers, details, votes] = await Promise.all([
    getGameCovers(ids),
    getGames(ids).catch(() => new Map<number, GameDetails>()),
    getVotes(ids).catch(() => new Map<number, { upVotes: number; downVotes: number }>()),
  ]);
  return games.map((g) => ({
    ...g,
    cover: covers.get(g.id),
    playing: details.get(g.id)?.playing,
    votes: votes.get(g.id),
  }));
}

async function loadRows() {
  const rows = await getHomeSorts();
  const covers = await getGameCovers([...new Set(rows.flatMap((r) => r.games.map((g) => g.universeId)))]);
  return { rows, covers };
}

const ROW = 6;

/** A titled row of game tiles that can open up to show the whole list. */
function TileRow({
  title,
  subtitle,
  count,
  children,
}: {
  title: string;
  subtitle?: string;
  count: number;
  children: (limit: number) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section className="block">
      <div className="section-head">
        <h2>{title}</h2>
        {subtitle && <span className="muted section-sub">{subtitle}</span>}
        {count > ROW && (
          <button className="section-link section-link-muted" onClick={() => setOpen((v) => !v)}>
            {open ? 'Show less' : `See all ${count}`}
          </button>
        )}
      </div>
      <div className="game-tile-grid game-tile-row">{children(open ? count : ROW)}</div>
    </section>
  );
}

function RowSkeleton() {
  return (
    <section className="block">
      <Skeleton height={22} width={200} />
      <div className="game-tile-grid game-tile-row">
        {Array.from({ length: ROW }, (_, i) => (
          <Skeleton key={i} height={150} />
        ))}
      </div>
    </section>
  );
}

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Up late';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function names(friends: Friend[]) {
  const n = friends.map((f) => f.displayName);
  if (n.length <= 2) return n.join(' and ');
  return `${n[0]}, ${n[1]} and ${n.length - 2} more`;
}

function GatheringCard({ g }: { g: Gathering }) {
  const studio = g.activity === 'studio';
  const who = studio
    ? `${names(g.friends)} ${g.friends.length === 1 ? 'is' : 'are'} building`
    : names(g.friends);
  const gameHref = g.placeId ? to(`/games/${g.placeId}`) : undefined;

  return (
    <article className="gathering">
      <a className="cover gathering-cover" href={gameHref} tabIndex={-1} aria-hidden="true">
        {g.cover && <img src={g.cover} alt="" />}
      </a>
      <div className="gathering-foot">
        <div className="gathering-text">
          <span className="gathering-title">
            <a className="gathering-name" href={gameHref}>
              {g.name}
            </a>
            {g.playing !== undefined && !studio && (
              <span className="gathering-playing">{formatCompact(g.playing)} playing</span>
            )}
          </span>
          <span className={`gathering-who who-${g.activity}`}>
            <span className="who-dot" aria-hidden="true" />
            {who}
          </span>
        </div>
        {studio
          ? gameHref && (
              <a className="button button-quiet" href={gameHref}>
                View
              </a>
            )
          : g.placeId && (
              <a className="button button-accent" href={playUrl(g.placeId, g.gameId)}>
                Join
              </a>
            )}
      </div>
    </article>
  );
}

export function Home({ me }: { me: UserSummary }) {
  useTitle('Home');
  const friends = useFriends();
  const headshot = useAsync(async () => (await getHeadshots([me.id], '150x150')).get(me.id), [me.id]);
  const groups = groupFriends(friends.data ?? []);
  const groupKey = [...groups.keys()].sort().join(',');
  const gatherings = useAsync(() => loadGatherings(groups), [groupKey]);
  const favorites = useAsync(() => loadFavorites(me.id), [me.id]);
  const rows = useAsync(loadRows, []);
  const friendsIn = useFriendsByUniverse();

  const playing = [...groups.values()].filter((g) => g.activity === 'ingame');
  const building = [...groups.values()].filter((g) => g.activity === 'studio');
  const playingCount = playing.reduce((n, g) => n + g.friends.length, 0);
  const buildingCount = building.reduce((n, g) => n + g.friends.length, 0);
  const summary = [
    playingCount &&
      `${playingCount} ${playingCount === 1 ? 'friend' : 'friends'} in ${playing.length} ${
        playing.length === 1 ? 'game' : 'games'
      }`,
    buildingCount && `${buildingCount} in Studio`,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="home">
      <header className="greeting">
        <Avatar src={headshot.data} name={me.displayName} size={52} />
        <h1>
          {greeting()}, {me.displayName}
        </h1>
      </header>

      {friends.data && groups.size === 0 && (
        <section className="block">
          <h2>Friends playing right now</h2>
          <p className="muted">None of your friends are in a game or Studio right now.</p>
        </section>
      )}
      {groups.size > 0 && (
        <section className="block">
          <div className="section-head">
            <h2>Friends playing right now</h2>
            <span className="muted">{summary}</span>
          </div>
          <div className="gatherings">
            {gatherings.data
              ? gatherings.data.map((g) => <GatheringCard key={g.key} g={g} />)
              : [...groups.keys()].map((k) => <Skeleton key={k} height={280} />)}
          </div>
        </section>
      )}

      {rows.loading && <RowSkeleton />}
      {rows.data?.rows.map((r) => (
        <TileRow key={r.id} title={r.title} subtitle={r.subtitle} count={r.games.length}>
          {(limit) =>
            r.games
              .slice(0, limit)
              .map((g) => (
                <GameTile
                  key={g.universeId}
                  game={g}
                  cover={rows.data!.covers.get(g.universeId)}
                  friends={friendsIn.get(g.universeId)}
                  playable
                />
              ))
          }
        </TileRow>
      ))}

      {favorites.loading && !rows.loading && <RowSkeleton />}
      {favorites.data && favorites.data.length > 0 && (
        <TileRow title="Your favorites" count={favorites.data.length}>
          {(limit) =>
            favorites.data!.slice(0, limit).map((g) => (
              <GameTile
                key={g.id}
                game={{
                  universeId: g.id,
                  rootPlaceId: g.rootPlace.id,
                  name: g.name,
                  playerCount: g.playing ?? 0,
                  totalUpVotes: g.votes?.upVotes ?? 0,
                  totalDownVotes: g.votes?.downVotes ?? 0,
                }}
                cover={g.cover}
                friends={friendsIn.get(g.id)}
                line={g.playing === undefined ? `${formatCompact(g.placeVisits)} visits` : undefined}
                playable
              />
            ))
          }
        </TileRow>
      )}
      {favorites.data?.length === 0 && !rows.data?.rows.length && (
        <p className="muted">Favorite an experience and it'll show up here.</p>
      )}
    </div>
  );
}
