/**
 * Profile layouts: which sections someone's Overview tab shows, in what
 * order, and what's pinned in each. Everyone who uses Flora sees them, like
 * backgrounds, so everything is checked here before it's stored.
 */
import { HttpError, type Env, type User } from './env';
import { cleanNote } from './filter';

/** Section types and how many things each can pin. 0 means it fills itself. */
export const SECTION_LIMITS = {
  showcase: 0,
  wearing: 0,
  favoriteGames: 8,
  rotation: 8,
  badges: 12,
  limiteds: 12,
  forSale: 12,
  communities: 6,
  outfits: 6,
  note: 0,
} as const;
export type SectionType = keyof typeof SECTION_LIMITS;

export interface Section {
  type: SectionType;
  ids?: number[];
  /** Only for notes. */
  title?: string;
  text?: string;
}

export const MAX_SECTIONS = 12;
const MAX_TITLE = 40;

function cleanSection(raw: unknown): Section {
  const r = raw as Partial<Section> | null;
  if (!r || typeof r.type !== 'string' || !(r.type in SECTION_LIMITS)) {
    throw new HttpError(400, "That's not a section Flora knows.");
  }
  const type = r.type as SectionType;
  const limit = SECTION_LIMITS[type];
  const out: Section = { type };
  if (limit > 0) {
    const ids = Array.isArray(r.ids) ? r.ids : [];
    const clean = [...new Set(ids.map(Number))].filter((n) => Number.isSafeInteger(n) && n > 0);
    if (clean.length > limit) throw new HttpError(400, `A ${type} section can pin up to ${limit}.`);
    out.ids = clean;
  }
  if (type === 'note') {
    out.title = r.title ? cleanNote(r.title, MAX_TITLE, 'Titles') : '';
    out.text = cleanNote(r.text ?? '', 500, 'Notes');
  }
  return out;
}

/** Saves a layout. `null` (or an empty list) goes back to Flora's default. */
export async function setLayout(env: Env, me: User, body: unknown) {
  const raw = (body as { layout?: unknown })?.layout;
  let layout: Section[] | null = null;
  if (raw != null) {
    if (!Array.isArray(raw)) throw new HttpError(400, 'A layout is a list of sections.');
    if (raw.length > MAX_SECTIONS)
      throw new HttpError(400, `Profiles can have up to ${MAX_SECTIONS} sections.`);
    layout = raw.map(cleanSection);
    if (!layout.length) layout = null;
  }
  await env.DB.prepare('UPDATE users SET layout = ?1 WHERE id = ?2')
    .bind(layout ? JSON.stringify(layout) : null, me.id)
    .run();
  return { layout };
}

/** Reads a stored layout, dropping anything that no longer checks out. */
export function readLayout(stored: string | null): Section[] | null {
  if (!stored) return null;
  try {
    const list = JSON.parse(stored) as unknown[];
    return list.flatMap((s) => {
      try {
        return [cleanSection(s)];
      } catch {
        return [];
      }
    });
  } catch {
    return null;
  }
}
