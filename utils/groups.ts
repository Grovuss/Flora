/**
 * Roblox communities (groups): the pieces of the new community page.
 *
 * The page itself comes from Roblox's profile platform, the same call
 * roblox.com makes. Everything else (members, allies, store, events,
 * announcements, forums) has its own endpoint.
 */
import { getItems, itemKey, type CachedItem } from './itemCache';
import {
  api,
  get,
  getAssetThumbnails,
  getGameIcons,
  getGroupIcons,
  getHeadshots,
  post,
  request,
  RobloxError,
  type Page,
} from './roblox';

const cursorParam = (cursor?: string | null) => (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');

/* ---------- The community ---------- */

export interface Community {
  id: number;
  name: string;
  description: string;
  verified: boolean;
  owner: { id: number; name: string; displayName: string; verified: boolean } | null;
  memberCount: number;
  publicEntry: boolean;
  /** The old shout, for communities that haven't posted an announcement. */
  shout: { body: string; poster: string | null; updated: string } | null;
  icon: string | null;
  cover: string | null;
  /** Tabs Roblox shows for this community, in its order. */
  tabs: CommunityTabName[];
  previousNames: string[];
  experiences: number[];
  eventIds: string[];
}

export const COMMUNITY_TABS = ['About', 'Forums', 'Events', 'Store', 'Affiliates'] as const;
export type CommunityTabName = (typeof COMMUNITY_TABS)[number];

interface GroupV1 {
  id: number;
  name: string;
  description: string | null;
  owner: { userId: number; username: string; displayName: string; hasVerifiedBadge: boolean } | null;
  shout: { body: string; poster?: { username?: string; displayName?: string }; updated: string } | null;
  memberCount: number;
  publicEntryAllowed: boolean;
  hasVerifiedBadge: boolean;
}

interface PlatformProfile {
  components?: {
    CoverPhoto?: { coverPhotoId: number | null };
    CommunityTabs?: { tabs: string[] };
    About?: { nameHistory?: string[] | null };
    Experiences?: { experiences?: { universeId: number }[] };
    Events?: { events?: { id: string }[] };
  };
}

export async function getCommunity(groupId: number): Promise<Community> {
  const [group, profile, icons] = await Promise.all([
    get<GroupV1>(api('groups', `/v1/groups/${groupId}`)),
    post<PlatformProfile>('https://apis.roblox.com/profile-platform-api/v1/profiles/get', {
      profileId: String(groupId),
      profileType: 'Community',
      components: ['CoverPhoto', 'CommunityTabs', 'About', 'Experiences', 'Events'].map((component) => ({
        component,
      })),
    }).catch(() => ({}) as PlatformProfile),
    getGroupIcons([groupId], '420x420').catch(() => new Map<number, string>()),
  ]);
  const c = profile.components ?? {};
  const coverId = c.CoverPhoto?.coverPhotoId;
  const cover = coverId
    ? ((await getAssetThumbnails([coverId], '1440x456').catch(() => new Map())).get(coverId) ?? null)
    : null;
  const tabs = (c.CommunityTabs?.tabs ?? COMMUNITY_TABS).filter((t): t is CommunityTabName =>
    (COMMUNITY_TABS as readonly string[]).includes(t),
  );
  return {
    id: group.id,
    name: group.name,
    description: group.description ?? '',
    verified: group.hasVerifiedBadge,
    owner: group.owner && {
      id: group.owner.userId,
      name: group.owner.username,
      displayName: group.owner.displayName,
      verified: group.owner.hasVerifiedBadge,
    },
    memberCount: group.memberCount,
    publicEntry: group.publicEntryAllowed,
    shout: group.shout?.body
      ? {
          body: group.shout.body,
          poster: group.shout.poster?.displayName ?? group.shout.poster?.username ?? null,
          updated: group.shout.updated,
        }
      : null,
    icon: icons.get(groupId) ?? null,
    cover,
    tabs: tabs.length ? tabs : [...COMMUNITY_TABS],
    previousNames: (c.About?.nameHistory ?? []).filter((n) => n && n !== group.name),
    experiences: (c.Experiences?.experiences ?? []).map((e) => e.universeId),
    eventIds: (c.Events?.events ?? []).map((e) => e.id),
  };
}

/* ---------- You and the community ---------- */

export interface Membership {
  /** Rank 0 means you're not in it. */
  rank: number;
  roleName: string | null;
  isPrimary: boolean;
  isPending: boolean;
  canConfigure: boolean;
  areEnemiesAllowed: boolean;
  /** What your role lets you do here. */
  can: { changeRank: boolean; acceptRequests: boolean; removeMembers: boolean; postShout: boolean };
}

export async function getMembership(groupId: number): Promise<Membership> {
  const m = await get<{
    isPrimary?: boolean;
    isPendingJoin?: boolean;
    userRole?: { role?: { name: string; rank: number } };
    canConfigure?: boolean;
    areEnemiesAllowed?: boolean;
    permissions?: {
      groupPostsPermissions?: { postToStatus?: boolean };
      groupMembershipPermissions?: { changeRank?: boolean; inviteMembers?: boolean; removeMembers?: boolean };
    };
  }>(api('groups', `/v1/groups/${groupId}/membership`));
  const p = m.permissions ?? {};
  const rank = m.userRole?.role?.rank ?? 0;
  return {
    rank,
    roleName: rank > 0 ? (m.userRole?.role?.name ?? null) : null,
    isPrimary: !!m.isPrimary,
    isPending: !!m.isPendingJoin,
    canConfigure: !!m.canConfigure,
    areEnemiesAllowed: !!m.areEnemiesAllowed,
    can: {
      changeRank: !!p.groupMembershipPermissions?.changeRank,
      acceptRequests: !!p.groupMembershipPermissions?.inviteMembers,
      removeMembers: !!p.groupMembershipPermissions?.removeMembers,
      postShout: !!p.groupPostsPermissions?.postToStatus,
    },
  };
}

/* ---------- Running a community ---------- */

export interface JoinRequest {
  userId: number;
  name: string;
  displayName: string;
  created: string;
  headshot?: string;
}

export async function getJoinRequests(groupId: number, cursor?: string | null): Promise<Page<JoinRequest>> {
  const res = await get<{
    data: { requester: { userId: number; username: string; displayName: string }; created: string }[];
    nextPageCursor: string | null;
  }>(api('groups', `/v1/groups/${groupId}/join-requests?limit=25&sortOrder=Desc${cursorParam(cursor)}`));
  const heads = await getHeadshots(res.data.map((r) => r.requester.userId)).catch(
    () => new Map<number, string>(),
  );
  return {
    items: res.data.map((r) => ({
      userId: r.requester.userId,
      name: r.requester.username,
      displayName: r.requester.displayName,
      created: r.created,
      headshot: heads.get(r.requester.userId),
    })),
    next: res.nextPageCursor,
  };
}

export const acceptJoinRequest = (groupId: number, userId: number) =>
  post(api('groups', `/v1/groups/${groupId}/join-requests/users/${userId}`), {});

export const declineJoinRequest = (groupId: number, userId: number) =>
  request(api('groups', `/v1/groups/${groupId}/join-requests/users/${userId}`), { method: 'DELETE' });

export const setMemberRole = (groupId: number, userId: number, roleId: number) =>
  request(api('groups', `/v1/groups/${groupId}/users/${userId}`), {
    method: 'PATCH',
    body: JSON.stringify({ roleId }),
  });

export const removeMember = (groupId: number, userId: number) =>
  request(api('groups', `/v1/groups/${groupId}/users/${userId}`), { method: 'DELETE' });

export const setCommunityDescription = (groupId: number, description: string) =>
  request(api('groups', `/v1/groups/${groupId}/description`), {
    method: 'PATCH',
    body: JSON.stringify({ description }),
  });

export const setShout = (groupId: number, message: string) =>
  request(api('groups', `/v1/groups/${groupId}/status`), {
    method: 'PATCH',
    body: JSON.stringify({ message }),
  });

/**
 * Joins (or asks to join) a community. Roblox sometimes wants a captcha
 * first; that throws, and the caller sends you to Roblox to finish.
 */
export const joinCommunity = (groupId: number) => post(api('groups', `/v1/groups/${groupId}/users`), {});

export const leaveCommunity = (groupId: number, userId: number) =>
  request(api('groups', `/v1/groups/${groupId}/users/${userId}`), { method: 'DELETE' });

export const cancelJoinRequest = (groupId: number, userId: number) =>
  request(api('groups', `/v1/groups/${groupId}/join-requests/users/${userId}`), { method: 'DELETE' });

export const setPrimaryCommunity = (groupId: number) =>
  post(api('groups', '/v1/user/groups/primary'), { groupId });

export const removePrimaryCommunity = () =>
  request(api('groups', '/v1/user/groups/primary'), { method: 'DELETE' });

/** Roblox's way of saying "prove you're human first". */
export const needsChallenge = (e: unknown) =>
  e instanceof RobloxError && (e.status === 403 || e.status === 429) && !/already/i.test(e.detail ?? '');

/* ---------- Your communities (the sidebar) ---------- */

export interface MyCommunity {
  id: number;
  name: string;
  memberCount: number;
  verified: boolean;
  role: string;
  isPrimary: boolean;
  icon?: string;
}

export async function getMyCommunities(userId: number): Promise<MyCommunity[]> {
  const res = await get<{
    data: {
      group: { id: number; name: string; memberCount: number; hasVerifiedBadge?: boolean };
      role: { name: string };
      isPrimaryGroup?: boolean;
    }[];
  }>(api('groups', `/v1/users/${userId}/groups/roles`));
  const icons = await getGroupIcons(res.data.map((d) => d.group.id)).catch(() => new Map<number, string>());
  return res.data
    .map((d) => ({
      id: d.group.id,
      name: d.group.name,
      memberCount: d.group.memberCount,
      verified: !!d.group.hasVerifiedBadge,
      role: d.role.name,
      isPrimary: !!d.isPrimaryGroup,
      icon: icons.get(d.group.id),
    }))
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name));
}

/* ---------- Social links ---------- */

export interface SocialLink {
  id: number;
  type: string;
  url: string;
  title: string;
}

/** Roblox only shows these to signed-in people. */
export async function getSocialLinks(groupId: number): Promise<SocialLink[]> {
  const res = await get<{ data?: SocialLink[] }>(api('groups', `/v1/groups/${groupId}/social-links`));
  return (res.data ?? []).filter((l) => /^https:\/\//i.test(l.url));
}

/* ---------- Announcements ---------- */

export interface Announcement {
  id: string;
  text: string;
  author: string | null;
  authorRole: string | null;
  verified: boolean;
  createdAt: string;
  reactions: { emoteId: string | number; count: number; mine: boolean }[];
}

interface AnnouncementRow {
  id: string;
  createdAt: string;
  creatorInfo?: { displayName?: string; groupRoleName?: string; hasVerifiedBadge?: boolean };
  message?: {
    content?: { plainText?: string; markdown?: string };
    reactions?: { emoteId: string | number; reactionCount: number; hasUserAppliedReaction: boolean }[];
  };
}

const toAnnouncement = (a: AnnouncementRow): Announcement => ({
  id: a.id,
  text: a.message?.content?.plainText ?? a.message?.content?.markdown ?? '',
  author: a.creatorInfo?.displayName ?? null,
  authorRole: a.creatorInfo?.groupRoleName ?? null,
  verified: !!a.creatorInfo?.hasVerifiedBadge,
  createdAt: a.createdAt,
  reactions: (a.message?.reactions ?? []).map((r) => ({
    emoteId: r.emoteId,
    count: r.reactionCount,
    mine: r.hasUserAppliedReaction,
  })),
});

export async function getLatestAnnouncement(groupId: number): Promise<Announcement | null> {
  const res = await get<{ data?: AnnouncementRow[] }>(
    api('groups', `/v1/groups/${groupId}/announcements/latest`),
  );
  const row = res.data?.[0];
  return row ? toAnnouncement(row) : null;
}

export async function getAnnouncements(groupId: number, cursor?: string | null): Promise<Page<Announcement>> {
  const res = await get<{ data?: AnnouncementRow[]; nextPageCursor: string | null }>(
    api('groups', `/v1/groups/${groupId}/announcements?limit=25${cursorParam(cursor)}`),
  );
  return { items: (res.data ?? []).map(toAnnouncement), next: res.nextPageCursor };
}

/* ---------- Experiences ---------- */

export interface CommunityGame {
  universeId: number;
  placeId: number;
  name: string;
  visits: number;
  icon?: string;
}

export async function getCommunityGames(
  groupId: number,
  cursor?: string | null,
): Promise<Page<CommunityGame>> {
  const res = await get<{
    data: { id: number; name: string; rootPlace: { id: number }; placeVisits?: number }[];
    nextPageCursor: string | null;
  }>(
    api(
      'games',
      `/v2/groups/${groupId}/gamesV2?accessFilter=Public&limit=50&sortOrder=Desc${cursorParam(cursor)}`,
    ),
  );
  const icons = await getGameIcons(res.data.map((g) => g.id)).catch(() => new Map<number, string>());
  return {
    items: res.data.map((g) => ({
      universeId: g.id,
      placeId: g.rootPlace.id,
      name: g.name,
      visits: g.placeVisits ?? 0,
      icon: icons.get(g.id),
    })),
    next: res.nextPageCursor,
  };
}

/* ---------- Members ---------- */

export interface Role {
  id: number;
  name: string;
  rank: number;
  memberCount: number;
  /** Roblox's stand-in "Member" role; it can't be listed on its own. */
  isBase: boolean;
}

export async function getRoles(groupId: number): Promise<Role[]> {
  const res = await get<{ roles: (Omit<Role, 'isBase'> & { isBase?: boolean })[] }>(
    api('groups', `/v1/groups/${groupId}/roles`),
  );
  return res.roles.map((r) => ({ ...r, memberCount: r.memberCount ?? 0, isBase: !!r.isBase }));
}

export interface Member {
  id: number;
  name: string;
  displayName: string;
  verified: boolean;
  role?: string;
  headshot?: string;
}

/** Members of the whole community, or of one role when `roleId` is given. */
export async function getMembers(
  groupId: number,
  roleId: number | null,
  cursor?: string | null,
): Promise<Page<Member>> {
  let members: Member[];
  let next: string | null;
  if (roleId) {
    const res = await get<{
      data: { userId: number; username: string; displayName: string; hasVerifiedBadge?: boolean }[];
      nextPageCursor: string | null;
    }>(
      api(
        'groups',
        `/v1/groups/${groupId}/roles/${roleId}/users?limit=50&sortOrder=Desc${cursorParam(cursor)}`,
      ),
    );
    members = res.data.map((u) => ({
      id: u.userId,
      name: u.username,
      displayName: u.displayName,
      verified: !!u.hasVerifiedBadge,
    }));
    next = res.nextPageCursor;
  } else {
    const res = await get<{
      data: {
        user: { userId: number; username: string; displayName: string; hasVerifiedBadge?: boolean };
        role: { name: string };
      }[];
      nextPageCursor: string | null;
    }>(api('groups', `/v1/groups/${groupId}/users?limit=50&sortOrder=Desc${cursorParam(cursor)}`));
    members = res.data.map((d) => ({
      id: d.user.userId,
      name: d.user.username,
      displayName: d.user.displayName,
      verified: !!d.user.hasVerifiedBadge,
      role: d.role.name,
    }));
    next = res.nextPageCursor;
  }
  const heads = await getHeadshots(members.map((m) => m.id)).catch(() => new Map<number, string>());
  return { items: members.map((m) => ({ ...m, headshot: heads.get(m.id) })), next };
}

/* ---------- Affiliates ---------- */

export interface RelatedCommunity {
  id: number;
  name: string;
  memberCount: number;
  verified: boolean;
  icon?: string;
}

export async function getAffiliates(
  groupId: number,
  kind: 'allies' | 'enemies',
  start = 0,
): Promise<{ items: RelatedCommunity[]; total: number; next: number | null }> {
  const res = await get<{
    totalGroupCount: number;
    relatedGroups: { id: number; name: string; memberCount: number; hasVerifiedBadge?: boolean }[];
    nextRowIndex?: number | null;
  }>(
    api(
      'groups',
      `/v1/groups/${groupId}/relationships/${kind}?maxRows=50&sortOrder=Asc&startRowIndex=${start}`,
    ),
  );
  const list = res.relatedGroups ?? [];
  const icons = await getGroupIcons(list.map((g) => g.id)).catch(() => new Map<number, string>());
  const end = start + list.length;
  return {
    items: list.map((g) => ({
      id: g.id,
      name: g.name,
      memberCount: g.memberCount,
      verified: !!g.hasVerifiedBadge,
      icon: icons.get(g.id),
    })),
    total: res.totalGroupCount ?? list.length,
    next: list.length && end < (res.totalGroupCount ?? 0) ? end : null,
  };
}

/* ---------- Store ---------- */

/** Items the community sells, newest first, as full marketplace items. */
export async function getCommunityStore(groupId: number, cursor?: string | null): Promise<Page<CachedItem>> {
  const res = await get<{
    data: { id: number; itemType: 'Asset' | 'Bundle' }[];
    nextPageCursor: string | null;
  }>(
    api(
      'catalog',
      `/v1/search/items?category=All&creatorTargetId=${groupId}&creatorType=Group&limit=30&sortOrder=Desc&sortType=Updated${cursorParam(cursor)}`,
    ),
  );
  const keys = res.data.map((r) => itemKey(r.itemType, r.id));
  const items = await getItems(keys);
  return { items: keys.flatMap((k) => items.get(k) ?? []), next: res.nextPageCursor };
}

/* ---------- Events ---------- */

export interface CommunityEvent {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  start: string;
  end: string;
  status: string;
  placeId: number | null;
  image?: string;
}

export async function getCommunityEvents(groupId: number): Promise<CommunityEvent[]> {
  const res = await get<{
    data: {
      id: string;
      displayTitle?: string;
      title: string;
      displaySubtitle?: string;
      subtitle?: string;
      displayDescription?: string;
      description?: string;
      eventTime: { startUtc: string; endUtc: string };
      eventStatus: string;
      placeId?: number;
      thumbnails?: { mediaId: number; rank: number }[];
    }[];
  }>(`https://apis.roblox.com/virtual-events/v1/virtual-events/groups/${groupId}?limit=25`);
  const media = res.data.map((e) => [...(e.thumbnails ?? [])].sort((a, b) => a.rank - b.rank)[0]?.mediaId);
  const thumbs = await getAssetThumbnails(
    media.filter((m): m is number => !!m),
    '768x432',
  ).catch(() => new Map<number, string>());
  const now = Date.now();
  return res.data
    .map((e, i) => ({
      id: e.id,
      title: e.displayTitle || e.title,
      subtitle: e.displaySubtitle ?? e.subtitle ?? '',
      description: e.displayDescription ?? e.description ?? '',
      start: e.eventTime.startUtc,
      end: e.eventTime.endUtc,
      status: e.eventStatus,
      placeId: e.placeId ?? null,
      image: media[i] ? thumbs.get(media[i]!) : undefined,
    }))
    .filter((e) => Date.parse(e.end) > now)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/* ---------- Forums ---------- */

/*
 * Roblox's forum API isn't documented, and it only answers signed-in people
 * who've passed its age check. Field names are read loosely so a renamed
 * field shows up blank rather than breaking the page.
 */

type Loose = Record<string, unknown>;
const str = (o: Loose, ...keys: string[]) => {
  for (const k of keys) if (typeof o[k] === 'string' && o[k]) return o[k] as string;
  return '';
};
const num = (o: Loose, ...keys: string[]) => {
  for (const k of keys) if (typeof o[k] === 'number') return o[k] as number;
  return 0;
};
const rows = (res: unknown): Loose[] => {
  if (Array.isArray(res)) return res as Loose[];
  const r = res as Loose;
  for (const k of ['data', 'categories', 'posts', 'comments', 'items'])
    if (Array.isArray(r?.[k])) return r[k] as Loose[];
  return [];
};
const nextOf = (res: unknown) => ((res as Loose)?.nextPageCursor as string | null | undefined) ?? null;

/** Text out of whatever a post or comment body is: plain, markdown, or Slate JSON. */
function bodyText(o: Loose): string {
  const content = (o.content ?? (o.message as Loose)?.content ?? o.body ?? o.text) as unknown;
  if (typeof content === 'string') {
    try {
      return slateText(JSON.parse(content));
    } catch {
      return content;
    }
  }
  if (content && typeof content === 'object') {
    const c = content as Loose;
    if (typeof c.plainText === 'string') return c.plainText;
    if (typeof c.markdown === 'string') return c.markdown;
    if (typeof c.slate === 'string') {
      try {
        return slateText(JSON.parse(c.slate));
      } catch {
        return '';
      }
    }
  }
  return '';
}

function slateText(node: unknown): string {
  if (Array.isArray(node)) return node.map(slateText).join('\n');
  if (node && typeof node === 'object') {
    const n = node as Loose;
    if (typeof n.text === 'string') return n.text;
    if (Array.isArray(n.children)) return (n.children as unknown[]).map(slateText).join('');
  }
  return '';
}

function author(o: Loose) {
  const c = ((o.createdBy as Loose) ?? (o.creatorInfo as Loose) ?? (o.author as Loose) ?? {}) as Loose;
  return {
    id: num(c, 'userId', 'id') || num(o, 'createdBy', 'creatorId'),
    name: str(c, 'displayName', 'username', 'name'),
  };
}

export interface ForumCategory {
  id: string;
  name: string;
  description: string;
  postCount: number;
}

export interface ForumPost {
  id: string;
  title: string;
  preview: string;
  author: { id: number; name: string };
  createdAt: string;
  comments: number;
  pinned: boolean;
  locked: boolean;
}

export interface ForumComment {
  id: string;
  text: string;
  author: { id: number; name: string };
  createdAt: string;
  replies: number;
}

/** Thrown when Roblox won't show forums yet: not signed in, or not age-checked. */
export class ForumsLocked extends Error {}

async function forums<T>(groupId: number, path: string): Promise<T> {
  try {
    return await get<T>(api('groups', `/v1/groups/${groupId}/forums${path}`));
  } catch (e) {
    if (e instanceof RobloxError && (e.status === 401 || e.status === 403)) throw new ForumsLocked(e.detail);
    throw e;
  }
}

const idOf = (o: Loose) => String(o.id ?? o.categoryId ?? o.postId ?? o.commentId ?? '');

export async function getForumCategories(groupId: number): Promise<ForumCategory[]> {
  return rows(await forums(groupId, '')).map((c) => ({
    id: idOf(c),
    name: str(c, 'name', 'title'),
    description: str(c, 'description'),
    postCount: num(c, 'postCount', 'postsCount', 'numberOfPosts'),
  }));
}

const toPost = (p: Loose, pinned = false): ForumPost => ({
  id: idOf(p),
  title: str(p, 'name', 'title', 'subject'),
  preview: bodyText((p.firstComment as Loose) ?? p).slice(0, 200),
  author: author(p),
  createdAt: str(p, 'createdAt', 'created', 'createdDate'),
  comments: num(p, 'commentCount', 'commentsCount', 'replyCount'),
  pinned: pinned || !!p.isPinned || !!p.pinned,
  locked: !!p.isLocked || !!p.locked,
});

export async function getForumPosts(
  groupId: number,
  categoryId: string,
  cursor?: string | null,
): Promise<Page<ForumPost>> {
  const [res, pinned] = await Promise.all([
    forums(groupId, `/${categoryId}/posts?includeCommentCount=true&limit=25${cursorParam(cursor)}`),
    cursor ? Promise.resolve([]) : forums(groupId, `/${categoryId}/posts/pinned`).catch(() => []),
  ]);
  const top = rows(pinned).map((p) => toPost(p, true));
  const seen = new Set(top.map((p) => p.id));
  return {
    items: [
      ...top,
      ...rows(res)
        .map((p) => toPost(p))
        .filter((p) => !seen.has(p.id)),
    ],
    next: nextOf(res),
  };
}

export async function getForumPost(
  groupId: number,
  categoryId: string,
  postId: string,
): Promise<ForumPost | null> {
  const res = await forums(groupId, `/${categoryId}/posts?includeCommentCount=true&postIds=${postId}`);
  const row = rows(res)[0];
  return row ? toPost(row) : null;
}

export async function getForumComments(
  groupId: number,
  categoryId: string,
  postId: string,
  cursor?: string | null,
): Promise<Page<ForumComment>> {
  const res = await forums(groupId, `/${categoryId}/posts/${postId}/comments?limit=25${cursorParam(cursor)}`);
  return {
    items: rows(res).map((c) => ({
      id: idOf(c),
      text: bodyText(c),
      author: author(c),
      createdAt: str(c, 'createdAt', 'created'),
      replies: num(c, 'replyCount', 'repliesCount', 'threadCount'),
    })),
    next: nextOf(res),
  };
}

/* ---------- Writing in forums ---------- */

/** Starts a post. Roblox filters the text; it may come back with ### in it. */
export async function createForumPost(groupId: number, categoryId: string, title: string, content: string) {
  const res = await post<Loose>(api('groups', `/v1/groups/${groupId}/forums/${categoryId}/posts`), {
    title,
    content,
  });
  return idOf(res);
}

/** Replies to a post (or, with `replyTo`, to a comment on it). */
export const createForumComment = (
  groupId: number,
  categoryId: string,
  postId: string,
  content: string,
  replyTo?: string,
) =>
  post(api('groups', `/v1/groups/${groupId}/forums/${categoryId}/posts/${postId}/comments`), {
    content,
    ...(replyTo ? { repliesToPostCommentId: replyTo } : {}),
  });
