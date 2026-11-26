import type { CachedItem } from '@/utils/itemCache';
import { Icon } from './Icon';

/** "Limited", "Limited U" or "Limited · 917 left", for the corner of a thumbnail. */
export function limitedLabel(i: CachedItem): string | null {
  if (i.limited === 'unique') return 'Limited U';
  if (i.limited === 'limited') return 'Limited';
  if (i.limited === 'ugc') {
    if (i.stock === undefined) return 'Limited';
    return i.stock > 0 ? `Limited · ${i.stock.toLocaleString()} left` : 'Limited · Sold out';
  }
  return null;
}

/** True when a limited can only be bought from resellers now. */
const resaleOnly = (i: CachedItem) =>
  i.limited === 'limited' || i.limited === 'unique' || (i.limited === 'ugc' && i.stock === 0);

/** The price as Roblox would charge it: Robux mark and number, Free, Off sale or Owned. */
export function Price({
  item,
  owned,
  small,
}: {
  item: CachedItem | undefined;
  owned?: boolean;
  small?: boolean;
}) {
  const cls = `price${small ? ' price-small' : ''}`;
  if (owned) return <span className={`${cls} is-owned`}>Owned</span>;
  if (!item) return <span className={cls} />;
  if (item.price === null) {
    return <span className={`${cls} is-off`}>{item.limited ? 'No resellers' : 'Off sale'}</span>;
  }
  if (item.price === 0) return <span className={`${cls} is-free`}>Free</span>;
  return (
    <span className={cls}>
      {resaleOnly(item) && <span className="price-note">From</span>}
      <Icon name="robux" size={small ? 13 : 15} />
      {item.price.toLocaleString()}
    </span>
  );
}

/**
 * One marketplace item: thumbnail with a Limited tag, name, creator, price.
 * It's a link when `href` is given, otherwise a toggle button (`pressed`).
 */
export function ItemCard({
  item,
  owned,
  href,
  onClick,
  pressed,
  meta,
  detailsHref,
}: {
  item: CachedItem;
  owned?: boolean;
  href?: string;
  onClick?: () => void;
  pressed?: boolean;
  /** Shown under the name; defaults to the creator. */
  meta?: string;
  /** For toggle cards: a small ⓘ link to the item's page. */
  detailsHref?: string;
}) {
  const tag = limitedLabel(item);
  const stockShare =
    item.limited === 'ugc' && item.stock !== undefined && item.totalStock
      ? Math.max(0, Math.min(1, item.stock / item.totalStock))
      : null;
  const body = (
    <>
      <span className="item-card-thumb">
        {item.thumb && <img src={item.thumb} alt="" loading="lazy" />}
        {tag && (
          <span className={`item-card-tag${item.limited === 'unique' ? ' is-unique' : ''}`}>{tag}</span>
        )}
      </span>
      <span className="item-card-name">{item.name}</span>
      <span className="item-card-meta">
        {meta ?? (
          <>
            {item.creatorName ?? item.type ?? ''}
            {item.verified && (
              <span className="item-card-verified" aria-label="Verified creator">
                <Icon name="verified" size={13} />
              </span>
            )}
          </>
        )}
      </span>
      <span className="item-card-foot">
        <Price item={item} owned={owned} />
        {item.type && meta === undefined && <span className="item-card-type">{item.type}</span>}
      </span>
      {stockShare !== null && (
        <span className="item-card-stock" aria-hidden="true">
          <span style={{ width: `${stockShare * 100}%` }} />
        </span>
      )}
    </>
  );
  const cls = `item-card${pressed ? ' is-worn' : ''}`;
  if (href) {
    return (
      <a
        className={cls}
        href={href}
        target={href.startsWith('#') ? undefined : '_blank'}
        rel="noreferrer"
        title={item.name}
      >
        {body}
      </a>
    );
  }
  const button = (
    <button className={cls} aria-pressed={pressed} onClick={onClick} title={item.name}>
      {body}
    </button>
  );
  if (!detailsHref) return button;
  return (
    <div className="item-card-wrap">
      {button}
      <a
        className="item-card-info"
        href={detailsHref}
        aria-label={`Details for ${item.name}`}
        title="Item details"
      >
        i
      </a>
    </div>
  );
}
