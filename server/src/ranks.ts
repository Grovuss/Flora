/**
 * Flora ranks and moderation. Every check here runs on the server against
 * the database, using the rank stored for the signed-in user on this very
 * request, so nothing the extension sends can raise anyone's powers.
 *
 * - The owner is fixed by Roblox user ID. Nobody can be given owner, and the
 *   owner can't be ranked, banned or have posts removed by anyone else.
 * - You can only act on people ranked below you, and never on yourself.
 * - Ranks: the owner gives any rank but owner; admins give ranks below admin.
 * - Bans and post removal: owner, admins and moderators, on people below them.
 * - Every action is written to mod_log.
 */
import { HttpError, type Env, type User } from './env';

/** Highest first. */
export const RANKS = ['owner', 'admin', 'moderator', 'developer', 'beta', 'bughunter', 'member'] as const;
export type Rank = (typeof RANKS)[number];

/** Flora's owner and lead developer (Roblox user Grovusss). */
export const OWNER_ID = 11937812;

export const power = (r: Rank) => RANKS.length - RANKS.indexOf(r);
const STAFF: Rank[] = ['owner', 'admin', 'moderator'];
export const isStaff = (r: Rank) => STAFF.includes(r);

export const isRank = (v: unknown): v is Rank => typeof v === 'string' && RANKS.includes(v as Rank);

/** A stored rank, made safe: the owner by ID, and a stored "owner" or junk on anyone else as member. */
export const rankOf = (id: number, stored: unknown): Rank =>
  id === OWNER_ID ? 'owner' : isRank(stored) && stored !== 'owner' ? stored : 'member';

/** Far enough ahead to mean "until lifted". */
const PERMANENT = 8_640_000_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const BAN_DAYS = new Set([1, 3, 7, 30]);

export const isPermanent = (until: number) => until >= PERMANENT / 2;

/** The target's Flora rank, or a 404 when they've never signed in. */
async function targetRank(env: Env, targetId: number): Promise<Rank> {
  const row = await env.DB.prepare('SELECT rank FROM users WHERE id = ?1')
    .bind(targetId)
    .first<{ rank: string }>();
  if (!row) throw new HttpError(404, "They haven't signed in to Flora yet.");
  return rankOf(targetId, row.rank);
}

/** Throws unless `me` is staff and outranks `target`. */
export function assertCanModerate(me: User, targetId: number, target: Rank) {
  if (!isStaff(me.rank)) throw new HttpError(403, 'Only Flora staff can do that.');
  if (targetId === me.id) throw new HttpError(403, "You can't do that to yourself.");
  if (targetId === OWNER_ID || power(target) >= power(me.rank))
    throw new HttpError(403, 'You can only do that to people ranked below you.');
}

export const logAction = (env: Env, me: User, targetId: number, action: string, detail?: unknown) =>
  env.DB.prepare(
    'INSERT INTO mod_log (actor_id, target_id, action, detail, created_at) VALUES (?1, ?2, ?3, ?4, ?5)',
  ).bind(me.id, targetId, action, detail === undefined ? null : JSON.stringify(detail), Date.now());

/** PUT /users/{id}/rank {rank} */
export async function setRank(env: Env, me: User, targetId: number, body: unknown) {
  const rank = (body as { rank?: unknown })?.rank;
  if (!isRank(rank)) throw new HttpError(400, `rank must be one of ${RANKS.join(', ')}.`);
  if (rank === 'owner') throw new HttpError(403, 'Nobody can be given the owner rank.');
  if (me.rank !== 'owner' && me.rank !== 'admin')
    throw new HttpError(403, 'Only the owner and admins can give ranks.');
  const current = await targetRank(env, targetId);
  assertCanModerate(me, targetId, current);
  if (power(rank) >= power(me.rank)) throw new HttpError(403, 'You can only give ranks below your own.');

  await env.DB.batch([
    env.DB.prepare('UPDATE users SET rank = ?1 WHERE id = ?2').bind(rank, targetId),
    logAction(env, me, targetId, 'rank', { from: current, to: rank }),
  ]);
  return { rank };
}

/** A ban still running can only be changed or lifted by someone ranked as high as whoever set it. */
async function assertCanChangeBan(env: Env, me: User, targetId: number) {
  const ban = await env.DB.prepare(
    'SELECT by_user_id, by_rank FROM posting_bans WHERE user_id = ?1 AND until > ?2',
  )
    .bind(targetId, Date.now())
    .first<{ by_user_id: number; by_rank: string }>();
  if (ban && ban.by_user_id !== me.id && power(rankOf(ban.by_user_id, ban.by_rank)) > power(me.rank))
    throw new HttpError(403, 'Someone ranked above you set this ban, so only they or higher can change it.');
}

/** PUT /users/{id}/ban {days: 1|3|7|30|null}: null is until lifted. */
export async function banFromPosting(env: Env, me: User, targetId: number, body: unknown) {
  const days = (body as { days?: unknown })?.days;
  if (days !== null && !(typeof days === 'number' && BAN_DAYS.has(days)))
    throw new HttpError(400, 'days must be 1, 3, 7, 30, or null for until lifted.');
  assertCanModerate(me, targetId, await targetRank(env, targetId));
  await assertCanChangeBan(env, me, targetId);
  const now = Date.now();
  const until = days === null ? PERMANENT : now + days * DAY;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO posting_bans (user_id, until, by_user_id, by_rank, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(user_id) DO UPDATE SET until = excluded.until, by_user_id = excluded.by_user_id,
       by_rank = excluded.by_rank, created_at = excluded.created_at`,
    ).bind(targetId, until, me.id, me.rank, now),
    logAction(env, me, targetId, 'ban', { days }),
  ]);
  return { bannedUntil: until };
}

/** DELETE /users/{id}/ban */
export async function liftBan(env: Env, me: User, targetId: number) {
  assertCanModerate(me, targetId, await targetRank(env, targetId));
  await assertCanChangeBan(env, me, targetId);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM posting_bans WHERE user_id = ?1').bind(targetId),
    logAction(env, me, targetId, 'unban'),
  ]);
  return { bannedUntil: null };
}

/** When `userId` may post again: null when they can now. */
export async function bannedUntil(env: Env, userId: number): Promise<number | null> {
  const row = await env.DB.prepare('SELECT until FROM posting_bans WHERE user_id = ?1 AND until > ?2')
    .bind(userId, Date.now())
    .first<{ until: number }>();
  return row?.until ?? null;
}

/** Throws a 403 when `me` is banned from posting. */
export async function assertCanPost(env: Env, me: User) {
  const until = await bannedUntil(env, me.id);
  if (until === null) return;
  throw new HttpError(
    403,
    isPermanent(until)
      ? "You've been banned from posting on Flora."
      : `You've been banned from posting until ${new Date(until).toUTCString()}.`,
  );
}

/** GET /users/{id}/staff: what staff see on someone's profile. */
export async function staffInfo(env: Env, me: User, targetId: number) {
  if (!isStaff(me.rank)) throw new HttpError(403, 'Only Flora staff can see this.');
  const rank = await targetRank(env, targetId);
  const [until, posts, log] = await Promise.all([
    bannedUntil(env, targetId),
    env.DB.prepare('SELECT COUNT(*) AS n FROM posts WHERE user_id = ?1 AND repost_of IS NULL')
      .bind(targetId)
      .first<{ n: number }>(),
    env.DB.prepare(
      `SELECT l.actor_id, u.display_name AS actor_name, l.action, l.detail, l.created_at
       FROM mod_log l LEFT JOIN users u ON u.id = l.actor_id
       WHERE l.target_id = ?1 ORDER BY l.id DESC LIMIT 15`,
    )
      .bind(targetId)
      .all<{
        actor_id: number;
        actor_name: string | null;
        action: string;
        detail: string | null;
        created_at: number;
      }>(),
  ]);
  const outranks = targetId !== me.id && targetId !== OWNER_ID && power(rank) < power(me.rank);
  return {
    rank,
    bannedUntil: until,
    permanent: until !== null && isPermanent(until),
    posts: posts?.n ?? 0,
    canModerate: outranks,
    canRank: outranks && (me.rank === 'owner' || me.rank === 'admin'),
    log: log.results.map((r) => ({
      actorId: r.actor_id,
      actorName: r.actor_name,
      action: r.action,
      detail: r.detail ? JSON.parse(r.detail) : null,
      at: r.created_at,
    })),
  };
}
