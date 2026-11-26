import { HttpError } from './env';

export const MAX_STATUS = 80;

/**
 * Words statuses can't contain, lowercase. Matched against the text with
 * spaces, dots and common digit swaps removed. Add to this list as needed.
 */
const BLOCKED: string[] = [];

const LINK = /(https?:\/\/|www\.|discord\.gg|\b[a-z0-9-]+\.(com|net|org|gg|io|xyz|ly|me|co|app|link)\b)/i;
// Control characters and invisible formatting marks (zero-width spaces, bidi overrides).
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁯﻿]/g;

const squash = (s: string) =>
  s
    .toLowerCase()
    .replace(/[0]/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[4@]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/[^a-z]/g, '');

/** Cleans status text, or throws a 400 saying what's wrong with it. */
export function cleanStatus(raw: unknown): string {
  if (typeof raw !== 'string') throw new HttpError(400, 'Status text is missing.');
  const text = raw.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  if (!text) throw new HttpError(400, 'Status text is empty.');
  if ([...text].length > MAX_STATUS)
    throw new HttpError(400, `Statuses can be up to ${MAX_STATUS} characters.`);
  if (LINK.test(text)) throw new HttpError(400, "Statuses can't contain links.");
  const flat = squash(text);
  if (BLOCKED.some((w) => flat.includes(w))) throw new HttpError(400, "That status isn't allowed.");
  return text;
}

/** One emoji (any grapheme up to 16 UTF-16 units, to allow skin tones and ZWJ sequences), or null. */
export function cleanEmoji(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  if (typeof raw !== 'string') throw new HttpError(400, 'Emoji must be text.');
  const e = raw.trim();
  const graphemes = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(e)];
  if (graphemes.length !== 1 || e.length > 16 || !/\p{Extended_Pictographic}/u.test(e)) {
    throw new HttpError(400, 'Pick a single emoji.');
  }
  return e;
}

/** Cleans free text shown on a profile (note titles and bodies): no links or blocked words. */
export function cleanNote(raw: unknown, max: number, what: string): string {
  if (typeof raw !== 'string') throw new HttpError(400, `${what} must be text.`);
  // Keep line breaks (notes can have paragraphs); drop every other invisible character.
  const text = raw
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE, (c) => (c === '\n' ? c : ''))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if ([...text].length > max) throw new HttpError(400, `${what} can be up to ${max} characters.`);
  if (LINK.test(text)) throw new HttpError(400, `${what} can't contain links.`);
  if (BLOCKED.some((w) => squash(text).includes(w))) throw new HttpError(400, `That isn't allowed.`);
  return text;
}
