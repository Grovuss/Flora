/**
 * Trades: your offers, their items, and accepting or declining them.
 *
 * Roblox moved trades to a v2 API when limiteds became collectibles. Lists
 * still come from v1; a single trade is read from v2 first and v1 if that
 * fails. Fields are read loosely because the two shapes differ.
 */
import { getAssetThumbnails, api, get, post, RobloxError, type Page } from './roblox';

export const TRADE_TABS = ['Inbound', 'Outbound', 'Completed', 'Inactive'] as const;
export type TradeTab = (typeof TRADE_TABS)[number];

export interface TradeSummary {
  id: number;
  user: { id: number; name: string; displayName: string };
  created: string;
  expiration: string | null;
  status: string;
  isActive: boolean;
}

export async function getTrades(tab: TradeTab, cursor?: string | null): Promise<Page<TradeSummary>> {
  const res = await get<{
    data: {
      id: number;
      user: { id: number; name: string; displayName: string };
      created: string;
      expiration?: string | null;
      status: string;
      isActive: boolean;
    }[];
    nextPageCursor: string | null;
  }>(
    api(
      'trades',
      `/v1/trades/${tab}?limit=25&sortOrder=Desc${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    ),
  );
  return {
    items: res.data.map((t) => ({ ...t, expiration: t.expiration ?? null })),
    next: res.nextPageCursor,
  };
}

export async function getInboundCount(): Promise<number> {
  return (await get<{ count: number }>(api('trades', '/v1/trades/inbound/count'))).count;
}

export interface TradeItem {
  assetId: number;
  name: string;
  serial: number | null;
  rap: number | null;
  thumb?: string;
}

export interface TradeOffer {
  user: { id: number; name: string; displayName: string };
  robux: number;
  items: TradeItem[];
}

export interface TradeDetails {
  id: number;
  status: string;
  isActive: boolean;
  created: string | null;
  expiration: string | null;
  /** What you give, then what you get. */
  mine: TradeOffer;
  theirs: TradeOffer;
}

type Loose = Record<string, unknown>;

function toItem(raw: Loose): TradeItem {
  const target = (raw.itemTarget as Loose) ?? {};
  return {
    assetId: Number(raw.assetId ?? target.targetId ?? 0),
    name: String(raw.name ?? raw.itemName ?? 'Item'),
    serial: (raw.serialNumber as number | null) ?? null,
    rap: (raw.recentAveragePrice as number | null) ?? null,
  };
}

function toOffer(raw: Loose): TradeOffer {
  const u = (raw.user as Loose) ?? {};
  const items = ((raw.items ?? raw.userAssets ?? []) as Loose[]).map(toItem);
  return {
    user: {
      id: Number(u.id ?? 0),
      name: String(u.name ?? ''),
      displayName: String(u.displayName ?? u.name ?? ''),
    },
    robux: Number(raw.robux ?? 0),
    items,
  };
}

/** One trade with both sides' items. `myId` decides which side is yours. */
export async function getTrade(id: number, myId: number): Promise<TradeDetails> {
  let raw: Loose;
  let offers: TradeOffer[];
  try {
    raw = await get<Loose>(api('trades', `/v2/trades/${id}`));
    offers = [raw.participantAOffer, raw.participantBOffer].filter(Boolean).map((o) => toOffer(o as Loose));
    if (offers.length < 2) throw new Error('v2 shape');
  } catch {
    raw = await get<Loose>(api('trades', `/v1/trades/${id}`));
    offers = ((raw.offers ?? []) as Loose[]).map(toOffer);
  }
  const mineIndex = offers.findIndex((o) => o.user.id === myId);
  const mine = offers[mineIndex >= 0 ? mineIndex : 0];
  const theirs = offers[mineIndex >= 0 ? 1 - mineIndex : 1];

  const ids = [...mine.items, ...theirs.items].map((i) => i.assetId).filter(Boolean);
  const thumbs = await getAssetThumbnails(ids, '150x150').catch(() => new Map<number, string>());
  const withThumb = (o: TradeOffer) => ({
    ...o,
    items: o.items.map((i) => ({ ...i, thumb: thumbs.get(i.assetId) })),
  });

  return {
    id,
    status: String(raw.status ?? ''),
    isActive: raw.isActive === undefined ? raw.status === 'Open' : !!raw.isActive,
    created: (raw.created as string) ?? (raw.createdAt as string) ?? null,
    expiration: (raw.expiration as string) ?? (raw.expiresAt as string) ?? null,
    mine: withThumb(mine),
    theirs: withThumb(theirs),
  };
}

/**
 * Accepting can make Roblox ask for 2-step verification, which only its own
 * site can show. That comes back as `{ onRoblox: true }`.
 */
async function act(
  id: number,
  what: 'accept' | 'decline',
): Promise<{ ok: true } | { ok: false; onRoblox: boolean; reason: string }> {
  try {
    await post(api('trades', `/v1/trades/${id}/${what}`), {});
    return { ok: true };
  } catch (e) {
    const challenge = e instanceof RobloxError && (e.status === 403 || e.status === 429);
    return {
      ok: false,
      onRoblox: challenge,
      reason: e instanceof RobloxError && e.detail ? e.detail : "Roblox didn't do that.",
    };
  }
}

export const acceptTrade = (id: number) => act(id, 'accept');
/** Declines an offer you got, or cancels one you sent. */
export const declineTrade = (id: number) => act(id, 'decline');
