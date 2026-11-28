/**
 * The Social feed: posts, replies, reposts and likes. Posts are public to
 * everyone signed in to Flora. New posts are announced over the live
 * connection, so open feeds never have to poll.
 */
import { HttpError, HUBS, type Env, type User } from './env';
import { cleanNote } from './filter';
import { assertCanModerate, assertCanPost, isStaff, logAction, rankOf, type Rank } from './ranks';
import {
  assertAcceptedRules,
  assertNoBlockedWords,
  cleanTag,
  closeReports,
  mentionsIn,
  ping,
  tagsIn,
} from './community';
import { cleanAttachments, readAttachments, type Attachment } from './attachments';
import { assertNotBlocked, hiddenFor, hiddenSet, quietFor } from './blocks';

export const MAX_POST = 280;
const PAGE = 20;
const MAX_REPLIES = 50;
/** How far up a thread a post page shows. */
const MAX_PARENTS = 6;
const POST_GAP_MS = 5000;

interface Row {
  id: number;
  user_id: number;
  text: string;
  reply_to: number | null;
  repost_of: number | null;
  like_count: number;
  reply_count: number;
  repost_count: number;
  quote_of: number | null;
  quote_count: number;
  created_at: number;
  hidden: number;
  attachments: string | null;
  username: string;
  display_name: string;
  rank: string | null;
}

export interface Author {
  id: number;
  username: string;
  displayName: string;
  rank: Rank;
}

const authorOf = (r: Row): Author => ({
  id: r.user_id,
  username: r.username,
  displayName: r.display_name,
  rank: rankOf(r.user_id, r.rank),
});

export interface Post {
  id: number;
  author: Author;
  text: string;
  replyTo: number | null;
  /** The reply's parent author, for "Replying to @name". */
  replyingTo?: string | null;
  createdAt: number;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  liked: boolean;
  reposted: boolean;
  attachments: Attachment[];
  /** Covered after reports, until staff look. Its text and attachments are left out for everyone but its author and staff. */
  hidden?: boolean;
  /** The post this quotes: null when it was deleted or you can't see it. */
  quote?: QuotedPost | null;
}

/** A quoted post, shown inside the quote. */
export interface QuotedPost {
  id: number;
  author: Author;
  text: string;
  createdAt: number;
  attachments: Attachment[];
  hidden?: boolean;
}

/** A row in a feed: a post, or someone reposting one. */
export interface FeedItem {
  /** Id of the feed row itself (the repost row for reposts), for paging. */
  key: number;
  post: Post;
  repostedBy?: Author;
}

const SELECT = `SELECT p.*, u.username, u.display_name, u.rank FROM posts p JOIN users u ON u.id = p.user_id`;

const marks = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `?${i + from}`).join(',');

async function byIds(env: Env, ids: number[]): Promise<Map<number, Row>> {
  const out = new Map<number, Row>();
  const want = [...new Set(ids)];
  for (let i = 0; i < want.length; i += 90) {
    const part = want.slice(i, i + 90);
    const { results } = await env.DB.prepare(`${SELECT} WHERE p.id IN (${marks(part.length)})`)
      .bind(...part)
      .all<Row>();
    for (const r of results) out.set(r.id, r);
  }
  return out;
}

/** Turns rows into posts, with whether `me` liked or reposted each one. */
async function toPosts(env: Env, me: User, rows: Row[], hidden?: Set<number>): Promise<Post[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const m = marks(ids.length, 2);
  const quoteIds = rows.flatMap((r) => (r.quote_of ? [r.quote_of] : []));
  const [liked, reposted, parents, quoted, hide] = await Promise.all([
    env.DB.prepare(`SELECT post_id AS id FROM likes WHERE user_id = ?1 AND post_id IN (${m})`)
      .bind(me.id, ...ids)
      .all<{ id: number }>(),
    env.DB.prepare(`SELECT repost_of AS id FROM posts WHERE user_id = ?1 AND repost_of IN (${m})`)
      .bind(me.id, ...ids)
      .all<{ id: number }>(),
    byIds(
      env,
      rows.flatMap((r) => (r.reply_to ? [r.reply_to] : [])),
    ),
    byIds(env, quoteIds),
    quoteIds.length && !hidden ? hiddenSet(env, me) : Promise.resolve(hidden ?? new Set<number>()),
  ]);
  const coveredFor = (r: Row) => !!r.hidden && r.user_id !== me.id && !isStaff(me.rank);
  const quoteOf = (id: number): QuotedPost | null => {
    const q = quoted.get(id);
    if (!q || q.repost_of || hide.has(q.user_id)) return null;
    const covered = coveredFor(q);
    return {
      id: q.id,
      author: authorOf(q),
      text: covered ? '' : q.text,
      createdAt: q.created_at,
      attachments: covered ? [] : readAttachments(q.attachments),
      ...(q.hidden ? { hidden: true } : {}),
    };
  };
  const likedSet = new Set(liked.results.map((r) => r.id));
  const repostedSet = new Set(reposted.results.map((r) => r.id));
  return rows.map((r) => {
    const covered = coveredFor(r);
    return {
      id: r.id,
      author: authorOf(r),
      text: covered ? '' : r.text,
      attachments: covered ? [] : readAttachments(r.attachments),
      ...(r.hidden ? { hidden: true } : {}),
      replyTo: r.reply_to,
      replyingTo: r.reply_to ? (parents.get(r.reply_to)?.username ?? null) : undefined,
      createdAt: r.created_at,
      likes: r.like_count,
      replies: r.reply_count,
      reposts: r.repost_count,
      quotes: r.quote_count ?? 0,
      liked: likedSet.has(r.id),
      reposted: repostedSet.has(r.id),
      ...(r.quote_of ? { quote: quoteOf(r.quote_of) } : {}),
    };
  });
}

/** Feed rows (posts and reposts) into feed items, dropping reposts of deleted posts. */
async function toFeed(env: Env, me: User, rows: Row[]): Promise<FeedItem[]> {
  const originals = await byIds(
    env,
    rows.flatMap((r) => (r.repost_of ? [r.repost_of] : [])),
  );
  const hidden = await hiddenSet(env, me);
  const shown = rows.map((r) => {
    const s = r.repost_of ? originals.get(r.repost_of) : r;
    return s && !(r.repost_of && hidden.has(s.user_id)) ? s : undefined;
  });
  const posts = await toPosts(
    env,
    me,
    [...new Map(shown.filter((r): r is Row => !!r).map((r) => [r.id, r])).values()],
    hidden,
  );
  const byId = new Map(posts.map((p) => [p.id, p]));
  return rows.flatMap((r, i) => {
    const post = shown[i] && byId.get(shown[i]!.id);
    if (!post) return [];
    return [
      {
        key: r.id,
        post,
        ...(r.repost_of ? { repostedBy: authorOf(r) } : {}),
      },
    ];
  });
}

const cursorOf = (url: URL) => {
  const before = Number(url.searchParams.get('before'));
  return Number.isSafeInteger(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER;
};

const page = (items: FeedItem[], rows: Row[]) => ({
  items,
  next: rows.length === PAGE ? rows[rows.length - 1].id : null,
});

/**
 * GET /posts?feed=everyone|friends&before=ID. "friends" is you plus the
 * people on your own Roblox friends list: posts are public, so a one-sided
 * list only changes what you see.
 */
export async function getFeed(env: Env, me: User, url: URL) {
  const before = cursorOf(url);
  const friends = url.searchParams.get('feed') === 'friends';
  const { results } = friends
    ? await env.DB.prepare(
        `${SELECT} WHERE p.reply_to IS NULL AND p.id < ?2 AND (p.user_id = ?1 OR p.user_id IN
           (SELECT j.value FROM friend_lists f, json_each(f.ids) j WHERE f.user_id = ?1))
           AND ${hiddenFor('p.user_id', 1)}
         ORDER BY p.id DESC LIMIT ${PAGE}`,
      )
        .bind(me.id, before)
        .all<Row>()
    : await env.DB.prepare(
        `${SELECT} WHERE p.reply_to IS NULL AND p.id < ?1 AND ${hiddenFor('p.user_id', 2)}
         ORDER BY p.id DESC LIMIT ${PAGE}`,
      )
        .bind(before, me.id)
        .all<Row>();
  return page(await toFeed(env, me, results), results);
}

/** GET /users/{id}/posts: someone's posts, replies and reposts, newest first. */
export async function getUserPosts(env: Env, me: User, userId: number, url: URL) {
  await assertNotBlockedBy(env, me, userId);
  const { results } = await env.DB.prepare(
    `${SELECT} WHERE p.user_id = ?1 AND p.id < ?2 ORDER BY p.id DESC LIMIT ${PAGE}`,
  )
    .bind(userId, cursorOf(url))
    .all<Row>();
  return page(await toFeed(env, me, results), results);
}

/** GET /tags/{tag}: posts with a hashtag, newest first. */
export async function getTagPosts(env: Env, me: User, raw: string, url: URL) {
  const tag = cleanTag(raw);
  const { results } = await env.DB.prepare(
    `${SELECT} JOIN post_tags t ON t.post_id = p.id WHERE t.tag = ?1 AND p.id < ?2
       AND ${hiddenFor('p.user_id', 3)} ORDER BY p.id DESC LIMIT ${PAGE}`,
  )
    .bind(tag, cursorOf(url), me.id)
    .all<Row>();
  return page(await toFeed(env, me, results), results);
}

/** GET /posts/{id}: the post, the thread above it, and its replies (oldest first). */
export async function getThread(env: Env, me: User, id: number) {
  const row = (await byIds(env, [id])).get(id);
  if (!row || row.repost_of) throw new HttpError(404, 'That post was deleted.');
  await assertNotBlockedBy(env, me, row.user_id);

  const parents: Row[] = [];
  let parentMissing = false;
  let up = row.reply_to;
  while (up && parents.length < MAX_PARENTS) {
    const p = (await byIds(env, [up])).get(up);
    if (!p) {
      parentMissing = true;
      break;
    }
    parents.unshift(p);
    up = p.reply_to;
  }
  const { results: replies } = await env.DB.prepare(
    `${SELECT} WHERE p.reply_to = ?1 AND ${hiddenFor('p.user_id', 2)} ORDER BY p.id ASC LIMIT ${MAX_REPLIES}`,
  )
    .bind(id, me.id)
    .all<Row>();

  const all = await toPosts(env, me, [...parents, row, ...replies]);
  return {
    parents: all.slice(0, parents.length),
    parentMissing,
    post: all[parents.length],
    replies: all.slice(parents.length + 1),
  };
}

/** Tells every hub there's something new, so open feeds can offer to show it. */
async function announce(env: Env, post: { id: number; userId: number; replyTo: number | null }) {
  await Promise.allSettled(
    Array.from({ length: HUBS }, (_, i) => env.HUB.get(env.HUB.idFromName(`hub-${i}`)).newPost(post)),
  );
}

/** POST /posts {text, replyTo?} */
export async function createPost(env: Env, ctx: ExecutionContext, me: User, body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  await assertCanPost(env, me);
  assertAcceptedRules(me);
  const text = cleanNote(b.text ?? '', MAX_POST, 'Posts');
  const attachments = await cleanAttachments(b.attachments);
  if (!text && !attachments.length) throw new HttpError(400, 'Write something first.');
  await assertNoBlockedWords(env, text);
  const replyTo = b.replyTo == null ? null : Number(b.replyTo);
  const quoteOf = b.quoteOf == null ? null : Number(b.quoteOf);
  if (replyTo !== null && quoteOf !== null) throw new HttpError(400, 'A post can reply or quote, not both.');
  const authorOfPost = async (id: number, doing: string) => {
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Bad post id.');
    const row = await env.DB.prepare('SELECT user_id, repost_of FROM posts WHERE id = ?1')
      .bind(id)
      .first<{ user_id: number; repost_of: number | null }>();
    if (!row || row.repost_of) throw new HttpError(404, 'That post was deleted.');
    await assertNotBlocked(env, me, row.user_id, doing);
    return row.user_id;
  };
  const parentAuthor = replyTo !== null ? await authorOfPost(replyTo, 'reply') : null;
  const quotedAuthor = quoteOf !== null ? await authorOfPost(quoteOf, 'quote them') : null;
  const mentioned = await mentionsIn(env, me, text);
  const tags = tagsIn(text);

  const now = Date.now();
  // One statement, so a burst of requests at once can't all pass the check.
  const turn = await env.DB.prepare('UPDATE users SET last_post_at = ?1 WHERE id = ?2 AND last_post_at <= ?3')
    .bind(now, me.id, now - POST_GAP_MS)
    .run();
  if (!turn.meta.changes) throw new HttpError(429, 'Slow down a little.');

  const steps = [
    env.DB.prepare(
      'INSERT INTO posts (user_id, text, reply_to, quote_of, attachments, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id',
    ).bind(me.id, text, replyTo, quoteOf, attachments.length ? JSON.stringify(attachments) : null, now),
  ];
  if (replyTo !== null)
    steps.push(env.DB.prepare('UPDATE posts SET reply_count = reply_count + 1 WHERE id = ?1').bind(replyTo));
  if (quoteOf !== null)
    steps.push(env.DB.prepare('UPDATE posts SET quote_count = quote_count + 1 WHERE id = ?1').bind(quoteOf));
  const [inserted] = await env.DB.batch<{ id: number }>(steps);
  const id = inserted.results[0].id;

  // Tags and notifications, once the post has its id. One each: a reply beats a quote beats a mention.
  // Nobody hears from someone they muted or blocked, or who blocked them.
  const kindFor = (uid: number) =>
    uid === parentAuthor ? 'reply' : uid === quotedAuthor ? 'quote' : 'mention';
  const wanted = [
    ...new Set([...[parentAuthor, quotedAuthor].filter((u): u is number => !!u), ...mentioned]),
  ].filter((u) => u !== me.id);
  const quiet = await quietFor(env, me, wanted);
  const notify = wanted.filter((u) => !quiet.has(u));
  const after = [
    ...tags.map((t) =>
      env.DB.prepare(
        'INSERT OR IGNORE INTO post_tags (tag, post_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4)',
      ).bind(t, id, me.id, now),
    ),
    ...notify.map((uid) =>
      env.DB.prepare(
        'INSERT INTO notifications (user_id, kind, actor_id, post_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5)',
      ).bind(uid, kindFor(uid), me.id, id, now),
    ),
  ];
  if (after.length) await env.DB.batch(after);
  ctx.waitUntil(Promise.all([announce(env, { id, userId: me.id, replyTo }), ping(env, notify)]));
  const { post } = await getThread(env, me, id);
  return { post };
}

/** DELETE /posts/{id}: your own post, its reposts and likes. Replies to it stay. */
export async function deletePost(env: Env, me: User, id: number) {
  const row = await env.DB.prepare(
    `SELECT p.user_id, p.reply_to, p.repost_of, p.quote_of, u.rank FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.id = ?1`,
  )
    .bind(id)
    .first<{
      user_id: number;
      reply_to: number | null;
      repost_of: number | null;
      quote_of: number | null;
      rank: string | null;
    }>();
  if (!row || row.repost_of) throw new HttpError(404, 'That post was already deleted.');
  const own = row.user_id === me.id;
  // Someone else's post: only staff who outrank its author.
  if (!own) assertCanModerate(me, row.user_id, rankOf(row.user_id, row.rank));
  const steps = [
    env.DB.prepare('DELETE FROM likes WHERE post_id = ?1').bind(id),
    env.DB.prepare('DELETE FROM posts WHERE repost_of = ?1').bind(id),
    env.DB.prepare('DELETE FROM posts WHERE id = ?1').bind(id),
  ];
  if (row.reply_to)
    steps.push(
      env.DB.prepare('UPDATE posts SET reply_count = MAX(reply_count - 1, 0) WHERE id = ?1').bind(
        row.reply_to,
      ),
    );
  if (row.quote_of)
    steps.push(
      env.DB.prepare('UPDATE posts SET quote_count = MAX(quote_count - 1, 0) WHERE id = ?1').bind(
        row.quote_of,
      ),
    );
  if (!own) steps.push(logAction(env, me, row.user_id, 'delete_post', { id }));
  await env.DB.batch(steps);
  return { ok: true };
}

/** Statements that remove everything `userId` posted and fix the counts on other people's posts. */
export function wipePosts(env: Env, userId: number) {
  const mine = 'SELECT id FROM posts WHERE user_id = ?1';
  return [
    `UPDATE posts SET reply_count = MAX(reply_count -
       (SELECT COUNT(*) FROM posts c WHERE c.reply_to = posts.id AND c.user_id = ?1), 0)
     WHERE id IN (SELECT reply_to FROM posts WHERE user_id = ?1 AND reply_to IS NOT NULL)`,
    `UPDATE posts SET repost_count = MAX(repost_count - 1, 0)
     WHERE id IN (SELECT repost_of FROM posts WHERE user_id = ?1 AND repost_of IS NOT NULL)`,
    `UPDATE posts SET quote_count = MAX(quote_count -
       (SELECT COUNT(*) FROM posts c WHERE c.quote_of = posts.id AND c.user_id = ?1), 0)
     WHERE id IN (SELECT quote_of FROM posts WHERE user_id = ?1 AND quote_of IS NOT NULL)`,
    `DELETE FROM likes WHERE post_id IN (${mine})`,
    `DELETE FROM posts WHERE repost_of IN (${mine})`,
    'DELETE FROM posts WHERE user_id = ?1',
  ].map((sql) => env.DB.prepare(sql).bind(userId));
}

/** Statements that take back every like `userId` gave. */
export const wipeLikes = (env: Env, userId: number) =>
  [
    `UPDATE posts SET like_count = MAX(like_count - 1, 0)
     WHERE id IN (SELECT post_id FROM likes WHERE user_id = ?1)`,
    'DELETE FROM likes WHERE user_id = ?1',
  ].map((sql) => env.DB.prepare(sql).bind(userId));

/**
 * DELETE /users/{id}/posts: removes everything someone posted (posts, replies
 * and reposts), and fixes the counts on the posts they replied to or reposted.
 * Staff only, on people ranked below them. One batch, so it all happens or none does.
 */
export async function deleteAllPosts(env: Env, me: User, targetId: number) {
  const row = await env.DB.prepare('SELECT rank FROM users WHERE id = ?1')
    .bind(targetId)
    .first<{ rank: string | null }>();
  if (!row) throw new HttpError(404, "They haven't signed in to Flora yet.");
  assertCanModerate(me, targetId, rankOf(targetId, row.rank));

  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM posts WHERE user_id = ?1')
    .bind(targetId)
    .first<{ n: number }>();
  await env.DB.batch([
    ...wipePosts(env, targetId),
    logAction(env, me, targetId, 'delete_all_posts', { count: count?.n ?? 0 }),
  ]);
  return { deleted: count?.n ?? 0 };
}

async function original(env: Env, me: User, id: number) {
  const row = await env.DB.prepare('SELECT user_id, repost_of FROM posts WHERE id = ?1')
    .bind(id)
    .first<{ user_id: number; repost_of: number | null }>();
  if (!row || row.repost_of) throw new HttpError(404, 'That post was deleted.');
  return row.user_id;
}

const counts = (env: Env, id: number) =>
  env.DB.prepare('SELECT like_count AS likes, repost_count AS reposts FROM posts WHERE id = ?1')
    .bind(id)
    .first<{ likes: number; reposts: number }>();

/** PUT / DELETE /posts/{id}/like */
export async function setLike(env: Env, me: User, id: number, on: boolean) {
  const author = await original(env, me, id);
  if (on) {
    await assertNotBlocked(env, me, author, 'like their posts');
    const r = await env.DB.prepare(
      'INSERT OR IGNORE INTO likes (post_id, user_id, created_at) VALUES (?1, ?2, ?3)',
    )
      .bind(id, me.id, Date.now())
      .run();
    if (r.meta.changes)
      await env.DB.prepare('UPDATE posts SET like_count = like_count + 1 WHERE id = ?1').bind(id).run();
  } else {
    const r = await env.DB.prepare('DELETE FROM likes WHERE post_id = ?1 AND user_id = ?2')
      .bind(id, me.id)
      .run();
    if (r.meta.changes)
      await env.DB.prepare('UPDATE posts SET like_count = MAX(like_count - 1, 0) WHERE id = ?1')
        .bind(id)
        .run();
  }
  return { liked: on, ...(await counts(env, id)) };
}

/** PUT / DELETE /posts/{id}/repost */
export async function setRepost(env: Env, me: User, id: number, on: boolean) {
  const author = await original(env, me, id);
  if (on) {
    await assertCanPost(env, me);
    await assertNotBlocked(env, me, author, 'repost their posts');
    const r = await env.DB.prepare(
      'INSERT OR IGNORE INTO posts (user_id, repost_of, created_at) VALUES (?1, ?2, ?3) RETURNING id',
    )
      .bind(me.id, id, Date.now())
      .all<{ id: number }>();
    if (r.results.length) {
      // Reposts aren't announced live: toggling one over and over would cost a call to every hub each time.
      await env.DB.prepare('UPDATE posts SET repost_count = repost_count + 1 WHERE id = ?1').bind(id).run();
    }
  } else {
    const r = await env.DB.prepare('DELETE FROM posts WHERE user_id = ?1 AND repost_of = ?2')
      .bind(me.id, id)
      .run();
    if (r.meta.changes)
      await env.DB.prepare('UPDATE posts SET repost_count = MAX(repost_count - 1, 0) WHERE id = ?1')
        .bind(id)
        .run();
  }
  return { reposted: on, ...(await counts(env, id)) };
}

/**
 * PUT /staff/reports/{postId} {action}: 'dismiss' uncovers the post and stops
 * reports covering it again; 'remove' deletes it. Either way its open reports close.
 */
export async function resolveReports(
  env: Env,
  ctx: ExecutionContext,
  me: User,
  postId: number,
  body: unknown,
) {
  const action = (body as { action?: unknown })?.action;
  if (action !== 'dismiss' && action !== 'remove')
    throw new HttpError(400, "action must be 'dismiss' or 'remove'.");
  if (!isStaff(me.rank)) throw new HttpError(403, 'Only Flora staff can do that.');
  const author = await env.DB.prepare(
    'SELECT r.author_id AS id, u.rank FROM reports r LEFT JOIN users u ON u.id = r.author_id WHERE r.post_id = ?1 LIMIT 1',
  )
    .bind(postId)
    .first<{ id: number; rank: string | null }>();
  if (!author) throw new HttpError(404, 'No reports for that post.');
  assertCanModerate(me, author.id, rankOf(author.id, author.rank));
  const live = await env.DB.prepare('SELECT 1 FROM posts WHERE id = ?1').bind(postId).first();
  if (action === 'remove' && live) await deletePost(env, me, postId);
  await env.DB.batch([
    closeReports(env, postId, action === 'remove' ? 'removed' : 'dismissed'),
    ...(action === 'dismiss'
      ? [
          env.DB.prepare('UPDATE posts SET hidden = 0, cleared = 1 WHERE id = ?1').bind(postId),
          logAction(env, me, author.id, 'dismiss_reports', { post: postId }),
        ]
      : []),
  ]);
  return { ok: true };
}

/** Throws when `ownerId` blocked `me`: their posts are out of reach. */
async function assertNotBlockedBy(env: Env, me: User, ownerId: number) {
  if (ownerId === me.id || isStaff(me.rank)) return;
  const row = await env.DB.prepare(
    "SELECT 1 FROM user_blocks WHERE user_id = ?1 AND target_id = ?2 AND kind = 'block'",
  )
    .bind(ownerId, me.id)
    .first();
  if (row) throw new HttpError(403, "This account blocked you, so you can't see its posts.");
}

/** GET /posts/{id}/quotes: posts quoting this one, newest first. */
export async function getQuotes(env: Env, me: User, id: number, url: URL) {
  const { results } = await env.DB.prepare(
    `${SELECT} WHERE p.quote_of = ?1 AND p.id < ?2 AND ${hiddenFor('p.user_id', 3)} ORDER BY p.id DESC LIMIT ${PAGE}`,
  )
    .bind(id, cursorOf(url), me.id)
    .all<Row>();
  return page(await toFeed(env, me, results), results);
}

const MAX_WORDS = 8;

/**
 * GET /search?q=&before=ID: posts with every word in the search (word starts
 * count, so "flor" finds "Flora"), newest first. The first page also has up
 * to five people whose name starts with the search. Covered posts and people
 * you can't see are left out.
 */
export async function searchPosts(env: Env, me: User, url: URL) {
  const q = (url.searchParams.get('q') ?? '').slice(0, 200);
  const words = [...q.matchAll(/[\p{L}\p{N}_]+/gu)].map((m) => m[0]).slice(0, MAX_WORDS);
  if (!words.length) throw new HttpError(400, 'Type something to search for.');
  // Only letters, digits and _ reach here, so quoting each word keeps FTS syntax out.
  const match = words.map((w) => (w.length >= 2 ? `"${w}"*` : `"${w}"`)).join(' ');
  const before = cursorOf(url);
  const { results } = await env.DB.prepare(
    `${SELECT} JOIN posts_fts ON posts_fts.rowid = p.id
     WHERE posts_fts MATCH ?1 AND p.id < ?2 AND p.hidden = 0 AND ${hiddenFor('p.user_id', 3)}
     ORDER BY p.id DESC LIMIT ${PAGE}`,
  )
    .bind(match, before, me.id)
    .all<Row>();

  let people: Author[] | undefined;
  const name = q.trim().replace(/^@/, '');
  if (before === Number.MAX_SAFE_INTEGER && /^[A-Za-z0-9_ ]{2,30}$/.test(name)) {
    const like = `${name.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const found = await env.DB.prepare(
      `SELECT id AS user_id, username, display_name, rank FROM users
       WHERE (username LIKE ?1 ESCAPE '\\' OR display_name LIKE ?1 ESCAPE '\\') AND ${hiddenFor('id', 2)}
       ORDER BY length(username) LIMIT 5`,
    )
      .bind(like, me.id)
      .all<Row>();
    people = found.results.map(authorOf);
  }
  return { ...page(await toFeed(env, me, results), results), ...(people ? { people } : {}) };
}
