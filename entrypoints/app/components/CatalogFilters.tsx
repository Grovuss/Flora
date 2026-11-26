import { useCallback, useEffect, useState } from 'react';
import {
  getCatalogMenu,
  searchCatalog,
  type CachedItem,
  type CatalogMenu,
  type CatalogNode,
} from '@/utils/itemCache';
import { useAsync } from '../hooks';

/** Everything Roblox's marketplace lets you filter by. */
export interface CatalogFilterState {
  /** Taxonomy of the category; '' is All. */
  category: string;
  /** Taxonomy of the subcategory; '' is the whole category. */
  sub: string;
  keyword: string;
  sortType: number;
  sortAggregation: number;
  salesType: number;
  creator: 'all' | 'roblox' | 'name';
  creatorName: string;
  price: 'any' | 'free' | 'range';
  min: string;
  max: string;
  unavailable: boolean;
}

export const DEFAULT_FILTERS: CatalogFilterState = {
  category: '',
  sub: '',
  keyword: '',
  sortType: 0,
  sortAggregation: 5,
  salesType: 1,
  creator: 'all',
  creatorName: '',
  price: 'any',
  min: '',
  max: '',
  unavailable: false,
};

export function useCatalogMenu() {
  return useAsync(getCatalogMenu, []);
}

/** The node for the current category and subcategory, if any. */
export function selectedNode(menu: CatalogMenu | undefined, f: CatalogFilterState): CatalogNode | undefined {
  const cat = menu?.categories.find((c) => c.taxonomy === f.category);
  return cat?.children.find((s) => s.taxonomy === f.sub) ?? cat;
}

/**
 * The filter bar: categories and subcategories as chips, then search, sort,
 * timeframe, sales type, creator, price and "show unavailable".
 * `hideCategories` drops category names (e.g. ones that can't be worn).
 */
export function CatalogFilters({
  value,
  onChange,
  menu,
  hideCategories = [],
  placeholder = 'Search the marketplace',
}: {
  value: CatalogFilterState;
  onChange: (f: CatalogFilterState) => void;
  menu: CatalogMenu | undefined;
  hideCategories?: string[];
  placeholder?: string;
}) {
  const set = (patch: Partial<CatalogFilterState>) => onChange({ ...value, ...patch });
  const categories = (menu?.categories ?? []).filter((c) => !hideCategories.includes(c.name));
  const all = categories.find((c) => c.name === 'All');
  const current = categories.find((c) => c.taxonomy === value.category);
  const sort = menu?.sorts.find((s) => s.sortType === value.sortType);
  const [open, setOpen] = useState(false);
  /** How many of the tucked-away filters are on. */
  const extra =
    Number(value.salesType !== DEFAULT_FILTERS.salesType) +
    Number(value.creator !== 'all') +
    Number(value.price !== 'any') +
    Number(value.unavailable);

  return (
    <div className="catalog-filters">
      <div className="chips" role="group" aria-label="Category">
        {categories.map((c) => {
          const on = c.taxonomy === value.category || (!value.category && c === all);
          return (
            <button
              key={c.taxonomy}
              className="chip"
              aria-pressed={on}
              onClick={() => set({ category: c === all ? '' : c.taxonomy, sub: '' })}
            >
              {c.name}
            </button>
          );
        })}
      </div>
      {current && current.children.length > 0 && (
        <div className="chips chips-sub" role="group" aria-label={`${current.name} type`}>
          <button className="chip" aria-pressed={!value.sub} onClick={() => set({ sub: '' })}>
            All {current.name.toLowerCase()}
          </button>
          {current.children.map((s) => (
            <button
              key={s.taxonomy}
              className="chip"
              aria-pressed={value.sub === s.taxonomy}
              onClick={() => set({ sub: s.taxonomy })}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      <div className="catalog-filter-row">
        <label className="search-field catalog-search">
          <input
            type="search"
            placeholder={placeholder}
            aria-label={placeholder}
            value={value.keyword}
            onChange={(e) => set({ keyword: e.target.value })}
          />
        </label>

        <select
          className="select"
          aria-label="Sort"
          value={value.sortType}
          onChange={(e) => set({ sortType: Number(e.target.value) })}
        >
          {(menu?.sorts ?? [{ sortType: 0, name: 'Relevance' }]).map((s) => (
            <option key={s.sortType} value={s.sortType}>
              {s.name}
            </option>
          ))}
        </select>
        {sort?.hasTimeframe && (
          <select
            className="select"
            aria-label="Timeframe"
            value={value.sortAggregation}
            onChange={(e) => set({ sortAggregation: Number(e.target.value) })}
          >
            {menu!.timeframes.map((t) => (
              <option key={t.sortAggregation} value={t.sortAggregation}>
                {t.name}
              </option>
            ))}
          </select>
        )}

        <button
          className={`button button-quiet catalog-more${extra ? ' is-on' : ''}`}
          aria-expanded={open}
          aria-controls="catalog-more-panel"
          onClick={() => setOpen((v) => !v)}
        >
          Filters{extra ? ` · ${extra}` : ''}
        </button>
      </div>

      {open && (
        <div className="catalog-panel" id="catalog-more-panel">
          <div className="catalog-panel-fields">
            {menu && menu.salesTypes.length > 0 && (
              <select
                className="select"
                aria-label="Sales type"
                value={value.salesType}
                onChange={(e) => set({ salesType: Number(e.target.value) })}
              >
                {menu.salesTypes.map((s) => (
                  <option key={s.filter} value={s.filter}>
                    {s.filter === 1 ? 'All sales types' : s.name}
                  </option>
                ))}
              </select>
            )}

            <select
              className="select"
              aria-label="Creator"
              value={value.creator}
              onChange={(e) => set({ creator: e.target.value as CatalogFilterState['creator'] })}
            >
              <option value="all">All creators</option>
              <option value="roblox">Roblox</option>
              <option value="name">Creator name…</option>
            </select>
            {value.creator === 'name' && (
              <input
                className="text-input catalog-small-input"
                placeholder="Creator name"
                aria-label="Creator name"
                value={value.creatorName}
                onChange={(e) => set({ creatorName: e.target.value })}
              />
            )}

            <select
              className="select"
              aria-label="Price"
              value={value.price}
              onChange={(e) => set({ price: e.target.value as CatalogFilterState['price'] })}
            >
              <option value="any">Any price</option>
              <option value="free">Free</option>
              <option value="range">Price range…</option>
            </select>
            {value.price === 'range' && (
              <span className="catalog-range">
                <input
                  className="text-input catalog-small-input"
                  inputMode="numeric"
                  placeholder="Min"
                  aria-label="Minimum price"
                  value={value.min}
                  onChange={(e) => set({ min: e.target.value.replace(/\D/g, '') })}
                />
                <span className="muted">–</span>
                <input
                  className="text-input catalog-small-input"
                  inputMode="numeric"
                  placeholder="Max"
                  aria-label="Maximum price"
                  value={value.max}
                  onChange={(e) => set({ max: e.target.value.replace(/\D/g, '') })}
                />
              </span>
            )}

            <label className="catalog-check">
              <input
                type="checkbox"
                checked={value.unavailable}
                onChange={(e) => set({ unavailable: e.target.checked })}
              />
              Show unavailable items
            </label>
          </div>
          <div className="catalog-panel-foot">
            <button
              className="button button-quiet button-small"
              disabled={!extra}
              onClick={() =>
                set({
                  salesType: DEFAULT_FILTERS.salesType,
                  creator: 'all',
                  creatorName: '',
                  price: 'any',
                  min: '',
                  max: '',
                  unavailable: false,
                })
              }
            >
              Clear filters
            </button>
            <button className="button button-quiet button-small" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** True when the price passes the price filter. Roblox's search doesn't filter by price, so Flora does. */
function priceOk(i: CachedItem, f: CatalogFilterState): boolean {
  if (f.price === 'any') return true;
  if (f.price === 'free') return i.price === 0;
  if (i.price === null) return false;
  const min = f.min ? Number(f.min) : 0;
  const max = f.max ? Number(f.max) : Infinity;
  return i.price >= min && i.price <= max;
}

/**
 * Marketplace results for a filter, 120 at a time, from the item cache.
 * Typing (search, creator name, price) waits for a pause before searching.
 */
export function useCatalogSearch(
  f: CatalogFilterState,
  active = true,
  keep: (i: CachedItem) => boolean = () => true,
) {
  const [items, setItems] = useState<CachedItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [typed, setTyped] = useState({ keyword: f.keyword, creatorName: f.creatorName });
  useEffect(() => {
    const t = window.setTimeout(
      () => setTyped({ keyword: f.keyword.trim(), creatorName: f.creatorName.trim() }),
      350,
    );
    return () => window.clearTimeout(t);
  }, [f.keyword, f.creatorName]);

  const taxonomy = f.sub || f.category;
  const creatorName = f.creator === 'roblox' ? 'Roblox' : f.creator === 'name' ? typed.creatorName : '';
  const load = useCallback(
    async (cursor: string | null) => {
      setLoading(true);
      setError(false);
      try {
        const page = await searchCatalog(
          {
            taxonomy,
            keyword: typed.keyword,
            sortType: f.sortType,
            sortAggregation: f.sortAggregation,
            salesType: f.salesType,
            creatorName,
            unavailable: f.unavailable,
          },
          cursor,
        );
        setItems((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNext(page.next);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    },
    [taxonomy, typed.keyword, f.sortType, f.sortAggregation, f.salesType, creatorName, f.unavailable],
  );

  useEffect(() => {
    if (!active) return;
    setItems([]);
    setNext(null);
    void load(null);
  }, [active, load]);

  const shown = items.filter((i) => priceOk(i, f) && keep(i));
  return { items: shown, total: items.length, next, loading, error, more: () => next && load(next) };
}
