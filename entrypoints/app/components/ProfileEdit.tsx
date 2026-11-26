/**
 * Editing your profile where it is, like Discord: one "Edit profile" switch
 * turns the banner, your status bubble, your bio and every Overview section
 * into their own editors. Nothing saves until you press Save in the bar at
 * the bottom, which saves the lot: the bio to Roblox, the rest to Flora.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  backgroundUrl,
  clearStatus,
  DEFAULT_LAYOUT,
  setBackground,
  setLayout,
  setStatus,
  signIn,
  type FloraProfile,
  type ProfileSection,
} from '@/utils/flora';
import { setDescription } from '@/utils/roblox';
import { statusLive, useFlora } from '../flora';

/**
 * Takes a decal or image ID, or a link to one (Creator Store, library or
 * catalog), and returns the number.
 */
export function parseAssetId(input: string): number | null {
  const t = input.trim();
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  const m = t.match(/(?:asset|library|catalog|decal|image)s?\/(\d+)/i) ?? t.match(/[?&]id=(\d+)/i);
  return m ? Number(m[1]) : NaN;
}

const HOUR = 60 * 60 * 1000;
export const CLEAR_AFTER: { label: string; ms: number | null }[] = [
  { label: "Don't clear", ms: null },
  { label: '1 hour', ms: HOUR },
  { label: '4 hours', ms: 4 * HOUR },
  { label: '1 day', ms: 24 * HOUR },
  { label: '1 week', ms: 7 * 24 * HOUR },
];

export interface ProfileDraft {
  bio: string;
  statusText: string;
  emoji: string;
  /** Index into CLEAR_AFTER. */
  clearAfter: number;
  bgInput: string;
  layout: ProfileSection[];
}

const sameLayout = (a: ProfileSection[], b: ProfileSection[]) => JSON.stringify(a) === JSON.stringify(b);

export function useProfileEdit({
  myId,
  profile,
  bio,
  onBioSaved,
}: {
  myId: number;
  profile: FloraProfile | null | undefined;
  bio: string;
  onBioSaved: (bio: string) => void;
}) {
  const { session, patch } = useFlora();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = (): ProfileDraft => {
    const status = statusLive(profile?.status) ? profile!.status : null;
    return {
      bio,
      statusText: status?.text ?? '',
      emoji: status?.emoji ?? '',
      clearAfter: 0,
      bgInput: profile?.backgroundId ? String(profile.backgroundId) : '',
      layout: (profile?.layout?.length ? profile.layout : DEFAULT_LAYOUT).map((s) => ({
        ...s,
        ids: s.ids && [...s.ids],
      })),
    };
  };
  const [base, setBase] = useState<ProfileDraft>(start);
  const [draft, setDraft] = useState<ProfileDraft>(base);

  const begin = () => {
    const fresh = start();
    setBase(fresh);
    setDraft(fresh);
    setError(null);
    setEditing(true);
  };

  const bgId = parseAssetId(draft.bgInput);
  const bgBad = Number.isNaN(bgId);
  const changed = {
    bio: draft.bio.trim() !== base.bio.trim(),
    status:
      !!session &&
      (draft.statusText.trim() !== base.statusText ||
        (draft.emoji.trim() || null) !== (base.emoji || null) ||
        (draft.clearAfter > 0 && !!draft.statusText.trim())),
    background: !!session && !bgBad && draft.bgInput.trim() !== base.bgInput,
    layout: !!session && !sameLayout(draft.layout, base.layout),
  };
  const dirty = changed.bio || changed.status || changed.background || changed.layout;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      // Bio first: Roblox's filter is the likeliest to say no.
      if (changed.bio) {
        try {
          onBioSaved(await setDescription(draft.bio.trim()));
        } catch (e) {
          throw new Error(
            e instanceof Error && e.message
              ? `Roblox didn't save your bio: ${e.message}`
              : "Roblox didn't save your bio. It may have been filtered.",
          );
        }
      }
      const change: Partial<FloraProfile> = {};
      if (changed.status) {
        if (draft.statusText.trim()) {
          change.status = await setStatus(
            draft.statusText.trim(),
            draft.emoji.trim() || null,
            CLEAR_AFTER[draft.clearAfter].ms ?? undefined,
          );
        } else {
          await clearStatus();
          change.status = null;
        }
      }
      if (changed.background) change.backgroundId = await setBackground(bgId ?? null);
      if (changed.layout) {
        // The default layout is stored as "no layout", so it follows future defaults.
        change.layout = await setLayout(sameLayout(draft.layout, DEFAULT_LAYOUT) ? null : draft.layout);
      }
      if (Object.keys(change).length) patch(myId, change);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return {
    editing,
    begin,
    stop: () => setEditing(false),
    reset: () => setDraft(base),
    draft,
    set: (change: Partial<ProfileDraft>) => setDraft((d) => ({ ...d, ...change })),
    dirty,
    bgId,
    bgBad,
    saving,
    error,
    signedIn: !!session,
    save,
  };
}

export type ProfileEdit = ReturnType<typeof useProfileEdit>;

/** Closes a popover on outside click or Escape. */
function usePopover(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', out);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', out);
      document.removeEventListener('keydown', esc);
    };
  }, [open, close]);
  return ref;
}

/** The banner while editing: a live preview and a button to change it. */
export function BannerEdit({ edit, fallback }: { edit: ProfileEdit; fallback: string | null | undefined }) {
  const [open, setOpen] = useState(false);
  const ref = usePopover(open, () => setOpen(false));
  const [preview, setPreview] = useState<{ id: number; url: string | null } | null>(null);
  const { bgId, bgBad } = edit;

  useEffect(() => {
    if (!bgId || bgBad) return setPreview(null);
    let alive = true;
    const t = window.setTimeout(
      () => void backgroundUrl(bgId).then((url) => alive && setPreview({ id: bgId, url })),
      400,
    );
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [bgId, bgBad]);

  const shown = bgId && preview?.id === bgId ? preview.url : bgId ? null : fallback;

  return (
    <div className="profile-banner is-editing">
      {shown && <img src={shown} alt="" />}
      <div className="banner-edit" ref={ref}>
        <button
          className="button button-quiet button-small edit-chip"
          aria-expanded={open}
          disabled={!edit.signedIn}
          title={edit.signedIn ? undefined : 'Sign in to Flora to change your background'}
          onClick={() => setOpen(!open)}
        >
          Change background
        </button>
        {open && (
          <div className="edit-pop" role="dialog" aria-label="Background">
            <input
              className="field"
              autoFocus
              aria-label="Decal or image ID"
              aria-invalid={bgBad}
              placeholder="Decal or image ID, or a link to one"
              value={edit.draft.bgInput}
              onChange={(e) => edit.set({ bgInput: e.target.value })}
            />
            <span className="muted small">
              {bgBad
                ? "That doesn't look like a Roblox ID."
                : !bgId
                  ? 'Empty uses a picture from your games.'
                  : preview?.id === bgId
                    ? preview.url
                      ? 'Preview is behind this box.'
                      : 'Roblox has no picture for that ID yet.'
                    : 'Loading preview…'}
            </span>
            <div className="edit-pop-actions">
              {edit.draft.bgInput && (
                <button className="button button-quiet button-xs" onClick={() => edit.set({ bgInput: '' })}>
                  Remove
                </button>
              )}
              <button className="button button-accent button-xs" onClick={() => setOpen(false)}>
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Your status as a bubble you click to change, off the corner of your photo. */
export function StatusEdit({ edit }: { edit: ProfileEdit }) {
  const [open, setOpen] = useState(false);
  const ref = usePopover(open, () => setOpen(false));
  const { statusText, emoji, clearAfter } = edit.draft;
  if (!edit.signedIn) return null;

  return (
    <div className="status-edit" ref={ref}>
      <button
        className={`thought thought-profile thought-edit${statusText ? '' : ' is-empty'}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {emoji && (
          <span className="thought-emoji" aria-hidden="true">
            {emoji}
          </span>
        )}
        <span className="thought-text">{statusText || 'Set a status'}</span>
      </button>
      {open && (
        <div className="edit-pop edit-pop-status" role="dialog" aria-label="Status">
          <div className="customize-status">
            <input
              className="field customize-emoji"
              aria-label="Emoji"
              placeholder="🙂"
              maxLength={16}
              value={emoji}
              onChange={(e) => edit.set({ emoji: e.target.value })}
            />
            <input
              className="field customize-text"
              autoFocus
              aria-label="Status"
              placeholder="What are you up to?"
              maxLength={80}
              value={statusText}
              onChange={(e) => edit.set({ statusText: e.target.value })}
            />
          </div>
          <label className="customize-label">
            Clear after
            <select
              className="field"
              value={clearAfter}
              onChange={(e) => edit.set({ clearAfter: Number(e.target.value) })}
            >
              {CLEAR_AFTER.map((c, i) => (
                <option key={c.label} value={i}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <div className="edit-pop-actions">
            <span className="muted small">{statusText.length}/80</span>
            {statusText && (
              <button
                className="button button-quiet button-xs"
                onClick={() => edit.set({ statusText: '', emoji: '' })}
              >
                Clear
              </button>
            )}
            <button className="button button-accent button-xs" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Your bio as a text box, right where it shows. */
export function BioEdit({ edit }: { edit: ProfileEdit }) {
  return (
    <div className="bio-edit">
      <textarea
        className="field customize-bio"
        aria-label="Bio"
        placeholder="Tell people about yourself"
        rows={5}
        maxLength={1000}
        value={edit.draft.bio}
        onChange={(e) => edit.set({ bio: e.target.value })}
      />
      <span className="muted small">Saved to Roblox, which filters it · {edit.draft.bio.length}/1000</span>
    </div>
  );
}

/** The bar along the bottom while editing: what's unsaved, Reset and Save. */
export function SaveBar({ edit }: { edit: ProfileEdit }) {
  const [signingIn, setSigningIn] = useState(false);
  const message = useMemo(() => {
    if (edit.error) return edit.error;
    if (edit.dirty) return 'You have unsaved changes.';
    return 'Click anything outlined to change it.';
  }, [edit.error, edit.dirty]);

  return (
    <div className="save-bar" role="region" aria-label="Profile editing">
      <span className={edit.error ? 'setting-error' : 'save-bar-text'} role={edit.error ? 'alert' : 'status'}>
        {message}
      </span>
      {!edit.signedIn && (
        <button
          className="button button-quiet button-small"
          disabled={signingIn}
          title="Your status, background and sections are saved with Flora"
          onClick={async () => {
            setSigningIn(true);
            await signIn().catch(() => {});
            setSigningIn(false);
          }}
        >
          {signingIn ? 'Signing in…' : 'Sign in to Flora for more'}
        </button>
      )}
      <span className="save-bar-actions">
        {edit.dirty ? (
          <>
            <button className="button button-quiet button-small" disabled={edit.saving} onClick={edit.reset}>
              Reset
            </button>
            <button
              className="button button-accent button-small"
              disabled={edit.saving || edit.bgBad}
              onClick={() => void edit.save()}
            >
              {edit.saving ? 'Saving…' : 'Save changes'}
            </button>
          </>
        ) : (
          <button className="button button-accent button-small" onClick={edit.stop}>
            Done
          </button>
        )}
      </span>
    </div>
  );
}
