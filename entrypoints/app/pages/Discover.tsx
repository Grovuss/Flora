import { useState } from 'react';
import {
  getExploreSorts,
  getGameCovers,
  getGames,
  getVotes,
  type GameDetails,
  type GameSummary,
} from '@/utils/roblox';
import { useSlopFilter } from '../antislop';
import { GameTile, useFriendsByUniverse } from '../components/GameTile';
import { ErrorState, Skeleton } from '../components/States';
import { useAsync, useTitle } from '../hooks';

interface Section {
  id: string;
  title: string;
  subtitle?: string;
  games: GameSummary[];
}

const ROW = 6;
const MAX_GENRES = 9;

const toSummary = (g: GameDetails): GameSummary => ({
  universeId: g.id,
  rootPlaceId: g.rootPlaceId,
  name: g.name,
  playerCount: g.playing,
  totalUpVotes: 0,
  totalDownVotes: 0,
});

function GameRow({
  section,
  covers,
  friendsIn,
  expanded,
  onToggle,
}: {
  section: Section;
  covers?: Map<number, string>;
  friendsIn: ReturnType<typeof useFriendsByUniverse>;
  expanded: boolean;
  onToggle?: () => void;
}) {
  // Friends' games are never filtered: if they're playing it, you'll want to see it.
  const filtered = useSlopFilter(
    section.id === 'friends' ? [] : section.games,
    covers,
    expanded ? section.games.length : ROW,
  );
  const games = section.id === 'friends' ? section.games : filtered.shown;
  const shown = expanded ? games : games.slice(0, ROW);
  const total = section.id === 'friends' ? section.games.length : filtered.total;
  if (!shown.length && filtered.hidden) return null;
  return (
    <section className="block">
      <div className="section-head">
        <h2>{section.title}</h2>
        {section.subtitle && <span className="muted section-sub">{section.subtitle}</span>}
        {filtered.hidden > 0 && <span className="slop-note">{filtered.hidden} hidden by anti-slop</span>}
        {onToggle && total > ROW && (
          <button className="section-link section-link-muted" onClick={onToggle}>
            {expanded ? 'Show less' : `See all ${total}`}
          </button>
        )}
      </div>
      <div className="game-tile-grid">
        {shown.map((g) => (
          <GameTile
            key={g.universeId}
            game={g}
            cover={covers?.get(g.universeId)}
            friends={friendsIn.get(g.universeId)}
            pending={filtered.pending.has(g.universeId)}
            playable
          />
        ))}
      </div>
    </section>
  );
}

export function Discover() {
  useTitle('Games');
  const friendsIn = useFriendsByUniverse();
  const sorts = useAsync(getExploreSorts, []);
  const friendIds = [...friendsIn.keys()];

  // Experiences friends are in right now aren't in Roblox's rows, so look them up.
  const friendGames = useAsync(async () => {
    const [details, votes] = await Promise.all([
      getGames(friendIds),
      getVotes(friendIds).catch(() => new Map<number, { upVotes: number; downVotes: number }>()),
    ]);
    return friendIds.flatMap((id) => {
      const d = details.get(id);
      if (!d) return [];
      const v = votes.get(id);
      return [{ ...toSummary(d), totalUpVotes: v?.upVotes ?? 0, totalDownVotes: v?.downVotes ?? 0 }];
    });
  }, [friendIds.sort().join(',')]);

  const allGames = new Map<number, GameSummary>();
  for (const g of friendGames.data ?? []) allGames.set(g.universeId, g);
  for (const s of sorts.data ?? [])
    for (const g of s.games) if (!allGames.has(g.universeId)) allGames.set(g.universeId, g);
  const idsKey = [...allGames.keys()].sort().join(',');

  const covers = useAsync(() => getGameCovers([...allGames.keys()]), [idsKey]);
  const genres = useAsync(async () => {
    const details = await getGames([...allGames.keys()]);
    return new Map([...details].map(([id, d]) => [id, d.genre_l1 || d.genre]));
  }, [idsKey]);

  const [genre, setGenre] = useState('All');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (sorts.error && !sorts.data) return <ErrorState path="/discover" what="Discover" />;

  // Genre chips come from the games on the page, most common first.
  const genreCounts = new Map<string, number>();
  for (const g of genres.data?.values() ?? []) {
    if (g && g !== 'All') genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
  }
  const genreList = [...genreCounts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_GENRES)
    .map(([g]) => g);

  const sections: Section[] =
    genre === 'All'
      ? [
          ...(friendGames.data?.length
            ? [
                {
                  id: 'friends',
                  title: 'Your friends play',
                  subtitle: 'Where your friends are right now',
                  games: [...friendGames.data].sort(
                    (a, b) =>
                      (friendsIn.get(b.universeId)?.length ?? 0) - (friendsIn.get(a.universeId)?.length ?? 0),
                  ),
                },
              ]
            : []),
          ...(sorts.data ?? []),
        ]
      : [
          {
            id: `genre:${genre}`,
            title: genre,
            subtitle: 'Sorted by players right now',
            games: [...allGames.values()]
              .filter((g) => genres.data?.get(g.universeId) === genre)
              .sort((a, b) => b.playerCount - a.playerCount),
          },
        ];

  return (
    <div className="discover">
      <header className="discover-head">
        <h1>Games</h1>
        <div className="chips" role="group" aria-label="Genre">
          {['All', ...genreList].map((g) => (
            <button key={g} className="chip" aria-pressed={genre === g} onClick={() => setGenre(g)}>
              {g}
            </button>
          ))}
        </div>
      </header>

      {sorts.loading &&
        Array.from({ length: 3 }, (_, i) => (
          <section className="block" key={i}>
            <Skeleton height={22} width={220} />
            <div className="game-tile-grid">
              {Array.from({ length: ROW }, (_, j) => (
                <Skeleton key={j} height={150} />
              ))}
            </div>
          </section>
        ))}

      {sections.map((s) => (
        <GameRow
          key={s.id}
          section={s}
          covers={covers.data}
          friendsIn={friendsIn}
          expanded={genre !== 'All' || expanded.has(s.id)}
          onToggle={genre === 'All' ? () => toggle(s.id) : undefined}
        />
      ))}
    </div>
  );
}
