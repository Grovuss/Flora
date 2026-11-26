import { useEffect, useState } from 'react';
import { addOwned, getItems, getOwnedItems, itemKey, type CachedItem } from '@/utils/itemCache';
import {
  buyResale,
  getBundlesWith,
  getItemPage,
  getResaleData,
  getResellers,
  getSimilarItems,
  type Reseller,
} from '@/utils/itemPage';
import { buyItem, getAvatarRules, getMyAvatar, renderLook, sellsOriginals } from '@/utils/avatar';
import { getRobux, type UserSummary } from '@/utils/roblox';
import { communityPath, profilePath, to } from '../router';
import { useAsync, useTitle } from '../hooks';
import { ConfirmDialog } from '../components/Bulk';
import { AddToCartButton } from '../cart';
import { Icon } from '../components/Icon';
import { ItemCard, limitedLabel, Price } from '../components/ItemCard';
import { PriceChart } from '../components/PriceChart';
import { ErrorState, Skeleton } from '../components/States';
import { canWear, partsToWear, wearAssets } from './Avatar';

const date = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
    : null;

/** Where an item opens inside Flora. */
export const itemPath = (i: { itemType: string; id: number }) =>
  `/${i.itemType === 'Bundle' ? 'bundles' : 'catalog'}/${i.id}`;

export function Item({
  itemType,
  id,
  me,
}: {
  itemType: 'Asset' | 'Bundle';
  id: number;
  me: UserSummary | null | undefined;
}) {
  const key = itemKey(itemType, id);
  const page = useAsync(() => getItemPage(key), [key]);
  const [ownedNow, setOwnedNow] = useState(false);
  const [buying, setBuying] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The reseller copy you're about to buy. */
  const [copy, setCopy] = useState<Reseller | null>(null);
  const [resaleTick, setResaleTick] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  /** Showing you wearing it in the preview. Never saved to your avatar. */
  const [trying, setTrying] = useState(false);
  useTitle(page.data?.item.name ?? 'Item');

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const item = page.data?.item;
  const balance = useAsync(async () => (me ? getRobux(me.id) : null), [me?.id, ownedNow]);
  const ownedList = useAsync(async () => {
    if (!me) return false;
    const byType = await getOwnedItems(me.id);
    return [...byType.values()].some((keys) => keys.includes(key));
  }, [me?.id, key]);
  const owned = ownedNow || !!page.data?.owned || !!ownedList.data;

  const tryOn = useAsync(async () => {
    if (!trying || !item || !me) return null;
    const [look, rules, add] = await Promise.all([getMyAvatar(), getAvatarRules(), partsToWear(item)]);
    if (!add.length) return null;
    return renderLook({ ...look, assets: wearAssets(look.assets, add, rules) }, rules, '2d');
  }, [trying, item?.key, me?.id]);
  useEffect(() => setTrying(false), [key]);
  const resale = useAsync(async () => (item?.limited ? getResaleData(item) : null), [item?.key]);
  const resellers = useAsync(async () => (item?.limited ? getResellers(item) : []), [item?.key, resaleTick]);
  const similar = useAsync(async () => (item ? getSimilarItems(item) : []), [item?.key]);
  const inBundles = useAsync(async () => (item ? getBundlesWith(item) : []), [item?.key]);
  const contents = useAsync(async () => {
    const keys = page.data?.contents ?? [];
    const found = await getItems(keys);
    return keys.flatMap((k) => found.get(k) ?? []);
  }, [page.data]);

  if (page.loading) return <Skeleton height={520} />;
  if (!page.data || !item) return <ErrorState path={itemPath({ itemType, id })} what="this item" />;
  const p = page.data;

  const resaleOnly =
    item.limited === 'limited' || item.limited === 'unique' || (item.limited === 'ugc' && item.stock === 0);
  const creatorHref =
    item.creatorType === 'Group' && item.creatorId
      ? to(communityPath(item.creatorId))
      : item.creatorId
        ? to(profilePath(item.creatorId))
        : undefined;
  const wearable = canWear(item);

  const buy = async () => {
    setBuying(false);
    setBusy(true);
    const res = await buyItem(item);
    setBusy(false);
    if (res.ok) {
      setOwnedNow(true);
      if (me) await addOwned(me.id, [item]);
      setToast(`${item.name} is yours`);
    } else {
      setToast(res.reason);
    }
  };

  const action = (() => {
    if (owned) return <span className="item-owned">You own this</span>;
    if (!me) return null;
    if (item.price === null) return null;
    if (item.isLimited && !sellsOriginals(item)) {
      const cheapest = (resellers.data ?? []).find((r) => r.sellerId !== me.id);
      if (!cheapest) return null;
      return (
        <button className="button button-accent" onClick={() => setCopy(cheapest)} disabled={busy}>
          {busy ? 'Buying…' : `Buy from ${cheapest.sellerName} · ${cheapest.price.toLocaleString()} Robux`}
        </button>
      );
    }
    return (
      <button className="button button-accent" onClick={() => setBuying(true)} disabled={busy}>
        {busy
          ? 'Buying…'
          : item.price === 0
            ? 'Get for free'
            : `Buy for ${item.price.toLocaleString()} Robux`}
      </button>
    );
  })();

  const facts: [string, string | null | undefined][] = [
    ['Type', item.type],
    ['Created', date(p.created)],
    ['Updated', p.updated && p.updated !== p.created ? date(p.updated) : null],
    ['Favorites', p.favorites !== undefined ? p.favorites.toLocaleString() : null],
    ['Goes off sale', p.offSaleAt ? date(p.offSaleAt) : null],
    ['Where to buy', p.experiencesOnly ? 'Only inside experiences' : null],
  ];

  return (
    <div className="item-page">
      <a className="section-link section-link-muted" href={to('/catalog')}>
        ← Marketplace
      </a>

      <div className="item-top">
        <div className="item-preview">
          {trying ? (
            tryOn.data ? (
              <img src={tryOn.data} alt={`You wearing ${item.name}`} />
            ) : (
              <span className="model3d-note">
                {tryOn.loading ? 'Putting it on you…' : "Roblox couldn't draw you wearing this."}
              </span>
            )
          ) : item.thumb ? (
            <img src={item.thumb} alt={item.name} />
          ) : (
            <span className="model3d-note">No picture</span>
          )}
          {trying && <span className="try-on-note">Preview only. Your avatar isn't changed.</span>}
        </div>

        <div className="item-info">
          <div className="item-kind">
            <span>{item.type ?? 'Item'}</span>
            {limitedLabel(item) && (
              <span
                className={`item-card-tag item-tag-inline${item.limited === 'unique' ? ' is-unique' : ''}`}
              >
                {limitedLabel(item)}
              </span>
            )}
          </div>
          <h1>{item.name}</h1>
          {item.creatorName && (
            <span className="item-creator">
              By{' '}
              {creatorHref ? (
                <a
                  href={creatorHref}
                  target={item.creatorType === 'Group' ? '_blank' : undefined}
                  rel="noreferrer"
                >
                  {item.creatorName}
                </a>
              ) : (
                item.creatorName
              )}
              {item.verified && (
                <span className="item-card-verified" aria-label="Verified creator">
                  <Icon name="verified" size={15} />
                </span>
              )}
            </span>
          )}

          <div className="item-price-block">
            <span className="muted small">{resaleOnly ? 'Lowest price from resellers' : 'Price'}</span>
            <span className="item-price">
              <Price item={item} owned={false} />
            </span>
            {item.limited === 'ugc' && item.stock !== undefined && item.totalStock ? (
              <div className="item-stock">
                <div className="item-stock-bar" aria-hidden="true">
                  <span style={{ width: `${(item.stock / item.totalStock) * 100}%` }} />
                </div>
                <span className="muted small">
                  {item.stock > 0
                    ? `${item.stock.toLocaleString()} of ${item.totalStock.toLocaleString()} left from the creator`
                    : `All ${item.totalStock.toLocaleString()} sold by the creator`}
                  {item.originalPrice ? ` · original price ${item.originalPrice.toLocaleString()} Robux` : ''}
                </span>
              </div>
            ) : null}
          </div>

          <div className="item-actions">
            {action}
            {!owned && <AddToCartButton item={item} />}
            {wearable && me && (
              <button
                className="button button-quiet"
                aria-pressed={trying}
                onClick={() => setTrying(!trying)}
              >
                {trying ? 'Take off' : 'Try on'}
              </button>
            )}
            {wearable && (
              <a className="button button-quiet" href={to(`/my/avatar?tryOn=${item.key}`)}>
                Open in Dress up
              </a>
            )}
          </div>
          {me && balance.data !== undefined && balance.data !== null && !owned && (
            <span className="muted small">Your balance: {balance.data.toLocaleString()} Robux</span>
          )}

          <dl className="item-facts">
            {facts
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
          </dl>

          {p.description && <p className="item-description">{p.description}</p>}
        </div>
      </div>

      {item.limited && (
        <section className="item-section">
          <h2>Resale</h2>
          {resale.loading ? (
            <Skeleton height={200} />
          ) : resale.data ? (
            <>
              <div className="item-stats">
                {(
                  [
                    ['Recent average price', resale.data.rap],
                    ['Copies sold', resale.data.sales],
                    ['Copies left', resale.data.remaining],
                    ['Original price', resale.data.original],
                  ] as const
                )
                  .filter(([, v]) => v !== null)
                  .map(([k, v]) => (
                    <div key={k} className="item-stat">
                      <span className="muted small">{k}</span>
                      <b>{v!.toLocaleString()}</b>
                    </div>
                  ))}
              </div>
              {resale.data.points.length > 1 ? (
                <PriceChart points={resale.data.points} />
              ) : (
                <p className="tab-note">No recent sales to chart.</p>
              )}
            </>
          ) : (
            <p className="tab-note">Roblox didn't send the price history.</p>
          )}

          <h3>Cheapest copies for sale</h3>
          {resellers.loading ? (
            <Skeleton height={120} />
          ) : resellers.data?.length ? (
            <div className="item-resellers">
              {resellers.data.map((r, i) => (
                <div key={i} className="item-reseller">
                  {r.sellerId ? (
                    <a href={to(profilePath(r.sellerId))}>{r.sellerName}</a>
                  ) : (
                    <span>{r.sellerName}</span>
                  )}
                  <span className="muted small">{r.serial ? `#${r.serial.toLocaleString()}` : ''}</span>
                  <span className="price">
                    <Icon name="robux" size={15} />
                    {r.price.toLocaleString()}
                  </span>
                  {me && r.sellerId !== me.id ? (
                    <button
                      className="button button-quiet button-xs"
                      disabled={busy}
                      onClick={() => setCopy(r)}
                    >
                      Buy
                    </button>
                  ) : (
                    <span className="muted small">{me ? 'Yours' : ''}</span>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="tab-note">
              {resellers.error ? "Roblox didn't send the resellers." : 'Nobody is reselling this right now.'}
            </p>
          )}
        </section>
      )}

      <RelatedGrid
        title="In this bundle"
        items={contents.data}
        loading={contents.loading && !!p.contents.length}
      />
      <RelatedGrid title="Bundles with this item" items={inBundles.data} loading={false} />
      <RelatedGrid title="More like this" items={similar.data} loading={similar.loading} />

      {copy && me && (
        <ConfirmDialog
          title={`Buy ${copy.serial ? `#${copy.serial.toLocaleString()} of ` : ''}${item.name}?`}
          body={
            <p>
              From {copy.sellerName} for {copy.price.toLocaleString()} Robux
              {balance.data != null ? ` (you have ${balance.data.toLocaleString()})` : ''}. Roblox checks the
              price and that this copy is still for sale, so nothing is charged if either changed. Limiteds
              can't be returned.
            </p>
          }
          confirmLabel={`Buy for ${copy.price.toLocaleString()} Robux`}
          onCancel={() => setCopy(null)}
          onConfirm={async () => {
            const r = copy;
            setCopy(null);
            setBusy(true);
            const res = await buyResale(item, r, me.id);
            setBusy(false);
            if (res.ok) {
              setOwnedNow(true);
              await addOwned(me.id, [item]);
              setToast(`${item.name} is yours`);
            } else setToast(res.reason);
            setResaleTick((n) => n + 1);
          }}
        />
      )}
      {buying && (
        <ConfirmDialog
          title={item.price ? `Buy ${item.name}?` : `Get ${item.name}?`}
          body={
            item.price ? (
              <>
                <p>
                  {item.price.toLocaleString()} Robux will be taken from your balance
                  {balance.data != null ? ` (you have ${balance.data.toLocaleString()})` : ''}. Roblox checks
                  the price first, so nothing is charged if it changed.
                </p>
              </>
            ) : (
              <p>It's free and goes straight to your inventory.</p>
            )
          }
          confirmLabel={item.price ? `Buy for ${item.price.toLocaleString()} Robux` : 'Get it'}
          onCancel={() => setBuying(false)}
          onConfirm={buy}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          <span>{toast}</span>
          <button className="toast-close" aria-label="Dismiss" onClick={() => setToast(null)}>
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

function RelatedGrid({
  title,
  items,
  loading,
}: {
  title: string;
  items: CachedItem[] | undefined;
  loading: boolean;
}) {
  if (loading) {
    return (
      <section className="item-section">
        <h2>{title}</h2>
        <Skeleton height={240} />
      </section>
    );
  }
  if (!items?.length) return null;
  return (
    <section className="item-section">
      <h2>{title}</h2>
      <div className="item-grid">
        {items.map((i) => (
          <ItemCard key={i.key} item={i} href={to(itemPath(i))} />
        ))}
      </div>
    </section>
  );
}
