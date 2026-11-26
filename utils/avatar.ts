/**
 * Your avatar on Roblox: what you're wearing, body, outfits, and buying items.
 * Item details come from the item cache (itemCache.ts).
 */
import { api, get, post, request, wait, getOutfitThumbnails, RobloxError } from './roblox';
import type { CachedItem, ModelManifest } from './itemCache';

/* ---------- The avatar ---------- */

export type AvatarType = 'R6' | 'R15';

export interface Scales {
  height: number;
  width: number;
  head: number;
  depth: number;
  proportion: number;
  bodyType: number;
}

export const BODY_PARTS = ['head', 'torso', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg'] as const;
export type BodyPart = (typeof BODY_PARTS)[number];
/** Hex colors, with the leading #. */
export type BodyColors = Record<BodyPart, string>;

/** A worn asset. `meta` carries layered clothing order; kept as Roblox sent it. */
export interface WornAsset {
  id: number;
  assetType: number;
  meta?: Record<string, unknown>;
}

export interface AvatarLook {
  assets: WornAsset[];
  bodyColors: BodyColors;
  scales: Scales;
  avatarType: AvatarType;
}

const hex = (c: string | undefined) => `#${(c ?? 'A3A2A5').replace('#', '').toUpperCase()}`;

export async function getMyAvatar(): Promise<AvatarLook> {
  const res = await get<{
    scales: Scales;
    playerAvatarType: AvatarType;
    bodyColor3s?: Record<string, string>;
    assets: { id: number; assetType: { id: number }; meta?: Record<string, unknown> }[];
  }>(api('avatar', '/v2/avatar/avatar'));
  const c = res.bodyColor3s ?? {};
  return {
    assets: res.assets.map((a) => ({ id: a.id, assetType: a.assetType.id, meta: a.meta })),
    bodyColors: {
      head: hex(c.headColor3),
      torso: hex(c.torsoColor3),
      rightArm: hex(c.rightArmColor3),
      leftArm: hex(c.leftArmColor3),
      rightLeg: hex(c.rightLegColor3),
      leftLeg: hex(c.leftLegColor3),
    },
    scales: res.scales,
    avatarType: res.playerAvatarType,
  };
}

export interface ScaleRule {
  min: number;
  max: number;
  increment: number;
}

export interface AvatarRules {
  scales: Partial<Record<keyof Scales, ScaleRule>>;
  /** Skin tones Roblox offers. */
  palette: { name: string; hex: string; brickColorId: number }[];
  /** How many of each asset type can be worn at once. */
  maxPerType: Map<number, number>;
}

let rulesCache: Promise<AvatarRules> | null = null;

export function getAvatarRules(): Promise<AvatarRules> {
  rulesCache ??= get<{
    scales: Partial<Record<keyof Scales, ScaleRule>>;
    bodyColorsPalette: { brickColorId: number; hexColor: string; name: string }[];
    wearableAssetTypes: { id: number; maxNumber: number }[];
  }>(api('avatar', '/v1/avatar-rules')).then(
    (r) => ({
      scales: r.scales,
      palette: r.bodyColorsPalette.map((p) => ({
        name: p.name,
        hex: hex(p.hexColor),
        brickColorId: p.brickColorId,
      })),
      maxPerType: new Map(r.wearableAssetTypes.map((t) => [t.id, t.maxNumber])),
    }),
    (err) => {
      rulesCache = null;
      throw err;
    },
  );
  return rulesCache;
}

/**
 * Saves a look as your avatar: items, body colors, scales and rig. Returns the
 * ids Roblox refused (not owned, moderated, or not wearable together).
 */
export async function saveAvatar(look: AvatarLook, prev: AvatarLook): Promise<number[]> {
  const strip = (c: string) => c.replace('#', '');
  const jobs: Promise<unknown>[] = [];
  if (look.avatarType !== prev.avatarType) {
    jobs.push(
      post(api('avatar', '/v1/avatar/set-player-avatar-type'), { playerAvatarType: look.avatarType }),
    );
  }
  if (JSON.stringify(look.bodyColors) !== JSON.stringify(prev.bodyColors)) {
    const b = look.bodyColors;
    jobs.push(
      post(api('avatar', '/v2/avatar/set-body-colors'), {
        headColor3: strip(b.head),
        torsoColor3: strip(b.torso),
        rightArmColor3: strip(b.rightArm),
        leftArmColor3: strip(b.leftArm),
        rightLegColor3: strip(b.rightLeg),
        leftLegColor3: strip(b.leftLeg),
      }),
    );
  }
  if (JSON.stringify(look.scales) !== JSON.stringify(prev.scales)) {
    jobs.push(post(api('avatar', '/v1/avatar/set-scales'), look.scales));
  }
  await Promise.all(jobs);
  const res = await post<{ success?: boolean; invalidAssetIds?: number[] }>(
    api('avatar', '/v2/avatar/set-wearing-assets'),
    { assets: look.assets.map((a) => (a.meta ? { id: a.id, meta: a.meta } : { id: a.id })) },
  );
  // Ask for a fresh picture; harmless if Roblox is already redrawing.
  await post(api('avatar', '/v1/avatar/redraw-thumbnail'), {}).catch(() => {});
  return res.invalidAssetIds ?? [];
}

/** Reads the JSON that describes a 3D model (file hashes, camera, bounds). */
async function readManifest(url: string, what: string): Promise<ModelManifest | null> {
  const r = await fetch(url);
  if (!r.ok) {
    console.warn(`[Flora] ${what} 3D description failed:`, r.status, url);
    return null;
  }
  const json = await r.json();
  if (!json.obj || !json.mtl) {
    console.warn(`[Flora] ${what} 3D description has no model:`, json);
    return null;
  }
  return {
    obj: json.obj,
    mtl: json.mtl,
    textures: json.textures ?? [],
    camera: json.camera,
    aabb: json.aabb,
  };
}

/** Asks Roblox for a 3D model, waiting while it's still being drawn. `what` is for the console. */
async function fetchModel(path: string, what: string): Promise<ModelManifest | null> {
  for (let round = 0; round < 8; round++) {
    const res = await get<{ state: string; imageUrl: string | null }>(api('thumbnails', path));
    if (res.state === 'Completed' && res.imageUrl) return readManifest(res.imageUrl, what);
    if (res.state !== 'Pending') {
      console.warn(`[Flora] Roblox has no 3D ${what.toLowerCase()} right now:`, res.state);
      return null;
    }
    await wait(round < 3 ? 700 : 1200 + round * 400);
  }
  return null;
}

/** Your saved avatar as a 3D model; waits while Roblox is still drawing it. */
export function getAvatarModel(userId: number): Promise<ModelManifest | null> {
  return fetchModel(`/v1/users/avatar-3d?userId=${userId}`, 'Avatar');
}

const outfitModels = new Map<number, Promise<ModelManifest | null>>();

/** Drops a remembered outfit model, after the outfit changed. */
export const forgetOutfitModel = (outfitId: number) => void outfitModels.delete(outfitId);

/**
 * An outfit as a 3D model, straight from Roblox, without wearing it first. Kept
 * for the session, so hovering an outfit loads it ahead of the click.
 */
export function getOutfitModel(outfitId: number): Promise<ModelManifest | null> {
  let hit = outfitModels.get(outfitId);
  if (!hit) {
    hit = fetchModel(`/v1/users/outfit-3d?outfitId=${outfitId}`, 'Outfit').then(
      (m) => {
        if (!m) outfitModels.delete(outfitId);
        return m;
      },
      () => {
        outfitModels.delete(outfitId);
        return null;
      },
    );
    outfitModels.set(outfitId, hit);
  }
  return hit;
}

/* ---------- Drawing a look that isn't saved ---------- */

/** A short signature of a look, so the same look is never drawn twice. */
export const lookSignature = (l: AvatarLook) =>
  JSON.stringify([
    l.avatarType,
    l.assets.map((a) => a.id).sort((x, y) => x - y),
    BODY_PARTS.map((b) => l.bodyColors[b]),
    l.scales,
  ]);

/** Roblox's render API has taken body colors in two shapes over time; Flora tries hex first. */
function colorShapes(look: AvatarLook, rules: AvatarRules): Record<string, unknown>[] {
  const b = look.bodyColors;
  const near = (c: string) => {
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [r, g, bl] = rgb(c);
    let best = rules.palette[0];
    let dist = Infinity;
    for (const p of rules.palette) {
      const [pr, pg, pb] = rgb(p.hex);
      const d = (pr - r) ** 2 + (pg - g) ** 2 + (pb - bl) ** 2;
      if (d < dist) [best, dist] = [p, d];
    }
    return best?.brickColorId ?? 194;
  };
  return [
    {
      headColor: b.head,
      torsoColor: b.torso,
      rightArmColor: b.rightArm,
      leftArmColor: b.leftArm,
      rightLegColor: b.rightLeg,
      leftLegColor: b.leftLeg,
    },
    {
      headColorId: near(b.head),
      torsoColorId: near(b.torso),
      rightArmColorId: near(b.rightArm),
      leftArmColorId: near(b.leftArm),
      rightLegColorId: near(b.rightLeg),
      leftLegColorId: near(b.leftLeg),
    },
  ];
}

let colorShape = 0;
const renders = new Map<string, Promise<ModelManifest | string | null>>();

/**
 * Draws any look, owned or not, the way Roblox's own "Try on" does: `3d` gives
 * a model, `2d` a picture. Results are kept for the session by look.
 */
export function renderLook(look: AvatarLook, rules: AvatarRules, kind: '3d'): Promise<ModelManifest | null>;
export function renderLook(look: AvatarLook, rules: AvatarRules, kind: '2d'): Promise<string | null>;
export function renderLook(
  look: AvatarLook,
  rules: AvatarRules,
  kind: '3d' | '2d',
): Promise<ModelManifest | string | null> {
  const key = `${kind}:${lookSignature(look)}`;
  let hit = renders.get(key);
  if (!hit) {
    hit = drawLook(look, rules, kind).then(
      (r) => {
        if (!r) renders.delete(key);
        return r;
      },
      (err) => {
        renders.delete(key);
        throw err;
      },
    );
    renders.set(key, hit);
  }
  return hit;
}

async function drawLook(
  look: AvatarLook,
  rules: AvatarRules,
  kind: '3d' | '2d',
): Promise<ModelManifest | string | null> {
  const shapes = colorShapes(look, rules);
  for (let round = 0; round < 12; round++) {
    let res: { state?: string; imageUrl?: string | null };
    try {
      res = await post(api('avatar', '/v1/avatar/render'), {
        thumbnailConfig: { thumbnailId: 1, thumbnailType: kind === '3d' ? '3d' : '2dWebp', size: '420x420' },
        avatarDefinition: {
          assets: look.assets.map((a) => (a.meta ? { id: a.id, meta: a.meta } : { id: a.id })),
          bodyColors: shapes[colorShape],
          scales: look.scales,
          playerAvatarType: { playerAvatarType: look.avatarType },
        },
      });
    } catch (err) {
      // A 400 most likely means the body color shape is wrong: try the other one once.
      if (err instanceof RobloxError && err.status === 400 && colorShape < shapes.length - 1) {
        colorShape++;
        continue;
      }
      if (err instanceof RobloxError && err.status === 429 && round < 11) {
        await wait(1500 + round * 500);
        continue;
      }
      console.warn('[Flora] Roblox did not draw the look', err);
      return null;
    }
    if (res.state === 'Completed' && res.imageUrl) {
      return kind === '3d' ? readManifest(res.imageUrl, 'Try-on') : res.imageUrl;
    }
    if (res.state && res.state !== 'Pending') {
      console.warn('[Flora] Roblox could not draw the look:', res.state);
      return null;
    }
    await wait(round < 4 ? 600 : 1000 + round * 250);
  }
  return null;
}

/* ---------- Outfits ---------- */

export interface Outfit {
  id: number;
  name: string;
  thumb?: string;
}

const THUMBS_KEY = 'flora.outfitThumbs';
function readThumbs(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(THUMBS_KEY) ?? '{}');
  } catch {
    return {};
  }
}

/** Your outfits, with the pictures Flora saw last time (fresh ones come from getOutfitPictures). */
export async function getOutfits(userId: number): Promise<Outfit[]> {
  const res = await get<{ data: { id: number; name: string; isEditable?: boolean }[] }>(
    api('avatar', `/v2/avatar/users/${userId}/outfits?page=1&itemsPerPage=50&isEditable=true`),
  );
  const seen = readThumbs();
  return res.data
    .filter((o) => o.isEditable !== false)
    .map((o) => ({ id: o.id, name: o.name, thumb: seen[o.id] }));
}

/** Current pictures of outfits, remembered for next time. */
export async function getOutfitPictures(outfitIds: number[]): Promise<Map<number, string>> {
  const thumbs = await getOutfitThumbnails(outfitIds, '420x420').catch(() => new Map<number, string>());
  try {
    const seen = readThumbs();
    for (const [id, url] of thumbs) seen[id] = url;
    localStorage.setItem(THUMBS_KEY, JSON.stringify(seen));
  } catch {
    /* storage blocked */
  }
  return thumbs;
}

/**
 * What an outfit puts on. Anything the outfit leaves out (older outfits have no
 * body colors or scales) keeps what `current` has.
 */
export async function getOutfitLook(outfitId: number, current: AvatarLook): Promise<AvatarLook> {
  const res = await get<{
    assets?: { id: number; assetType: { id: number }; meta?: Record<string, unknown> }[];
    bodyColor3s?: Record<string, string>;
    scale?: Partial<Scales>;
    playerAvatarType?: AvatarType;
  }>(api('avatar', `/v3/outfits/${outfitId}/details`));
  const c = res.bodyColor3s;
  return {
    assets: (res.assets ?? []).map((a) => ({ id: a.id, assetType: a.assetType.id, meta: a.meta })),
    bodyColors: c
      ? {
          head: hex(c.headColor3),
          torso: hex(c.torsoColor3),
          rightArm: hex(c.rightArmColor3),
          leftArm: hex(c.leftArmColor3),
          rightLeg: hex(c.rightLegColor3),
          leftLeg: hex(c.leftLegColor3),
        }
      : current.bodyColors,
    scales: { ...current.scales, ...res.scale },
    avatarType: res.playerAvatarType ?? current.avatarType,
  };
}

function outfitBody(name: string, look: AvatarLook) {
  const strip = (c: string) => c.replace('#', '');
  const b = look.bodyColors;
  return {
    name,
    bodyColor3s: {
      headColor3: strip(b.head),
      torsoColor3: strip(b.torso),
      rightArmColor3: strip(b.rightArm),
      leftArmColor3: strip(b.leftArm),
      rightLegColor3: strip(b.rightLeg),
      leftLegColor3: strip(b.leftLeg),
    },
    assets: look.assets.map((a) => (a.meta ? { id: a.id, meta: a.meta } : { id: a.id })),
    scale: look.scales,
    playerAvatarType: look.avatarType,
    outfitType: 'Avatar',
  };
}

export async function createOutfit(name: string, look: AvatarLook): Promise<void> {
  await post(api('avatar', '/v3/outfits/create'), outfitBody(name, look));
}

/** Replaces what an outfit holds with `look`, keeping its name. */
export async function updateOutfit(outfitId: number, name: string, look: AvatarLook): Promise<void> {
  await request(api('avatar', `/v3/outfits/${outfitId}`), {
    method: 'PATCH',
    body: JSON.stringify(outfitBody(name, look)),
  });
}

export async function deleteOutfit(outfitId: number): Promise<void> {
  await post(api('avatar', `/v1/outfits/${outfitId}/delete`), {});
}

/* ---------- Buying ---------- */

export type BuyResult = { ok: true } | { ok: false; reason: string; onRoblox?: boolean };

/**
 * Buys one item at the price shown. Roblox checks the price and seller, so
 * nothing is charged if either changed. Limiteds and other collectible items
 * are sold through a different system: those report `onRoblox` so the page can
 * send you there instead.
 */
/** A UGC limited whose creator still has copies at the original price. */
export const sellsOriginals = (i: CachedItem) =>
  i.limited === 'ugc' && i.stock !== 0 && !!i.collectibleItemId && i.price !== null;

export async function buyItem(item: CachedItem): Promise<BuyResult> {
  // A UGC limited still in stock is sold by its creator like any other item;
  // other limiteds are only sold by resellers (see buyResale).
  if (item.isLimited && !sellsOriginals(item)) {
    return { ok: false, reason: 'Pick a reseller on the item page.', onRoblox: true };
  }
  if (item.price === null) return { ok: false, reason: 'Not for sale.' };
  if (item.collectibleItemId) return buyCollectible(item, item.collectibleItemId);
  if (!item.productId) return { ok: false, reason: 'Not for sale.' };
  try {
    const res = await post<{ purchased?: boolean; reason?: string; errorMsg?: string }>(
      api('economy', `/v1/purchases/products/${item.productId}`),
      { expectedCurrency: 1, expectedPrice: item.price, expectedSellerId: item.creatorId ?? 0 },
    );
    if (res.purchased) return { ok: true };
    if (res.reason === 'AlreadyOwned') return { ok: true };
    return { ok: false, reason: res.errorMsg || res.reason || 'Roblox didn’t complete the purchase.' };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Roblox didn’t complete the purchase.' };
  }
}

/**
 * Newer items (most heads and UGC) are sold as collectible items, even when
 * they aren't limited. Roblox checks the price and seller here too.
 */
async function buyCollectible(item: CachedItem, collectibleItemId: string): Promise<BuyResult> {
  try {
    const [details] = await post<
      { collectibleProductId?: string; price?: number; creatorId?: number; creatorType?: string }[]
    >(api('apis', '/marketplace-items/v1/items/details'), { itemIds: [collectibleItemId] });
    if (!details?.collectibleProductId) return { ok: false, reason: 'Not for sale.' };
    const price = details.price ?? item.price ?? 0;
    if (price !== item.price) return { ok: false, reason: 'The price changed. Nothing was charged.' };
    const me = await get<{ id: number }>(api('users', '/v1/users/authenticated'));
    const res = await post<{ purchased?: boolean; purchaseResult?: string; errorMessage?: string }>(
      api('apis', `/marketplace-sales/v1/item/${collectibleItemId}/purchase-item`),
      {
        collectibleItemId,
        collectibleProductId: details.collectibleProductId,
        expectedCurrency: 1,
        expectedPrice: price,
        expectedPurchaserId: String(me.id),
        expectedPurchaserType: 'User',
        expectedSellerId: details.creatorId ?? item.creatorId ?? 0,
        expectedSellerType: details.creatorType ?? item.creatorType ?? 'User',
        idempotencyKey: crypto.randomUUID(),
      },
    );
    if (res.purchased || /already/i.test(res.purchaseResult ?? '')) return { ok: true };
    return {
      ok: false,
      reason: res.errorMessage || res.purchaseResult || 'Roblox didn’t complete the purchase.',
    };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Roblox didn’t complete the purchase.' };
  }
}
