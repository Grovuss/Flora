import { useState } from 'react';
import { useTitle } from '../hooks';
import { Skeleton } from '../components/States';
import {
  CatalogFilters,
  DEFAULT_FILTERS,
  useCatalogMenu,
  useCatalogSearch,
  type CatalogFilterState,
} from '../components/CatalogFilters';
import { ItemCard } from '../components/ItemCard';
import { CartCorner, useCart } from '../cart';
import { to } from '../router';
import { itemPath } from './Item';

/** The marketplace with every filter Roblox has. Items open on Roblox, or try them on in Avatar → Dress up. */
export function Marketplace() {
  useTitle('Marketplace');
  const menu = useCatalogMenu();
  const [filters, setFilters] = useState<CatalogFilterState>(DEFAULT_FILTERS);
  const results = useCatalogSearch(filters);
  const cart = useCart();

  return (
    <div className="discover">
      <header className="discover-head">
        <h1>Marketplace</h1>
      </header>
      <CatalogFilters value={filters} onChange={setFilters} menu={menu.data} />

      {results.error && !results.items.length ? (
        <p className="tab-note">Roblox didn't send the marketplace. Try again in a moment.</p>
      ) : results.loading && !results.items.length ? (
        <div className="item-grid">
          {Array.from({ length: 18 }, (_, i) => (
            <Skeleton key={i} height={250} />
          ))}
        </div>
      ) : results.items.length === 0 ? (
        <p className="tab-note">
          {results.total
            ? 'Nothing on this page matches the price filter. Load more to keep looking.'
            : 'Nothing matches these filters.'}
        </p>
      ) : (
        <div className="item-grid">
          {results.items.map((i) => (
            <div key={i.key} className="item-card-wrap">
              <ItemCard item={i} href={to(itemPath(i))} owned={cart.owns(i.key)} />
              <CartCorner item={i} />
            </div>
          ))}
        </div>
      )}
      {results.next && (
        <button className="button button-quiet load-more" onClick={results.more} disabled={results.loading}>
          {results.loading ? 'Loading…' : 'Load more'}
        </button>
      )}
      <p className="muted small">
        Open an item to see its details or try it on. Add items to your cart to buy them together.
      </p>
    </div>
  );
}
