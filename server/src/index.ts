import { deleteUser, getUser, signIn, signOut, userForToken } from './auth';
import { hubFor, HttpError, type Env, type User } from './env';
import { clearStatus, getStatuses, setFriends, setStatus, setVisibility } from './social';
import { PRIVACY, TERMS, page } from './pages';
import { setLayout } from './layout';
import { getProfiles, setBackground } from './profiles';
import { banFromPosting, bannedUntil, liftBan, setRank, staffInfo } from './ranks';
import { listBlocks, removeBlock, setBlock } from './blocks';
import {
  acceptRules,
  editWords,
  getNotifications,
  hideTag,
  listWords,
  markSeen,
  openReports,
  reportPost,
  trending,
  unseenCount,
} from './community';
import {
  createPost,
  deleteAllPosts,
  getQuotes,
  getTagPosts,
  resolveReports,
  searchPosts,
  deletePost,
  getFeed,
  getThread,
  getUserPosts,
  setLike,
  setRepost,
} from './posts';

export { Hub } from './hub';

const origins = (env: Env) =>
  env.EXTENSION_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

function cors(env: Env, request: Request): Record<string, string> {
  const origin = request.headers.get('Origin');
  if (!origin || !origins(env).includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });

const bearer = (request: Request) =>
  request.headers.get('Authorization')?.match(/^Bearer (\S+)$/)?.[1] ?? null;

async function readJson(request: Request) {
  if (Number(request.headers.get('Content-Length') ?? 0) > 100_000)
    throw new HttpError(413, 'Request too large.');
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'Body must be JSON.');
  }
}

/**
 * Fallback OAuth redirect: if Roblox won't take the chromiumapp.org address,
 * register this page instead. It hands the code straight on to the extension,
 * where chrome.identity picks it up.
 */
function callback(env: Env, url: URL) {
  const id = origins(env)[0]?.replace('chrome-extension://', '');
  if (!id) return new Response('Extension not configured.', { status: 500 });
  return Response.redirect(`https://${id}.chromiumapp.org/${url.search}`, 302);
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;

  // Public routes.
  if (method === 'GET' && path === '/') return json({ name: 'flora-api', ok: true });
  if (method === 'GET' && path === '/privacy') return page('Flora privacy policy', PRIVACY);
  if (method === 'GET' && path === '/terms') return page('Flora terms of use', TERMS);
  if (method === 'GET' && path === '/auth/callback') return callback(env, url);
  if (method === 'POST' && path === '/auth/roblox') return json(await signIn(env, await readJson(request)));

  // Live updates. Browsers can't set headers on a WebSocket, so the token
  // rides in the subprotocol list: new WebSocket(url, ['flora', token]).
  if (method === 'GET' && path === '/live') {
    if (request.headers.get('Upgrade') !== 'websocket') throw new HttpError(426, 'Expected a WebSocket.');
    const protocols = (request.headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map((s) => s.trim());
    const me = protocols[0] === 'flora' ? await userForToken(env, protocols[1]) : null;
    if (!me) throw new HttpError(401, 'Sign in again.');
    const hubUrl = new URL('https://hub/connect');
    hubUrl.searchParams.set('userId', String(me.id));
    return hubFor(env, me.id).fetch(new Request(hubUrl, request));
  }

  // Profiles work signed out too (fewer statuses show).
  if (method === 'POST' && path === '/profiles') {
    const viewer = await userForToken(env, bearer(request));
    return json(await getProfiles(env, viewer, await readJson(request)));
  }

  // Everything else needs a signed-in user.
  const token = bearer(request);
  const me: User | null = await userForToken(env, token);
  if (!me || !token) throw new HttpError(401, 'Sign in again.');

  // Hashtags, notifications, rules and reports.
  const tag = path.match(/^\/tags\/([^/]{1,200})$/);
  if (tag && method === 'GET') return json(await getTagPosts(env, me, tag[1], url));
  const trend = path.match(/^\/trending\/([^/]{1,200})$/);
  if (trend && method === 'DELETE') return json(await hideTag(env, me, trend[1]));
  const report = path.match(/^\/posts\/(\d{1,15})\/report$/);
  if (report && method === 'POST')
    return json(await reportPost(env, me, Number(report[1]), await readJson(request)));
  const quotes = path.match(/^\/posts\/(\d{1,15})\/quotes$/);
  if (quotes && method === 'GET') return json(await getQuotes(env, me, Number(quotes[1]), url));
  const block = path.match(/^\/users\/(\d{1,15})\/block$/);
  if (block && method === 'PUT')
    return json(await setBlock(env, me, Number(block[1]), await readJson(request)));
  if (block && method === 'DELETE') return json(await removeBlock(env, me, Number(block[1])));
  const resolve = path.match(/^\/staff\/reports\/(\d{1,15})$/);
  if (resolve && method === 'PUT')
    return json(await resolveReports(env, ctx, me, Number(resolve[1]), await readJson(request)));
  switch (`${method} ${path}`) {
    case 'GET /trending':
      return json(await trending(env));
    case 'GET /search':
      return json(await searchPosts(env, me, url));
    case 'GET /me/blocks':
      return json(await listBlocks(env, me));
    case 'GET /notifications':
      return json(await getNotifications(env, me, url));
    case 'GET /notifications/count':
      return json(await unseenCount(env, me));
    case 'POST /notifications/seen':
      return json(await markSeen(env, me));
    case 'PUT /me/rules':
      return json(await acceptRules(env, me, await readJson(request)));
    case 'GET /staff/reports':
      return json(await openReports(env, me));
    case 'GET /staff/words':
      return json(await listWords(env, me));
    case 'PUT /staff/words':
      return json(await editWords(env, me, await readJson(request)));
  }

  // The Social feed.
  if (path === '/posts') {
    if (method === 'GET') return json(await getFeed(env, me, url));
    if (method === 'POST') return json(await createPost(env, ctx, me, await readJson(request)));
  }
  // Staff tools. Each function checks the caller's rank itself.
  const staff = path.match(/^\/users\/(\d{1,15})\/(rank|ban|staff|posts)$/);
  if (staff) {
    const target = Number(staff[1]);
    const key = `${method} ${staff[2]}`;
    if (key === 'GET posts') return json(await getUserPosts(env, me, target, url));
    if (key === 'DELETE posts') return json(await deleteAllPosts(env, me, target));
    if (key === 'PUT rank') return json(await setRank(env, me, target, await readJson(request)));
    if (key === 'PUT ban') return json(await banFromPosting(env, me, target, await readJson(request)));
    if (key === 'DELETE ban') return json(await liftBan(env, me, target));
    if (key === 'GET staff') return json(await staffInfo(env, me, target));
  }
  const post = path.match(/^\/posts\/(\d{1,15})(?:\/(like|repost))?$/);
  if (post) {
    const id = Number(post[1]);
    if (!post[2] && method === 'GET') return json(await getThread(env, me, id));
    if (!post[2] && method === 'DELETE') return json(await deletePost(env, me, id));
    if (post[2] && (method === 'PUT' || method === 'DELETE')) {
      const on = method === 'PUT';
      return json(post[2] === 'like' ? await setLike(env, me, id, on) : await setRepost(env, me, id, on));
    }
  }

  switch (`${method} ${path}`) {
    case 'POST /auth/signout':
      await signOut(env, token);
      return json({ ok: true });
    case 'GET /me':
      return json({
        user: { ...(await getUser(env, me.id)), postingBannedUntil: await bannedUntil(env, me.id) },
      });
    case 'PATCH /me':
      return json(await setVisibility(env, ctx, me, await readJson(request)));
    case 'DELETE /me':
      await clearStatus(env, ctx, me);
      await deleteUser(env, me.id);
      return json({ ok: true });
    case 'PUT /friends':
      return json(await setFriends(env, me, await readJson(request)));
    case 'PUT /status':
      return json(await setStatus(env, ctx, me, await readJson(request)));
    case 'DELETE /status':
      return json(await clearStatus(env, ctx, me));
    case 'PUT /me/layout':
      return json(await setLayout(env, me, await readJson(request)));
    case 'PUT /me/background':
      return json(await setBackground(env, me, await readJson(request)));
    case 'POST /statuses':
      return json(await getStatuses(env, me, await readJson(request)));
  }
  throw new HttpError(404, 'Not found.');
}

export default {
  async fetch(request, env, ctx) {
    const headers = cors(env, request);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    try {
      const res = await route(request, env, ctx);
      if (res.status === 101) return res;
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
      return out;
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status, headers);
      console.error(err);
      return json({ error: 'Something went wrong on our side.' }, 500, headers);
    }
  },
} satisfies ExportedHandler<Env>;
