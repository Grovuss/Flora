import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addOwned,
  BUNDLE_LABEL,
  getBundleParts,
  getItemModel,
  getItems,
  getOwnedItems,
  itemKey,
  onOwnedChange,
  prefetchModels,
  type CachedItem,
  type CatalogNode,
  type ItemKey,
  type ModelManifest,
} from '@/utils/itemCache';
import {
  BODY_PARTS,
  buyItem,
  createOutfit,
  deleteOutfit,
  forgetOutfitModel,
  getAvatarModel,
  getAvatarRules,
  getMyAvatar,
  getOutfitLook,
  getOutfitModel,
  getOutfitPictures,
  getOutfits,
  lookSignature,
  renderLook,
  saveAvatar,
  updateOutfit,
  type AvatarLook,
  type AvatarRules,
  type BodyPart,
  type Scales,
  type WornAsset,
} from '@/utils/avatar';
import { getAvatars, getHeadshots, getRobux, robloxUrl, type UserSummary } from '@/utils/roblox';
import { useAsync, useTitle } from '../hooks';
import { currentPath, to } from '../router';
import { ConfirmDialog } from '../components/Bulk';
import { useCart } from '../cart';
import { Model3D, type View } from '../components/Model3D';
import { ItemCard, limitedLabel, Price } from '../components/ItemCard';
import { ErrorState, Skeleton } from '../components/States';
import {
  CatalogFilters,
  DEFAULT_FILTERS,
  selectedNode,
  useCatalogMenu,
  useCatalogSearch,
  type CatalogFilterState,
} from '../components/CatalogFilters';

/* ---------- What can be worn ---------- */

/** Every asset type that can be worn, with the slot name shown under items. */
const SLOT: Record<number, string> = {
  2: 'T-shirt',
  8: 'Hat',
  11: 'Shirt',
  12: 'Pants',
  17: 'Head',
  18: 'Face',
  27: 'Torso',
  28: 'Right arm',
  29: 'Left arm',
  30: 'Left leg',
  31: 'Right leg',
  41: 'Hair',
  42: 'Face accessory',
  43: 'Neck',
  44: 'Shoulder',
  45: 'Front',
  46: 'Back',
  47: 'Waist',
  64: 'T-shirt',
  65: 'Shirt',
  66: 'Pants',
  67: 'Jacket',
  68: 'Sweater',
  69: 'Shorts',
  70: 'Left shoe',
  71: 'Right shoe',
  72: 'Skirt',
  76: 'Eyebrows',
  77: 'Eyelashes',
  79: 'Head',
  88: 'Face makeup',
  89: 'Lip makeup',
  90: 'Eye makeup',
};

/** Bundle types that are worn: 1 full body, 3 shoes, 4 heads. Animation packs aren't. */
const WEARABLE_BUNDLES = [1, 3, 4];

/** Rigid accessories share one limit instead of one per type, like Roblox's Advanced editor. */
const ACCESSORIES = new Set([8, 41, 42, 43, 44, 45, 46, 47]);
const ACCESSORY_LIMIT = 10;
const BODY_PART_TYPES = [27, 28, 29, 30, 31];

interface Category {
  id: string;
  label: string;
  /** Asset types; null means anything wearable except heads and body parts. */
  types: number[] | null;
  bundles?: number[];
}

/** Categories for the items you own (My avatar). */
const MY_CATEGORIES: Category[] = [
  { id: 'all', label: 'All', types: null, bundles: [3, 4] },
  { id: 'hats', label: 'Hats', types: [8] },
  { id: 'hair', label: 'Hair', types: [41] },
  { id: 'faces', label: 'Faces', types: [18, 79], bundles: [4] },
  { id: 'face-acc', label: 'Face accessories', types: [42] },
  { id: 'neck', label: 'Neck', types: [43] },
  { id: 'shoulder', label: 'Shoulder', types: [44] },
  { id: 'front', label: 'Front', types: [45] },
  { id: 'back', label: 'Back', types: [46] },
  { id: 'waist', label: 'Waist', types: [47] },
  { id: 'tops', label: 'Tops', types: [2, 11, 64, 65, 67, 68] },
  { id: 'bottoms', label: 'Bottoms', types: [12, 66, 69, 72] },
  { id: 'shoes', label: 'Shoes', types: [70, 71], bundles: [3] },
  { id: 'makeup', label: 'Eyebrows & makeup', types: [76, 77, 88, 89, 90] },
];

/** Puts items on, taking off whatever Roblox wouldn't allow alongside them. */
export function wearAssets(assets: WornAsset[], add: WornAsset[], rules: AvatarRules): WornAsset[] {
  let out = assets.filter((a) => !add.some((b) => b.id === a.id));
  for (const a of add) {
    // A dynamic head replaces the classic head and face, and the other way round.
    if (a.assetType === 79) out = out.filter((x) => ![17, 18, 79].includes(x.assetType));
    if (a.assetType === 17 || a.assetType === 18) out = out.filter((x) => x.assetType !== 79);
    if (ACCESSORIES.has(a.assetType)) {
      const acc = out.filter((x) => ACCESSORIES.has(x.assetType));
      if (acc.length >= ACCESSORY_LIMIT) {
        const drop = new Set(acc.slice(0, acc.length - ACCESSORY_LIMIT + 1).map((x) => x.id));
        out = out.filter((x) => !drop.has(x.id));
      }
    } else {
      const max = rules.maxPerType.get(a.assetType) || 1;
      const same = out.filter((x) => x.assetType === a.assetType);
      if (same.length >= max) {
        const drop = new Set(same.slice(0, same.length - max + 1).map((x) => x.id));
        out = out.filter((x) => !drop.has(x.id));
      }
    }
    out.push(a);
  }
  return out;
}

/** What an item puts on you: itself, or a bundle's wearable parts. */
export async function partsToWear(item: CachedItem): Promise<WornAsset[]> {
  if (item.itemType !== 'Bundle') return item.assetType ? [{ id: item.id, assetType: item.assetType }] : [];
  const parts = await getItems(await getBundleParts(item.id));
  return [...parts.values()]
    .filter((p) => p.assetType && SLOT[p.assetType])
    .map((p) => ({ id: p.id, assetType: p.assetType! }));
}

/** True when Flora can put the item on you (asset types above, or body, shoe and head bundles). */
export const canWear = (i: CachedItem) =>
  i.itemType === 'Bundle' ? WEARABLE_BUNDLES.includes(i.bundleType ?? 0) : !!SLOT[i.assetType ?? 0];

function inCategory(c: Category, i: CachedItem): boolean {
  if (!canWear(i)) return false;
  if (i.itemType === 'Bundle') return !!c.bundles?.includes(i.bundleType ?? 0);
  if (!c.types) return ![17, ...BODY_PART_TYPES].includes(i.assetType!);
  return c.types.includes(i.assetType!);
}

/** True when an item belongs under a marketplace menu node (for owned items in Dress up). */
function inNode(node: CatalogNode | undefined, i: CachedItem): boolean {
  if (!canWear(i)) return false;
  if (!node || (!node.assetTypeIds.length && !node.bundleTypeIds.length)) return !node;
  return i.itemType === 'Bundle'
    ? node.bundleTypeIds.includes(i.bundleType ?? 0)
    : node.assetTypeIds.includes(i.assetType ?? 0);
}

const slotLabel = (i: CachedItem | undefined, assetType?: number) =>
  i?.itemType === 'Bundle'
    ? (BUNDLE_LABEL[i.bundleType ?? 0] ?? 'Bundle')
    : (SLOT[i?.assetType ?? assetType ?? 0] ?? 'Item');

type Mode = 'avatar' | 'dress';
/** An outfit on Roblox, or a look saved in Flora. */
type OutfitRef =
  { kind: 'roblox'; id: number; name: string } | { kind: 'local'; savedAt: number; name: string };
type Tab = 'items' | 'body' | 'outfits' | 'cart';
type OwnFilter = 'all' | 'owned' | 'unowned';

const robux = (n: number) => `${n.toLocaleString()} Robux`;
const keyOf = (a: { id: number }): ItemKey => itemKey('Asset', a.id);
const sameLook = (a: AvatarLook, b: AvatarLook) =>
  a.avatarType === b.avatarType &&
  JSON.stringify(a.bodyColors) === JSON.stringify(b.bodyColors) &&
  JSON.stringify(a.scales) === JSON.stringify(b.scales) &&
  a.assets
    .map((x) => x.id)
    .sort()
    .join() ===
    b.assets
      .map((x) => x.id)
      .sort()
      .join();

/* ---------- Looks saved in Flora (outfits with items you don't own yet) ---------- */

interface LocalLook {
  name: string;
  look: AvatarLook;
  savedAt: number;
}
const LOOKS_KEY = 'flora.looks';
function readLooks(): LocalLook[] {
  try {
    return JSON.parse(localStorage.getItem(LOOKS_KEY) ?? '[]');
  } catch {
    return [];
  }
}
function writeLooks(looks: LocalLook[]) {
  try {
    localStorage.setItem(LOOKS_KEY, JSON.stringify(looks));
  } catch {
    /* storage blocked */
  }
}

/* ---------- Page ---------- */

export function Avatar({ me }: { me: UserSummary | null | undefined }) {
  useTitle('Avatar');
  const start = useAsync(async () => {
    const [look, rules] = await Promise.all([getMyAvatar(), getAvatarRules()]);
    return { look, rules };
  }, []);
  if (me === undefined || start.loading) return <Skeleton height={480} />;
  if (!me) return <ErrorState path="/my/avatar" what="your avatar" />;
  if (!start.data) return <ErrorState path="/my/avatar" what="your avatar" />;
  return <Studio me={me} initial={start.data.look} rules={start.data.rules} />;
}

function Studio({ me, initial, rules }: { me: UserSummary; initial: AvatarLook; rules: AvatarRules }) {
  const [saved, setSaved] = useState(initial);
  const [look, setLook] = useState(initial);
  const [hist, setHist] = useState<AvatarLook[]>([]);
  const [stash, setStash] = useState<AvatarLook | null>(null);
  const [mode, setMode] = useState<Mode>('avatar');
  const [tab, setTab] = useState<Tab>('items');
  const [cat, setCat] = useState('all');
  const [own, setOwn] = useState<OwnFilter>('all');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<CatalogFilterState>(DEFAULT_FILTERS);
  const [view, setView] = useState<View>('body');
  const [focus, setFocus] = useState<ItemKey | null>(null);
  const [buying, setBuying] = useState<ItemKey[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [known, setKnown] = useState<Map<ItemKey, CachedItem>>(new Map());
  /** Which bundle each worn part came from, so buying gets the bundle. */
  const [bundleOf, setBundleOf] = useState<Map<number, ItemKey>>(new Map());
  const [ownedVersion, setOwnedVersion] = useState(0);
  const [modelVersion, setModelVersion] = useState(0);
  const [balance, setBalance] = useState<number | null>(null);
  const [looks, setLooks] = useState<LocalLook[]>(readLooks);
  const [deleting, setDeleting] = useState<OutfitRef | null>(null);
  const [overwriting, setOverwriting] = useState<OutfitRef | null>(null);
  /** The Roblox outfit last put on: its own 3D model previews it at once, saved or not. */
  const [outfitShown, setOutfitShown] = useState<{ id: number; look: AvatarLook; thumb?: string } | null>(
    null,
  );
  const menu = useCatalogMenu();

  const lookRef = useRef(look);
  lookRef.current = look;
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const saving = useRef(false);

  const dress = mode === 'dress';
  const say = (m: string) => setToast(m);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    getRobux(me.id).then(setBalance, () => setBalance(null));
  }, [me.id]);
  useEffect(() => onOwnedChange(() => setOwnedVersion((v) => v + 1)), []);

  /*
   * Links into this page: #/my/avatar?tryOn=Asset:123 opens Dress up wearing
   * that item; ?dress=cart opens Dress up on your cart. They can arrive while
   * the page is already open (from the cart drawer), so the hash is watched.
   * The handler lives in a ref so it always sees the current look.
   */
  const fromLink = useRef<() => void>(() => {});
  fromLink.current = () => {
    const q = new URLSearchParams(currentPath().split('?')[1] ?? '');
    if (q.get('dress') === 'cart') {
      history.replaceState(null, '', '#/my/avatar');
      switchMode('dress');
      setTab('cart');
      return;
    }
    const key = q.get('tryOn') as ItemKey | null;
    if (!key || !/^(Asset|Bundle):\d+$/.test(key)) return;
    history.replaceState(null, '', '#/my/avatar');
    switchMode('dress');
    getItems([key]).then((found) => {
      const item = found.get(key);
      if (item) void toggleItem(item);
    });
  };
  useEffect(() => {
    fromLink.current();
    const onHash = () => fromLink.current();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  /* What you own: keys from the cache, details for each. */
  const owned = useAsync(async () => {
    const byType = await getOwnedItems(me.id);
    const keys = [...byType.entries()].filter(([t]) => t !== 'EmoteAnimation').flatMap(([, k]) => k);
    const items = await getItems(keys);
    prefetchModels(keys.filter((k) => k.startsWith('Asset')));
    return { keys: new Set(keys), items };
  }, [me.id, ownedVersion]);
  const ownsKey = useCallback((k: ItemKey) => !!owned.data?.keys.has(k), [owned.data]);
  /** A worn asset counts as owned when you own it or the bundle it came from. */
  const ownsAsset = useCallback(
    (a: WornAsset) => {
      // Animations and other things Flora doesn't dress you in aren't checked: they always come along.
      if (!SLOT[a.assetType]) return true;
      const b = bundleOf.get(a.id);
      return ownsKey(keyOf(a)) || (!!b && ownsKey(b));
    },
    [ownsKey, bundleOf],
  );

  /* Details for whatever is being worn, including try-ons from the catalog. */
  const wornKeys = look.assets.map(keyOf);
  useEffect(() => {
    const missing = wornKeys.filter((k) => !known.has(k) && !owned.data?.items.has(k));
    if (!missing.length) return;
    getItems(missing).then((found) => setKnown((m) => new Map([...m, ...found])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wornKeys.join(), owned.data]);
  const lookup = (k: ItemKey) => owned.data?.items.get(k) ?? known.get(k);

  /* Your saved avatar in 3D. After saving, wait for Roblox to redraw it. */
  const avatarModel = useAsync(async () => {
    if (!modelVersion) return getAvatarModel(me.id);
    const before = await getAvatarModel(me.id);
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const m = await getAvatarModel(me.id);
      if (m && m.obj !== before?.obj) return m;
    }
    return getAvatarModel(me.id);
  }, [me.id, modelVersion]);

  /* A flat picture for when Roblox won't send the 3D model. */
  const flat = useAsync(async () => {
    if (modelVersion) await new Promise((r) => setTimeout(r, 2500));
    const [body, head] = await Promise.all([
      getAvatars([me.id], '720x720'),
      getHeadshots([me.id], '420x420'),
    ]);
    return { body: body.get(me.id), head: head.get(me.id) };
  }, [me.id, modelVersion]);

  /*
   * The look as you've put it together, drawn by Roblox (like its own "Try on"),
   * so Dress up shows the items on you and My avatar doesn't wait for a redraw.
   * The last drawing stays up while the next one is on its way.
   */
  const sig = lookSignature(look);
  const initialSig = useMemo(() => lookSignature(initial), [initial]);
  const [drawn, setDrawn] = useState<{ sig: string; model?: ModelManifest; image?: string } | null>(null);
  const [drawFailed, setDrawFailed] = useState<string | null>(null);
  useEffect(() => {
    if (drawn?.sig === sig) return;
    // The starting look is your saved avatar, which is already on screen.
    if (sig === initialSig && !drawn) return;
    let alive = true;
    // The picture comes back sooner than the 3D model: show it first, then swap in 3D.
    const t = window.setTimeout(() => {
      const cur = lookRef.current;
      let got = false;
      const pic = renderLook(cur, rules, '2d')
        .catch(() => null)
        .then((image) => {
          if (!alive || !image) return;
          got = true;
          setDrawn((d) => (d?.sig === sig ? { ...d, image } : { sig, image }));
          setDrawFailed(null);
        });
      const model = renderLook(cur, rules, '3d')
        .catch(() => null)
        .then((m) => {
          if (!alive || !m) return;
          got = true;
          setDrawn((d) => (d?.sig === sig ? { ...d, model: m } : { sig, model: m }));
          setDrawFailed(null);
        });
      void Promise.all([pic, model]).then(() => {
        if (alive && !got) setDrawFailed(sig);
      });
    }, 450);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  const drawing = !!drawn && drawn.sig !== sig && drawFailed !== sig;
  const drawingFirst = !drawn && sig !== initialSig && drawFailed !== sig;
  const showDrawn = !!drawn && drawFailed !== sig;

  const itemModel = useAsync(
    async (): Promise<ModelManifest | null> => (focus?.startsWith('Asset') ? getItemModel(focus) : null),
    [focus],
  );

  /* Editing */
  const apply = (next: AvatarLook) => {
    setHist((h) => [...h, lookRef.current].slice(-40));
    setLook(next);
  };
  const undo = () => {
    if (!hist.length) return;
    setLook(hist[hist.length - 1]);
    setHist((h) => h.slice(0, -1));
  };
  const changed = !sameLook(look, saved);
  const resetTo = dress ? saved : initial;
  const canReset = !sameLook(look, resetTo);
  const reset = () => canReset && apply(resetTo);

  const wear = (assets: WornAsset[], add: WornAsset[]) => wearAssets(assets, add, rules);

  const isWorn = (i: CachedItem) =>
    i.itemType === 'Bundle'
      ? look.assets.some((a) => bundleOf.get(a.id) === i.key)
      : look.assets.some((a) => a.id === i.id);

  const toggleItem = async (item: CachedItem) => {
    if (!canWear(item)) return;
    setFocus(item.key);
    setKnown((m) => new Map(m).set(item.key, item));
    const cur = lookRef.current;

    if (item.itemType === 'Bundle') {
      if (isWorn(item)) {
        apply({ ...cur, assets: cur.assets.filter((a) => bundleOf.get(a.id) !== item.key) });
        return;
      }
      try {
        const parts = await getItems(await getBundleParts(item.id));
        const add = [...parts.values()]
          .filter((p) => p.assetType && SLOT[p.assetType])
          .map((p) => ({ id: p.id, assetType: p.assetType! }));
        if (!add.length) {
          say(`Roblox didn't send what's in ${item.name}.`);
          return;
        }
        setKnown((m) => new Map([...m, ...parts]));
        setBundleOf((m) => {
          const n = new Map(m);
          for (const a of add) n.set(a.id, item.key);
          return n;
        });
        const now = lookRef.current;
        apply({ ...now, assets: wear(now.assets, add) });
      } catch {
        say(`Roblox didn't send what's in ${item.name}.`);
      }
      return;
    }

    if (isWorn(item)) {
      apply({ ...cur, assets: cur.assets.filter((a) => a.id !== item.id) });
      return;
    }
    apply({ ...cur, assets: wear(cur.assets, [{ id: item.id, assetType: item.assetType! }]) });
  };
  const takeOff = (id: number) => apply({ ...look, assets: look.assets.filter((a) => a.id !== id) });

  /** Puts on several items in one step (one undo), e.g. everything in your cart. */
  const tryOnAll = async (items: CachedItem[]) => {
    const todo = items.filter((i) => canWear(i) && !isWorn(i));
    if (!todo.length) return;
    setKnown((m) => new Map([...m, ...todo.map((i) => [i.key, i] as const)]));
    const add: WornAsset[] = [];
    const bundles = new Map<number, ItemKey>();
    for (const item of todo) {
      if (item.itemType !== 'Bundle') {
        add.push({ id: item.id, assetType: item.assetType! });
        continue;
      }
      try {
        const parts = await getItems(await getBundleParts(item.id));
        setKnown((m) => new Map([...m, ...parts]));
        for (const p of parts.values()) {
          if (!p.assetType || !SLOT[p.assetType]) continue;
          add.push({ id: p.id, assetType: p.assetType });
          bundles.set(p.id, item.key);
        }
      } catch {
        say(`Roblox didn't send what's in ${item.name}.`);
      }
    }
    if (bundles.size) setBundleOf((m) => new Map([...m, ...bundles]));
    const now = lookRef.current;
    apply({ ...now, assets: wear(now.assets, add) });
  };

  /* Saving. In My avatar every change saves by itself, so the preview keeps up. */
  const save = async (next: AvatarLook, message?: string): Promise<boolean> => {
    if (saving.current) return false;
    saving.current = true;
    setBusy('Saving…');
    try {
      const refused = await saveAvatar(next, savedRef.current);
      const kept = { ...next, assets: next.assets.filter((a) => !refused.includes(a.id)) };
      setSaved(kept);
      if (refused.length) {
        setLook((l) => ({ ...l, assets: l.assets.filter((a) => !refused.includes(a.id)) }));
      }
      setModelVersion((v) => v + 1);
      if (refused.length)
        say(`Roblox wouldn't put on ${refused.length} item${refused.length === 1 ? '' : 's'}.`);
      else if (message) say(message);
      return true;
    } catch (err) {
      say(`Roblox didn't save your avatar. ${err instanceof Error ? err.message : ''}`.trim());
      return false;
    } finally {
      saving.current = false;
      setBusy(null);
    }
  };

  useEffect(() => {
    if (dress || !changed || busy) return;
    const t = window.setTimeout(() => void save(lookRef.current), 900);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look, saved, dress, busy]);

  /* Modes: My avatar is what you're wearing on Roblox; Dress up keeps its own look. */
  const switchMode = (next: Mode) => {
    if (next === mode) return;
    if (next === 'avatar') {
      setStash(look);
      setLook(saved);
      setOwn('all');
    } else {
      if (stash) setLook(stash);
      setStash(null);
      if (tab === 'body') setTab('items');
    }
    setMode(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'z') undo();
      if (e.key === 'm') switchMode(dress ? 'avatar' : 'dress');
      if (e.key === 'Escape') setBuying(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* Buying: parts of a bundle are bought as the bundle. */
  const worn = look.assets.map((a) => ({ asset: a, item: lookup(keyOf(a)) }));
  const buyKey = (a: { id: number }) => bundleOf.get(a.id) ?? keyOf(a);
  /**
   * Off-sale items can't be bought, so they never count toward a purchase. Most
   * are things you already own that Roblox's inventory list doesn't show.
   */
  const buyable = (a: { id: number }) => {
    const i = lookup(buyKey(a));
    return !!i && i.price !== null;
  };
  const unowned = owned.data ? worn.filter((w) => !ownsAsset(w.asset) && buyable(w.asset)) : [];
  const toBuy = [...new Set(unowned.map((w) => bundleOf.get(w.asset.id) ?? keyOf(w.asset)))];
  const total = toBuy.reduce((n, k) => n + (lookup(k)?.price ?? 0), 0);

  const confirmBuy = async (picked: ItemKey[]) => {
    setBuying(null);
    const items = picked.map((k) => lookup(k)).filter((i): i is CachedItem => !!i);
    const bought: CachedItem[] = [];
    const onRoblox: CachedItem[] = [];
    const failed: string[] = [];
    setBusy('Buying…');
    for (const [n, item] of items.entries()) {
      setBusy(`Buying ${n + 1} of ${items.length}…`);
      const res = await buyItem(item);
      if (res.ok) bought.push(item);
      else if (res.onRoblox) onRoblox.push(item);
      else failed.push(`${item.name}: ${res.reason}`);
    }
    setBusy(null);
    if (bought.length) {
      await addOwned(me.id, bought);
      getRobux(me.id).then(setBalance, () => {});
    }
    // Anything you chose not to buy, or that didn't go through, comes off. Everything else stays.
    const have = new Set(bought.map((i) => i.key));
    const offered = new Set(toBuy);
    const cur = lookRef.current;
    const next = {
      ...cur,
      assets: cur.assets.filter((a) => {
        const b = bundleOf.get(a.id);
        return !offered.has(buyKey(a)) || have.has(keyOf(a)) || (!!b && have.has(b));
      }),
    };
    setLook(next);
    if (bought.length) {
      await save(next, `Bought ${bought.length} item${bought.length === 1 ? '' : 's'} and put them on`);
    }
    if (onRoblox.length)
      say(`${onRoblox.map((i) => i.name).join(', ')}: limited items are bought on Roblox.`);
    if (failed.length) say(failed.join(' · '));
  };

  /**
   * Puts on an outfit. One you can fully wear stays in My avatar and saves to
   * Roblox; one with items left to buy opens in Dress up.
   */
  const wearOutfit = async (l: AvatarLook, outfit?: { id: number; thumb?: string }) => {
    const found = await getItems(l.assets.map(keyOf)).catch(() => new Map<ItemKey, CachedItem>());
    setKnown((m) => new Map([...m, ...found]));
    const toGet = l.assets.filter((a) => {
      if (ownsAsset(a)) return false;
      const i = found.get(keyOf(a)) ?? lookup(keyOf(a));
      return !!i && i.price !== null;
    });
    if (toGet.length && !dress) {
      switchMode('dress');
      say(
        `${toGet.length} item${toGet.length === 1 ? '' : 's'} in this outfit ${toGet.length === 1 ? "isn't" : "aren't"} yours yet, so it opened in Dress up.`,
      );
    } else if (!dress) {
      say('Outfit on. Saving to Roblox…');
    }
    setOutfitShown(outfit ? { ...outfit, look: l } : null);
    apply(l);
    setTab('items');
  };

  const purchase = (() => {
    if (busy) return { label: busy, onClick: undefined };
    if (toBuy.length) {
      const paid = total > 0;
      return {
        label: paid
          ? `Purchase ${toBuy.length} item${toBuy.length === 1 ? '' : 's'} · ${robux(total)}`
          : `Get ${toBuy.length} free item${toBuy.length === 1 ? '' : 's'}`,
        onClick: () => setBuying(toBuy),
      };
    }
    if (changed) return { label: 'Wear this look', onClick: () => void save(look, 'Avatar updated') };
    return { label: 'Nothing to buy', onClick: undefined };
  })();

  const saveOutfit = async () => {
    const name = `Outfit ${new Date().toLocaleDateString()}`;
    if (unowned.length) {
      const next = [{ name, look, savedAt: Date.now() }, ...looks];
      setLooks(next);
      writeLooks(next);
      say('Saved in Flora. Roblox only keeps outfits you fully own.');
      return;
    }
    try {
      await createOutfit(name, look);
      outfits.reload();
      say('Saved as outfit');
    } catch (err) {
      say(`Roblox didn't save the outfit. ${err instanceof Error ? err.message : ''}`.trim());
    }
  };

  /* Grid: owned items (My avatar), or the marketplace (Dress up). */
  const category = MY_CATEGORIES.find((c) => c.id === cat)!;
  const q = query.trim().toLowerCase();
  const matches = (i: CachedItem, text: string) =>
    !text || i.name.toLowerCase().includes(text) || (i.creatorName ?? '').toLowerCase().includes(text);
  const node = selectedNode(menu.data, filters);
  const ownedList = useMemo(() => [...(owned.data?.items.values() ?? [])], [owned.data]);

  const catalog = useCatalogSearch(
    filters,
    dress && tab === 'items' && own !== 'owned',
    (i) => canWear(i) && (own !== 'unowned' || !ownsKey(i.key)),
  );

  const grid: CachedItem[] = useMemo(() => {
    if (!dress) return ownedList.filter((i) => inCategory(category, i) && matches(i, q));
    if (own === 'owned') {
      const text = filters.keyword.trim().toLowerCase();
      return ownedList.filter((i) => inNode(node, i) && matches(i, text));
    }
    return catalog.items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dress, own, ownedList, catalog.items, cat, q, node, filters.keyword]);

  const [limit, setLimit] = useState(120);
  useEffect(() => setLimit(120), [cat, q, own, mode, filters]);

  const outfits = useReloadable(() => getOutfits(me.id), [me.id]);
  const cart = useCart();
  const cartWearable = cart.items.filter((i) => canWear(i));
  const outfitIds = (outfits.data ?? []).map((o) => o.id);
  const outfitPics = useAsync(
    async () => (outfitIds.length ? getOutfitPictures(outfitIds) : new Map<number, string>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [outfitIds.join()],
  );
  const showingOutfit = !!outfitShown && sameLook(look, outfitShown.look);
  const outfitModel = useAsync(
    async () => (outfitShown ? getOutfitModel(outfitShown.id) : null),
    [outfitShown?.id],
  );

  const tabs: [Tab, string][] = dress
    ? [
        ['items', 'Marketplace'],
        ['cart', `Cart · ${cart.items.length}`],
        ['outfits', `Outfits · ${(outfits.data?.length ?? 0) + looks.length}`],
      ]
    : [
        ['items', `My items · ${owned.data ? owned.data.keys.size.toLocaleString() : '…'}`],
        ['body', 'Body'],
        ['outfits', `Outfits · ${(outfits.data?.length ?? 0) + looks.length}`],
      ];
  const shownTab = tabs.some(([t]) => t === tab) ? tab : 'items';
  const gridLoading = dress && own !== 'owned' ? catalog.loading && !catalog.items.length : owned.loading;
  const focused = focus ? lookup(focus) : undefined;
  /** One line over the preview saying what it shows. */
  const notOwned = unowned.length ? ` · ${unowned.length} not owned` : '';
  const previewStatus = (() => {
    if (showingOutfit) return dress && changed ? `Trying on this outfit${notOwned}` : null;
    if (drawing || drawingFirst) return `Updating preview…${dress ? notOwned : ''}`;
    if (drawFailed === sig && changed) return "Roblox couldn't draw this look · showing your saved avatar";
    if (dress && changed) return `Trying on${notOwned}`;
    return null;
  })();
  const flatSrc = view === 'face' ? (flat.data?.head ?? flat.data?.body) : flat.data?.body;

  return (
    <div className="studio">
      <header className="studio-head">
        <h1>Avatar</h1>
        <div className="studio-modes" role="tablist" aria-label="Mode">
          {(
            [
              ['avatar', 'My avatar', 'Items you own', 'Edit with what you own. Changes save as you go (M)'],
              [
                'dress',
                'Dress up',
                'Try anything',
                'Try on any item from the marketplace, then buy it all at once (M)',
              ],
            ] as const
          ).map(([m, label, sub, hint]) => (
            <button key={m} role="tab" aria-selected={mode === m} title={hint} onClick={() => switchMode(m)}>
              <span className="studio-mode-label">{label}</span>
              <span className="studio-mode-sub">{sub}</span>
            </button>
          ))}
        </div>
        <span className="studio-note">
          {dress
            ? 'Try on anything. Nothing is bought until you press Purchase.'
            : busy
              ? busy
              : changed
                ? 'Saving soon…'
                : 'Changes save to Roblox as you go.'}
        </span>
        <button
          className="button button-quiet button-small"
          onClick={undo}
          disabled={!hist.length}
          title="Undo (Z)"
        >
          Undo
        </button>
        <button
          className="button button-quiet button-small"
          onClick={reset}
          disabled={!canReset}
          title={
            dress
              ? "Back to what you're wearing on Roblox"
              : 'Back to how your avatar was when you opened this page'
          }
        >
          Reset
        </button>
      </header>

      <div className="studio-body">
        <section className="studio-left">
          <div className="studio-preview">
            {showingOutfit && outfitModel.data ? (
              <Model3D manifest={outfitModel.data} view={view} label="Outfit" poster={outfitShown?.thumb} />
            ) : showingOutfit && outfitShown?.thumb && (outfitModel.loading || !avatarModel.data) ? (
              <img className="studio-flat" src={outfitShown.thumb} alt="Outfit" />
            ) : showDrawn && drawn.model ? (
              <Model3D
                manifest={drawn.model}
                view={view}
                label="Your avatar with what you're trying on"
                poster={drawn.image}
              />
            ) : showDrawn && drawn.image ? (
              <img className="studio-flat" src={drawn.image} alt="Your avatar with what you're trying on" />
            ) : avatarModel.data ? (
              <Model3D manifest={avatarModel.data} view={view} label="Your avatar" poster={flatSrc} />
            ) : avatarModel.loading && flatSrc ? (
              <img className="studio-flat" src={flatSrc} alt="Your avatar" />
            ) : avatarModel.loading ? (
              <span className="model3d-note">Loading your avatar…</span>
            ) : flatSrc ? (
              <img className="studio-flat" src={flatSrc} alt="Your avatar" />
            ) : (
              <span className="model3d-note">
                {flat.loading ? 'Loading your avatar…' : "Roblox didn't send a picture of your avatar."}
              </span>
            )}
            {previewStatus && (
              <span className="studio-badge" role="status">
                {previewStatus}
              </span>
            )}
            <div className="studio-views">
              {(
                [
                  ['body', 'Full body'],
                  ['face', 'Face'],
                  ['back', 'Back'],
                ] as const
              ).map(([v, label]) => (
                <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          {focus && (
            <div className="studio-item-preview">
              <div className="studio-item-model">
                {itemModel.data ? (
                  <Model3D
                    manifest={itemModel.data}
                    label={focused?.name ?? 'Item'}
                    poster={focused?.thumb}
                  />
                ) : focused?.thumb ? (
                  <img src={focused.thumb} alt="" />
                ) : itemModel.loading ? (
                  <span className="model3d-note">Loading 3D…</span>
                ) : focused?.thumb ? (
                  <img src={focused.thumb} alt="" />
                ) : (
                  <span className="model3d-note">No 3D model</span>
                )}
              </div>
              <div className="studio-item-text">
                <span className="studio-item-name">{focused?.name ?? 'Item'}</span>
                <span className="muted small">
                  {slotLabel(focused)}
                  {focused?.creatorName ? ` · ${focused.creatorName}` : ''}
                  {focused && limitedLabel(focused) ? ` · ${limitedLabel(focused)}` : ''}
                </span>
                {focused && <Price item={focused} owned={!!focus && ownsKey(focus)} />}
                <a
                  className="section-link section-link-muted"
                  href={to(`/${focused?.itemType === 'Bundle' ? 'bundles' : 'catalog'}/${focused?.id}`)}
                >
                  Item details
                </a>
              </div>
              <button className="toast-close" aria-label="Close item preview" onClick={() => setFocus(null)}>
                ✕
              </button>
            </div>
          )}

          <div className="studio-wearing">
            <div className="studio-wearing-head">
              <span className="studio-wearing-title">Wearing · {look.assets.length}</span>
              <span className="muted small">
                {unowned.length ? `${unowned.length} not owned` : 'All owned'}
              </span>
            </div>
            {worn.map(({ asset, item }) => {
              const mine = ownsAsset(asset);
              const bundle = bundleOf.get(asset.id);
              return (
                <div key={asset.id} className="studio-worn-row">
                  <button
                    className="studio-worn-thumb"
                    onClick={() => setFocus(keyOf(asset))}
                    aria-label={`Preview ${item?.name ?? 'item'}`}
                  >
                    {item?.thumb && <img src={item.thumb} alt="" />}
                  </button>
                  <span className="studio-worn-text">
                    <span className="studio-worn-name">{item?.name ?? '…'}</span>
                    <span className="muted small">
                      {SLOT[asset.assetType] ?? 'Item'}
                      {item && limitedLabel(item) ? ` · ${limitedLabel(item)}` : ''}
                      {bundle && lookup(bundle) ? ` · from ${lookup(bundle)!.name}` : ''}
                    </span>
                  </span>
                  {bundle && !mine ? (
                    <span className="price price-small is-off">In bundle</span>
                  ) : (
                    <Price item={item} owned={mine} small />
                  )}
                  <button
                    className="toast-close"
                    aria-label="Take off"
                    title="Take off"
                    onClick={() => takeOff(asset.id)}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
            <div className="studio-wearing-foot">
              {dress && toBuy.length > 0 && (
                <div className="studio-total">
                  <span className="muted">
                    {toBuy.length} item{toBuy.length === 1 ? '' : 's'} to buy
                  </span>
                  <b>{robux(total)}</b>
                </div>
              )}
              {dress && toBuy.some((k) => !cart.has(k)) && (
                <button
                  className="button button-quiet button-small"
                  onClick={() => {
                    const items = toBuy.map((k) => lookup(k)).filter((i): i is CachedItem => !!i);
                    cart.add(items);
                    say(`Added ${items.length} item${items.length === 1 ? '' : 's'} to your cart`);
                  }}
                >
                  Add {toBuy.length === 1 ? 'it' : `these ${toBuy.length}`} to cart
                </button>
              )}
              {dress && (
                <button
                  className={`button ${purchase.onClick ? 'button-accent' : 'button-quiet'} studio-primary`}
                  onClick={purchase.onClick}
                  disabled={!purchase.onClick}
                >
                  {purchase.label}
                </button>
              )}
              <div className="studio-foot-row">
                <button className="button button-quiet button-small" onClick={saveOutfit} disabled={!!busy}>
                  Save as outfit
                </button>
                <span className="muted small">Balance: {balance === null ? '…' : robux(balance)}</span>
              </div>
            </div>
          </div>
        </section>

        <section className="studio-right">
          <div className="tabs studio-tabs" role="tablist">
            {tabs.map(([t, label]) => (
              <button
                key={t}
                role="tab"
                className="tab"
                aria-selected={shownTab === t}
                onClick={() => setTab(t)}
              >
                {label}
              </button>
            ))}
          </div>

          {shownTab === 'items' && (
            <>
              {dress ? (
                <>
                  <div className="studio-filters">
                    <div className="segmented" role="group" aria-label="Ownership">
                      {(
                        [
                          ['all', 'All'],
                          ['owned', 'Owned'],
                          ['unowned', 'Not owned'],
                        ] as const
                      ).map(([o, label]) => (
                        <button key={o} aria-pressed={own === o} onClick={() => setOwn(o)}>
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <CatalogFilters
                    value={filters}
                    onChange={setFilters}
                    menu={menu.data}
                    hideCategories={['Backgrounds', 'Animations']}
                  />
                </>
              ) : (
                <>
                  <div className="studio-filters">
                    <label className="search-field studio-search">
                      <input
                        type="search"
                        placeholder="Search your items"
                        aria-label="Search your items"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="chips" role="group" aria-label="Category">
                    {MY_CATEGORIES.map((c) => (
                      <button
                        key={c.id}
                        className="chip"
                        aria-pressed={cat === c.id}
                        onClick={() => setCat(c.id)}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <span className="muted small">
                {grid.length.toLocaleString()} item{grid.length === 1 ? '' : 's'} · Click to put on, click
                again to take off
              </span>

              {gridLoading ? (
                <div className="item-grid">
                  {Array.from({ length: 12 }, (_, i) => (
                    <Skeleton key={i} height={200} />
                  ))}
                </div>
              ) : grid.length === 0 ? (
                <p className="tab-note">
                  {dress
                    ? catalog.error
                      ? "Roblox didn't send the marketplace. Try again in a moment."
                      : catalog.total
                        ? 'Nothing on this page matches. Load more to keep looking.'
                        : 'No items match. Try another category or clear the search.'
                    : "You don't own anything here yet. Switch to Dress up to find some."}
                </p>
              ) : (
                <ItemTiles items={grid.slice(0, limit)} isWorn={isWorn} owns={ownsKey} onPick={toggleItem} />
              )}
              {grid.length > limit ? (
                <button className="button button-quiet load-more" onClick={() => setLimit((l) => l + 120)}>
                  Show more
                </button>
              ) : (
                dress &&
                own !== 'owned' &&
                catalog.next && (
                  <button
                    className="button button-quiet load-more"
                    onClick={catalog.more}
                    disabled={catalog.loading}
                  >
                    {catalog.loading ? 'Loading…' : 'Load more'}
                  </button>
                )
              )}
            </>
          )}

          {shownTab === 'cart' && (
            <>
              <div className="studio-cart-head">
                <span className="muted small">
                  {cart.items.length
                    ? 'Click an item to put it on or take it off. Buy from the cart when the look is right.'
                    : 'Your cart is empty. Add items from the Marketplace tab or the marketplace page.'}
                </span>
                {cart.items.length > 0 && (
                  <div className="studio-cart-actions">
                    <button
                      className="button button-quiet button-small"
                      disabled={!cartWearable.some((i) => !isWorn(i))}
                      onClick={() => void tryOnAll(cartWearable)}
                    >
                      Try on all
                    </button>
                    <button className="button button-accent button-small" onClick={() => cart.setOpen(true)}>
                      Check out
                    </button>
                  </div>
                )}
              </div>
              {cartWearable.length > 0 && (
                <ItemTiles items={cartWearable} isWorn={isWorn} owns={ownsKey} onPick={toggleItem} />
              )}
              {cart.items.length > cartWearable.length && (
                <p className="muted small">
                  {cart.items.length - cartWearable.length} item
                  {cart.items.length - cartWearable.length === 1
                    ? " in your cart can't"
                    : "s in your cart can't"}{' '}
                  be worn here (like animations or backgrounds).
                </p>
              )}
            </>
          )}

          {shownTab === 'body' && (
            <BodyEditor
              look={look}
              rules={rules}
              onChange={apply}
              owned={ownedList}
              loading={owned.loading}
              isWorn={isWorn}
              onPick={toggleItem}
            />
          )}

          {shownTab === 'outfits' && (
            <>
              <span className="muted small">
                {dress
                  ? "Outfits can include items you don't own yet. Try one on, then buy what's missing."
                  : "Outfits with items you don't own open in Dress up."}
              </span>
              <div className="studio-outfits">
                {looks.map((l) => {
                  const miss = l.look.assets.filter(
                    (a) => !ownsAsset(a) && lookup(keyOf(a))?.price !== null,
                  ).length;
                  const ref: OutfitRef = { kind: 'local', savedAt: l.savedAt, name: l.name };
                  return (
                    <OutfitCard
                      key={`look-${l.savedAt}`}
                      name={l.name}
                      sub={`Saved in Flora · ${miss ? `${miss} not owned` : 'All owned'}`}
                      action={dress ? 'Try on' : 'Wear'}
                      onWear={() => void wearOutfit(l.look)}
                      onOverwrite={() => setOverwriting(ref)}
                      onDelete={() => setDeleting(ref)}
                    />
                  );
                })}
                {outfits.data?.map((o) => {
                  const thumb = outfitPics.data?.get(o.id) ?? o.thumb;
                  return (
                    <OutfitCard
                      key={o.id}
                      name={o.name}
                      thumb={thumb}
                      action={dress ? 'Try on' : 'Wear'}
                      onWarm={() => void getOutfitModel(o.id)}
                      onWear={async () => {
                        try {
                          void getOutfitModel(o.id);
                          await wearOutfit(await getOutfitLook(o.id, lookRef.current), { id: o.id, thumb });
                        } catch {
                          say("Roblox didn't send that outfit.");
                        }
                      }}
                      onOverwrite={() => setOverwriting({ kind: 'roblox', id: o.id, name: o.name })}
                      onDelete={() => setDeleting({ kind: 'roblox', id: o.id, name: o.name })}
                    />
                  );
                })}
              </div>
              {outfits.loading && <Skeleton height={220} />}
              {!outfits.loading && !outfits.data?.length && !looks.length && (
                <p className="tab-note">No outfits yet. Put a look together and press Save as outfit.</p>
              )}
            </>
          )}
        </section>
      </div>

      {buying && (
        <BuyDialog
          items={buying.map((k) => lookup(k)).filter((i): i is CachedItem => !!i)}
          balance={balance}
          onClose={() => setBuying(null)}
          onConfirm={confirmBuy}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title={`Delete "${deleting.name}"?`}
          body={
            deleting.kind === 'roblox'
              ? 'The outfit is removed from your Roblox account. The items in it stay yours.'
              : 'The look is removed from Flora. The items in it stay yours.'
          }
          confirmLabel="Delete outfit"
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            const target = deleting;
            setDeleting(null);
            if (target.kind === 'local') {
              const next = looks.filter((l) => l.savedAt !== target.savedAt);
              setLooks(next);
              writeLooks(next);
              say('Outfit deleted');
              return;
            }
            try {
              await deleteOutfit(target.id);
              forgetOutfitModel(target.id);
              outfits.reload();
              say('Outfit deleted');
            } catch {
              say("Roblox didn't delete the outfit.");
            }
          }}
        />
      )}

      {overwriting && (
        <ConfirmDialog
          title={`Overwrite "${overwriting.name}"?`}
          body="The outfit will hold what you're wearing in the preview now. What it held before is replaced."
          confirmLabel="Overwrite outfit"
          onCancel={() => setOverwriting(null)}
          onConfirm={async () => {
            const target = overwriting;
            setOverwriting(null);
            const cur = lookRef.current;
            if (target.kind === 'local') {
              const next = looks.map((l) => (l.savedAt === target.savedAt ? { ...l, look: cur } : l));
              setLooks(next);
              writeLooks(next);
              say(`"${target.name}" now holds this look`);
              return;
            }
            if (unowned.length) {
              say("Roblox only keeps outfits you fully own. Buy what's missing first, or save it in Flora.");
              return;
            }
            try {
              await updateOutfit(target.id, target.name, cur);
              forgetOutfitModel(target.id);
              if (outfitShown?.id === target.id) setOutfitShown({ ...outfitShown, look: cur });
              outfits.reload();
              say(`"${target.name}" now holds this look`);
            } catch (err) {
              say(`Roblox didn't update the outfit. ${err instanceof Error ? err.message : ''}`.trim());
            }
          }}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          <span>{toast}</span>
          <button className="toast-close" aria-label="Dismiss" onClick={() => setToast(null)}>
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

/** An outfit: the card puts it on; the ··· menu overwrites or deletes it. */
function OutfitCard({
  name,
  thumb,
  sub,
  action,
  onWear,
  onWarm,
  onOverwrite,
  onDelete,
}: {
  name: string;
  thumb?: string;
  sub?: string;
  action: string;
  onWear: () => void;
  onWarm?: () => void;
  onOverwrite: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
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

  return (
    <div className="studio-outfit" ref={root} onPointerEnter={onWarm}>
      <button className="studio-outfit-wear" onClick={onWear} onFocus={onWarm} title={`${action}: ${name}`}>
        <span className={`studio-outfit-thumb${thumb ? '' : ' studio-outfit-local'}`}>
          {thumb ? <img src={thumb} alt="" loading="lazy" /> : 'Saved in Flora'}
        </span>
        <span className="studio-outfit-name">{name}</span>
        {sub && <span className="muted small">{sub}</span>}
      </button>
      <button
        className="studio-outfit-more"
        aria-label={`More for ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        ···
      </button>
      {open && (
        <div className="menu studio-outfit-menu" role="menu">
          <button
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              onOverwrite();
            }}
          >
            Overwrite with current look
          </button>
          <button
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              onDelete();
            }}
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

/** A grid of items to click on and off. Worn ones get the green outline. */
function ItemTiles({
  items,
  isWorn,
  owns,
  onPick,
}: {
  items: CachedItem[];
  isWorn: (i: CachedItem) => boolean;
  owns: (k: ItemKey) => boolean;
  onPick: (i: CachedItem) => void;
}) {
  return (
    <div className="item-grid">
      {items.map((i) => (
        <ItemCard
          key={i.key}
          item={{ ...i, type: slotLabel(i) }}
          owned={owns(i.key)}
          pressed={isWorn(i)}
          onClick={() => onPick(i)}
          detailsHref={to(`/${i.itemType === 'Bundle' ? 'bundles' : 'catalog'}/${i.id}`)}
        />
      ))}
    </div>
  );
}

function useReloadable<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [n, setN] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const state = useAsync(fn, [...deps, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

/* ---------- Body ---------- */

const SCALE_LABELS: [keyof Scales, string][] = [
  ['height', 'Height'],
  ['width', 'Width'],
  ['head', 'Head'],
];
const SHAPE_LABELS: [keyof Scales, string][] = [
  ['bodyType', 'Body type'],
  ['proportion', 'Proportions'],
];

const PART_LABEL: Record<BodyPart, string> = {
  head: 'Head',
  torso: 'Torso',
  leftArm: 'Left arm',
  rightArm: 'Right arm',
  leftLeg: 'Left leg',
  rightLeg: 'Right leg',
};

/** The body part tabs: one per part, plus whole bodies sold as bundles. */
const PART_TABS: Category[] = [
  { id: 'head', label: 'Head', types: [17, 79], bundles: [4] },
  { id: 'face', label: 'Face', types: [18] },
  { id: 'torso', label: 'Torso', types: [27] },
  { id: 'right-arm', label: 'Right arm', types: [28] },
  { id: 'left-arm', label: 'Left arm', types: [29] },
  { id: 'right-leg', label: 'Right leg', types: [31] },
  { id: 'left-leg', label: 'Left leg', types: [30] },
  { id: 'full', label: 'Full body', types: [], bundles: [1] },
];

/**
 * The handful of tones most people pick: skin tones from light to dark, plus
 * Roblox's classic yellow. Looked up by name in Roblox's palette, so a renamed
 * tone just drops out.
 */
const COMMON_TONES = [
  'Pastel brown',
  'Light orange',
  'Nougat',
  'Dark orange',
  'Reddish brown',
  'Bright yellow',
];
function commonTones<T extends { name: string }>(palette: T[]): T[] {
  const found = COMMON_TONES.flatMap((n) => palette.filter((p) => p.name === n).slice(0, 1));
  return found.length >= 3 ? found : palette.slice(0, 6);
}

/**
 * Body types as Roblox's editor names them. Classic, Rounded and Slim are R15
 * with different body type and proportion scales; Blocky is the R6 rig.
 */
type BodyTypeId = 'classic' | 'rounded' | 'slim' | 'blocky';
const BODY_TYPES: { id: BodyTypeId; label: string; bodyType: number; proportion: number }[] = [
  { id: 'classic', label: 'Classic', bodyType: 0, proportion: 0 },
  { id: 'rounded', label: 'Rounded', bodyType: 1, proportion: 0 },
  { id: 'slim', label: 'Slim', bodyType: 1, proportion: 1 },
  { id: 'blocky', label: 'Blocky', bodyType: 0, proportion: 0 },
];

function bodyTypeOf(l: AvatarLook): BodyTypeId {
  if (l.avatarType === 'R6') return 'blocky';
  if (l.scales.bodyType < 0.5) return 'classic';
  return l.scales.proportion >= 0.5 ? 'slim' : 'rounded';
}

function withBodyType(l: AvatarLook, id: BodyTypeId, rules: AvatarRules): AvatarLook {
  if (id === 'blocky') return { ...l, avatarType: 'R6' };
  const t = BODY_TYPES.find((b) => b.id === id)!;
  const clamp = (k: keyof Scales, v: number) => {
    const r = rules.scales[k];
    return r ? Math.min(r.max, Math.max(r.min, v)) : v;
  };
  return {
    ...l,
    avatarType: 'R15',
    scales: {
      ...l.scales,
      bodyType: clamp('bodyType', t.bodyType),
      proportion: clamp('proportion', t.proportion),
    },
  };
}

/** One body type card, with your avatar drawn in that body. */
function BodyTypeCard({
  label,
  look,
  rules,
  selected,
  onPick,
}: {
  label: string;
  look: AvatarLook;
  rules: AvatarRules;
  selected: boolean;
  onPick: () => void;
}) {
  const pic = useAsync(() => renderLook(look, rules, '2d'), [lookSignature(look)]);
  return (
    <button className="body-type" aria-pressed={selected} onClick={onPick}>
      <span className="body-type-pic">{pic.data && <img src={pic.data} alt="" />}</span>
      <span className="body-type-label">{label}</span>
    </button>
  );
}

function BodyEditor({
  look,
  rules,
  onChange,
  owned,
  loading,
  isWorn,
  onPick,
}: {
  look: AvatarLook;
  rules: AvatarRules;
  onChange: (l: AvatarLook) => void;
  owned: CachedItem[];
  loading: boolean;
  isWorn: (i: CachedItem) => boolean;
  onPick: (i: CachedItem) => void;
}) {
  const [parts, setParts] = useState<Set<BodyPart>>(new Set(BODY_PARTS));
  const [perPart, setPerPart] = useState(false);
  const r15 = look.avatarType === 'R15';
  const target = perPart ? [...parts] : [...BODY_PARTS];
  const shown = target[0] ? look.bodyColors[target[0]].toUpperCase() : '';
  const current = bodyTypeOf(look);
  const [allTones, setAllTones] = useState(false);
  const common = useMemo(() => commonTones(rules.palette), [rules.palette]);
  // Your current tone always shows, even when it isn't one of the common ones.
  const mineTone = rules.palette.find((p) => p.hex.toUpperCase() === shown);
  const tones = allTones
    ? rules.palette
    : mineTone && !common.includes(mineTone)
      ? [...common, mineTone]
      : common;

  const paint = (hex: string) =>
    onChange({
      ...look,
      bodyColors: { ...look.bodyColors, ...Object.fromEntries(target.map((b) => [b, hex.toUpperCase()])) },
    });

  const owns = () => true;
  const [partTab, setPartTab] = useState(PART_TABS[0].id);
  const part = PART_TABS.find((t) => t.id === partTab)!;
  const partItems = owned.filter((i) => inCategory(part, i));

  const slider = ([k, label]: [keyof Scales, string]) => {
    const rule = rules.scales[k];
    if (!rule) return null;
    const v = look.scales[k];
    return (
      <label key={k} className="studio-slider">
        <span>{label}</span>
        <input
          type="range"
          min={rule.min}
          max={rule.max}
          step={rule.increment || 0.01}
          value={v}
          disabled={!r15}
          onChange={(e) => onChange({ ...look, scales: { ...look.scales, [k]: Number(e.target.value) } })}
        />
        <span className="studio-slider-value">{Math.round(v * 100)}%</span>
      </label>
    );
  };

  return (
    <div className="studio-body-editor">
      <section className="body-section">
        <div className="body-section-head">
          <h3>Skin tone</h3>
          <button className="body-link" aria-pressed={perPart} onClick={() => setPerPart((v) => !v)}>
            {perPart ? 'Color all parts' : 'Color each part'}
          </button>
        </div>
        {perPart && (
          <div className="studio-parts" role="group" aria-label="Body parts to color">
            {BODY_PARTS.map((b) => {
              const on = parts.has(b);
              return (
                <button
                  key={b}
                  className="chip studio-part"
                  aria-pressed={on}
                  onClick={() =>
                    setParts((s) => {
                      const n = new Set(s);
                      if (on) n.delete(b);
                      else n.add(b);
                      return n;
                    })
                  }
                >
                  <span className="studio-part-swatch" style={{ background: look.bodyColors[b] }} />
                  {PART_LABEL[b]}
                </button>
              );
            })}
          </div>
        )}
        <div className="studio-tones">
          {tones.map((p) => (
            <button
              key={p.hex + p.name}
              className="studio-tone"
              style={{ background: p.hex }}
              aria-label={p.name}
              title={p.name}
              aria-pressed={p.hex.toUpperCase() === shown}
              disabled={!target.length}
              onClick={() => paint(p.hex)}
            />
          ))}
          <button
            className="studio-tone studio-tone-more"
            aria-expanded={allTones}
            title={allTones ? 'Fewer tones' : 'All tones'}
            aria-label={allTones ? 'Show fewer tones' : `Show all ${rules.palette.length} tones`}
            onClick={() => setAllTones((v) => !v)}
          >
            {allTones ? '−' : '+'}
          </button>
          <label className="studio-tone studio-tone-custom" title="Any color">
            <input
              type="color"
              aria-label="Any color"
              value={shown || '#A3A2A5'}
              disabled={!target.length}
              onChange={(e) => paint(e.target.value)}
            />
          </label>
        </div>
      </section>

      <section className="body-section">
        <h3>Body type</h3>
        <div className="body-types">
          {BODY_TYPES.map((t) => (
            <BodyTypeCard
              key={t.id}
              label={t.label}
              look={withBodyType(look, t.id, rules)}
              rules={rules}
              selected={current === t.id}
              onPick={() => current !== t.id && onChange(withBodyType(look, t.id, rules))}
            />
          ))}
        </div>
      </section>

      <section className="body-section">
        <div className="body-section-head">
          <h3>Scale</h3>
          {r15 && (
            <button
              className="body-link"
              onClick={() => onChange({ ...look, scales: { ...look.scales, height: 1, width: 1, head: 1 } })}
            >
              Reset
            </button>
          )}
        </div>
        {!r15 && <span className="muted small">Blocky bodies can't be scaled.</span>}
        <div className="body-sliders">{SCALE_LABELS.map(slider)}</div>
        {r15 && (
          <details className="body-more">
            <summary>Fine-tune body shape</summary>
            <div className="body-sliders">{SHAPE_LABELS.map(slider)}</div>
          </details>
        )}
      </section>

      <section className="body-section">
        <h3>Body parts</h3>
        <div className="tabs body-part-tabs" role="tablist" aria-label="Body part">
          {PART_TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              className="tab"
              aria-selected={partTab === t.id}
              onClick={() => setPartTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        {loading ? (
          <Skeleton height={220} />
        ) : partItems.length ? (
          <ItemTiles items={partItems} isWorn={isWorn} owns={owns} onPick={onPick} />
        ) : (
          <p className="tab-note">
            You don't own any {part.id === 'full' ? 'full bodies' : `${part.label.toLowerCase()} items`} yet.
            Find some in Dress up.
          </p>
        )}
      </section>
    </div>
  );
}

/* ---------- Buying ---------- */

function BuyDialog({
  items,
  balance,
  onClose,
  onConfirm,
}: {
  items: CachedItem[];
  balance: number | null;
  onClose: () => void;
  onConfirm: (keys: ItemKey[]) => void;
}) {
  const buyable = items.filter((i) => i.price !== null);
  const [picked, setPicked] = useState<Set<ItemKey>>(new Set(buyable.map((i) => i.key)));
  const chosen = buyable.filter((i) => picked.has(i.key));
  const total = chosen.reduce((n, i) => n + (i.price ?? 0), 0);
  const after = balance === null ? null : balance - total;
  const short = after !== null && after < 0;

  return (
    <div className="dialog-scrim" onClick={onClose}>
      <div
        className="dialog studio-buy"
        role="dialog"
        aria-modal="true"
        aria-label="Purchase items"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="studio-buy-head">
          <h2>Purchase this look</h2>
          <button className="toast-close" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        <p className="muted small">Untick anything you don't want. Skipped items come off the look.</p>
        <div className="studio-buy-list">
          {items.map((i) => {
            const on = picked.has(i.key);
            const offSale = i.price === null;
            return (
              <button
                key={i.key}
                role="checkbox"
                aria-checked={on}
                disabled={offSale}
                className="studio-buy-row"
                onClick={() =>
                  setPicked((s) => {
                    const n = new Set(s);
                    if (on) n.delete(i.key);
                    else n.add(i.key);
                    return n;
                  })
                }
              >
                <span className="check" aria-hidden="true" data-on={on ? '' : undefined} />
                <span className="studio-worn-thumb">{i.thumb && <img src={i.thumb} alt="" />}</span>
                <span className="studio-worn-text">
                  <span className="studio-worn-name">{i.name}</span>
                  <span className="muted small">
                    {slotLabel(i)}
                    {i.creatorName ? ` · ${i.creatorName}` : ''}
                    {i.isLimited ? ` · ${limitedLabel(i)}, bought on Roblox` : ''}
                  </span>
                </span>
                <Price item={i} small />
              </button>
            );
          })}
        </div>
        <div className="studio-total">
          <span className="muted">Total</span>
          <b>{robux(total)}</b>
        </div>
        <div className="studio-total">
          <span className="muted">Balance after</span>
          <span className={short ? 'studio-short' : ''}>{after === null ? '…' : robux(after)}</span>
        </div>
        <button
          className={`button ${short ? 'button-quiet' : 'button-accent'} studio-primary`}
          disabled={short || !chosen.length}
          onClick={() => onConfirm(chosen.map((i) => i.key))}
        >
          {short ? 'Not enough Robux' : `Purchase and wear · ${robux(total)}`}
        </button>
      </div>
    </div>
  );
}
