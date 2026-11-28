/**
 * Roblox things attached to posts: pictures (decal or image IDs), games,
 * badges, catalog items and bundles, communities and outfits. Nothing is
 * uploaded to Flora: everything is shown from Roblox, which has already
 * moderated it. Pictures are checked with Roblox to really be pictures.
 */
import { HttpError } from './env';

export const KINDS = ['image', 'game', 'badge', 'item', 'bundle', 'community', 'outfit'] as const;
export type Kind = (typeof KINDS)[number];
export interface Attachment {
  kind: Kind;
  id: number;
}
export const MAX_ATTACHMENTS = 4;

/** Image (1) and Decal (13) asset types. */
const PICTURE_TYPES = new Set([1, 13]);

/** Checks a new post's attachments. Throws a 400 saying what's wrong. */
export async function cleanAttachments(raw: unknown): Promise<Attachment[]> {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new HttpError(400, 'attachments must be a list.');
  if (raw.length > MAX_ATTACHMENTS) throw new HttpError(400, `Up to ${MAX_ATTACHMENTS} attachments.`);
  const out: Attachment[] = [];
  for (const a of raw as { kind?: unknown; id?: unknown }[]) {
    const kind = a?.kind as Kind;
    const id = a?.id;
    if (!KINDS.includes(kind) || typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0)
      throw new HttpError(400, 'Each attachment needs a kind and a Roblox ID.');
    if (!out.some((o) => o.kind === kind && o.id === id)) out.push({ kind, id });
  }
  await Promise.all(out.filter((a) => a.kind === 'image').map((a) => assertPicture(a.id)));
  return out;
}

async function assertPicture(id: number) {
  const res = await fetch(`https://economy.roblox.com/v2/assets/${id}/details`);
  if (res.status === 400 || res.status === 404)
    throw new HttpError(400, `Roblox has nothing with the ID ${id}.`);
  if (!res.ok) throw new HttpError(502, "Couldn't check that picture with Roblox. Try again.");
  const info = (await res.json()) as { AssetTypeId?: number };
  if (!PICTURE_TYPES.has(info.AssetTypeId ?? 0))
    throw new HttpError(400, `${id} isn't a picture. Use a decal or image ID.`);
}

/** A stored list, read back safely. */
export function readAttachments(raw: string | null): Attachment[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as Attachment[];
    return Array.isArray(list)
      ? list.filter((a) => KINDS.includes(a?.kind) && Number.isSafeInteger(a?.id)).slice(0, MAX_ATTACHMENTS)
      : [];
  } catch {
    return [];
  }
}
