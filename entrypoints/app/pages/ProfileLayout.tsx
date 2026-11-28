/**
 * The Overview tab as a list of sections the profile's owner picks and
 * orders: their showcase, what they're wearing, games in rotation, favorite
 * badges, limiteds, limiteds for sale, communities, outfits and notes.
 * Layouts are stored on Flora's server, so everyone who uses Flora sees them.
 */
import { useMemo, useState } from 'react';
import {
  DEFAULT_LAYOUT,
  MAX_SECTIONS,
  SECTION_LIMITS,
  type ProfileSection,
  type SectionType,
} from '@/utils/flora';
import { getMyCommunities } from '@/utils/groups';
import { getItems, itemKey } from '@/utils/itemCache';
import { getResellers } from '@/utils/itemPage';
import {
  api,
  get,
  getBadge,
  getBadgeAwardedDates,
  getBadgeIcons,
  getCollectibles,
  getFavoriteGames,
  getGameCovers,
  getGameIcons,
  getGames,
  getGroupIcons,
  getOutfits,
  getOutfitThumbnails,
  getUserBadges,
  getUserGames,
  percentOf,
  rarityLabel,
  RARITIES,
  type RarityLabel,
} from '@/utils/roblox';
import { useCart } from '../cart';
import { CoverCard } from '../components/GameCard';
import { Icon } from '../components/Icon';
import { ItemCard } from '../components/ItemCard';
import { Skeleton } from '../components/States';
import { formatDate, formatNumber } from '../format';
import { useAsync, type AsyncState } from '../hooks';
import { communityPath, to } from '../router';
import { ShowcaseSection, WearingSection, skeletons } from './ProfileTabs';

const LABEL: Record<SectionType, string> = {
  showcase: 'Showcase',
  wearing: 'Currently wearing',
  favoriteGames: 'Favorite games',
  rotation: 'Games in rotation',
  badges: 'Favorite badges',
  limiteds: 'Limited showcase',
  forSale: 'Limiteds for sale',
  communities: 'Communities',
  outfits: 'Outfits',
  note: 'Note',
};

const HINT: Record<SectionType, string> = {
  showcase: 'Games you made, or your favorites if you have none',
  wearing: 'What your avatar has on right now',
  favoriteGames: 'Up to 8 games you pick, or your Roblox favorites',
  rotation: 'Up to 8 games you play a lot',
  badges: 'Up to 12 badges you earned',
  limiteds: 'Up to 12 of your limiteds',
  forSale: "Up to 12 limiteds you're reselling, with your price",
  communities: 'Up to 6 of your communities',
  outfits: 'Up to 6 of your saved outfits',
  note: 'A title and some text, up to 500 characters',
};

/** Sections that can only appear once. Notes can repeat. */
const single = (t: SectionType) => t !== 'note';

/* ---------- Showing a layout ---------- */

export function ProfileOverview({
  userId,
  isMe,
  layout,
  edit,
}: {
  userId: number;
  isMe: boolean;
  layout: ProfileSection[] | null | undefined;
  /** While you edit your profile: the draft layout and a way to change it. */
  edit?: { layout: ProfileSection[]; onChange: (layout: ProfileSection[]) => void; signedIn: boolean };
}) {
  if (edit) return <OverviewEditor userId={userId} {...edit} />;
  const sections = layout?.length ? layout : DEFAULT_LAYOUT;
  return (
    <div className="overview">
      {sections.map((s, i) => (
        <SectionView key={`${s.type}-${i}`} section={s} userId={userId} isMe={isMe} />
      ))}
    </div>
  );
}

/** Every section in an outline with its own controls, right where it shows. */
function OverviewEditor({
  userId,
  layout,
  onChange,
  signedIn,
}: {
  userId: number;
  layout: ProfileSection[];
  onChange: (layout: ProfileSection[]) => void;
  signedIn: boolean;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [adding, setAdding] = useState<SectionType | ''>('');

  if (!signedIn) {
    return (
      <div className="overview">
        <p className="tab-note">Sign in to Flora, in the bar below, to pick and order your sections.</p>
        {layout.map((s, i) => (
          <SectionView key={`${s.type}-${i}`} section={s} userId={userId} isMe />
        ))}
      </div>
    );
  }

  const canAdd = (Object.keys(LABEL) as SectionType[]).filter(
    (t) => !single(t) || !layout.some((s) => s.type === t),
  );
  const update = (i: number, change: Partial<ProfileSection>) =>
    onChange(layout.map((s, k) => (k === i ? { ...s, ...change } : s)));
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= layout.length) return;
    const next = [...layout];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
    if (open === i) setOpen(j);
    else if (open === j) setOpen(i);
  };
  const remove = (i: number) => {
    onChange(layout.filter((_, k) => k !== i));
    setOpen(open === i ? null : open !== null && open > i ? open - 1 : open);
  };
  const add = () => {
    if (!adding) return;
    const fresh: ProfileSection =
      adding === 'note'
        ? { type: 'note', title: '', text: '' }
        : SECTION_LIMITS[adding] > 0
          ? { type: adding, ids: [] }
          : { type: adding };
    onChange([...layout, fresh]);
    if (SECTION_LIMITS[adding] > 0) setOpen(layout.length);
    setAdding('');
  };

  return (
    <div className="overview">
      {layout.map((s, i) => {
        const limit = SECTION_LIMITS[s.type];
        const name = LABEL[s.type];
        return (
          <div key={`${s.type}-${i}`} className="section-edit">
            <div className="section-edit-bar">
              <span className="section-edit-label">
                {name}
                <span className="muted small">
                  {limit > 0 ? `${s.ids?.length ?? 0} of ${limit} picked` : HINT[s.type]}
                </span>
              </span>
              <span className="section-edit-actions">
                {limit > 0 && (
                  <button
                    className={`button button-xs ${open === i ? 'button-accent' : 'button-quiet'}`}
                    aria-expanded={open === i}
                    onClick={() => setOpen(open === i ? null : i)}
                  >
                    {open === i ? 'Done' : 'Pick'}
                  </button>
                )}
                <button
                  className="button button-quiet button-xs"
                  aria-label={`Move ${name} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  ↑
                </button>
                <button
                  className="button button-quiet button-xs"
                  aria-label={`Move ${name} down`}
                  disabled={i === layout.length - 1}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </button>
                <button
                  className="button button-quiet button-xs"
                  aria-label={`Remove ${name}`}
                  onClick={() => remove(i)}
                >
                  ✕
                </button>
              </span>
            </div>
            {open === i && limit > 0 && (
              <Picker
                type={s.type}
                userId={userId}
                picked={s.ids ?? []}
                limit={limit}
                onChange={(ids) => update(i, { ids })}
              />
            )}
            {s.type === 'note' ? (
              <div className="layout-note">
                <input
                  className="field note-title-field"
                  aria-label="Note title"
                  placeholder="Title"
                  maxLength={40}
                  value={s.title ?? ''}
                  onChange={(e) => update(i, { title: e.target.value })}
                />
                <textarea
                  className="field forums-textarea"
                  aria-label="Note text"
                  placeholder="Write something. No links."
                  rows={4}
                  maxLength={500}
                  value={s.text ?? ''}
                  onChange={(e) => update(i, { text: e.target.value })}
                />
                <span className="muted small">{(s.text ?? '').length}/500</span>
              </div>
            ) : (
              <SectionView section={s} userId={userId} isMe />
            )}
          </div>
        );
      })}
      {layout.length < MAX_SECTIONS && canAdd.length > 0 && (
        <div className="layout-add section-add">
          <select
            className="field"
            aria-label="Add a section"
            value={adding}
            onChange={(e) => setAdding(e.target.value as SectionType | '')}
          >
            <option value="">Add a section…</option>
            {canAdd.map((t) => (
              <option key={t} value={t}>
                {LABEL[t]}: {HINT[t]}
              </option>
            ))}
          </select>
          <button className="button button-quiet" disabled={!adding} onClick={add}>
            Add
          </button>
        </div>
      )}
      {!layout.length && <p className="tab-note">No sections. Saving with none goes back to the default.</p>}
    </div>
  );
}

function Block({ title, meta, children }: { title: string; meta?: string; children: React.ReactNode }) {
  return (
    <section className="block">
      <div className="section-head">
        <h2>{title}</h2>
        {meta && <span className="muted">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

/** Loading, failed or empty: one consistent look. Empty sections vanish for visitors. */
function Loaded<T extends unknown[]>({
  state,
  isMe,
  empty,
  skeleton,
  children,
}: {
  state: AsyncState<T>;
  isMe: boolean;
  empty: string;
  skeleton: React.ReactNode;
  children: (data: T) => React.ReactNode;
}) {
  if (state.loading) return <>{skeleton}</>;
  if (state.error || !state.data) return <p className="tab-note">Roblox didn't send this back.</p>;
  if (!state.data.length) return isMe ? <p className="tab-note">{empty}</p> : null;
  return <>{children(state.data)}</>;
}

function SectionView({
  section: s,
  userId,
  isMe,
}: {
  section: ProfileSection;
  userId: number;
  isMe: boolean;
}) {
  switch (s.type) {
    case 'showcase':
      return <ShowcaseSection userId={userId} isMe={isMe} />;
    case 'wearing':
      return <WearingSection userId={userId} />;
    case 'favoriteGames':
      // Nothing picked: their Roblox favorites, newest first.
      return (
        <GamesSection
          title={LABEL.favoriteGames}
          userId={userId}
          isMe={isMe}
          ids={s.ids?.length ? s.ids : undefined}
        />
      );
    case 'rotation':
      return <GamesSection title={LABEL.rotation} userId={userId} isMe={isMe} ids={s.ids ?? []} />;
    case 'badges':
      return <BadgesSection ids={s.ids ?? []} isMe={isMe} />;
    case 'limiteds':
      return <LimitedsSection ids={s.ids ?? []} userId={userId} isMe={isMe} />;
    case 'forSale':
      return <ForSaleSection ids={s.ids ?? []} userId={userId} isMe={isMe} />;
    case 'communities':
      return <CommunitiesSection ids={s.ids ?? []} isMe={isMe} />;
    case 'outfits':
      return <OutfitsSection ids={s.ids ?? []} userId={userId} isMe={isMe} />;
    case 'note':
      return s.text || s.title ? (
        <Block title={s.title || LABEL.note}>
          <p className="profile-note">{s.text}</p>
        </Block>
      ) : null;
  }
}

function GamesSection({
  title,
  userId,
  isMe,
  ids,
}: {
  title: string;
  userId: number;
  isMe: boolean;
  /** Pinned universe IDs; without them it's their Roblox favorites. */
  ids?: number[];
}) {
  const key = ids?.join(',') ?? 'favorites';
  const games = useAsync(async () => {
    const list = ids ? ids : (await getFavoriteGames(userId)).slice(0, 8).map((g) => g.id);
    const [details, covers] = await Promise.all([
      getGames(list),
      getGameCovers(list).catch(() => new Map<number, string>()),
    ]);
    return list.flatMap((id) => {
      const g = details.get(id);
      return g ? [{ ...g, cover: covers.get(id) }] : [];
    });
  }, [userId, key]);
  return (
    <Block title={title}>
      <Loaded
        state={games}
        isMe={isMe}
        empty={ids ? 'Pick some games in Edit profile.' : 'No favorites yet.'}
        skeleton={skeletons('cover-grid-4', 4, 150)}
      >
        {(list) => (
          <div className="cover-grid-4">
            {list.map((g) => (
              <CoverCard
                key={g.id}
                placeId={g.rootPlaceId}
                name={g.name}
                cover={g.cover}
                meta={`${formatNumber(g.playing)} playing`}
              />
            ))}
          </div>
        )}
      </Loaded>
    </Block>
  );
}

function BadgesSection({ ids, isMe }: { ids: number[]; isMe: boolean }) {
  const badges = useAsync(
    async () => (await Promise.all(ids.map((id) => getBadge(id).catch(() => null)))).filter((b) => !!b),
    [ids.join(',')],
  );
  return (
    <Block title={LABEL.badges}>
      <Loaded
        state={badges}
        isMe={isMe}
        empty="Pick badges in Edit profile."
        skeleton={skeletons('badge-grid', 6, 150)}
      >
        {(list) => (
          <div className="badge-grid">
            {list.map((b) => (
              <a
                key={b!.id}
                className="badge-card"
                href={to(`/badges/${b!.id}`)}
                title={b!.description || b!.name}
              >
                <span className="badge-icon">{b!.icon && <img src={b!.icon} alt="" loading="lazy" />}</span>
                <span className="badge-name">{b!.name}</span>
                {b!.game && <span className="badge-game">{b!.game.name}</span>}
                <span className="badge-date">{rarity(b!.winRate)}</span>
              </a>
            ))}
          </div>
        )}
      </Loaded>
    </Block>
  );
}

function useAssetItems(ids: number[]) {
  return useAsync(async () => {
    const keys = ids.map((id) => itemKey('Asset', id));
    const found = await getItems(keys);
    return keys.flatMap((k) => found.get(k) ?? []);
  }, [ids.join(',')]);
}

function LimitedsSection({ ids, userId, isMe }: { ids: number[]; userId: number; isMe: boolean }) {
  const items = useAssetItems(ids);
  // Their serial numbers, when their inventory is public.
  const serials = useAsync(async () => {
    const mine = await getCollectibles(userId).catch(() => []);
    const map = new Map<number, number>();
    for (const c of mine) if (c.serial && !map.has(c.assetId)) map.set(c.assetId, c.serial);
    return map;
  }, [userId]);
  return (
    <Block title={LABEL.limiteds}>
      <Loaded
        state={items}
        isMe={isMe}
        empty="Pick limiteds in Edit profile."
        skeleton={skeletons('item-grid', 6, 230)}
      >
        {(list) => (
          <div className="item-grid">
            {list.map((i) => (
              <ItemCard
                key={i.key}
                item={i}
                href={to(`/catalog/${i.id}`)}
                meta={serials.data?.get(i.id) ? `#${formatNumber(serials.data.get(i.id)!)}` : i.creatorName}
              />
            ))}
          </div>
        )}
      </Loaded>
    </Block>
  );
}

function ForSaleSection({ ids, userId, isMe }: { ids: number[]; userId: number; isMe: boolean }) {
  const cart = useCart();
  const items = useAsync(async () => {
    const keys = ids.map((id) => itemKey('Asset', id));
    const found = await getItems(keys);
    const list = keys.flatMap((k) => found.get(k) ?? []);
    // Their own listing, from the cheapest resellers Roblox lists.
    return Promise.all(
      list.map(async (item) => {
        const sellers = await getResellers(item).catch(() => []);
        return { item, ask: sellers.find((r) => r.sellerId === userId)?.price ?? null };
      }),
    );
  }, [ids.join(','), userId]);
  return (
    <Block title={LABEL.forSale} meta="Buy on each item's page">
      <Loaded
        state={items}
        isMe={isMe}
        empty="Pick limiteds you're selling in Edit profile."
        skeleton={skeletons('item-grid', 6, 230)}
      >
        {(list) => (
          <div className="item-grid">
            {list.map(({ item, ask }) => (
              <ItemCard
                key={item.key}
                item={item}
                owned={cart.owns(item.key)}
                href={to(`/catalog/${item.id}`)}
                meta={
                  ask !== null ? `Selling for ${formatNumber(ask)} Robux` : 'Not in the cheapest listings'
                }
              />
            ))}
          </div>
        )}
      </Loaded>
    </Block>
  );
}

function CommunitiesSection({ ids, isMe }: { ids: number[]; isMe: boolean }) {
  const groups = useAsync(async () => {
    if (!ids.length) return [];
    const [res, icons] = await Promise.all([
      get<{ data: { id: number; name: string; hasVerifiedBadge?: boolean }[] }>(
        api('groups', `/v2/groups?groupIds=${ids.join(',')}`),
      ),
      getGroupIcons(ids).catch(() => new Map<number, string>()),
    ]);
    const byId = new Map(res.data.map((g) => [g.id, g]));
    return ids.flatMap((id) => {
      const g = byId.get(id);
      return g ? [{ ...g, icon: icons.get(id) }] : [];
    });
  }, [ids.join(',')]);
  return (
    <Block title={LABEL.communities}>
      <Loaded
        state={groups}
        isMe={isMe}
        empty="Pick communities in Edit profile."
        skeleton={skeletons('group-grid', 3, 90)}
      >
        {(list) => (
          <div className="group-grid">
            {list.map((g) => (
              <a key={g.id} className="group-card" href={to(communityPath(g.id, undefined, g.name))}>
                <span className="group-icon">{g.icon && <img src={g.icon} alt="" />}</span>
                <span className="group-text">
                  <span className="group-name">
                    {g.name}
                    {g.hasVerifiedBadge && (
                      <span className="verified" title="Verified">
                        <Icon name="verified" size={14} />
                      </span>
                    )}
                  </span>
                </span>
              </a>
            ))}
          </div>
        )}
      </Loaded>
    </Block>
  );
}

function OutfitsSection({ ids, userId, isMe }: { ids: number[]; userId: number; isMe: boolean }) {
  const outfits = useAsync(async () => {
    const all = await getOutfits(userId);
    const picked = ids.flatMap((id) => all.find((o) => o.id === id) ?? []);
    const thumbs = await getOutfitThumbnails(
      picked.map((o) => o.id),
      '420x420',
    ).catch(() => new Map<number, string>());
    return picked.map((o) => ({ ...o, thumb: thumbs.get(o.id) }));
  }, [userId, ids.join(',')]);
  return (
    <Block title={LABEL.outfits}>
      <Loaded
        state={outfits}
        isMe={isMe}
        empty="Pick outfits in Edit profile."
        skeleton={skeletons('tile-grid', 6, 150)}
      >
        {(list) => (
          <div className="tile-grid">
            {list.map((o) => (
              <a
                key={o.id}
                className="tile"
                href={to(isMe ? '/my/avatar' : `/users/${userId}/profile`)}
                title={o.name}
              >
                <span className="tile-thumb">{o.thumb && <img src={o.thumb} alt="" loading="lazy" />}</span>
                <span className="tile-name">{o.name}</span>
              </a>
            ))}
          </div>
        )}
      </Loaded>
    </Block>
  );
}

/* ---------- Editing a layout ---------- */

interface Choice {
  id: number;
  name: string;
  sub?: string;
  /** A picture to tell things apart at a glance. */
  image?: string;
  /** A second line of facts, e.g. when you earned a badge and how rare it is. */
  meta?: string;
  /** For filtering and sorting: the game it's from, % of players who have it, when you got it. */
  game?: string;
  rarity?: number;
  earned?: string;
}

/** "Insane · 3.2%", the way Roblox's badge pages put it. */
export function rarity(percent: number | undefined): string | undefined {
  if (percent === undefined || !Number.isFinite(percent)) return undefined;
  const shown = percent === 0 ? '0' : percent < 10 ? percent.toFixed(1) : percent.toFixed(0);
  return `${rarityLabel(percent)} · ${shown}%`;
}

/** What you can pin in each section, from your own account. */
export async function choicesFor(type: SectionType, userId: number): Promise<Choice[]> {
  switch (type) {
    case 'favoriteGames':
    case 'rotation': {
      const [favs, made] = await Promise.all([
        getFavoriteGames(userId).catch(() => []),
        getUserGames(userId).catch(() => []),
      ]);
      const seen = new Set<number>();
      const list = [
        ...favs.map((g) => ({ g, sub: 'Favorite' })),
        ...made.map((g) => ({ g, sub: 'Yours' })),
      ].filter(({ g }) => !seen.has(g.id) && seen.add(g.id));
      const icons = await getGameIcons(
        list.map(({ g }) => g.id),
        '150x150',
      ).catch(() => new Map<number, string>());
      return list.map(({ g, sub }) => ({ id: g.id, name: g.name, sub, image: icons.get(g.id) }));
    }
    case 'badges': {
      // Up to 500 of your newest badges.
      const badges = [];
      let cursor: string | null = null;
      for (let i = 0; i < 5; i++) {
        const page = await getUserBadges(userId, cursor);
        badges.push(...page.items);
        cursor = page.next;
        if (!cursor) break;
      }
      const ids = badges.map((b) => b.id);
      const [icons, dates] = await Promise.all([
        getBadgeIcons(ids).catch(() => new Map<number, string>()),
        getBadgeAwardedDates(userId, ids).catch(() => new Map<number, string>()),
      ]);
      return badges.map((b) => {
        const got = dates.get(b.id);
        return {
          id: b.id,
          name: b.name,
          sub: b.awardingUniverse?.name,
          image: icons.get(b.id),
          game: b.awardingUniverse?.name,
          rarity: percentOf(b.statistics?.winRatePercentage),
          earned: got,
          meta:
            [got ? `Earned ${formatDate(got)}` : null, rarity(percentOf(b.statistics?.winRatePercentage))]
              .filter(Boolean)
              .join(' · ') || undefined,
        };
      });
    }
    case 'limiteds':
    case 'forSale': {
      const list = await getCollectibles(userId);
      const seen = new Map<number, Choice>();
      for (const c of list) {
        const had = seen.get(c.assetId);
        seen.set(c.assetId, {
          id: c.assetId,
          name: c.name,
          sub: had
            ? 'More than one copy'
            : [c.serial ? `#${formatNumber(c.serial)}` : null, c.rap ? `RAP ${formatNumber(c.rap)}` : null]
                .filter(Boolean)
                .join(' · '),
        });
      }
      return [...seen.values()];
    }
    case 'communities':
      return (await getMyCommunities(userId)).map((c) => ({ id: c.id, name: c.name, sub: c.role }));
    case 'outfits':
      return (await getOutfits(userId)).map((o) => ({ id: o.id, name: o.name }));
    default:
      return [];
  }
}

const LOADING: Partial<Record<SectionType, string>> = {
  badges:
    'Loading your badges, with when you earned each and how rare it is. Lots of badges can take a few seconds.',
  limiteds: 'Loading your limiteds…',
  forSale: 'Loading your limiteds…',
  favoriteGames: 'Loading your games…',
  rotation: 'Loading your games…',
  communities: 'Loading your communities…',
  outfits: 'Loading your outfits…',
};

type PickerSort = 'default' | 'oldest' | 'rarest' | 'common' | 'name';
type RarityBand = 'all' | RarityLabel;

const BANDS: { id: RarityBand; label: string; test: (p: number) => boolean }[] = [
  { id: 'all', label: 'Any rarity', test: () => true },
  ...RARITIES.map(([min, label], i) => {
    const max = i === 0 ? Infinity : RARITIES[i - 1][0];
    return {
      id: label,
      label: `${label} (${max === Infinity ? `${min}%+` : min === 0 ? `under ${max}%` : `${min} to ${max}%`})`,
      test: (p: number) => p >= min && p < max,
    };
  }),
];

export function Picker({
  type,
  userId,
  picked,
  limit,
  onChange,
}: {
  type: SectionType;
  userId: number;
  picked: number[];
  limit: number;
  onChange: (ids: number[]) => void;
}) {
  const choices = useAsync(() => choicesFor(type, userId), [type, userId]);
  const [q, setQ] = useState('');
  const [game, setGame] = useState('');
  const [band, setBand] = useState<RarityBand>('all');
  const [sort, setSort] = useState<PickerSort>('default');
  const [onlyPicked, setOnlyPicked] = useState(false);

  const list = choices.data ?? [];
  const hasGames = list.some((c) => c.game);
  const hasRarity = list.some((c) => c.rarity !== undefined);
  const hasEarned = list.some((c) => c.earned);

  /** Games with how many choices each, most first. */
  const games = useMemo(() => {
    const count = new Map<string, number>();
    for (const c of list) if (c.game) count.set(c.game, (count.get(c.game) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [list]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const test = BANDS.find((b) => b.id === band)!.test;
    const match = list.filter(
      (c) =>
        (!t || c.name.toLowerCase().includes(t) || c.game?.toLowerCase().includes(t)) &&
        (!game || c.game === game) &&
        (band === 'all' || (c.rarity !== undefined && test(c.rarity))) &&
        (!onlyPicked || picked.includes(c.id)),
    );
    const time = (c: Choice) => (c.earned ? Date.parse(c.earned) : 0);
    const rare = (c: Choice) => c.rarity ?? Infinity;
    switch (sort) {
      case 'oldest':
        return [...match].sort((a, b) => time(a) - time(b));
      case 'rarest':
        return [...match].sort((a, b) => rare(a) - rare(b));
      case 'common':
        return [...match].sort((a, b) => (b.rarity ?? -1) - (a.rarity ?? -1));
      case 'name':
        return [...match].sort((a, b) => a.name.localeCompare(b.name));
      default:
        // Picked ones first, in the order they were picked.
        return [
          ...picked.flatMap((id) => match.find((c) => c.id === id) ?? []),
          ...match.filter((c) => !picked.includes(c.id)),
        ];
    }
  }, [list, q, game, band, sort, onlyPicked, picked]);
  const full = picked.length >= limit;
  const filtered = !!q.trim() || !!game || band !== 'all' || onlyPicked;

  if (choices.loading)
    return (
      <div className="picker picker-loading" role="status">
        <span className="picker-loading-text">{LOADING[type] ?? 'Loading…'}</span>
        <Skeleton height={52} />
        <Skeleton height={52} />
        <Skeleton height={52} />
      </div>
    );
  if (choices.error)
    return (
      <p className="tab-note">
        {type === 'limiteds' || type === 'forSale'
          ? "Roblox didn't send your limiteds. Your inventory may be private: make it public in Roblox's privacy settings."
          : "Roblox didn't send these back."}
      </p>
    );
  if (!list.length) return <p className="tab-note">Nothing to pick from yet.</p>;

  return (
    <div className="picker">
      <div className="picker-filters">
        <input
          className="field picker-search"
          type="search"
          aria-label="Search by name"
          placeholder={hasGames ? 'Search badges or games' : 'Search'}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {hasGames && (
          <select className="field" aria-label="Game" value={game} onChange={(e) => setGame(e.target.value)}>
            <option value="">All games</option>
            {games.map(([g, n]) => (
              <option key={g} value={g}>
                {g} ({n})
              </option>
            ))}
          </select>
        )}
        {hasRarity && (
          <select
            className="field"
            aria-label="Rarity"
            value={band}
            onChange={(e) => setBand(e.target.value as RarityBand)}
          >
            {BANDS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
        )}
        <select
          className="field"
          aria-label="Sort"
          value={sort}
          onChange={(e) => setSort(e.target.value as PickerSort)}
        >
          <option value="default">{hasEarned ? 'Newest earned' : 'Picked first'}</option>
          {hasEarned && <option value="oldest">Oldest earned</option>}
          {hasRarity && <option value="rarest">Rarest first</option>}
          {hasRarity && <option value="common">Most common first</option>}
          <option value="name">Name, A to Z</option>
        </select>
        <label className="picker-check">
          <input type="checkbox" checked={onlyPicked} onChange={(e) => setOnlyPicked(e.target.checked)} />
          Picked only
        </label>
      </div>
      {shown.length === 0 ? (
        <p className="tab-note">Nothing matches these filters.</p>
      ) : (
        <ul className="picker-list">
          {shown.map((c) => {
            const on = picked.includes(c.id);
            return (
              <li key={c.id}>
                <label className={`picker-row${!on && full ? ' is-off' : ''}`}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!on && full}
                    onChange={() => onChange(on ? picked.filter((id) => id !== c.id) : [...picked, c.id])}
                  />
                  {c.image !== undefined && (
                    <span className="picker-image">
                      {c.image && <img src={c.image} alt="" loading="lazy" />}
                    </span>
                  )}
                  <span className="picker-text">
                    <span className="picker-name">{c.name}</span>
                    {c.sub && <span className="muted small">{c.sub}</span>}
                    {c.meta && <span className="picker-meta">{c.meta}</span>}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <span className="muted small">
        {filtered ? `Showing ${shown.length} of ${list.length} · ` : ''}
        {picked.length} of {limit} picked{full ? ': uncheck one to pick another' : ''}
      </span>
    </div>
  );
}
