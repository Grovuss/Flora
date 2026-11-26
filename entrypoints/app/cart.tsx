import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  addToCart,
  checkout,
  checkoutable,
  getCart,
  onCartChange,
  removeFromCart,
  type CartEntry,
  type CheckoutResult,
} from '@/utils/cart';
import { getOwnedItems, onOwnedChange, type CachedItem, type ItemKey } from '@/utils/itemCache';
import { getRobux, type UserSummary } from '@/utils/roblox';
import { ConfirmDialog } from './components/Bulk';
import { Icon } from './components/Icon';
import { limitedLabel, Price } from './components/ItemCard';
import { formatNumber } from './format';
import { to } from './router';

interface CartStore {
  entries: CartEntry[];
  items: CachedItem[];
  has(key: ItemKey): boolean;
  owns(key: ItemKey): boolean;
  add(items: CachedItem[]): void;
  remove(keys: ItemKey[]): void;
  toggle(item: CachedItem): void;
  open: boolean;
  setOpen(open: boolean): void;
}

const Ctx = createContext<CartStore>({
  entries: [],
  items: [],
  has: () => false,
  owns: () => false,
  add: () => {},
  remove: () => {},
  toggle: () => {},
  open: false,
  setOpen: () => {},
});

export const useCart = () => useContext(Ctx);

const robux = (n: number) => (n === 0 ? 'Free' : `R$ ${formatNumber(n)}`);
const balanceText = (n: number) => `R$ ${formatNumber(n)}`;

export function CartProvider({ me, children }: { me: UserSummary | null | undefined; children: ReactNode }) {
  const [entries, setEntries] = useState<CartEntry[]>([]);
  const [owned, setOwned] = useState<Set<ItemKey>>(new Set());
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void getCart().then(setEntries);
    return onCartChange(setEntries);
  }, []);

  const myId = me?.id;
  useEffect(() => {
    if (!myId) return;
    const load = () =>
      void getOwnedItems(myId)
        .then((m) => setOwned(new Set([...m.values()].flat())))
        .catch(() => {});
    load();
    return onOwnedChange(load);
  }, [myId]);

  const store = useMemo<CartStore>(() => {
    const keys = new Set(entries.map((e) => e.item.key));
    return {
      entries,
      items: entries.map((e) => e.item),
      has: (k) => keys.has(k),
      owns: (k) => owned.has(k),
      add: (items) => void addToCart(items),
      remove: (ks) => void removeFromCart(ks),
      toggle: (item) => void (keys.has(item.key) ? removeFromCart([item.key]) : addToCart([item])),
      open,
      setOpen,
    };
  }, [entries, owned, open]);

  return (
    <Ctx.Provider value={store}>
      {children}
      {open && me && <CartDrawer me={me} onClose={() => setOpen(false)} />}
    </Ctx.Provider>
  );
}

/** The top-bar cart button, with a count. */
export function CartButton() {
  const { entries, open, setOpen } = useCart();
  const n = entries.length;
  const label = n ? `Cart: ${n} item${n === 1 ? '' : 's'}` : 'Cart';
  return (
    <button
      className="topbar-icon"
      aria-label={label}
      title={label}
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      <Icon name="cart" size={19} />
      {n > 0 && <span className="topbar-badge">{n > 99 ? '99+' : n}</span>}
    </button>
  );
}

/** "Add to cart" / "In cart" for one item. Owned and off-sale items can't go in. */
export function AddToCartButton({ item, small = false }: { item: CachedItem; small?: boolean }) {
  const { has, owns, toggle } = useCart();
  if (owns(item.key)) return null;
  const inCart = has(item.key);
  if (!inCart && item.price === null) return null;
  return (
    <button
      type="button"
      className={`button ${inCart ? 'button-quiet' : 'button-accent'}${small ? ' button-xs' : ''} cart-toggle`}
      aria-pressed={inCart}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggle(item);
      }}
    >
      <Icon name="cart" size={small ? 14 : 17} />
      {inCart ? 'In cart' : small ? 'Add' : 'Add to cart'}
    </button>
  );
}

/** A small cart button for an item card's corner (the card itself is a link). */
export function CartCorner({ item }: { item: CachedItem }) {
  const { has, owns, toggle } = useCart();
  if (owns(item.key) || (item.price === null && !has(item.key))) return null;
  const inCart = has(item.key);
  const label = inCart ? `Remove ${item.name} from cart` : `Add ${item.name} to cart`;
  return (
    <button
      type="button"
      className={`item-card-cart${inCart ? ' is-in' : ''}`}
      aria-pressed={inCart}
      aria-label={label}
      title={inCart ? 'In cart · click to remove' : 'Add to cart'}
      onClick={() => toggle(item)}
    >
      <Icon name="cart" size={15} />
    </button>
  );
}

function CartDrawer({ me, onClose }: { me: UserSummary; onClose: () => void }) {
  const { items, owns, remove } = useCart();
  const [balance, setBalance] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<CheckoutResult | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  const refreshBalance = useCallback(
    () => void getRobux(me.id).then(setBalance, () => setBalance(null)),
    [me.id],
  );
  useEffect(refreshBalance, [refreshBalance]);

  useEffect(() => {
    panel.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !confirm && !progress && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose, confirm, progress]);

  const payable = items.filter((i) => checkoutable(i) && !owns(i.key));
  const total = payable.reduce((n, i) => n + (i.price ?? 0), 0);
  const after = balance === null ? null : balance - total;
  const short = after !== null && after < 0;

  const run = async () => {
    setConfirm(false);
    setResult(null);
    setProgress({ done: 0, total: payable.length });
    const r = await checkout(me.id, payable, (done, t) => setProgress({ done, total: t }));
    setProgress(null);
    setResult(r);
    refreshBalance();
  };

  return (
    <div className="cart-scrim" onMouseDown={() => !progress && onClose()}>
      <aside
        ref={panel}
        tabIndex={-1}
        className="cart-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cart-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="cart-head">
          <h2 id="cart-title">
            Cart{items.length ? <span className="muted"> · {items.length}</span> : null}
          </h2>
          <button className="toast-close" aria-label="Close cart" onClick={onClose} disabled={!!progress}>
            ✕
          </button>
        </header>

        {result && (
          <div className="cart-result" role="status">
            {result.bought.length > 0 && (
              <p>
                Bought {result.bought.length} item{result.bought.length === 1 ? '' : 's'}. They're in your
                inventory now.
              </p>
            )}
            {result.onRoblox.length > 0 && (
              <p className="muted small">
                {result.onRoblox.map((i) => i.name).join(', ')}: pick a reseller on the item's page.
              </p>
            )}
            {result.failed.map((f) => (
              <p key={f.item.key} className="setting-error">
                {f.item.name}: {f.reason}
              </p>
            ))}
          </div>
        )}

        {items.length === 0 ? (
          <div className="cart-empty">
            <p>Your cart is empty.</p>
            <a className="button button-quiet" href={to('/catalog')} onClick={onClose}>
              Browse the marketplace
            </a>
          </div>
        ) : (
          <ul className="cart-list">
            {items.map((i) => {
              const mine = owns(i.key);
              const note = mine
                ? 'You own this'
                : i.isLimited && !checkoutable(i)
                  ? `${limitedLabel(i)} · from resellers`
                  : i.price === null
                    ? 'Off sale right now'
                    : [i.type, i.creatorName].filter(Boolean).join(' · ');
              return (
                <li key={i.key} className="cart-row">
                  <a
                    className="cart-thumb"
                    href={to(`/${i.itemType === 'Bundle' ? 'bundles' : 'catalog'}/${i.id}`)}
                    onClick={onClose}
                  >
                    {i.thumb && <img src={i.thumb} alt="" />}
                  </a>
                  <span className="cart-text">
                    <a
                      className="cart-name"
                      href={to(`/${i.itemType === 'Bundle' ? 'bundles' : 'catalog'}/${i.id}`)}
                      onClick={onClose}
                    >
                      {i.name}
                    </a>
                    <span className={`muted small${i.price === null && !mine ? ' cart-warn' : ''}`}>
                      {note}
                    </span>
                  </span>
                  <span className="cart-price">
                    {!checkoutable(i) && i.isLimited && !mine ? (
                      <a
                        className="button button-quiet button-xs"
                        href={to(`/${i.itemType === 'Bundle' ? 'bundles' : 'catalog'}/${i.id}`)}
                        onClick={onClose}
                      >
                        Pick a seller
                      </a>
                    ) : (
                      <Price item={i} owned={mine} small />
                    )}
                  </span>
                  <button
                    className="cart-remove"
                    aria-label={`Remove ${i.name}`}
                    title="Remove"
                    disabled={!!progress}
                    onClick={() => remove([i.key])}
                  >
                    ✕
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {items.length > 0 && (
          <footer className="cart-foot">
            <div className="studio-total">
              <span className="muted">
                Total · {payable.length} item{payable.length === 1 ? '' : 's'}
              </span>
              <b>{robux(total)}</b>
            </div>
            <div className="studio-total">
              <span className="muted">Balance after</span>
              <span className={short ? 'studio-short' : ''}>{after === null ? '…' : balanceText(after)}</span>
            </div>
            <div className="cart-actions">
              <a className="button button-quiet" href={to('/my/avatar?dress=cart')} onClick={onClose}>
                Try on
              </a>
              <button
                className={`button ${short ? 'button-quiet' : 'button-accent'} cart-checkout`}
                disabled={!!progress || short || !payable.length}
                onClick={() => setConfirm(true)}
              >
                {progress
                  ? `Buying ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
                  : short
                    ? 'Not enough Robux'
                    : !payable.length
                      ? 'Nothing to buy here'
                      : `Check out · ${robux(total)}`}
              </button>
            </div>
          </footer>
        )}
      </aside>

      {confirm && (
        <ConfirmDialog
          title={`Buy ${payable.length} item${payable.length === 1 ? '' : 's'} for ${robux(total)}?`}
          body={
            <>
              Each item is bought separately at the price shown. If a price changed, that item is skipped and
              nothing is charged for it.
              {after !== null && <> You'll have {balanceText(after)} left.</>}
            </>
          }
          confirmLabel={total ? `Buy · ${robux(total)}` : 'Get them'}
          onCancel={() => setConfirm(false)}
          onConfirm={() => void run()}
        />
      )}
    </div>
  );
}
