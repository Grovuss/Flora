/**
 * Muting and blocking. Muting someone hides their posts and notifications
 * from you. Blocking does that too, hides your posts from them, and stops
 * either of you replying to, quoting, liking, reposting or notifying the
 * other. Neither affects staff moderation.
 */
import { HttpError, type Env, type User } from './env';

export type BlockKind = 'mute' | 'block';
const MAX_BLOCKS = 2000;

/**
 * SQL that's true when `col` is someone `?n` shouldn't see: people they muted
 * or blocked, and people who blocked them. `?n` must be bound to their id.
 */
export const hiddenFor = (col: string, n: number) =>
  `${col} NOT IN (SELECT target_id FROM user_blocks WHERE user_id = ?${n})
   AND ${col} NOT IN (SELECT user_id FROM user_blocks WHERE target_id = ?${n} AND kind = 'block')`;

/** Everyone `me` shouldn't see, as a set (for things SQL can't filter, like reposted originals). */
export async function hiddenSet(env: Env, me: User): Promise<Set<number>> {
  const { results } = await env.DB.prepare(
    `SELECT target_id AS id FROM user_blocks WHERE user_id = ?1
     UNION SELECT user_id FROM user_blocks WHERE target_id = ?1 AND kind = 'block'`,
  )
    .bind(me.id)
    .all<{ id: number }>();
  return new Set(results.map((r) => r.id));
}

/** Throws if either of these two has blocked the other. */
export async function assertNotBlocked(env: Env, me: User, otherId: number, doing: string) {
  if (otherId === me.id) return;
  const row = await env.DB.prepare(
    `SELECT user_id FROM user_blocks WHERE kind = 'block'
     AND ((user_id = ?1 AND target_id = ?2) OR (user_id = ?2 AND target_id = ?1)) LIMIT 1`,
  )
    .bind(me.id, otherId)
    .first<{ user_id: number }>();
  if (!row) return;
  throw new HttpError(
    403,
    row.user_id === me.id
      ? `You blocked them, so you can't ${doing}.`
      : `You can't ${doing} on this account.`,
  );
}

/** Of these people, the ones who shouldn't get a notification from `me`: they muted or blocked me, or I blocked them. */
export async function quietFor(env: Env, me: User, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const m = ids.map((_, i) => `?${i + 2}`).join(',');
  const { results } = await env.DB.prepare(
    `SELECT user_id AS id FROM user_blocks WHERE target_id = ?1 AND user_id IN (${m})
     UNION SELECT target_id FROM user_blocks WHERE user_id = ?1 AND kind = 'block' AND target_id IN (${m})`,
  )
    .bind(me.id, ...ids)
    .all<{ id: number }>();
  return new Set(results.map((r) => r.id));
}

/** GET /me/blocks: who you muted and blocked, newest first. */
export async function listBlocks(env: Env, me: User) {
  const { results } = await env.DB.prepare(
    `SELECT b.target_id, b.kind, b.created_at, u.username, u.display_name FROM user_blocks b
     LEFT JOIN users u ON u.id = b.target_id WHERE b.user_id = ?1 ORDER BY b.created_at DESC`,
  )
    .bind(me.id)
    .all<{
      target_id: number;
      kind: BlockKind;
      created_at: number;
      username: string | null;
      display_name: string | null;
    }>();
  return {
    items: results.map((r) => ({
      user: { id: r.target_id, username: r.username, displayName: r.display_name },
      kind: r.kind,
      at: r.created_at,
    })),
  };
}

/** PUT /users/{id}/block {kind: 'mute' | 'block'} */
export async function setBlock(env: Env, me: User, targetId: number, body: unknown) {
  const kind = (body as { kind?: unknown })?.kind;
  if (kind !== 'mute' && kind !== 'block') throw new HttpError(400, "kind must be 'mute' or 'block'.");
  if (targetId === me.id) throw new HttpError(400, "You can't mute or block yourself.");
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM user_blocks WHERE user_id = ?1')
    .bind(me.id)
    .first<{ n: number }>();
  const had = await env.DB.prepare('SELECT 1 FROM user_blocks WHERE user_id = ?1 AND target_id = ?2')
    .bind(me.id, targetId)
    .first();
  if (!had && (count?.n ?? 0) >= MAX_BLOCKS)
    throw new HttpError(400, `You can mute or block up to ${MAX_BLOCKS} people. Unblock some first.`);
  await env.DB.prepare(
    `INSERT INTO user_blocks (user_id, target_id, kind, created_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT (user_id, target_id) DO UPDATE SET kind = excluded.kind`,
  )
    .bind(me.id, targetId, kind, Date.now())
    .run();
  return { kind };
}

/** DELETE /users/{id}/block: unmute or unblock. */
export async function removeBlock(env: Env, me: User, targetId: number) {
  await env.DB.prepare('DELETE FROM user_blocks WHERE user_id = ?1 AND target_id = ?2')
    .bind(me.id, targetId)
    .run();
  return { kind: null };
}
