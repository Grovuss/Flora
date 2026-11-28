import { HttpError, type Env, type Status, type User, type Visibility } from './env';
import { readLayout, type Section } from './layout';
import { cleanIds, mutualFriends } from './social';
import { rankOf, type Rank } from './ranks';

const MAX_LOOKUP = 200;
const CHUNK = 90;

/** Roblox asset types a background can be: Image and Decal. */
const BACKGROUND_TYPES = new Set([1, 13]);

export interface FloraProfile {
  status: Status | null;
  /** Roblox Image or Decal asset ID. */
  backgroundId: number | null;
  /** Their Overview sections, or null for Flora's default. */
  layout: Section[] | null;
  rank: Rank;
}

interface Row {
  id: number;
  visibility: Visibility;
  background_id: number | null;
  layout: string | null;
  rank: string | null;
  text: string | null;
  emoji: string | null;
  expires_at: number | null;
  updated_at: number | null;
}

/**
 * Flora profiles for up to 200 users: only people who use Flora appear. Works
 * signed out too, in which case only statuses set to "everyone" show.
 */
export async function getProfiles(env: Env, viewer: User | null, body: unknown) {
  const ids = cleanIds((body as { ids?: unknown })?.ids, MAX_LOOKUP);
  const now = Date.now();
  const rows: Row[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    const marks = part.map((_, j) => `?${j + 2}`).join(',');
    const { results } = await env.DB.prepare(
      `SELECT u.id, u.visibility, u.background_id, u.layout, u.rank, s.text, s.emoji, s.expires_at, s.updated_at
       FROM users u LEFT JOIN statuses s ON s.user_id = u.id AND (s.expires_at IS NULL OR s.expires_at > ?1)
       WHERE u.id IN (${marks})`,
    )
      .bind(now, ...part)
      .all<Row>();
    rows.push(...results);
  }

  const needFriends = viewer
    ? rows.filter((r) => r.text != null && r.visibility === 'friends' && r.id !== viewer.id).map((r) => r.id)
    : [];
  const friends =
    viewer && needFriends.length ? await mutualFriends(env, viewer.id, needFriends) : new Set<number>();

  const profiles: Record<string, FloraProfile> = {};
  for (const r of rows) {
    const canSee =
      r.id === viewer?.id || r.visibility === 'everyone' || (r.visibility === 'friends' && friends.has(r.id));
    profiles[r.id] = {
      backgroundId: r.background_id,
      layout: readLayout(r.layout),
      rank: rankOf(r.id, r.rank),
      status:
        canSee && r.text != null
          ? { text: r.text, emoji: r.emoji, expiresAt: r.expires_at, updatedAt: r.updated_at ?? 0 }
          : null,
    };
  }
  return { profiles };
}

/** Sets or clears your background, after checking with Roblox that the ID is an image or decal. */
export async function setBackground(env: Env, me: User, body: unknown) {
  const raw = (body as { backgroundId?: unknown })?.backgroundId;
  let id: number | null = null;
  if (raw != null && raw !== '') {
    id = Number(raw);
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "That isn't a Roblox ID.");
    const res = await fetch(`https://economy.roblox.com/v2/assets/${id}/details`);
    if (res.status === 400 || res.status === 404)
      throw new HttpError(400, "Roblox doesn't have an item with that ID.");
    if (!res.ok) throw new HttpError(502, "Couldn't check that ID with Roblox. Try again.");
    const info = (await res.json()) as { AssetTypeId?: number };
    if (!BACKGROUND_TYPES.has(info.AssetTypeId ?? 0)) {
      throw new HttpError(400, 'That ID is for something else. Use a decal or image ID.');
    }
  }
  await env.DB.prepare('UPDATE users SET background_id = ?1 WHERE id = ?2').bind(id, me.id).run();
  return { backgroundId: id };
}
