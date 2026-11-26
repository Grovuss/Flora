import { useEffect, useRef, useState } from 'react';
import {
  getGameCovers,
  getGroupIcons,
  getHeadshots,
  playUrl,
  searchGames,
  searchGroups,
  searchUsers,
} from '@/utils/roblox';
import { formatCompact } from '../format';
import { statusLine, useFriends } from '../friends';
import { useAsync } from '../hooks';
import { parseRoute, searchPath, to } from '../router';
import { Avatar } from './Avatar';
import { gameStats, Highlight, useFriendsByUniverse } from './GameTile';
import { Icon } from './Icon';

const RECENT_KEY = 'flora.recentSearches';
const RECENT_MAX = 5;

function readRecent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((s) => typeof s === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function saveRecent(query: string) {
  try {
    const list = [query, ...readRecent().filter((q) => q.toLowerCase() !== query.toLowerCase())];
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {
    // Storage unavailable; recent searches just won't be remembered.
  }
}

type Kind = 'game' | 'person' | 'group' | 'recent';

interface Item {
  key: string;
  kind: Kind;
  text: string;
  meta?: string;
  tag?: string;
  thumb?: string;
  run: () => void;
}

const go = (path: string) => {
  location.href = to(path);
};

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** The top bar search: "/" to focus, a live dropdown, arrows to move, Enter to open. */
export function SearchBox({ path }: { path: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const [recent, setRecent] = useState(readRecent);
  const friends = useFriends();
  const friendsIn = useFriendsByUniverse();
  const q = query.trim();
  const dq = useDebounced(q, 200);

  // Show the current search in the box on a results page.
  useEffect(() => {
    const route = parseRoute(path);
    setQuery(route.name === 'search' ? route.query : '');
    setOpen(false);
  }, [path]);

  // "/" focuses search from anywhere that isn't a text field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const remote = useAsync(async () => {
    if (!dq) return null;
    const [games, users, groups] = await Promise.all([
      searchGames(dq)
        .then((p) => p.items.slice(0, 4))
        .catch(() => []),
      dq.length >= 3 ? searchUsers(dq, 10).catch(() => []) : Promise.resolve([]),
      dq.length >= 2
        ? searchGroups(dq, 10)
            .then((g) => g.slice(0, 2))
            .catch(() => [])
        : Promise.resolve([]),
    ]);
    const [covers, heads, icons] = await Promise.all([
      getGameCovers(games.map((g) => g.universeId)).catch(() => new Map<number, string>()),
      getHeadshots(users.map((u) => u.id)).catch(() => new Map<number, string>()),
      getGroupIcons(groups.map((g) => g.id)).catch(() => new Map<number, string>()),
    ]);
    return { query: dq, games, users, groups, covers, heads, icons };
  }, [dq]);

  const showResults = (text = q) => {
    if (!text) return;
    saveRecent(text);
    setRecent(readRecent());
    setOpen(false);
    input.current?.blur();
    go(searchPath(text, 'all'));
  };
  const close = () => {
    setOpen(false);
    input.current?.blur();
  };

  // Build the dropdown sections.
  const sections: { label: string; items: Item[] }[] = [];
  if (!q) {
    if (recent.length)
      sections.push({
        label: 'Recent searches',
        items: recent.map((r) => ({
          key: `recent:${r}`,
          kind: 'recent',
          text: r,
          run: () => {
            setQuery(r);
            setSel(0);
          },
        })),
      });
    const playing = [...friendsIn.entries()].slice(0, 3);
    if (playing.length)
      sections.push({
        label: 'Friends playing now',
        items: playing.flatMap(([universeId, list]) => {
          const p = list[0].presence;
          if (!p?.placeId) return [];
          const who =
            list.length === 1 ? list[0].displayName : `${list[0].displayName} and ${list.length - 1} more`;
          return [
            {
              key: `playing:${universeId}`,
              kind: 'game' as const,
              text: p.lastLocation || 'An experience',
              meta: `${who} ${list.length === 1 ? 'is' : 'are'} here`,
              tag: 'Join',
              run: () => {
                location.href = playUrl(p.placeId!, p.gameId);
              },
            },
          ];
        }),
      });
  } else {
    const r = remote.data?.query === dq ? remote.data : null;
    if (r?.games.length)
      sections.push({
        label: 'Games',
        items: r.games.map((g) => ({
          key: `game:${g.universeId}`,
          kind: 'game',
          text: g.name,
          meta: gameStats(g),
          tag: friendsIn.has(g.universeId) ? 'Friends play' : undefined,
          thumb: r.covers.get(g.universeId),
          run: () => go(`/games/${g.rootPlaceId}`),
        })),
      });

    // Friends first, then other people Roblox finds.
    const ql = q.toLowerCase();
    const myFriends = (friends.data ?? []).filter(
      (f) => f.displayName.toLowerCase().includes(ql) || f.name.toLowerCase().includes(ql),
    );
    const friendIds = new Set((friends.data ?? []).map((f) => f.id));
    const people: Item[] = [
      ...myFriends.map((f) => ({
        key: `person:${f.id}`,
        kind: 'person' as const,
        text: f.displayName,
        meta: `Friend · ${statusLine(f)}`,
        tag: 'Friend',
        thumb: f.headshot,
        run: () => go(`/users/${f.id}/profile`),
      })),
      ...(r?.users ?? [])
        .filter((u) => !friendIds.has(u.id))
        .map((u) => ({
          key: `person:${u.id}`,
          kind: 'person' as const,
          text: u.displayName,
          meta: `@${u.name}`,
          thumb: r!.heads.get(u.id),
          run: () => go(`/users/${u.id}/profile`),
        })),
    ].slice(0, 3);
    if (people.length) sections.push({ label: 'People', items: people });

    if (r?.groups.length)
      sections.push({
        label: 'Groups',
        items: r.groups.map((g) => ({
          key: `group:${g.id}`,
          kind: 'group',
          text: g.name,
          meta: `${formatCompact(g.memberCount)} members`,
          thumb: r.icons.get(g.id),
          run: () => go(`/communities/${g.id}`),
        })),
      });
  }

  const items = sections.flatMap((s) => s.items);
  const total = items.length + (q ? 1 : 0); // +1 for "See all results"
  const current = Math.min(sel, Math.max(total - 1, 0));
  const runAt = (i: number) => {
    if (i < items.length) {
      const item = items[i];
      if (item.kind !== 'recent') {
        if (q) saveRecent(q);
        close();
      }
      item.run();
    } else showResults();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setSel(Math.min(current + 1, total - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel(Math.max(current - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && total > 0) runAt(current);
      else showResults();
    } else if (e.key === 'Escape') {
      close();
    }
  };

  let index = 0;
  const optionId = (i: number) => `search-option-${i}`;
  const showDropdown = open && (total > 0 || (!!q && remote.loading));

  return (
    <div className="search-box">
      <form
        className="search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          showResults();
        }}
      >
        <Icon name="search" size={17} />
        <input
          ref={input}
          type="search"
          placeholder="Search games, people and groups"
          aria-label="Search games, people and groups"
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls="search-dropdown"
          aria-activedescendant={showDropdown && total ? optionId(current) : undefined}
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setSel(0);
          }}
          onFocus={() => {
            setOpen(true);
            setSel(0);
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
        <kbd aria-hidden="true" title="Press / anywhere to jump here">
          /
        </kbd>
      </form>

      {showDropdown && (
        <div className="search-dropdown" id="search-dropdown" role="listbox" aria-label="Suggestions">
          {sections.map((s) => (
            <div className="search-group" key={s.label} role="group" aria-label={s.label}>
              <span className="search-group-label">{s.label}</span>
              {s.items.map((item) => {
                const i = index++;
                return (
                  <div
                    key={item.key}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === current}
                    className="search-option"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      runAt(i);
                    }}
                    onMouseEnter={() => setSel(i)}
                  >
                    {item.kind === 'game' && (
                      <span className="search-thumb search-thumb-game">
                        {item.thumb && <img src={item.thumb} alt="" />}
                      </span>
                    )}
                    {item.kind === 'person' && (
                      <span className="search-thumb">
                        <Avatar src={item.thumb} name={item.text} size={30} />
                      </span>
                    )}
                    {item.kind === 'group' && (
                      <span className="search-thumb search-thumb-group">
                        {item.thumb && <img src={item.thumb} alt="" />}
                      </span>
                    )}
                    {item.kind === 'recent' && (
                      <span className="search-thumb search-thumb-recent" aria-hidden="true">
                        <Icon name="history" size={16} />
                      </span>
                    )}
                    <span className="search-option-text">
                      <span className="search-option-name">
                        <Highlight text={item.text} query={q} />
                      </span>
                      {item.meta && <span className="search-option-meta">{item.meta}</span>}
                    </span>
                    {item.tag && <span className="search-tag">{item.tag}</span>}
                  </div>
                );
              })}
            </div>
          ))}

          {q && total === 1 && remote.loading && <p className="search-loading">Searching…</p>}

          {q && (
            <div
              id={optionId(items.length)}
              role="option"
              aria-selected={current === items.length}
              className="search-option search-see-all"
              onMouseDown={(e) => {
                e.preventDefault();
                showResults();
              }}
              onMouseEnter={() => setSel(items.length)}
            >
              <span className="search-option-text">See all results for “{q}”</span>
              <kbd aria-hidden="true">↵</kbd>
            </div>
          )}

          <div className="search-hints" aria-hidden="true">
            <span>↑ ↓ to move</span>
            <span>↵ to open</span>
            <span>esc to close</span>
          </div>
        </div>
      )}
    </div>
  );
}
