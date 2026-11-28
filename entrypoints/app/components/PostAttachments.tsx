/**
 * Roblox things on Social posts: pictures (decal or image IDs), games,
 * badges, catalog items, bundles, communities and outfits. Nothing is
 * uploaded: posts store only the Roblox ID, and everything is shown from
 * Roblox, which has already moderated it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { backgroundUrl, type SectionType } from '@/utils/flora';
import { getItems, itemKey } from '@/utils/itemCache';
import {
  getBadge,
  getGameIcons,
  getGames,
  getGroup,
  getGroupIcons,
  getOutfitThumbnails,
  getUniverseId,
} from '@/utils/roblox';
import { MAX_ATTACHMENTS, type Attachment, type AttachmentKind } from '@/utils/social';
import { formatCompact } from '../format';
import { useAsync } from '../hooks';
import { communityPath, to } from '../router';
import { Picker } from '../pages/ProfileLayout';
import { parseAssetId } from './ProfileEdit';
import { Icon } from './Icon';

export const KIND_LABEL: Record<AttachmentKind, string> = {
  image: 'Picture',
  game: 'Game',
  badge: 'Badge',
  item: 'Item',
  bundle: 'Bundle',
  community: 'Community',
  outfit: 'Outfit',
};

/* ---------- Showing them ---------- */

interface Shown {
  title: string;
  sub?: string;
  image?: string | null;
  href?: string;
}

/** What one attachment looks like, fetched from Roblox. */
async function describe(a: Attachment): Promise<Shown | null> {
  switch (a.kind) {
    case 'image': {
      const url = await backgroundUrl(a.id);
      return url
        ? { title: 'Picture', image: url, href: `https://create.roblox.com/store/asset/${a.id}` }
        : null;
    }
    case 'game': {
      const [games, icons] = await Promise.all([getGames([a.id]), getGameIcons([a.id], '256x256')]);
      const g = games.get(a.id);
      if (!g) return null;
      return {
        title: g.name,
        sub: `${g.creator.name} · ${formatCompact(g.playing)} playing`,
        image: icons.get(a.id),
        href: to(`/games/${g.rootPlaceId}`),
      };
    }
    case 'badge': {
      const b = await getBadge(a.id);
      return { title: b.name, sub: b.game?.name ?? 'Badge', image: b.icon, href: to(`/badges/${a.id}`) };
    }
    case 'item':
    case 'bundle': {
      const key = itemKey(a.kind === 'item' ? 'Asset' : 'Bundle', a.id);
      const it = (await getItems([key])).get(key);
      if (!it) return null;
      return {
        title: it.name,
        sub: [it.type, it.creatorName && `by ${it.creatorName}`].filter(Boolean).join(' · '),
        image: it.thumb,
        href: to(a.kind === 'item' ? `/catalog/${a.id}` : `/bundles/${a.id}`),
      };
    }
    case 'community': {
      const [g, icons] = await Promise.all([getGroup(a.id), getGroupIcons([a.id])]);
      return {
        title: g.name,
        sub: `${formatCompact(g.memberCount)} members`,
        image: icons.get(a.id),
        href: to(communityPath(a.id, undefined, g.name)),
      };
    }
    case 'outfit': {
      const thumbs = await getOutfitThumbnails([a.id], '420x420');
      return { title: 'Outfit', image: thumbs.get(a.id) };
    }
  }
}

function AttachmentCard({ a, onRemove }: { a: Attachment; onRemove?: () => void }) {
  const info = useAsync(() => describe(a).catch(() => null), [a.kind, a.id]);
  const d = info.data;
  const picture = a.kind === 'image' || a.kind === 'outfit';
  const body: ReactNode = info.loading ? (
    <span className="attach-card-text">
      <span className="muted small">Loading {KIND_LABEL[a.kind].toLowerCase()}…</span>
    </span>
  ) : !d ? (
    <span className="attach-card-text">
      <span className="attach-card-title">{KIND_LABEL[a.kind]} unavailable</span>
      <span className="muted small">Roblox didn't send it. It may have been deleted.</span>
    </span>
  ) : (
    <>
      <span className={`attach-card-image${picture ? ' is-picture' : ''}`}>
        {d.image && <img src={d.image} alt={picture ? `${KIND_LABEL[a.kind]} ${a.id}` : ''} loading="lazy" />}
      </span>
      {!picture && (
        <span className="attach-card-text">
          <span className="attach-card-kind">{KIND_LABEL[a.kind]}</span>
          <span className="attach-card-title">{d.title}</span>
          {d.sub && <span className="muted small">{d.sub}</span>}
        </span>
      )}
    </>
  );
  const cls = `attach-card attach-card-${a.kind}${picture ? ' is-picture' : ''}`;
  return (
    <div className="attach-card-wrap">
      {d?.href ? (
        <a
          className={cls}
          href={d.href}
          {...(d.href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})}
        >
          {body}
        </a>
      ) : (
        <div className={cls}>{body}</div>
      )}
      {onRemove && (
        <button
          type="button"
          className="attach-remove"
          onClick={onRemove}
          aria-label={`Remove ${KIND_LABEL[a.kind].toLowerCase()}`}
          title="Remove"
        >
          <Icon name="close" size={14} />
        </button>
      )}
    </div>
  );
}

/** A post's attachments, or the ones you're about to post (with remove buttons). */
export function Attachments({
  items,
  onRemove,
}: {
  items: Attachment[];
  onRemove?: (a: Attachment) => void;
}) {
  if (!items.length) return null;
  return (
    <div className={`attachments attachments-${Math.min(items.length, 4)}`}>
      {items.map((a) => (
        <AttachmentCard key={`${a.kind}:${a.id}`} a={a} onRemove={onRemove && (() => onRemove(a))} />
      ))}
    </div>
  );
}

/* ---------- Picking them ---------- */

/** Pick from your own things, like on your profile. */
const FROM_YOURS: Partial<Record<AttachmentKind, { type: SectionType; label: string }>> = {
  game: { type: 'favoriteGames', label: 'Your favorite and own games' },
  badge: { type: 'badges', label: 'Your badges' },
  item: { type: 'limiteds', label: 'Your limiteds' },
  community: { type: 'communities', label: 'Your communities' },
  outfit: { type: 'outfits', label: 'Your outfits' },
};

const LINK_HINT: Record<AttachmentKind, string> = {
  image: 'A decal or image ID, or its Creator Store or Library link',
  game: 'A game link or place ID',
  badge: 'A badge link or ID',
  item: 'A Marketplace link or item ID',
  bundle: 'A bundle link or ID',
  community: 'A community link or ID',
  outfit: '',
};

const LINK_PART: Record<AttachmentKind, RegExp> = {
  image: /$^/,
  game: /\/games\/(\d+)/i,
  badge: /\/badges\/(\d+)/i,
  item: /\/catalog\/(\d+)/i,
  bundle: /\/bundles\/(\d+)/i,
  community: /\/(?:groups|communities)\/(\d+)/i,
  outfit: /$^/,
};

/** The Roblox ID in what you pasted, for that kind. Games turn place IDs into universe IDs. */
async function idFrom(kind: AttachmentKind, input: string): Promise<number | null> {
  const t = input.trim();
  let id: number | null;
  if (kind === 'image') {
    const n = parseAssetId(t);
    id = n && Number.isSafeInteger(n) ? n : null;
  } else {
    const m = /^\d+$/.test(t) ? t : t.match(LINK_PART[kind])?.[1];
    id = m ? Number(m) : null;
  }
  if (!id || !Number.isSafeInteger(id)) return null;
  if (kind === 'game') return getUniverseId(id).catch(() => null);
  return id;
}

const PICK_KINDS: AttachmentKind[] = ['image', 'game', 'badge', 'item', 'bundle', 'community', 'outfit'];

function LinkField({
  kind,
  onAdd,
  full,
}: {
  kind: AttachmentKind;
  onAdd: (id: number) => void;
  full: boolean;
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    if (!value.trim() || busy || full) return;
    setBusy(true);
    setError(null);
    const id = await idFrom(kind, value);
    setBusy(false);
    if (!id) {
      setError(kind === 'game' ? "Couldn't find that game." : "That isn't a Roblox ID or link.");
      return;
    }
    if (kind === 'image' && !(await backgroundUrl(id))) {
      setError('Roblox has no picture with that ID. Use a decal or image, not a model or audio.');
      return;
    }
    setValue('');
    onAdd(id);
  };
  return (
    <div className="attach-link">
      <label className="attach-link-label" htmlFor={`attach-${kind}`}>
        {LINK_HINT[kind]}
      </label>
      <div className="attach-link-row">
        <input
          id={`attach-${kind}`}
          className="field"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void add())}
          placeholder={kind === 'image' ? 'e.g. 1818 or a create.roblox.com link' : 'Paste a link or ID'}
          disabled={full}
        />
        <button
          type="button"
          className="button button-small"
          onClick={add}
          disabled={!value.trim() || busy || full}
        >
          {busy ? 'Checking…' : 'Add'}
        </button>
      </div>
      {error && (
        <p className="setting-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The "attach" dialog: a tab per kind, each with your own things and a link field. */
export function AttachDialog({
  userId,
  value,
  onChange,
  onClose,
}: {
  userId: number;
  value: Attachment[];
  onChange: (next: Attachment[]) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<AttachmentKind>('image');
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const full = value.length >= MAX_ATTACHMENTS;
  const mine = value.filter((a) => a.kind === kind).map((a) => a.id);
  const others = value.filter((a) => a.kind !== kind);
  const yours = FROM_YOURS[kind];
  const add = (id: number) =>
    !value.some((a) => a.kind === kind && a.id === id) && !full && onChange([...value, { kind, id }]);

  return (
    <div className="dialog-scrim" onMouseDown={onClose}>
      <div
        className="dialog dialog-wide attach-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="attach-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="staff-head">
          <h2 id="attach-title">Attach from Roblox</h2>
          <button ref={closeRef} className="signin-banner-close" onClick={onClose} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="tabs attach-tabs" role="tablist" aria-label="What to attach">
          {PICK_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              className="tab"
              aria-selected={kind === k}
              onClick={() => setKind(k)}
            >
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <div className="attach-panel">
          {kind !== 'outfit' && <LinkField key={kind} kind={kind} onAdd={add} full={full} />}
          {yours && (
            <section className="attach-yours" aria-label={yours.label}>
              <h3>{yours.label}</h3>
              <Picker
                type={yours.type}
                userId={userId}
                picked={mine}
                limit={MAX_ATTACHMENTS - others.length}
                onChange={(ids) => onChange([...others, ...ids.map((id) => ({ kind, id }))])}
              />
            </section>
          )}
          {kind === 'image' && (
            <p className="muted small">
              Pictures come from Roblox, so they've passed Roblox's moderation. Upload a decal on Roblox
              first, then paste its ID here.
            </p>
          )}
        </div>
        <div className="dialog-actions">
          <span className="muted small">
            {value.length} of {MAX_ATTACHMENTS} attached
          </span>
          <button type="button" className="button button-accent" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
