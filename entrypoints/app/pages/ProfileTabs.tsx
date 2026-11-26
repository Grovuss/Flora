import { useEffect, useState } from 'react';
import {
  canViewInventory,
  getAssetDetails,
  getAssetThumbnails,
  getBadgeAwardedDates,
  getBadgeIcons,
  getBundleThumbnails,
  getCreatedItems,
  getCurrentlyWearing,
  getFavoriteGames,
  getFavoriteItems,
  getFollows,
  getFriends,
  getGameCovers,
  getGamePassIcons,
  getGames,
  getGroupIcons,
  getHeadshots,
  getInventory,
  getOutfits,
  getOutfitThumbnails,
  getOwnedBundles,
  getOwnedPasses,
  getPresences,
  getUniversePasses,
  getUserBadges,
  getUserGames,
  getUserGroups,
  type AssetDetails,
  type FavoriteGame,
  type GameDetails,
  type Page,
  type UserSummary,
} from '@/utils/roblox';
import { Avatar } from '../components/Avatar';
import { CoverCard } from '../components/GameCard';
import { Icon } from '../components/Icon';
import { Skeleton } from '../components/States';
import { formatAgo, formatCompact, formatDate } from '../format';
import { FloraBadge, ThoughtBubble, useWantProfiles } from '../flora';
import { joinHref, statusLine, statusOf, useFriends, type Friend } from '../friends';
import { LoadMore, usePaged, type Paged } from '../components/Paging';
import { useAsync, type AsyncState } from '../hooks';
import { to } from '../router';

/* ---------- Shared bits ---------- */

export function TabState<T>({
  state,
  empty,
  isEmpty,
  skeleton,
  children,
}: {
  state: AsyncState<T>;
  empty: string;
  isEmpty: (data: T) => boolean;
  skeleton: React.ReactNode;
  children: (data: T) => React.ReactNode;
}) {
  if (state.loading) return <>{skeleton}</>;
  if (state.error || state.data === undefined)
    return <p className="tab-note">Roblox didn't send this back. It may be private.</p>;
  if (isEmpty(state.data)) return <p className="tab-note">{empty}</p>;
  return <>{children(state.data)}</>;
}

export const skeletons = (className: string, n: number, height: number) => (
  <div className={className}>
    {Array.from({ length: n }, (_, i) => (
      <Skeleton key={i} height={height} />
    ))}
  </div>
);

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${formatCompact(n)} ${n === 1 ? one : many}`;

/** "86", or "100+" when there are more pages. */
const countLabel = (n: number, more: boolean) => `${formatCompact(n)}${more ? '+' : ''}`;

/** A square thumbnail tile with a name and a small second line. */
export function Tile({
  href,
  thumb,
  name,
  sub,
}: {
  href: string;
  thumb?: string;
  name: string;
  sub?: string;
}) {
  return (
    <a className="tile" href={href} title={name}>
      <span className="tile-thumb">{thumb && <img src={thumb} alt="" loading="lazy" />}</span>
      <span className="tile-name">{name}</span>
      {sub && <span className="tile-sub">{sub}</span>}
    </a>
  );
}

interface Option<T extends string> {
  id: T;
  label: string;
}

export function Chips<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Option<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} className="chip" aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Select<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Option<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <select
      className="select"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
    >
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function SearchField({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <label className="search-field">
      <Icon name="search" size={15} />
      <input
        type="search"
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export const matches = (query: string, ...fields: (string | undefined)[]) => {
  const q = query.trim().toLowerCase();
  return !q || fields.some((f) => f?.toLowerCase().includes(q));
};

/* ---------- Things: assets, bundles and passes in one grid ---------- */

type ThingKind = 'asset' | 'bundle' | 'pass';

export interface Thing {
  kind: ThingKind;
  id: number;
  name: string;
  type?: string;
  /** Already known (from the item cache), so it isn't looked up again. */
  thumb?: string;
}

const thingKey = (t: Thing) => `${t.kind}:${t.id}`;

/** Items, bundles and passes all open Flora's own pages. */
const thingHref = (t: Thing) =>
  to(
    t.kind === 'pass' ? `/game-pass/${t.id}` : t.kind === 'bundle' ? `/bundles/${t.id}` : `/catalog/${t.id}`,
  );

/** Thumbnails for every thing, plus item types for assets that came without one. */
function useThingExtras(things: Thing[]) {
  const key = things.map(thingKey).join(',');
  return useAsync(async () => {
    const ids = (kind: ThingKind) => things.filter((t) => t.kind === kind && !t.thumb).map((t) => t.id);
    const untyped = things.filter((t) => t.kind === 'asset' && !t.type).map((t) => t.id);
    const [assets, bundles, passes, details] = await Promise.all([
      getAssetThumbnails(ids('asset')).catch(() => new Map<number, string>()),
      getBundleThumbnails(ids('bundle')).catch(() => new Map<number, string>()),
      getGamePassIcons(ids('pass')).catch(() => new Map<number, string>()),
      getAssetDetails(untyped).catch(() => new Map<number, AssetDetails>()),
    ]);
    const thumbs = new Map<string, string>();
    for (const t of things) {
      const map = t.kind === 'asset' ? assets : t.kind === 'bundle' ? bundles : passes;
      const url = map.get(t.id);
      if (url) thumbs.set(thingKey(t), url);
    }
    return { thumbs, details };
  }, [key]);
}

/** Thumbnails load for the whole list once; `query` only hides tiles. */
export function ThingGrid({ things, query = '' }: { things: Thing[]; query?: string }) {
  const extras = useThingExtras(things);
  const shown = things.filter((t) => matches(query, t.name));
  if (!shown.length) return <p className="tab-note">No items match "{query}".</p>;
  return (
    <div className="tile-grid">
      {shown.map((t) => (
        <Tile
          key={thingKey(t)}
          href={thingHref(t)}
          thumb={t.thumb ?? extras.data?.thumbs.get(thingKey(t))}
          name={t.name}
          sub={
            t.type ??
            (t.kind === 'asset'
              ? extras.data?.details.get(t.id)?.type
              : t.kind === 'bundle'
                ? 'Bundle'
                : 'Pass')
          }
        />
      ))}
    </div>
  );
}

/** Experiences with a screenshot plus the stats the /v2 lists leave out. */
async function withCovers(games: FavoriteGame[]) {
  const ids = games.map((g) => g.id);
  const [covers, details] = await Promise.all([
    getGameCovers(ids).catch(() => new Map<number, string>()),
    getGames(ids).catch(() => new Map<number, GameDetails>()),
  ]);
  return games.map((g) => {
    const d = details.get(g.id);
    return {
      ...g,
      cover: covers.get(g.id),
      visits: d?.visits ?? g.placeVisits ?? 0,
      favorites: d?.favoritedCount,
      updated: d?.updated,
      creator: d?.creator.name,
    };
  });
}

/* ---------- People (side column + Friends tab) ---------- */

export type PeopleKind = 'friends' | 'followers' | 'followings';

const RANK: Record<string, number> = { ingame: 0, studio: 1, online: 2 };

/** Friends, followers or following, with headshots and presence, active people first. */
export function usePeople(userId: number, kind: PeopleKind, isMe: boolean): Paged<Friend> {
  const mine = useFriends();
  const useMine = isMe && kind === 'friends';
  const other = usePaged<Friend>(
    async (cursor) => {
      if (useMine) return { items: [], next: null };
      const page: Page<UserSummary> =
        kind === 'friends'
          ? { items: await getFriends(userId), next: null }
          : await getFollows(userId, kind, cursor);
      const ids = page.items.map((p) => p.id);
      const [heads, presences] = await Promise.all([
        getHeadshots(ids),
        getPresences(ids).catch(() => new Map()),
      ]);
      const items: Friend[] = page.items.map((p) => ({
        ...p,
        headshot: heads.get(p.id),
        presence: presences.get(p.id),
      }));
      if (kind === 'friends')
        items.sort((a, b) => (RANK[statusOf(a) ?? ''] ?? 3) - (RANK[statusOf(b) ?? ''] ?? 3));
      return { items, next: page.next };
    },
    [userId, kind, useMine],
  );
  if (!useMine) return other;
  return { ...mine, hasMore: false, loadingMore: false, loadMore: () => {}, reload: () => {} };
}

function PersonCard({ person }: { person: Friend }) {
  const join = joinHref(person);
  return (
    <div className="person-card">
      <a className="person-main" href={to(`/users/${person.id}/profile`)}>
        <Avatar src={person.headshot} name={person.displayName} size={48} status={statusOf(person)} />
        <span className="friend-text">
          <ThoughtBubble userId={person.id} />
          <span className="friend-name">
            {person.displayName}
            <FloraBadge userId={person.id} size={14} />
          </span>
          <span className="friend-line">{statusLine(person)}</span>
        </span>
      </a>
      {join && (
        <a className="button button-accent button-xs" href={join}>
          Join
        </a>
      )}
    </div>
  );
}

/* ---------- Overview ---------- */

async function loadShowcase(userId: number) {
  const made = await getUserGames(userId).catch(() => [] as FavoriteGame[]);
  const source = made.length ? made : await getFavoriteGames(userId).catch(() => [] as FavoriteGame[]);
  return { fromCreations: made.length > 0, games: await withCovers(source.slice(0, 4)) };
}

async function loadWearing(userId: number) {
  const ids = await getCurrentlyWearing(userId);
  const [thumbs, details] = await Promise.all([
    getAssetThumbnails(ids),
    getAssetDetails(ids).catch(() => new Map<number, AssetDetails>()),
  ]);
  return ids.map((id) => ({ id, thumb: thumbs.get(id), ...details.get(id) }));
}

/** Two rows of six, the last slot turning into "+N more". */
const WEARING_PREVIEW = 11;

/** The games they made (or, failing that, favorited), as wide cards. */
export function ShowcaseSection({ userId, isMe }: { userId: number; isMe: boolean }) {
  const showcase = useAsync(() => loadShowcase(userId), [userId]);
  return (
    <>
      {showcase.loading && skeletons('cover-grid-4', 4, 150)}
      {showcase.data && showcase.data.games.length > 0 && (
        <section className="block">
          <div className="section-head">
            <h2>Showcase</h2>
            <span className="muted">
              From {isMe ? 'your' : 'their'} {showcase.data.fromCreations ? 'creations' : 'favorites'}
            </span>
          </div>
          <div className="cover-grid-4">
            {showcase.data.games.map((g) => (
              <CoverCard
                key={g.id}
                placeId={g.rootPlace.id}
                name={g.name}
                cover={g.cover}
                meta={
                  showcase.data!.fromCreations
                    ? g.updated && `Updated ${formatAgo(g.updated)}`
                    : g.creator && `by ${g.creator}`
                }
              />
            ))}
          </div>
        </section>
      )}
    </>
  );
}

export function WearingSection({ userId }: { userId: number }) {
  const wearing = useAsync(() => loadWearing(userId), [userId]);
  const [allWorn, setAllWorn] = useState(false);
  return (
    <section className="block">
      <div className="section-head">
        <h2>Currently wearing</h2>
        {wearing.data && <span className="muted">{plural(wearing.data.length, 'item')}</span>}
      </div>
      <TabState
        state={wearing}
        empty="Nothing equipped."
        isEmpty={(d) => d.length === 0}
        skeleton={skeletons('tile-grid', 6, 150)}
      >
        {(items) => {
          const clipped = !allWorn && items.length > WEARING_PREVIEW + 1;
          const shown = clipped ? items.slice(0, WEARING_PREVIEW) : items;
          return (
            <div className="tile-grid">
              {shown.map((item) => (
                <Tile
                  key={item.id}
                  href={to(`/catalog/${item.id}`)}
                  thumb={item.thumb}
                  name={item.name ?? 'Item'}
                  sub={item.type}
                />
              ))}
              {clipped && (
                <button className="tile-more" onClick={() => setAllWorn(true)}>
                  +{items.length - WEARING_PREVIEW} more
                </button>
              )}
            </div>
          );
        }}
      </TabState>
    </section>
  );
}

/* ---------- Creations ---------- */

type CreationKind = 'experiences' | 'clothing' | 'accessories' | 'bundles' | 'other' | 'passes';
type CreationSort = 'visits' | 'updated' | 'favorites';

const CREATION_SORTS: Option<CreationSort>[] = [
  { id: 'visits', label: 'Most visited' },
  { id: 'updated', label: 'Recently updated' },
  { id: 'favorites', label: 'Most favorited' },
];

const CLOTHING_TYPES = new Set([2, 11, 12, 64, 65, 66, 67, 68, 69, 70, 71, 72]);
const ACCESSORY_TYPES = new Set([8, 41, 42, 43, 44, 45, 46, 47, 57, 58, 76, 77]);

/** Game passes sold in their experiences (first 25 experiences). */
async function loadPasses(games: FavoriteGame[]): Promise<Thing[]> {
  const lists = await Promise.all(games.slice(0, 25).map((g) => getUniversePasses(g.id).catch(() => [])));
  return lists.flat().map((p) => ({ kind: 'pass', id: p.id, name: p.name, type: 'Pass' }));
}

export function CreationsTab({ userId }: { userId: number }) {
  const games = useAsync(async () => withCovers(await getUserGames(userId)), [userId]);
  const items = usePaged((cursor) => getCreatedItems(userId, cursor), [userId]);
  const passes = useAsync(async () => (games.data ? loadPasses(games.data) : []), [games.data]);
  const [kind, setKind] = useState<CreationKind>('experiences');
  const [sort, setSort] = useState<CreationSort>('visits');

  const created = items.data ?? [];
  const groups: Record<Exclude<CreationKind, 'experiences' | 'passes'>, Thing[]> = {
    clothing: [],
    accessories: [],
    bundles: [],
    other: [],
  };
  for (const item of created) {
    const thing: Thing = {
      kind: item.itemType === 'Bundle' ? 'bundle' : 'asset',
      id: item.id,
      name: item.name,
      type: item.type,
    };
    const group =
      item.itemType === 'Bundle'
        ? 'bundles'
        : CLOTHING_TYPES.has(item.assetType ?? 0)
          ? 'clothing'
          : ACCESSORY_TYPES.has(item.assetType ?? 0)
            ? 'accessories'
            : 'other';
    groups[group].push(thing);
  }

  const options: Option<CreationKind>[] = [
    { id: 'experiences', label: `Experiences${games.data ? ` · ${games.data.length}` : ''}` },
    ...(['clothing', 'accessories', 'bundles', 'other'] as const)
      .filter((k) => groups[k].length > 0)
      .map((k) => ({
        id: k,
        label: `${k[0].toUpperCase()}${k.slice(1)} · ${countLabel(groups[k].length, items.hasMore)}`,
      })),
    ...(passes.data?.length ? [{ id: 'passes' as const, label: `Passes · ${passes.data.length}` }] : []),
  ];

  return (
    <>
      <div className="tab-bar">
        <Chips label="Creation type" options={options} value={kind} onChange={setKind} />
        {kind === 'experiences' && (
          <Select label="Sort creations" options={CREATION_SORTS} value={sort} onChange={setSort} />
        )}
      </div>

      {kind === 'experiences' && (
        <TabState
          state={games}
          empty="No public experiences yet."
          isEmpty={(d) => d.length === 0}
          skeleton={skeletons('cover-grid-3', 6, 190)}
        >
          {(list) => (
            <div className="cover-grid-3">
              {[...list]
                .sort((a, b) =>
                  sort === 'updated'
                    ? (b.updated ?? '').localeCompare(a.updated ?? '')
                    : sort === 'favorites'
                      ? (b.favorites ?? 0) - (a.favorites ?? 0)
                      : b.visits - a.visits,
                )
                .map((g) => (
                  <CoverCard
                    key={g.id}
                    placeId={g.rootPlace.id}
                    name={g.name}
                    cover={g.cover}
                    meta={[
                      plural(g.visits, 'visit'),
                      g.favorites !== undefined && plural(g.favorites, 'favorite'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                ))}
            </div>
          )}
        </TabState>
      )}

      {kind === 'passes' && passes.data && <ThingGrid things={passes.data} />}

      {kind !== 'experiences' && kind !== 'passes' && (
        <>
          <ThingGrid things={groups[kind]} />
          <LoadMore list={items} />
        </>
      )}
    </>
  );
}

/* ---------- Badges ---------- */

type BadgeSort = 'recent' | 'oldest' | 'name';

const BADGE_SORTS: Option<BadgeSort>[] = [
  { id: 'recent', label: 'Recently earned' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'name', label: 'Name' },
];

export function BadgesTab({ userId }: { userId: number }) {
  const badges = usePaged(
    async (cursor) => {
      const page = await getUserBadges(userId, cursor);
      const ids = page.items.map((b) => b.id);
      const [icons, dates] = await Promise.all([
        getBadgeIcons(ids),
        getBadgeAwardedDates(userId, ids).catch(() => new Map<number, string>()),
      ]);
      return {
        next: page.next,
        items: page.items.map((b) => ({ ...b, icon: icons.get(b.id), earned: dates.get(b.id) })),
      };
    },
    [userId],
  );
  const [game, setGame] = useState('all');
  const [sort, setSort] = useState<BadgeSort>('recent');

  return (
    <TabState
      state={badges}
      empty="No badges yet."
      isEmpty={(d) => d.length === 0}
      skeleton={skeletons('badge-grid', 12, 170)}
    >
      {(list) => {
        const games = new Map<string, string>();
        for (const b of list)
          if (b.awardingUniverse) games.set(String(b.awardingUniverse.id), b.awardingUniverse.name);
        const gameOptions: Option<string>[] = [
          { id: 'all', label: 'All games' },
          ...[...games].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
        ];
        const shown = list
          .filter((b) => game === 'all' || String(b.awardingUniverse?.id) === game)
          .sort((a, b) =>
            sort === 'name'
              ? a.name.localeCompare(b.name)
              : (sort === 'recent' ? -1 : 1) * (a.earned ?? '').localeCompare(b.earned ?? ''),
          );
        return (
          <>
            <div className="tab-bar">
              <span className="tab-count">
                <strong>{countLabel(list.length, badges.hasMore)}</strong> badges
                {games.size > 0 && ` from ${plural(games.size, 'game')}`}
              </span>
              <Select label="Filter by game" options={gameOptions} value={game} onChange={setGame} />
              <Select label="Sort badges" options={BADGE_SORTS} value={sort} onChange={setSort} />
            </div>
            <div className="badge-grid">
              {shown.map((b) => (
                <a
                  key={b.id}
                  className="badge-card"
                  href={to(`/badges/${b.id}`)}
                  title={b.description ?? b.name}
                >
                  <span className="badge-icon">{b.icon && <img src={b.icon} alt="" loading="lazy" />}</span>
                  <span className="badge-name">{b.name}</span>
                  {b.awardingUniverse && <span className="badge-game">{b.awardingUniverse.name}</span>}
                  {b.earned && <span className="badge-date">{formatDate(b.earned)}</span>}
                </a>
              ))}
            </div>
            <LoadMore list={badges} />
          </>
        );
      }}
    </TabState>
  );
}

/* ---------- Groups ---------- */

export function GroupsTab({ userId }: { userId: number }) {
  const state = useAsync(async () => {
    const groups = await getUserGroups(userId);
    const icons = await getGroupIcons(groups.map((g) => g.group.id));
    return groups.map((g) => ({ ...g, icon: icons.get(g.group.id) }));
  }, [userId]);

  return (
    <TabState
      state={state}
      empty="Not in any groups."
      isEmpty={(d) => d.length === 0}
      skeleton={skeletons('group-grid', 6, 90)}
    >
      {(groups) => (
        <>
          <span className="tab-count">
            Member of <strong>{groups.length}</strong> {groups.length === 1 ? 'group' : 'groups'}
          </span>
          <div className="group-grid">
            {groups.map((g) => (
              <a key={g.group.id} className="group-card" href={to(`/communities/${g.group.id}`)}>
                <span className="group-icon">{g.icon && <img src={g.icon} alt="" />}</span>
                <span className="group-text">
                  <span className="group-name">
                    {g.group.name}
                    {g.group.hasVerifiedBadge && (
                      <span className="verified" title="Verified">
                        <Icon name="verified" size={14} />
                      </span>
                    )}
                  </span>
                  <span className="group-sub">
                    {g.role.name} · {formatCompact(g.group.memberCount)} members
                  </span>
                </span>
                {g.isPrimaryGroup && <span className="pill">Primary</span>}
              </a>
            ))}
          </div>
        </>
      )}
    </TabState>
  );
}

/* ---------- Favorites ---------- */

type FavoriteKind = 'games' | 'items' | 'outfits';

/** Asset types Roblox keeps favorites for: accessories, clothing, body, gear, emotes. */
const FAVORITE_ITEM_TYPES = [
  8, 41, 42, 43, 44, 45, 46, 47, 2, 11, 12, 64, 65, 66, 67, 68, 69, 70, 71, 72, 18, 17, 19, 61,
];

export function FavoritesTab({ userId }: { userId: number }) {
  const [kind, setKind] = useState<FavoriteKind>('games');
  const [seenItems, setSeenItems] = useState(false);
  const games = useAsync(async () => withCovers(await getFavoriteGames(userId)), [userId]);
  const outfits = useAsync(async () => {
    const list = await getOutfits(userId);
    const thumbs = await getOutfitThumbnails(list.map((o) => o.id));
    return list.map((o) => ({ ...o, thumb: thumbs.get(o.id) }));
  }, [userId]);
  // Items take one request per item type, so they load the first time the chip is opened.
  const items = useAsync(async (): Promise<Thing[]> => {
    if (!seenItems) return [];
    const lists = await Promise.all(
      FAVORITE_ITEM_TYPES.map((t) => getFavoriteItems(userId, t).catch(() => [])),
    );
    return lists.flat().map((i) => ({ kind: 'asset', id: i.id, name: i.name, type: i.type }));
  }, [userId, seenItems]);

  const choose = (next: FavoriteKind) => {
    if (next === 'items') setSeenItems(true);
    setKind(next);
  };
  const count = (list?: unknown[], ready = true) => (list && ready ? ` · ${list.length}` : '');

  return (
    <>
      <Chips
        label="Favorite type"
        value={kind}
        onChange={choose}
        options={[
          { id: 'games', label: `Games${count(games.data)}` },
          { id: 'items', label: `Items${count(items.data, seenItems && !items.loading)}` },
          { id: 'outfits', label: `Outfits${count(outfits.data)}` },
        ]}
      />
      {kind === 'games' && (
        <TabState
          state={games}
          empty="No favorite games yet."
          isEmpty={(d) => d.length === 0}
          skeleton={skeletons('cover-grid-4', 8, 150)}
        >
          {(list) => (
            <div className="cover-grid-4">
              {list.map((g) => (
                <CoverCard
                  key={g.id}
                  placeId={g.rootPlace.id}
                  name={g.name}
                  cover={g.cover}
                  meta={g.creator ? `by ${g.creator}` : undefined}
                />
              ))}
            </div>
          )}
        </TabState>
      )}
      {kind === 'items' && (
        <TabState
          state={items}
          empty="No favorite items yet."
          isEmpty={(d) => d.length === 0}
          skeleton={skeletons('tile-grid', 12, 150)}
        >
          {(list) => <ThingGrid things={list} />}
        </TabState>
      )}
      {kind === 'outfits' && (
        <TabState
          state={outfits}
          empty="No saved outfits."
          isEmpty={(d) => d.length === 0}
          skeleton={skeletons('tile-grid', 6, 150)}
        >
          {(list) => (
            <div className="tile-grid">
              {list.map((o) => (
                <Tile key={o.id} href={to('/my/avatar')} thumb={o.thumb} name={o.name} sub="Outfit" />
              ))}
            </div>
          )}
        </TabState>
      )}
    </>
  );
}

/* ---------- Inventory ---------- */

interface InventoryKindDef {
  id: string;
  label: string;
  load: (userId: number, cursor: string | null) => Promise<Page<Thing>>;
}

const assetKind = (id: string, label: string, types: string[]): InventoryKindDef => ({
  id,
  label,
  load: async (userId, cursor) => {
    const page = await getInventory(userId, types, cursor);
    return {
      next: page.next,
      items: page.items.map((i) => ({ kind: 'asset', id: i.assetId, name: i.name })),
    };
  },
});

const INVENTORY_KINDS: InventoryKindDef[] = [
  assetKind('accessories', 'Accessories', [
    'Hat',
    'HairAccessory',
    'FaceAccessory',
    'NeckAccessory',
    'ShoulderAccessory',
    'FrontAccessory',
    'BackAccessory',
    'WaistAccessory',
    'EyebrowAccessory',
    'EyelashAccessory',
  ]),
  assetKind('clothing', 'Clothing', [
    'Shirt',
    'Pants',
    'TShirt',
    'TShirtAccessory',
    'ShirtAccessory',
    'PantsAccessory',
    'JacketAccessory',
    'SweaterAccessory',
    'ShortsAccessory',
    'DressSkirtAccessory',
    'LeftShoeAccessory',
    'RightShoeAccessory',
  ]),
  {
    id: 'bundles',
    label: 'Bundles',
    load: async (userId, cursor) => {
      const page = await getOwnedBundles(userId, cursor);
      return {
        next: page.next,
        items: page.items.map((b) => ({ kind: 'bundle', id: b.id, name: b.name, type: 'Bundle' })),
      };
    },
  },
  assetKind('body', 'Body', ['Torso', 'RightArm', 'LeftArm', 'LeftLeg', 'RightLeg']),
  assetKind('heads', 'Heads', ['Head', 'DynamicHead']),
  assetKind('faces', 'Faces', ['Face']),
  assetKind('animations', 'Animations', [
    'ClimbAnimation',
    'FallAnimation',
    'IdleAnimation',
    'JumpAnimation',
    'RunAnimation',
    'SwimAnimation',
    'WalkAnimation',
    'MoodAnimation',
  ]),
  assetKind('emotes', 'Emotes', ['EmoteAnimation']),
  assetKind('gear', 'Gear', ['Gear']),
  {
    id: 'passes',
    label: 'Passes',
    load: async (userId, cursor) => {
      const page = await getOwnedPasses(userId, cursor);
      return {
        next: page.next,
        items: page.items.map((p) => ({ kind: 'pass', id: p.id, name: p.name, type: 'Pass' })),
      };
    },
  },
  assetKind('models', 'Models', ['Model']),
  assetKind('audio', 'Audio', ['Audio']),
  assetKind('decals', 'Decals', ['Decal']),
  assetKind('meshes', 'Meshes', ['MeshPart']),
  assetKind('places', 'Places', ['Place']),
  assetKind('plugins', 'Plugins', ['Plugin']),
];

interface Slot {
  items: Thing[];
  next: string | null;
  error?: boolean;
  loadingMore?: boolean;
}

export function InventoryTab({ userId }: { userId: number }) {
  const visible = useAsync(() => canViewInventory(userId), [userId]);
  const [slots, setSlots] = useState<Record<string, Slot>>({});
  const [kind, setKind] = useState('accessories');
  const [query, setQuery] = useState('');

  // Every category's first page loads up front so the chips can show counts.
  useEffect(() => {
    let alive = true;
    setSlots({});
    for (const k of INVENTORY_KINDS) {
      k.load(userId, null).then(
        (page) => alive && setSlots((s) => ({ ...s, [k.id]: { items: page.items, next: page.next } })),
        () => alive && setSlots((s) => ({ ...s, [k.id]: { items: [], next: null, error: true } })),
      );
    }
    return () => {
      alive = false;
    };
  }, [userId]);

  const slot = slots[kind];
  const loadMore = () => {
    if (!slot?.next || slot.loadingMore) return;
    const def = INVENTORY_KINDS.find((k) => k.id === kind)!;
    setSlots((s) => ({ ...s, [kind]: { ...slot, loadingMore: true } }));
    def.load(userId, slot.next).then(
      (page) =>
        setSlots((s) => ({ ...s, [kind]: { items: [...s[kind].items, ...page.items], next: page.next } })),
      () => setSlots((s) => ({ ...s, [kind]: { ...s[kind], next: null, loadingMore: false } })),
    );
  };

  if (visible.loading) return <Skeleton height={36} width={480} />;
  if (visible.data === false) return <p className="tab-note">This inventory is private.</p>;

  const label = (k: InventoryKindDef) => {
    const s = slots[k.id];
    return s && !s.error ? `${k.label} · ${countLabel(s.items.length, !!s.next)}` : k.label;
  };
  return (
    <>
      <div className="tab-bar">
        <Chips
          label="Item type"
          value={kind}
          onChange={setKind}
          options={INVENTORY_KINDS.map((k) => ({ id: k.id, label: label(k) }))}
        />
        <SearchField label="Search inventory" value={query} onChange={setQuery} />
      </div>
      {!slot && skeletons('tile-grid', 12, 150)}
      {slot?.error && <p className="tab-note">Roblox didn't send this category back.</p>}
      {slot && !slot.error && slot.items.length === 0 && <p className="tab-note">Nothing here.</p>}
      {slot && slot.items.length > 0 && <ThingGrid things={slot.items} query={query} />}
      {slot && <LoadMore list={{ hasMore: !!slot.next, loadingMore: !!slot.loadingMore, loadMore }} />}
    </>
  );
}

/* ---------- Friends ---------- */

export interface PeopleCounts {
  friends: number | null;
  followers: number | null;
  following: number | null;
}

export function FriendsTab({
  userId,
  isMe,
  counts,
}: {
  userId: number;
  isMe: boolean;
  counts: PeopleCounts;
}) {
  const [kind, setKind] = useState<PeopleKind>('friends');
  const [query, setQuery] = useState('');
  const people = usePeople(userId, kind, isMe);
  useWantProfiles((people.data ?? []).map((p) => p.id));

  const label = (name: string, n: number | null) => (n === null ? name : `${name} · ${formatCompact(n)}`);
  const kinds: Option<PeopleKind>[] = [
    { id: 'friends', label: label('Friends', counts.friends) },
    { id: 'followers', label: label('Followers', counts.followers) },
    { id: 'followings', label: label('Following', counts.following) },
  ];

  return (
    <>
      <div className="tab-bar">
        <div className="segmented" role="group" aria-label="People">
          {kinds.map((k) => (
            <button key={k.id} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>
              {k.label}
            </button>
          ))}
        </div>
        <SearchField
          label={`Search ${kind === 'followings' ? 'following' : kind}`}
          value={query}
          onChange={setQuery}
        />
      </div>
      <TabState
        state={people}
        empty={kind === 'friends' ? 'No friends to show.' : 'Nobody here yet.'}
        isEmpty={(d) => d.length === 0}
        skeleton={skeletons('people-grid', 9, 74)}
      >
        {(list) => {
          const shown = list.filter((p) => matches(query, p.displayName, p.name));
          return (
            <>
              {shown.length ? (
                <div className="people-grid">
                  {shown.map((p) => (
                    <PersonCard key={p.id} person={p} />
                  ))}
                </div>
              ) : (
                <p className="tab-note">No one matches "{query}" yet.</p>
              )}
              <LoadMore list={people} />
            </>
          );
        }}
      </TabState>
    </>
  );
}
