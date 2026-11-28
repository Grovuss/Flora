import { HttpError, type Env, type User, type Visibility } from './env';
import { wipeLikes, wipePosts } from './posts';
import { rankOf } from './ranks';

const ROBLOX = 'https://apis.roblox.com/oauth/v1';
const SESSION_DAYS = 90;
const DAY = 24 * 60 * 60 * 1000;

const toHex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function hashToken(token: string) {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
}

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

interface UserInfo {
  sub: string;
  preferred_username?: string;
  name?: string;
  nickname?: string;
}

/**
 * Trades a Roblox authorization code for the user's identity, then forgets
 * Roblox's tokens: Flora only needs to know who you are.
 */
async function robloxIdentity(env: Env, code: string, codeVerifier: string, redirectUri: string) {
  const tokenRes = await fetch(`${ROBLOX}/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${btoa(`${env.ROBLOX_CLIENT_ID}:${env.ROBLOX_CLIENT_SECRET}`)}`,
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
    }),
  });
  if (!tokenRes.ok) {
    console.warn('Roblox token exchange failed', tokenRes.status, await tokenRes.text());
    throw new HttpError(401, "Roblox didn't accept that sign-in. Try again.");
  }
  const { access_token } = (await tokenRes.json()) as { access_token: string };

  const infoRes = await fetch(`${ROBLOX}/userinfo`, { headers: { Authorization: `Bearer ${access_token}` } });
  if (!infoRes.ok) throw new HttpError(502, "Couldn't read your Roblox profile. Try again.");
  const info = (await infoRes.json()) as UserInfo;

  // Best effort: the access token isn't needed any more.
  void fetch(`${ROBLOX}/token/revoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${btoa(`${env.ROBLOX_CLIENT_ID}:${env.ROBLOX_CLIENT_SECRET}`)}`,
    },
    body: new URLSearchParams({ token: access_token }),
  }).catch(() => {});

  const id = Number(info.sub);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(502, 'Roblox sent an unexpected user ID.');
  const username = info.preferred_username ?? String(id);
  return { id, username, displayName: info.name ?? info.nickname ?? username };
}

export async function signIn(env: Env, body: unknown) {
  const { code, codeVerifier, redirectUri } = (body ?? {}) as Record<string, unknown>;
  if (typeof code !== 'string' || typeof codeVerifier !== 'string' || typeof redirectUri !== 'string') {
    throw new HttpError(400, 'Missing code, codeVerifier or redirectUri.');
  }
  const who = await robloxIdentity(env, code, codeVerifier, redirectUri);
  const now = Date.now();
  const token = newToken();

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, username, display_name, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?4)
       ON CONFLICT(id) DO UPDATE SET username = excluded.username, display_name = excluded.display_name,
       last_seen_at = excluded.last_seen_at`,
    ).bind(who.id, who.username, who.displayName, now),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1 AND expires_at < ?2').bind(who.id, now),
    env.DB.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)',
    ).bind(await hashToken(token), who.id, now, now + SESSION_DAYS * DAY),
  ]);

  const user = await getUser(env, who.id);
  return { token, user, expiresAt: now + SESSION_DAYS * DAY };
}

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  visibility: Visibility;
  last_seen_at: number;
  background_id: number | null;
  rank: string | null;
  rules_version: number | null;
}

const toUser = (r: UserRow): User => ({
  id: r.id,
  username: r.username,
  displayName: r.display_name,
  visibility: r.visibility,
  backgroundId: r.background_id ?? null,
  rank: rankOf(r.id, r.rank),
  rulesVersion: r.rules_version ?? 0,
});

export async function getUser(env: Env, id: number) {
  const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?1').bind(id).first<UserRow>();
  if (!row) throw new HttpError(404, 'No such user.');
  return toUser(row);
}

/** The signed-in user for a Flora token, or null. */
export async function userForToken(env: Env, token: string | null | undefined): Promise<User | null> {
  if (!token) return null;
  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1 AND s.expires_at > ?2`,
  )
    .bind(await hashToken(token), now)
    .first<UserRow>();
  if (!row) return null;
  // Only write last-seen every 10 minutes to stay well inside D1's daily write budget.
  if (now - row.last_seen_at > 10 * 60 * 1000) {
    await env.DB.prepare('UPDATE users SET last_seen_at = ?1 WHERE id = ?2').bind(now, row.id).run();
  }
  return toUser(row);
}

export async function signOut(env: Env, token: string) {
  await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1')
    .bind(await hashToken(token))
    .run();
}

export async function deleteUser(env: Env, id: number) {
  // Posting bans and the staff log stay on purpose: deleting your account doesn't lift a ban.
  await env.DB.batch([
    ...wipeLikes(env, id),
    ...wipePosts(env, id),
    ...['statuses', 'friend_lists', 'sessions'].map((t) =>
      env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?1`).bind(id),
    ),
    env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(id),
  ]);
}
