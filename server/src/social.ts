import { HttpError, HUBS, type Env, type Status, type User, type Visibility } from './env';
import { cleanEmoji, cleanStatus } from './filter';

const MAX_FRIENDS = 2000;
const MAX_LOOKUP = 200;
/** D1 allows 100 bound parameters per statement; keep a couple spare. */
const CHUNK = 90;

const chunks = <T>(xs: T[], n = CHUNK) =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export function cleanIds(raw: unknown, max: number): number[] {
  if (!Array.isArray(raw)) throw new HttpError(400, 'Expected a list of user IDs.');
  const ids = [...new Set(raw.map(Number))].filter((n) => Number.isSafeInteger(n) && n > 0);
  if (ids.length > max) throw new HttpError(400, `At most ${max} IDs at a time.`);
  return ids;
}

/** Stores the friend IDs the user's own extension read from Roblox. */
export async function setFriends(env: Env, me: User, body: unknown) {
  const ids = cleanIds((body as { ids?: unknown })?.ids, MAX_FRIENDS);
  await env.DB.prepare(
    `INSERT INTO friend_lists (user_id, ids, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT(user_id) DO UPDATE SET ids = excluded.ids, updated_at = excluded.updated_at`,
  )
    .bind(me.id, JSON.stringify(ids), Date.now())
    .run();
  return { count: ids.length };
}

/**
 * Which of `ids` are friends with `viewer` on both sides: each one's list has
 * the other. Someone lying about their own list only ever affects one side.
 */
export async function mutualFriends(env: Env, viewer: number, ids: number[]): Promise<Set<number>> {
  const mine = await env.DB.prepare('SELECT ids FROM friend_lists WHERE user_id = ?1')
    .bind(viewer)
    .first<{ ids: string }>();
  if (!mine) return new Set();
  const myList = new Set(JSON.parse(mine.ids) as number[]);
  const candidates = ids.filter((id) => myList.has(id));
  const out = new Set<number>();
  for (const part of chunks(candidates)) {
    const marks = part.map((_, i) => `?${i + 2}`).join(',');
    const { results } = await env.DB.prepare(
      `SELECT f.user_id FROM friend_lists f, json_each(f.ids) j WHERE f.user_id IN (${marks}) AND j.value = ?1`,
    )
      .bind(viewer, ...part)
      .all<{ user_id: number }>();
    for (const r of results) out.add(r.user_id);
  }
  return out;
}

interface StatusRow {
  user_id: number;
  text: string;
  emoji: string | null;
  expires_at: number | null;
  updated_at: number;
  visibility: Visibility;
}

const toStatus = (r: Pick<StatusRow, 'text' | 'emoji' | 'expires_at' | 'updated_at'>): Status => ({
  text: r.text,
  emoji: r.emoji,
  expiresAt: r.expires_at,
  updatedAt: r.updated_at,
});

/** The statuses of `ids` that `viewer` is allowed to see, keyed by user ID. */
export async function getStatuses(env: Env, viewer: User, body: unknown) {
  const ids = cleanIds((body as { ids?: unknown })?.ids, MAX_LOOKUP);
  const now = Date.now();
  const rows: StatusRow[] = [];
  for (const part of chunks(ids)) {
    const marks = part.map((_, i) => `?${i + 2}`).join(',');
    const { results } = await env.DB.prepare(
      `SELECT s.*, u.visibility FROM statuses s JOIN users u ON u.id = s.user_id
       WHERE s.user_id IN (${marks}) AND (s.expires_at IS NULL OR s.expires_at > ?1)`,
    )
      .bind(now, ...part)
      .all<StatusRow>();
    rows.push(...results);
  }
  const needFriends = rows
    .filter((r) => r.visibility === 'friends' && r.user_id !== viewer.id)
    .map((r) => r.user_id);
  const friends = needFriends.length ? await mutualFriends(env, viewer.id, needFriends) : new Set<number>();

  const statuses: Record<string, Status> = {};
  for (const r of rows) {
    const ok =
      r.user_id === viewer.id ||
      r.visibility === 'everyone' ||
      (r.visibility === 'friends' && friends.has(r.user_id));
    if (ok) statuses[r.user_id] = toStatus(r);
  }
  return { statuses };
}

/** Tells every hub, so whoever is watching this user hears about it right away. */
async function broadcast(env: Env, userId: number, status: Status | null, visibility: Visibility) {
  await Promise.allSettled(
    Array.from({ length: HUBS }, (_, i) =>
      env.HUB.get(env.HUB.idFromName(`hub-${i}`)).publish(userId, status, visibility),
    ),
  );
}

export async function setStatus(env: Env, ctx: ExecutionContext, me: User, body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  const text = cleanStatus(b.text);
  const emoji = cleanEmoji(b.emoji);
  const expiresIn = b.expiresIn == null ? null : Number(b.expiresIn);
  if (expiresIn != null && !(expiresIn >= 60_000 && expiresIn <= 30 * 24 * 60 * 60 * 1000)) {
    throw new HttpError(400, 'expiresIn must be between 1 minute and 30 days, in milliseconds.');
  }

  const now = Date.now();
  const last = await env.DB.prepare('SELECT updated_at FROM statuses WHERE user_id = ?1')
    .bind(me.id)
    .first<{ updated_at: number }>();
  if (last && now - last.updated_at < 3000) throw new HttpError(429, 'Slow down a little.');

  const status: Status = { text, emoji, expiresAt: expiresIn ? now + expiresIn : null, updatedAt: now };
  await env.DB.prepare(
    `INSERT INTO statuses (user_id, text, emoji, expires_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(user_id) DO UPDATE SET text = excluded.text, emoji = excluded.emoji,
     expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
  )
    .bind(me.id, status.text, status.emoji, status.expiresAt, status.updatedAt)
    .run();
  ctx.waitUntil(broadcast(env, me.id, status, me.visibility));
  return { status };
}

export async function clearStatus(env: Env, ctx: ExecutionContext, me: User) {
  await env.DB.prepare('DELETE FROM statuses WHERE user_id = ?1').bind(me.id).run();
  ctx.waitUntil(broadcast(env, me.id, null, me.visibility));
  return { status: null };
}

export async function setVisibility(env: Env, ctx: ExecutionContext, me: User, body: unknown) {
  const v = (body as { visibility?: unknown })?.visibility;
  if (v !== 'everyone' && v !== 'friends' && v !== 'nobody') {
    throw new HttpError(400, "visibility must be 'everyone', 'friends' or 'nobody'.");
  }
  await env.DB.prepare('UPDATE users SET visibility = ?1 WHERE id = ?2').bind(v, me.id).run();
  // Re-announce the current status under the new rule, so hidden ones disappear for watchers.
  const row = await env.DB.prepare('SELECT * FROM statuses WHERE user_id = ?1')
    .bind(me.id)
    .first<StatusRow>();
  ctx.waitUntil(broadcast(env, me.id, row ? toStatus(row) : null, v));
  return { user: { ...me, visibility: v } };
}
