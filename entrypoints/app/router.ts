import { useEffect, useState } from 'react';
import type { FriendsTab } from './pages/Friends';

/**
 * Flora's routes mirror roblox.com paths. The redirect puts the original
 * roblox.com path in the hash, e.g. app.html#/games/920587237/Adopt-Me.
 */
export type Route =
  | { name: 'home' }
  | { name: 'game'; placeId: number }
  | { name: 'profile'; userId: number; tab: ProfileTab }
  | { name: 'settings' }
  | { name: 'discover' }
  | { name: 'friends'; tab: FriendsTab }
  | { name: 'messages'; tab: 'Inbox' | 'Sent' | 'Archive' }
  | { name: 'chat'; userId: number | null; conversationId: string | null }
  | { name: 'marketplace' }
  | { name: 'item'; itemType: 'Asset' | 'Bundle'; id: number }
  | { name: 'avatar' }
  | { name: 'communities'; groupId: number | null; view: CommunityView }
  | { name: 'search'; query: string; tab: SearchTab }
  | { name: 'trades' }
  | { name: 'robux' }
  | { name: 'badge'; id: number }
  | { name: 'pass'; id: number }
  | { name: 'event'; id: string }
  | { name: 'myInventory' }
  | { name: 'social'; view: SocialView }
  | { name: 'soon'; title: string };

/**
 * Where you are on a community page. Roblox keeps this after a second
 * "#!", e.g. /communities/7/Roblox#!/forums/123/post/456, and so does Flora.
 */
export type CommunityView =
  | { tab: 'about' | 'events' | 'store' | 'affiliates' | 'manage' }
  | { tab: 'forums'; categoryId?: string; postId?: string };

export function communityPath(
  groupId: number,
  view: CommunityView = { tab: 'about' },
  name?: string,
): string {
  const slug = name ? '/' + (name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'community') : '';
  let tail: string = view.tab;
  if (view.tab === 'forums' && view.categoryId) {
    tail += `/${view.categoryId}`;
    if (view.postId) tail += `/post/${view.postId}`;
  }
  return `/communities/${groupId}${slug}#!/${tail}`;
}

function communityView(fullPath: string): CommunityView {
  const bang = fullPath.split('#!/')[1] ?? '';
  const [tab, categoryId, post, postId] = bang.split(/[/?]/);
  if (tab === 'forums') {
    return {
      tab,
      categoryId: categoryId || undefined,
      postId: post === 'post' && postId && postId !== 'create' ? postId : undefined,
    };
  }
  if (tab === 'events' || tab === 'store' || tab === 'affiliates' || tab === 'manage') return { tab };
  return { tab: 'about' };
}

/** Flora's own pages live under /flora so they never clash with roblox.com paths. */
export const SETTINGS_PATH = '/flora/settings';
export const SOCIAL_PATH = '/flora/social';
export const postPath = (id: number) => `${SOCIAL_PATH}/post/${id}`;
export const socialUserPath = (userId: number) => `${SOCIAL_PATH}/user/${userId}`;
export const tagPath = (tag: string) => `${SOCIAL_PATH}/tag/${encodeURIComponent(tag.toLowerCase())}`;
export const NOTIFICATIONS_PATH = `${SOCIAL_PATH}/notifications`;
export const RULES_PATH = `${SOCIAL_PATH}/rules`;
export const STAFF_PATH = `${SOCIAL_PATH}/staff`;
export const MUTED_PATH = `${SOCIAL_PATH}/muted`;
export const socialSearchPath = (q = '') => `${SOCIAL_PATH}/search${q ? `/${encodeURIComponent(q)}` : ''}`;
export const quotesPath = (id: number) => `${SOCIAL_PATH}/post/${id}/quotes`;

/** The pages inside Social. */
export type SocialView =
  | { page: 'feed' }
  | { page: 'post'; id: number }
  | { page: 'quotes'; id: number }
  | { page: 'search'; q: string }
  | { page: 'muted' }
  | { page: 'user'; id: number }
  | { page: 'tag'; tag: string }
  | { page: 'notifications' }
  | { page: 'rules' }
  | { page: 'staff' };

function socialView(parts: string[], lower: string[]): SocialView {
  const id = /^\d+$/.test(parts[3] ?? '') ? Number(parts[3]) : null;
  if (lower[2] === 'post' && id) return lower[4] === 'quotes' ? { page: 'quotes', id } : { page: 'post', id };
  if (lower[2] === 'search') {
    try {
      return { page: 'search', q: parts[3] ? decodeURIComponent(parts.slice(3).join('/')) : '' };
    } catch {
      return { page: 'search', q: '' };
    }
  }
  if (lower[2] === 'muted') return { page: 'muted' };
  if (lower[2] === 'user' && id) return { page: 'user', id };
  if (lower[2] === 'tag' && parts[3]) {
    try {
      return { page: 'tag', tag: decodeURIComponent(parts[3]).replace(/^#/, '').toLowerCase() };
    } catch {
      return { page: 'feed' };
    }
  }
  if (lower[2] === 'notifications') return { page: 'notifications' };
  if (lower[2] === 'rules') return { page: 'rules' };
  if (lower[2] === 'staff') return { page: 'staff' };
  return { page: 'feed' };
}

export const PROFILE_TABS = [
  'about',
  'social',
  'creations',
  'badges',
  'groups',
  'favorites',
  'inventory',
  'friends',
] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];

export const SEARCH_TABS = ['all', 'games', 'people', 'groups'] as const;
export type SearchTab = (typeof SEARCH_TABS)[number];

/**
 * Search results use Roblox's own URLs: /discover/?Keyword= for games,
 * /search/users?keyword= for people, /search/communities?keyword= for groups.
 * Flora adds tab=all for its combined view.
 */
export function searchPath(query: string, tab: SearchTab = 'all'): string {
  const q = encodeURIComponent(query);
  if (tab === 'people') return `/search/users?keyword=${q}`;
  if (tab === 'groups') return `/search/communities?keyword=${q}`;
  return `/discover/?Keyword=${q}${tab === 'all' ? '&tab=all' : ''}`;
}

/** Path for a profile tab; About uses Roblox's own /profile URL. */
export const profilePath = (userId: number, tab: ProfileTab = 'about') =>
  `/users/${userId}/${tab === 'about' ? 'profile' : tab}`;

function profileTab(segment: string | undefined): ProfileTab | null {
  if (!segment || segment === 'profile') return 'about';
  return (PROFILE_TABS as readonly string[]).includes(segment) ? (segment as ProfileTab) : null;
}

/** Roblox sections Flora doesn't have pages for yet. */
const SECTIONS: [prefix: string, title: string][] = [
  ['catalog', 'Marketplace'],
  ['bundles', 'Marketplace'],
  ['my/avatar', 'Avatar'],
  ['communities', 'Communities'],
  ['groups', 'Communities'],
  ['inventory', 'Inventory'],
  ['trades', 'Trades'],
  ['badges', 'Badges'],
];

/** The current roblox.com-style path, e.g. "/games/123?foo=1". */
export function currentPath(): string {
  const raw = location.hash.slice(1);
  return raw.startsWith('/') ? raw : '/home';
}

export function parseRoute(fullPath: string): Route {
  const path = fullPath.split(/[?#]/)[0];
  const parts = path.split('/').filter(Boolean);
  const lower = parts.map((p) => p.toLowerCase());
  const isId = (s?: string) => !!s && /^\d+$/.test(s);

  if (lower.length === 0 || lower[0] === 'home') return { name: 'home' };
  if (lower[0] === 'flora' && lower[1] === 'settings') return { name: 'settings' };
  if (lower[0] === 'flora' && lower[1] === 'social')
    return { name: 'social', view: socialView(parts, lower) };
  if (lower[0] === 'games' && isId(parts[1])) return { name: 'game', placeId: Number(parts[1]) };
  if (lower[0] === 'users' && isId(parts[1])) {
    const tab = profileTab(lower[2]);
    if (tab) return { name: 'profile', userId: Number(parts[1]), tab };
  }

  const params = new URLSearchParams(fullPath.split('?')[1]?.split('#')[0] ?? '');
  const keyword = (params.get('Keyword') ?? params.get('keyword') ?? '').trim();
  if (lower[0] === 'charts' && !keyword) return { name: 'discover' };
  if (lower[0] === 'discover') {
    if (!keyword) return { name: 'discover' };
    return { name: 'search', query: keyword, tab: params.get('tab') === 'all' ? 'all' : 'games' };
  }
  if (lower[0] === 'search' && keyword) {
    const tab =
      lower[1] === 'users'
        ? 'people'
        : lower[1] === 'communities' || lower[1] === 'groups'
          ? 'groups'
          : 'all';
    return { name: 'search', query: keyword, tab };
  }

  if ((lower[0] === 'users' && lower[1] === 'friends') || lower[0] === 'friends') {
    const t = params.get('tab');
    const tab: FriendsTab =
      t === 'requests' || t === 'followers' || t === 'following'
        ? t
        : /friend-requests/.test(fullPath)
          ? 'requests'
          : 'friends';
    return { name: 'friends', tab };
  }
  if ((lower[0] === 'my' && lower[1] === 'messages') || lower[0] === 'messages') {
    const t = params.get('tab');
    return { name: 'messages', tab: t === 'Sent' || t === 'Archive' ? t : 'Inbox' };
  }
  if (lower[0] === 'chat' || lower[0] === 'chats' || (lower[0] === 'my' && lower[1] === 'chat'))
    return {
      name: 'chat',
      userId: isId(parts[1]) ? Number(parts[1]) : null,
      conversationId: params.get('c'),
    };
  if (lower[0] === 'catalog' && lower.length === 1) return { name: 'marketplace' };
  if (lower[0] === 'catalog' && isId(parts[1]))
    return { name: 'item', itemType: 'Asset', id: Number(parts[1]) };
  if (lower[0] === 'bundles' && isId(parts[1]))
    return { name: 'item', itemType: 'Bundle', id: Number(parts[1]) };
  if ((lower[0] === 'my' && lower[1] === 'avatar') || lower[0] === 'avatar') return { name: 'avatar' };
  if (lower[0] === 'communities' || lower[0] === 'groups') {
    if (lower.length === 1) return { name: 'communities', groupId: null, view: { tab: 'about' } };
    // Old /groups/{id}/name#!/about links and new /communities/{id}/name ones.
    if (isId(parts[1]))
      return { name: 'communities', groupId: Number(parts[1]), view: communityView(fullPath) };
  }
  if (lower[0] === 'my' && (lower[1] === 'groups' || lower[1] === 'communities'))
    return { name: 'communities', groupId: null, view: { tab: 'about' } };

  if (lower[0] === 'trades' || lower[0] === 'trade' || (lower[0] === 'my' && lower[1] === 'trades'))
    return { name: 'trades' };
  if (lower[0] === 'transactions' || (lower[0] === 'my' && lower[1] === 'robux')) return { name: 'robux' };
  if (lower[0] === 'badges' && isId(parts[1])) return { name: 'badge', id: Number(parts[1]) };
  if ((lower[0] === 'game-pass' || lower[0] === 'game-passes') && isId(parts[1]))
    return { name: 'pass', id: Number(parts[1]) };
  if (lower[0] === 'events' && isId(parts[1])) return { name: 'event', id: parts[1] };
  if (lower[0] === 'inventory' || (lower[0] === 'my' && lower[1] === 'inventory'))
    return { name: 'myInventory' };

  const joined = lower.join('/');
  const section = SECTIONS.find(([prefix]) => joined === prefix || joined.startsWith(prefix + '/'));
  return { name: 'soon', title: section?.[1] ?? 'This page' };
}

export function useRoute() {
  const [path, setPath] = useState(currentPath);
  useEffect(() => {
    const onChange = () => setPath(currentPath());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return { path, route: parseRoute(path) };
}

/** An in-Flora link to a roblox.com-style path. */
export const to = (path: string) => `#${path}`;

/** The section a path belongs to, for highlighting the sidebar. */
export function sectionOf(path: string): string {
  const lower = path.split(/[?#]/)[0].toLowerCase();
  if (lower === '/' || lower.startsWith('/home')) return 'home';
  if (
    lower.startsWith('/games') ||
    lower.startsWith('/discover') ||
    lower.startsWith('/charts') ||
    lower.startsWith('/search')
  )
    return 'discover';
  if (lower.startsWith('/catalog') || lower.startsWith('/bundles')) return 'catalog';
  if (lower.startsWith('/my/avatar')) return 'avatar';
  if (lower.startsWith('/users/friends') || lower.startsWith('/friends')) return 'friends';
  if (lower.startsWith('/communities') || lower.startsWith('/groups')) return 'communities';
  if (lower.startsWith('/my/messages') || lower.startsWith('/messages') || lower.startsWith('/chat'))
    return 'messages';
  if (lower.startsWith(SETTINGS_PATH)) return 'settings';
  if (lower.startsWith(SOCIAL_PATH)) return 'social';
  return '';
}
