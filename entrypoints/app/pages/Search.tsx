import { useEffect, useState } from 'react';
import {
  getGameCovers,
  getGroupIcons,
  getHeadshots,
  robloxUrl,
  searchGames,
  searchGroups,
  searchUsers,
  sendFriendRequest,
  type GroupSummary,
} from '@/utils/roblox';
import { useSlopFilter } from '../antislop';
import { Avatar } from '../components/Avatar';
import { GameTile, Highlight, useFriendsByUniverse } from '../components/GameTile';
import { LoadMore, usePaged } from '../components/Paging';
import { Skeleton } from '../components/States';
import { formatCompact } from '../format';
import { joinHref, statusLine, statusOf, useFriends, type Friend } from '../friends';
import { useAsync, useTitle } from '../hooks';
import { SEARCH_TABS, searchPath, to, type SearchTab } from '../router';

/** How many of each kind the All tab shows before "See all". */
const PREVIEW = { games: 6, people: 4, groups: 3 };

interface Person extends Friend {
  isFriend: boolean;
}

/** Friends who match come first, then everyone else Roblox finds. */
function usePeopleResults(query: string) {
  const friends = useFriends();
  const q = query.toLowerCase();
  const myFriends: Person[] = (friends.data ?? [])
    .filter((f) => f.displayName.toLowerCase().includes(q) || f.name.toLowerCase().includes(q))
    .map((f) => ({ ...f, isFriend: true }));
  const friendIds = new Set((friends.data ?? []).map((f) => f.id));

  const others = useAsync(async (): Promise<Person[]> => {
    if (query.length < 3) return [];
    const users = (await searchUsers(query, 50)).filter((u) => !friendIds.has(u.id));
    const heads = await getHeadshots(users.map((u) => u.id)).catch(() => new Map<number, string>());
    return users.map((u) => ({ ...u, headshot: heads.get(u.id), isFriend: false }));
  }, [query, friends.loading]);

  return {
    loading: others.loading,
    error: others.error,
    items: [...myFriends, ...(others.data ?? [])],
  };
}

function AddFriend({ person }: { person: Person }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  if (state === 'failed') {
    // Roblox sometimes wants a captcha, which only its own site can show.
    return (
      <a className="button button-quiet button-xs" href={robloxUrl(`/users/${person.id}/profile`)}>
        Add on Roblox
      </a>
    );
  }
  return (
    <button
      className="button button-quiet button-xs"
      disabled={state !== 'idle'}
      onClick={async () => {
        setState('sending');
        try {
          await sendFriendRequest(person.id);
          setState('sent');
        } catch {
          setState('failed');
        }
      }}
    >
      {state === 'sent' ? 'Request sent' : state === 'sending' ? 'Sending…' : 'Add friend'}
    </button>
  );
}

function PersonResult({ person, query }: { person: Person; query: string }) {
  const join = person.isFriend ? joinHref(person) : null;
  return (
    <div className="person-card">
      <a className="person-main" href={to(`/users/${person.id}/profile`)}>
        <Avatar src={person.headshot} name={person.displayName} size={52} status={statusOf(person)} />
        <span className="friend-text">
          <span className="friend-name result-name">
            <Highlight text={person.displayName} query={query} />
          </span>
          <span className="friend-line">
            {person.isFriend ? `Friend · ${statusLine(person)}` : `@${person.name}`}
          </span>
        </span>
      </a>
      {join ? (
        <a className="button button-accent button-xs" href={join}>
          Join
        </a>
      ) : person.isFriend ? (
        <a className="button button-quiet button-xs" href={to(`/users/${person.id}/profile`)}>
          Profile
        </a>
      ) : (
        <AddFriend person={person} />
      )}
    </div>
  );
}

function GroupResult({ group, icon, query }: { group: GroupSummary; icon?: string; query: string }) {
  return (
    <a className="group-card" href={to(`/communities/${group.id}`)}>
      <span className="group-icon group-icon-sm">{icon && <img src={icon} alt="" />}</span>
      <span className="group-text">
        <span className="group-name result-name">
          <Highlight text={group.name} query={query} />
        </span>
        <span className="group-sub">{formatCompact(group.memberCount)} members</span>
      </span>
    </a>
  );
}

function ResultSection({
  title,
  count,
  onSeeAll,
  children,
}: {
  title: string;
  count: string;
  onSeeAll?: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="block">
      <div className="section-head">
        <h2>{title}</h2>
        <span className="muted section-sub">{count}</span>
        {onSeeAll && (
          <button className="section-link section-link-muted" onClick={onSeeAll}>
            See all
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

const noun = (n: number, one: string, many: string, more = false) =>
  `${formatCompact(n)}${more ? '+' : ''} ${n === 1 && !more ? one : many}`;

export function Search({ query, initialTab }: { query: string; initialTab: SearchTab }) {
  useTitle(`“${query}”`);
  const [tab, setTab] = useState<SearchTab>(initialTab);
  useEffect(() => setTab(initialTab), [initialTab, query]);

  const friendsIn = useFriendsByUniverse();
  const games = usePaged((cursor) => searchGames(query, cursor), [query]);
  const people = usePeopleResults(query);
  const groups = useAsync(async () => {
    if (query.length < 2) return [];
    const list = await searchGroups(query, 50);
    const icons = await getGroupIcons(list.map((g) => g.id)).catch(() => new Map<number, string>());
    return list.map((g) => ({ group: g, icon: icons.get(g.id) }));
  }, [query]);

  const gameList = games.data ?? [];
  const covers = useAsync(
    () => getGameCovers(gameList.map((g) => g.universeId)),
    [gameList.map((g) => g.universeId).join(',')],
  );

  const all0 = tab === 'all';
  const slop = useSlopFilter(gameList, covers.data, all0 ? PREVIEW.games : gameList.length);

  const choose = (next: SearchTab) => {
    setTab(next);
    history.replaceState(null, '', to(searchPath(query, next)));
  };

  const counts = {
    games: slop.total,
    people: people.items.length,
    groups: groups.data?.length ?? 0,
  };
  const label: Record<SearchTab, string> = {
    all: `All · ${formatCompact(counts.games + counts.people + counts.groups)}${games.hasMore ? '+' : ''}`,
    games: `Games · ${formatCompact(counts.games)}${games.hasMore ? '+' : ''}`,
    people: `People · ${formatCompact(counts.people)}`,
    groups: `Groups · ${formatCompact(counts.groups)}`,
  };

  const all = tab === 'all';
  const loading = games.loading || people.loading || groups.loading;
  const empty = !loading && counts.games + counts.people + counts.groups === 0;
  const show = (kind: keyof typeof counts) => (all || tab === kind) && counts[kind] > 0;

  return (
    <div className="discover">
      <header className="results-head">
        <h1>Results for “{query}”</h1>
        {!loading && (
          <span className="muted">
            {[
              noun(counts.games, 'game', 'games', games.hasMore),
              noun(counts.people, 'person', 'people'),
              noun(counts.groups, 'group', 'groups'),
            ].join(' · ')}
          </span>
        )}
      </header>

      <div className="tabs" role="tablist" aria-label="Result types">
        {SEARCH_TABS.map((t) => (
          <button key={t} role="tab" className="tab" aria-selected={tab === t} onClick={() => choose(t)}>
            {label[t]}
          </button>
        ))}
      </div>

      {loading && counts.games + counts.people + counts.groups === 0 && (
        <div className="game-tile-grid">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} height={150} />
          ))}
        </div>
      )}

      {show('games') && (
        <ResultSection
          title="Games"
          count={
            all && counts.games > PREVIEW.games
              ? `Showing ${PREVIEW.games} of ${counts.games}${games.hasMore ? '+' : ''}`
              : noun(counts.games, 'game', 'games', games.hasMore)
          }
          onSeeAll={all && counts.games > PREVIEW.games ? () => choose('games') : undefined}
        >
          <div className="game-tile-grid">
            {slop.shown.map((g) => (
              <GameTile
                key={g.universeId}
                game={g}
                cover={covers.data?.get(g.universeId)}
                friends={friendsIn.get(g.universeId)}
                query={query}
                pending={slop.pending.has(g.universeId)}
                playable
              />
            ))}
          </div>
          {slop.hidden > 0 && <p className="slop-note">{slop.hidden} hidden by anti-slop</p>}
          {!all && <LoadMore list={games} />}
        </ResultSection>
      )}

      {show('people') && (
        <ResultSection
          title="People"
          count={noun(counts.people, 'person', 'people')}
          onSeeAll={all && counts.people > PREVIEW.people ? () => choose('people') : undefined}
        >
          <div className="result-people">
            {(all ? people.items.slice(0, PREVIEW.people) : people.items).map((p) => (
              <PersonResult key={p.id} person={p} query={query} />
            ))}
          </div>
        </ResultSection>
      )}

      {show('groups') && groups.data && (
        <ResultSection
          title="Groups"
          count={noun(counts.groups, 'group', 'groups')}
          onSeeAll={all && counts.groups > PREVIEW.groups ? () => choose('groups') : undefined}
        >
          <div className="result-groups">
            {(all ? groups.data.slice(0, PREVIEW.groups) : groups.data).map(({ group, icon }) => (
              <GroupResult key={group.id} group={group} icon={icon} query={query} />
            ))}
          </div>
        </ResultSection>
      )}

      {!loading && !all && counts[tab as keyof typeof counts] === 0 && !empty && (
        <p className="tab-note">
          No {tab} match “{query}”.
        </p>
      )}

      {empty && (
        <div className="empty-results">
          <strong>Nothing matches “{query}”</strong>
          <span className="muted">Check the spelling or try a shorter word.</span>
        </div>
      )}
    </div>
  );
}
