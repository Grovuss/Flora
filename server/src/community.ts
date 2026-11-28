/**
 * The parts of Social around posts: the rules, hashtags and Trending,
 * @mentions and notifications, reports, and the blocked-words list.
 */
import { HttpError, hubFor, type Env, type User } from './env';
import { assertCanModerate, isStaff, logAction, rankOf } from './ranks';
import { hiddenFor } from './blocks';

/** Bump this when the rules change in a way people should agree to again. Matches the extension. */
export const RULES_VERSION = 1;

/** PUT /me/rules {version} */
export async function acceptRules(env: Env, me: User, body: unknown) {
  const version = (body as { version?: unknown })?.version;
  if (version !== RULES_VERSION) throw new HttpError(409, 'The rules changed. Reload and read them again.');
  await env.DB.prepare('UPDATE users SET rules_version = ?1 WHERE id = ?2').bind(RULES_VERSION, me.id).run();
  return { rulesVersion: RULES_VERSION };
}

export function assertAcceptedRules(me: User) {
  if (me.rulesVersion < RULES_VERSION) throw new HttpError(428, 'Read and agree to the Social rules first.');
}

/* ---------- Hashtags ---------- */

const TAG = /(^|[^\p{L}\p{N}_&#])#([\p{L}\p{N}_]{2,30})(?![\p{L}\p{N}_])/gu;
const MAX_TAGS = 5;

/** The hashtags in a post, lowercase and without the #. All-digit ones (#1) don't count. */
export const tagsIn = (text: string) =>
  [...new Set([...text.matchAll(TAG)].map((m) => m[2].toLowerCase()))]
    .filter((t) => !/^\d+$/.test(t))
    .slice(0, MAX_TAGS);

export const cleanTag = (raw: string) => {
  const t = decodeURIComponent(raw).replace(/^#/, '').toLowerCase();
  if (!/^[\p{L}\p{N}_]{2,30}$/u.test(t)) throw new HttpError(400, "That isn't a hashtag.");
  return t;
};

let trendCache: { at: number; tags: unknown } | null = null;
const TREND_WINDOW = 48 * 60 * 60 * 1000;

/**
 * GET /trending: the hashtags the most different people used in the last two
 * days. Counting people rather than posts means one account spamming a tag
 * can't push it up; it needs at least three people. Cached for a minute.
 */
export async function trending(env: Env) {
  if (trendCache && Date.now() - trendCache.at < 60_000) return { tags: trendCache.tags };
  const { results } = await env.DB.prepare(
    `SELECT t.tag, COUNT(DISTINCT t.user_id) AS people, COUNT(*) AS posts FROM post_tags t
     JOIN posts p ON p.id = t.post_id AND p.hidden = 0
     WHERE t.created_at > ?1 AND t.tag NOT IN (SELECT tag FROM hidden_tags)
     GROUP BY t.tag HAVING people >= 3 ORDER BY people DESC, posts DESC LIMIT 10`,
  )
    .bind(Date.now() - TREND_WINDOW)
    .all<{ tag: string; people: number; posts: number }>();
  trendCache = { at: Date.now(), tags: results };
  return { tags: results };
}

/** DELETE /trending/{tag}: staff take a hashtag out of Trending (it still works as a link). */
export async function hideTag(env: Env, me: User, raw: string) {
  if (!isStaff(me.rank)) throw new HttpError(403, 'Only Flora staff can do that.');
  const tag = cleanTag(raw);
  await env.DB.batch([
    env.DB.prepare(
      'INSERT OR IGNORE INTO hidden_tags (tag, by_user_id, created_at) VALUES (?1, ?2, ?3)',
    ).bind(tag, me.id, Date.now()),
    logAction(env, me, 0, 'hide_tag', { tag }),
  ]);
  trendCache = null;
  return { ok: true };
}

/* ---------- Mentions and notifications ---------- */

const MENTION = /(^|[^\w@])@([A-Za-z0-9_]{3,20})(?![\w@])/g;
const MAX_MENTIONS = 5;

/** Flora users @mentioned in a post (up to five), not counting yourself. */
export async function mentionsIn(env: Env, me: User, text: string): Promise<number[]> {
  const names = [...new Set([...text.matchAll(MENTION)].map((m) => m[2].toLowerCase()))].slice(
    0,
    MAX_MENTIONS,
  );
  if (!names.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT id FROM users WHERE username COLLATE NOCASE IN (${names.map((_, i) => `?${i + 1}`).join(',')})`,
  )
    .bind(...names)
    .all<{ id: number }>();
  return results.map((r) => r.id).filter((id) => id !== me.id);
}

/** Tells someone's open Flora pages they have something new. */
export async function ping(env: Env, userIds: number[]) {
  await Promise.allSettled(userIds.map((id) => hubFor(env, id).notify(id)));
}

/** GET /notifications?before=ID */
export async function getNotifications(env: Env, me: User, url: URL) {
  const before = Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
  const { results } = await env.DB.prepare(
    `SELECT n.id, n.kind, n.post_id, n.seen, n.created_at, u.id AS actor_id, u.username, u.display_name, u.rank,
       CASE WHEN p.hidden = 1 THEN '' ELSE p.text END AS text FROM notifications n JOIN users u ON u.id = n.actor_id JOIN posts p ON p.id = n.post_id
     WHERE n.user_id = ?1 AND n.id < ?2 AND ${hiddenFor('n.actor_id', 1)} ORDER BY n.id DESC LIMIT 30`,
  )
    .bind(me.id, before)
    .all<{
      id: number;
      kind: string;
      post_id: number;
      seen: number;
      created_at: number;
      actor_id: number;
      username: string;
      display_name: string;
      rank: string;
      text: string;
    }>();
  return {
    items: results.map((r) => ({
      id: r.id,
      kind: r.kind,
      postId: r.post_id,
      seen: !!r.seen,
      at: r.created_at,
      text: r.text,
      actor: {
        id: r.actor_id,
        username: r.username,
        displayName: r.display_name,
        rank: rankOf(r.actor_id, r.rank),
      },
    })),
    next: results.length === 30 ? results[results.length - 1].id : null,
  };
}

/** GET /notifications/count */
export async function unseenCount(env: Env, me: User) {
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?1 AND seen = 0 AND ${hiddenFor('actor_id', 1)}`,
  )
    .bind(me.id)
    .first<{ n: number }>();
  return { unseen: r?.n ?? 0 };
}

/** POST /notifications/seen */
export async function markSeen(env: Env, me: User) {
  await env.DB.prepare('UPDATE notifications SET seen = 1 WHERE user_id = ?1 AND seen = 0').bind(me.id).run();
  return { unseen: 0 };
}

/* ---------- Reports ---------- */

export const REPORT_REASONS = [
  'sexual',
  'violence',
  'hate',
  'harassment',
  'self_harm',
  'spam',
  'scam',
  'personal_info',
  'impersonation',
  'other',
] as const;
const REPORTS_PER_DAY = 20;
/** This many different people reporting a post covers it until staff look. */
const HIDE_AT = 3;
const DAY = 24 * 60 * 60 * 1000;

/** POST /posts/{id}/report {reason, note?} */
export async function reportPost(env: Env, me: User, postId: number, body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!REPORT_REASONS.includes(b.reason as (typeof REPORT_REASONS)[number]))
    throw new HttpError(400, `reason must be one of ${REPORT_REASONS.join(', ')}.`);
  const note = b.note == null ? null : String(b.note).slice(0, 500).trim() || null;
  const post = await env.DB.prepare('SELECT user_id, text, repost_of, cleared FROM posts WHERE id = ?1')
    .bind(postId)
    .first<{ user_id: number; text: string; repost_of: number | null; cleared: number }>();
  if (!post || post.repost_of) throw new HttpError(404, 'That post was deleted.');
  if (post.user_id === me.id) throw new HttpError(400, "You can't report your own post.");

  const now = Date.now();
  const r = await env.DB.prepare(
    `INSERT OR IGNORE INTO reports (post_id, author_id, reporter_id, reason, note, post_text, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
     WHERE (SELECT COUNT(*) FROM reports WHERE reporter_id = ?3 AND created_at > ?8) < ?9`,
  )
    .bind(postId, post.user_id, me.id, b.reason, note, post.text, now, now - DAY, REPORTS_PER_DAY)
    .run();
  if (!r.meta.changes) {
    const again = await env.DB.prepare('SELECT 1 FROM reports WHERE post_id = ?1 AND reporter_id = ?2')
      .bind(postId, me.id)
      .first();
    if (again) return { ok: true };
    throw new HttpError(429, "You've sent a lot of reports today. Thanks; staff will get to them.");
  }
  // Enough different people: cover it until staff look, unless staff already said it's fine.
  if (!post.cleared)
    await env.DB.prepare(
      `UPDATE posts SET hidden = 1 WHERE id = ?1 AND
       (SELECT COUNT(DISTINCT reporter_id) FROM reports WHERE post_id = ?1 AND status = 'open') >= ?2`,
    )
      .bind(postId, HIDE_AT)
      .run();
  return { ok: true };
}

/** GET /staff/reports: open reports, grouped by post, most reported first. */
export async function openReports(env: Env, me: User) {
  if (!isStaff(me.rank)) throw new HttpError(403, 'Only Flora staff can see this.');
  const { results } = await env.DB.prepare(
    `SELECT r.post_id, r.author_id, u.username, u.display_name, u.rank, MAX(r.post_text) AS text,
       COUNT(*) AS reports, GROUP_CONCAT(r.reason) AS reasons, MIN(r.created_at) AS first_at,
       GROUP_CONCAT(COALESCE(r.note, ''), char(31)) AS notes, p.id IS NOT NULL AS live, COALESCE(p.hidden, 0) AS hidden
     FROM reports r LEFT JOIN users u ON u.id = r.author_id LEFT JOIN posts p ON p.id = r.post_id
     WHERE r.status = 'open' GROUP BY r.post_id ORDER BY reports DESC, first_at LIMIT 50`,
  ).all<{
    post_id: number;
    author_id: number;
    username: string | null;
    display_name: string | null;
    rank: string | null;
    text: string;
    reports: number;
    reasons: string;
    first_at: number;
    notes: string;
    live: number;
    hidden: number;
  }>();
  return {
    items: results.map((r) => ({
      postId: r.post_id,
      text: r.text,
      reports: r.reports,
      reasons: r.reasons.split(','),
      notes: r.notes.split('\x1f').filter(Boolean),
      firstAt: r.first_at,
      live: !!r.live,
      hidden: !!r.hidden,
      author: {
        id: r.author_id,
        username: r.username ?? 'deleted',
        displayName: r.display_name ?? 'Deleted account',
        rank: rankOf(r.author_id, r.rank),
      },
    })),
  };
}

/** Marks a post's open reports done. */
export const closeReports = (env: Env, postId: number, status: 'dismissed' | 'removed') =>
  env.DB.prepare("UPDATE reports SET status = ?1 WHERE post_id = ?2 AND status = 'open'").bind(
    status,
    postId,
  );

/* ---------- Blocked words ---------- */

let wordCache: { at: number; words: string[] } | null = null;

export async function blockedWords(env: Env): Promise<string[]> {
  if (wordCache && Date.now() - wordCache.at < 60_000) return wordCache.words;
  const { results } = await env.DB.prepare('SELECT word FROM blocked_words').all<{ word: string }>();
  wordCache = { at: Date.now(), words: results.map((r) => r.word) };
  return wordCache.words;
}

/** Lowercase letters only, with common look-alike swaps undone ("h3ll0" → "hello"). */
export const squash = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/0/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/[4@]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/7/g, 't')
    .replace(/[^a-z]/g, '');

/** Runs of one letter squeezed to one ("baaad" → "bad"). */
const squeeze = (s: string) => s.replace(/(.)\1+/g, '$1');

/**
 * Throws if `text` uses a blocked word. Each word is matched as a whole word,
 * and long ones (5+ letters) also when hidden inside spaced or dotted text
 * ("b.a.d.w.o.r.d"). Short ones only match whole, so ordinary words that
 * happen to contain them still work.
 */
export async function assertNoBlockedWords(env: Env, text: string) {
  const words = await blockedWords(env);
  if (!words.length) return;
  const tokens = text
    .split(/[^\p{L}\p{N}@$!|]+/u)
    .map(squash)
    .filter(Boolean);
  const flat = squeeze(squash(text));
  // A stretched word ("baaadword") counts, but never a shorter one: blocking "ass" leaves "as" alone.
  const hit = words.some(
    (w) =>
      tokens.some((t) => t.length >= w.length && squeeze(t) === squeeze(w)) ||
      (w.length >= 5 && flat.includes(squeeze(w))),
  );
  if (hit) throw new HttpError(400, "That post has a word that isn't allowed on Flora.");
}

/** GET /staff/words */
export async function listWords(env: Env, me: User) {
  if (me.rank !== 'owner' && me.rank !== 'admin')
    throw new HttpError(403, 'Only the owner and admins can see this.');
  return { words: await blockedWords(env) };
}

/** PUT /staff/words {add?: string[], remove?: string[]} */
export async function editWords(env: Env, me: User, body: unknown) {
  if (me.rank !== 'owner' && me.rank !== 'admin')
    throw new HttpError(403, 'Only the owner and admins can do that.');
  const b = (body ?? {}) as { add?: unknown; remove?: unknown };
  const list = (v: unknown) =>
    Array.isArray(v)
      ? [
          ...new Set(
            v
              .filter((x) => typeof x === 'string')
              .map(squash)
              .filter((w) => w.length >= 2),
          ),
        ]
      : [];
  const add = list(b.add).slice(0, 200);
  const remove = list(b.remove).slice(0, 200);
  const now = Date.now();
  const steps = [
    ...add.map((w) =>
      env.DB.prepare(
        'INSERT OR IGNORE INTO blocked_words (word, by_user_id, created_at) VALUES (?1, ?2, ?3)',
      ).bind(w, me.id, now),
    ),
    ...remove.map((w) => env.DB.prepare('DELETE FROM blocked_words WHERE word = ?1').bind(w)),
  ];
  if (steps.length)
    await env.DB.batch([
      ...steps,
      logAction(env, me, 0, 'words', { added: add.length, removed: remove.length }),
    ]);
  wordCache = null;
  return { words: await blockedWords(env) };
}
