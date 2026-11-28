/**
 * Flora's Social feed: short posts, replies, reposts and likes, stored on
 * Flora's server. Everyone signed in to Flora can read them.
 */
import { call, type Rank } from './flora';

export const MAX_POST = 280;

export interface PostAuthor {
  id: number;
  username: string;
  displayName: string;
  rank?: Rank;
}

export interface Post {
  id: number;
  author: PostAuthor;
  text: string;
  replyTo: number | null;
  /** Username of the post this replies to (null when that post was deleted). */
  replyingTo?: string | null;
  createdAt: number;
  likes: number;
  replies: number;
  reposts: number;
  liked: boolean;
  reposted: boolean;
  attachments: Attachment[];
  /** Covered after reports while staff look. Others get no text or attachments. */
  hidden?: boolean;
  quotes: number;
  /** The post this quotes; null when it was deleted or you can't see it. */
  quote?: QuotedPost | null;
}

/** A post shown inside a quote. */
export interface QuotedPost {
  id: number;
  author: PostAuthor;
  text: string;
  createdAt: number;
  attachments: Attachment[];
  hidden?: boolean;
}

/** Roblox things on a post. Pictures are decal or image IDs. */
export const ATTACHMENT_KINDS = ['image', 'game', 'badge', 'item', 'bundle', 'community', 'outfit'] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];
export interface Attachment {
  kind: AttachmentKind;
  id: number;
}
export const MAX_ATTACHMENTS = 4;

export interface FeedItem {
  key: number;
  post: Post;
  repostedBy?: PostAuthor;
}

export interface FeedPage {
  items: FeedItem[];
  next: number | null;
}

export interface Thread {
  parents: Post[];
  parentMissing: boolean;
  post: Post;
  replies: Post[];
}

export type FeedKind = 'everyone' | 'friends';

const query = (before?: number | null) => (before ? `before=${before}` : '');

export const getFeed = (feed: FeedKind, before?: number | null) =>
  call<FeedPage>(`/posts?feed=${feed}&${query(before)}`);

export const getUserPosts = (userId: number, before?: number | null) =>
  call<FeedPage>(`/users/${userId}/posts?${query(before)}`);

export const getThread = (id: number) => call<Thread>(`/posts/${id}`);

export const createPost = (
  text: string,
  {
    replyTo,
    quoteOf,
    attachments = [],
  }: { replyTo?: number; quoteOf?: number; attachments?: Attachment[] } = {},
) =>
  call<{ post: Post }>('/posts', { method: 'POST', body: { text, replyTo, quoteOf, attachments } }).then(
    (r) => r.post,
  );

export const deletePost = (id: number) => call(`/posts/${id}`, { method: 'DELETE' });

export const setLike = (id: number, on: boolean) =>
  call<{ liked: boolean; likes: number; reposts: number }>(`/posts/${id}/like`, {
    method: on ? 'PUT' : 'DELETE',
  });

export const setRepost = (id: number, on: boolean) =>
  call<{ reposted: boolean; likes: number; reposts: number }>(`/posts/${id}/repost`, {
    method: on ? 'PUT' : 'DELETE',
  });

/* ---------- Hashtags ---------- */

export const getTagPosts = (tag: string, before?: number | null) =>
  call<FeedPage>(`/tags/${encodeURIComponent(tag)}?${query(before)}`);

export interface Trend {
  tag: string;
  people: number;
  posts: number;
}

export const getTrending = () => call<{ tags: Trend[] }>('/trending').then((r) => r.tags);

/** Staff: take a hashtag out of Trending. */
export const hideTrend = (tag: string) => call(`/trending/${encodeURIComponent(tag)}`, { method: 'DELETE' });

/* ---------- Notifications ---------- */

export interface FloraNotification {
  id: number;
  kind: 'mention' | 'reply' | 'quote';
  postId: number;
  seen: boolean;
  at: number;
  text: string;
  actor: PostAuthor;
}

export const getNotifications = (before?: number | null) =>
  call<{ items: FloraNotification[]; next: number | null }>(`/notifications?${query(before)}`);

export const getUnseenCount = () => call<{ unseen: number }>('/notifications/count').then((r) => r.unseen);

export const markNotificationsSeen = () => call('/notifications/seen', { method: 'POST' });

/* ---------- Rules and reports ---------- */

export const acceptRules = (version: number) => call('/me/rules', { method: 'PUT', body: { version } });

export const REPORT_REASONS = [
  { id: 'sexual', label: 'Sexual or suggestive content' },
  { id: 'violence', label: 'Gore, violence or threats' },
  { id: 'hate', label: 'Hate or discrimination' },
  { id: 'harassment', label: 'Bullying or harassment' },
  { id: 'self_harm', label: 'Self-harm or suicide' },
  { id: 'spam', label: 'Spam or self-promotion' },
  { id: 'scam', label: 'Scam, phishing or account selling' },
  { id: 'personal_info', label: 'Sharing personal information' },
  { id: 'impersonation', label: 'Pretending to be someone' },
  { id: 'other', label: 'Something else' },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]['id'];

export const reportPost = (id: number, reason: ReportReason, note?: string) =>
  call(`/posts/${id}/report`, { method: 'POST', body: { reason, note } });

/* ---------- Staff ---------- */

export interface ReportGroup {
  postId: number;
  text: string;
  reports: number;
  reasons: ReportReason[];
  notes: string[];
  firstAt: number;
  live: boolean;
  hidden: boolean;
  author: PostAuthor;
}

export const getReports = () => call<{ items: ReportGroup[] }>('/staff/reports').then((r) => r.items);

export const resolveReports = (postId: number, action: 'dismiss' | 'remove') =>
  call(`/staff/reports/${postId}`, { method: 'PUT', body: { action } });

export const getBlockedWords = () => call<{ words: string[] }>('/staff/words').then((r) => r.words);

export const editBlockedWords = (add: string[], remove: string[]) =>
  call<{ words: string[] }>('/staff/words', { method: 'PUT', body: { add, remove } }).then((r) => r.words);

/* ---------- Quotes and search ---------- */

export const getQuotes = (id: number, before?: number | null) =>
  call<FeedPage>(`/posts/${id}/quotes?${query(before)}`);

export type SearchPage = FeedPage & { people?: PostAuthor[] };

export const searchPosts = (q: string, before?: number | null) =>
  call<SearchPage>(`/search?q=${encodeURIComponent(q)}&${query(before)}`);

/* ---------- Muting and blocking ---------- */

export type BlockKind = 'mute' | 'block';

export interface BlockEntry {
  user: { id: number; username: string | null; displayName: string | null };
  kind: BlockKind;
  at: number;
}

export const getBlocks = () => call<{ items: BlockEntry[] }>('/me/blocks').then((r) => r.items);

export const setBlock = (userId: number, kind: BlockKind) =>
  call(`/users/${userId}/block`, { method: 'PUT', body: { kind } });

export const removeBlock = (userId: number) => call(`/users/${userId}/block`, { method: 'DELETE' });
