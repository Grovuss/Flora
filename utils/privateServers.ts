/**
 * Private (VIP) servers: the ones you can join in an experience, and settings
 * for the ones you own. Roblox only answers these when you're signed in.
 */
import { api, get, post, request, RobloxError, type Page } from './roblox';

export interface PrivateServer {
  id: number;
  name: string;
  /** Needed to join. */
  accessCode?: string;
  owner?: { id: number; name: string; displayName?: string };
  playing: number;
  maxPlayers: number;
  /** Ids of the players in it right now. */
  players: { id: number; name: string; displayName?: string }[];
}

/** Whether the experience lets players buy private servers. */
export async function privateServersEnabled(universeId: number): Promise<boolean> {
  const res = await get<{ privateServersEnabled?: boolean }>(
    api('games', `/v1/private-servers/enabled-in-universe/${universeId}`),
  );
  return !!res.privateServersEnabled;
}

/** Private servers in a place that you own or were let into. */
export async function getPrivateServers(
  placeId: number,
  cursor?: string | null,
): Promise<Page<PrivateServer>> {
  const res = await get<{
    data?: {
      vipServerId: number;
      name?: string;
      accessCode?: string;
      owner?: { id: number; name: string; displayName?: string };
      playing?: number | null;
      maxPlayers?: number;
      players?: { id: number; name: string; displayName?: string }[];
    }[];
    nextPageCursor?: string | null;
  }>(
    api(
      'games',
      `/v1/games/${placeId}/private-servers?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    ),
  );
  return {
    items: (res.data ?? []).map((s) => ({
      id: s.vipServerId,
      name: s.name || 'Private server',
      accessCode: s.accessCode,
      owner: s.owner,
      playing: s.playing ?? 0,
      maxPlayers: s.maxPlayers ?? 0,
      players: s.players ?? [],
    })),
    next: res.nextPageCursor ?? null,
  };
}

export interface OwnedServerDetails {
  active: boolean;
  /** Share link anyone can use to join, if one was made. */
  link?: string;
  friendsAllowed: boolean;
  renews: boolean;
  expires?: string;
  price?: number;
}

/** Settings for a server you own. */
export async function getOwnedServer(id: number): Promise<OwnedServerDetails> {
  const res = await get<{
    active?: boolean;
    link?: string | null;
    permissions?: { friendsAllowed?: boolean };
    subscription?: { active?: boolean; expirationDate?: string; price?: number };
  }>(api('games', `/v1/vip-servers/${id}`));
  return {
    active: !!res.active,
    link: res.link ?? undefined,
    friendsAllowed: !!res.permissions?.friendsAllowed,
    renews: !!res.subscription?.active,
    expires: res.subscription?.expirationDate,
    price: res.subscription?.price,
  };
}

const patch = (path: string, body: unknown) =>
  request(api('games', path), { method: 'PATCH', body: JSON.stringify(body) });

/** Turns the server on or off. Off means nobody can join; the subscription is unchanged. */
export const setServerActive = (id: number, active: boolean) => patch(`/v1/vip-servers/${id}`, { active });

/** Makes a new share link (the old one stops working). */
export async function newServerLink(id: number): Promise<string | undefined> {
  const res = (await patch(`/v1/vip-servers/${id}`, { newJoinCode: true })) as { link?: string } | undefined;
  return res?.link ?? (await getOwnedServer(id)).link;
}

/** Lets all your friends join without an invite, or not. */
export const setServerFriends = (id: number, friendsAllowed: boolean) =>
  patch(`/v1/vip-servers/${id}/permissions`, { friendsAllowed });

/** Opens the Roblox app straight into a private server. */
export const privateJoinUrl = (placeId: number, accessCode: string) =>
  `roblox://experiences/start?placeId=${placeId}&accessCode=${encodeURIComponent(accessCode)}`;

/**
 * The monthly price of a private server here, or null if Roblox doesn't sell
 * them. Roblox only puts it on the game's own web page, so Flora reads it
 * from there (this fetch isn't redirected; only page visits are).
 */
export async function getPrivateServerPrice(placeId: number): Promise<number | null> {
  const res = await fetch(`https://www.roblox.com/games/${placeId}/`, { credentials: 'include' });
  if (!res.ok) return null;
  const m = (await res.text()).match(/data-private-server-price="(\d+)"/);
  return m ? Number(m[1]) : null;
}

/** Buys a private server at the price shown. Roblox bills it again each month until you stop it. */
export async function createPrivateServer(
  universeId: number,
  name: string,
  expectedPrice: number,
): Promise<{ ok: true; id?: number } | { ok: false; reason: string }> {
  try {
    const res = await post<{ vipServerId?: number; id?: number }>(
      api('games', `/v1/games/vip-servers/${universeId}`),
      {
        name,
        expectedPrice,
        isPurchaseConfirmed: true,
      },
    );
    return { ok: true, id: res.vipServerId ?? res.id };
  } catch (e) {
    return {
      ok: false,
      reason: e instanceof RobloxError && e.detail ? e.detail : "Roblox didn't make the server.",
    };
  }
}

/** Turns monthly renewal on or off. Off keeps the server until the paid month ends. */
export const setServerRenewal = (id: number, active: boolean, price?: number) =>
  patch(`/v1/vip-servers/${id}/subscription`, { active, ...(price !== undefined ? { price } : {}) });
