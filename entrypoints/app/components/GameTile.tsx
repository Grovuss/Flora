import { useMemo } from 'react';
import { playUrl, type GameSummary } from '@/utils/roblox';
import { formatCompact } from '../format';
import { statusOf, useFriends, type Friend } from '../friends';
import { to } from '../router';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { launch } from './LaunchToast';

/** Shows `text` with the part that matches `query` in bold. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <b>{text.slice(i, i + q.length)}</b>
      {text.slice(i + q.length)}
    </>
  );
}

/** Friends currently in each experience, keyed by universe ID. */
export function useFriendsByUniverse(): Map<number, Friend[]> {
  const friends = useFriends();
  return useMemo(() => {
    const map = new Map<number, Friend[]>();
    for (const f of friends.data ?? []) {
      const id = f.presence?.universeId;
      if (statusOf(f) !== 'ingame' || !id) continue;
      map.set(id, [...(map.get(id) ?? []), f]);
    }
    return map;
  }, [friends.data]);
}

export function likePercent(g: Pick<GameSummary, 'totalUpVotes' | 'totalDownVotes'>): number | null {
  const total = g.totalUpVotes + g.totalDownVotes;
  return total ? Math.round((g.totalUpVotes / total) * 100) : null;
}

/** "18.2K playing · 93% liked" */
export function gameStats(g: GameSummary): string {
  const liked = likePercent(g);
  return [`${formatCompact(g.playerCount)} playing`, liked !== null && `${liked}% liked`]
    .filter(Boolean)
    .join(' · ');
}

/** "Jun is playing now", "Jun and 2 more are playing" */
export function friendsLine(friends: Friend[]): string {
  if (friends.length === 1) return `${friends[0].displayName} is playing now`;
  return `${friends[0].displayName} and ${friends.length - 1} more are playing`;
}

/** A 16:9 game card with friends who are in it stacked on the screenshot. */
export function GameTile({
  game,
  cover,
  friends = [],
  query = '',
  line,
  pending = false,
  playable = false,
}: {
  game: GameSummary;
  cover?: string;
  friends?: Friend[];
  query?: string;
  line?: string;
  /** Anti-slop is still checking this thumbnail, so keep it blank. */
  pending?: boolean;
  /** Show a Play (or Join, when friends are in it) button on the cover on hover. */
  playable?: boolean;
}) {
  // Join the first friend's server when we know it; otherwise just start the game.
  const friendServer = friends.find((f) => f.presence?.gameId)?.presence;
  const quickPlay = (e: React.MouseEvent | React.KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    launch(playUrl(friendServer?.placeId ?? game.rootPlaceId, friendServer?.gameId));
  };
  return (
    <a className="game-tile" href={to(`/games/${game.rootPlaceId}`)} title={game.name}>
      <span className="cover game-tile-cover">
        {cover && !pending && <img src={cover} alt="" loading="lazy" />}
        {playable && (
          <span
            className="button button-accent button-small game-tile-play"
            role="button"
            tabIndex={0}
            aria-label={`${friends.length ? 'Join' : 'Play'} ${game.name}`}
            onClick={quickPlay}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && quickPlay(e)}
          >
            <Icon name="play" size={14} />
            {friends.length ? 'Join' : 'Play'}
          </span>
        )}
        {friends.length > 0 && (
          <span className="game-tile-friends" aria-hidden="true">
            {friends.slice(0, 3).map((f) => (
              <Avatar key={f.id} src={f.headshot} name={f.displayName} size={24} />
            ))}
          </span>
        )}
      </span>
      <span className="game-tile-title">
        <span className="game-tile-name">
          <Highlight text={game.name} query={query} />
        </span>
        {friends.length > 0 && (
          <span className="game-tile-friendtag" title={friendsLine(friends)}>
            <span aria-hidden="true">·</span>
            {friends.length === 1 ? friends[0].displayName : `${friends.length} friends`}
          </span>
        )}
      </span>
      <span className="game-tile-line">{line ?? gameStats(game)}</span>
    </a>
  );
}
