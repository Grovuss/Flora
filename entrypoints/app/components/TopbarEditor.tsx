import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  DEFAULT_TOPBAR,
  DEFAULT_PREFS,
  isSpacer,
  newSpacer,
  SEARCH_MAX,
  SEARCH_MIN,
  SPACER_MAX,
  SPACER_MIN,
  setPrefs,
  setTopbarEditing,
  TOPBAR_REQUIRED,
  usePrefs,
  type BarSlot,
  type Spacer,
  type TopbarItem,
  type TopbarLayout,
} from '../prefs';

/** What's being dragged: something already placed, or a new spacer from the tray. */
type Dragged = BarSlot | 'new-spacer';
type Where = 'bar' | 'hidden';

/**
 * Moves a slot into the bar (before `before`, or at the end) or into Hidden.
 * Required items can't be hidden; a hidden spacer is simply removed.
 */
export function moveSlot(layout: TopbarLayout, slot: Dragged, where: Where, before?: BarSlot): TopbarLayout {
  const s: BarSlot = slot === 'new-spacer' ? newSpacer() : slot;
  if (where === 'hidden' && !isSpacer(s) && TOPBAR_REQUIRED.includes(s)) return layout;
  const bar = layout.bar.filter((i) => i !== s);
  const hidden = layout.hidden.filter((i) => i !== s);
  if (where === 'hidden') {
    if (!isSpacer(s)) hidden.push(s);
  } else {
    const at = before ? bar.indexOf(before) : -1;
    if (at < 0) bar.push(s);
    else bar.splice(at, 0, s);
  }
  const sizes = { ...layout.sizes };
  if (where === 'hidden' && isSpacer(s)) delete sizes[s];
  return { ...layout, bar, hidden, sizes };
}

const save = (topbar: TopbarLayout) => setPrefs({ topbar });

/** True while a resize handle is held, so the item under it doesn't start dragging. */
let resizing = false;

const labelOf = (labels: Record<TopbarItem, string>, s: BarSlot) => (isSpacer(s) ? 'Spacer' : labels[s]);

/** Shared drag state for the bar and the tray while editing. */
export function useBarDrag(labels: Record<TopbarItem, string>) {
  const layout = usePrefs().topbar;
  const [dragging, setDragging] = useState<Dragged | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const allow = (key: string) => (e: DragEvent) => {
    if (!dragging) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (over !== key) setOver(key);
  };

  const drop = (where: Where, before?: BarSlot) => (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const slot = dragging;
    setDragging(null);
    setOver(null);
    if (slot && slot !== before) save(moveSlot(layout, slot, where, before));
  };

  const dragStart = (slot: Dragged) => (e: DragEvent) => {
    if (resizing) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData('text/plain', slot);
    e.dataTransfer.effectAllowed = slot === 'new-spacer' ? 'copy' : 'move';
    setDragging(slot);
  };
  const dragEnd = () => {
    setDragging(null);
    setOver(null);
  };

  const focusSlot = (slot: BarSlot) =>
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-bar-item="${slot}"]`)?.focus());

  /** Props for a draggable slot in the bar or in the tray's Hidden area. */
  const itemProps = (slot: BarSlot, where: Where) => ({
    'data-bar-item': slot,
    draggable: true,
    tabIndex: 0,
    role: 'button',
    'aria-label': `${labelOf(labels, slot)}. ${
      where === 'hidden'
        ? 'Enter to put it back in the bar.'
        : `Arrow keys to move, Delete to ${isSpacer(slot) ? 'remove' : 'hide'}.`
    }`,
    className: `bar-edit-item${isSpacer(slot) ? ' is-spacer' : ''}${dragging === slot ? ' is-dragging' : ''}${
      over === `item:${slot}` ? ' drop-before' : ''
    }`,
    onDragStart: dragStart(slot),
    onDragEnd: dragEnd,
    onDragOver: allow(`item:${slot}`),
    onDrop: drop(where, slot),
    onKeyDown: (e: KeyboardEvent) => {
      if (where === 'hidden') {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const at = layout.bar.indexOf('account');
          save(moveSlot(layout, slot, 'bar', at >= 0 ? 'account' : undefined));
        }
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        save(moveSlot(layout, slot, 'hidden'));
        return;
      }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const bar = layout.bar.filter((i) => i !== slot);
      const here = layout.bar.indexOf(slot);
      const to = Math.min(bar.length, Math.max(0, here + (e.key === 'ArrowRight' ? 1 : -1)));
      bar.splice(to, 0, slot);
      save({ ...layout, bar });
      focusSlot(slot);
    },
  });

  /** Props for an area that takes drops at its end (the bar, or Hidden). */
  const areaProps = (where: Where) => ({
    onDragOver: allow(`area:${where}`),
    onDrop: drop(where),
    'data-over': over === `area:${where}` ? '' : undefined,
  });

  /** Props for the tray's "Spacer" chip, which makes a new spacer each time. */
  const spacerSourceProps = {
    draggable: true,
    tabIndex: 0,
    role: 'button',
    'aria-label': 'Add a spacer. Drag it into the bar, or press Enter to add one before your account menu.',
    className: 'bar-edit-item',
    onDragStart: dragStart('new-spacer'),
    onDragEnd: dragEnd,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      save(moveSlot(layout, 'new-spacer', 'bar', layout.bar.includes('account') ? 'account' : undefined));
    },
  };

  return { layout, dragging, itemProps, areaProps, spacerSourceProps };
}

/** One slot in the bar while editing: outlined, drag anywhere, ✕ to hide (or remove, for a spacer). */
export function EditItem({
  slot,
  drag,
  children,
  extra,
}: {
  slot: BarSlot;
  drag: ReturnType<typeof useBarDrag>;
  children: ReactNode;
  extra?: ReactNode;
}) {
  const spacer = isSpacer(slot);
  const size = spacer ? drag.layout.sizes?.[slot] : undefined;
  const props = drag.itemProps(slot, 'bar');
  return (
    <span
      {...props}
      className={`${props.className}${size !== undefined ? ' is-sized' : ''}`}
      style={size !== undefined ? ({ '--spacer-width': `${size}px` } as CSSProperties) : undefined}
    >
      <span className="bar-edit-content" inert>
        {spacer ? (size !== undefined ? `${size}px` : 'Stretch') : children}
      </span>
      {spacer && <SpacerResizer slot={slot} layout={drag.layout} />}
      {extra}
      {(spacer || !TOPBAR_REQUIRED.includes(slot)) && (
        <button
          type="button"
          className="bar-edit-x"
          tabIndex={-1}
          title={spacer ? 'Remove' : 'Hide'}
          aria-label={spacer ? 'Remove spacer' : 'Hide'}
          onClick={() => save(moveSlot(drag.layout, slot, 'hidden'))}
        >
          ✕
        </button>
      )}
    </span>
  );
}

/**
 * A drag handle on an item's right edge that sets its width. While dragging,
 * the width goes straight to a CSS variable on the target so the bar follows
 * the pointer; it's saved when you let go.
 */
function Resizer({
  label,
  width,
  min,
  max,
  onLive,
  onSave,
  onReset,
}: {
  label: string;
  /** The current width; for a spacer that stretches, its rendered width. */
  width: () => number;
  min: number;
  max: number;
  onLive: (w: number) => void;
  onSave: (w: number) => void;
  /** Double-click to undo the size (spacers go back to stretching). */
  onReset?: () => void;
}) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const [live, setLive] = useState<number | null>(null);
  const clamp = (w: number) => Math.round(Math.min(max, Math.max(min, w)));

  const onPointerDown = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    resizing = true;
    start.current = { x: e.clientX, w: width() };
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!start.current) return;
    const w = clamp(start.current.w + (e.clientX - start.current.x));
    setLive(w);
    onLive(w);
  };
  const onPointerUp = () => {
    resizing = false;
    if (start.current && live !== null) onSave(live);
    start.current = null;
    setLive(null);
  };

  return (
    <span
      className="search-resizer"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={live ?? Math.round(width())}
      title={`Drag to resize; arrow keys work too.${onReset ? ' Double-click to make it stretch again.' : ''}`}
      onDoubleClick={onReset}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 80 : 20;
        onSave(clamp(width() + (e.key === 'ArrowRight' ? step : -step)));
      }}
    >
      {live !== null && <span className="search-resizer-size">{live}px</span>}
    </span>
  );
}

/** Resizes the search box. */
export function SearchResizer() {
  const width = usePrefs().searchWidth;
  return (
    <Resizer
      label="Search box width"
      width={() => width}
      min={SEARCH_MIN}
      max={SEARCH_MAX}
      onLive={(w) => document.documentElement.style.setProperty('--search-width', `${w}px`)}
      onSave={(searchWidth) => setPrefs({ searchWidth })}
    />
  );
}

/** Resizes a spacer: it stretches until you give it a size. */
export function SpacerResizer({ slot, layout }: { slot: Spacer; layout: TopbarLayout }) {
  const el = () => document.querySelector<HTMLElement>(`[data-bar-item="${slot}"]`);
  const setSize = (w: number | undefined) => {
    const sizes = { ...layout.sizes };
    if (w === undefined) delete sizes[slot];
    else sizes[slot] = w;
    save({ ...layout, sizes });
  };
  return (
    <Resizer
      label="Spacer width"
      width={() => layout.sizes?.[slot] ?? el()?.getBoundingClientRect().width ?? 64}
      min={SPACER_MIN}
      max={SPACER_MAX}
      onLive={(w) => {
        const e = el();
        if (e) {
          e.style.setProperty('--spacer-width', `${w}px`);
          e.classList.add('is-sized');
        }
      }}
      onSave={setSize}
      onReset={layout.sizes?.[slot] !== undefined ? () => setSize(undefined) : undefined}
    />
  );
}

/** The panel under the bar while editing: a spacer to drag in, hidden items, reset and Done. */
export function BarTray({
  drag,
  labels,
}: {
  drag: ReturnType<typeof useBarDrag>;
  labels: Record<TopbarItem, string>;
}) {
  const prefs = usePrefs();
  const doneRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    doneRef.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setTopbarEditing(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const changed =
    JSON.stringify(prefs.topbar) !== JSON.stringify(DEFAULT_TOPBAR) ||
    prefs.searchWidth !== DEFAULT_PREFS.searchWidth;

  return (
    <div className="bar-tray" role="region" aria-label="Arrange the top bar">
      <div className="bar-tray-add">
        <span className="bar-tray-label">Add</span>
        <span {...drag.spacerSourceProps}>
          <span className="bar-tray-chip is-spacer">Spacer</span>
        </span>
      </div>
      <div className="bar-tray-hidden" {...drag.areaProps('hidden')}>
        <span className="bar-tray-label">Hidden</span>
        {drag.layout.hidden.length ? (
          drag.layout.hidden.map((item) => (
            <span key={item} {...drag.itemProps(item, 'hidden')}>
              <span className="bar-tray-chip">{labels[item]}</span>
            </span>
          ))
        ) : (
          <span className="bar-tray-empty">Drag anything here to hide it</span>
        )}
      </div>
      <span className="bar-tray-hint">
        Drag anything anywhere on the bar. Spacers stretch to fill the free room until you drag their edge to
        give them a size; double-click the edge to make one stretch again. Search resizes the same way.
      </span>
      {changed && (
        <button
          className="button button-quiet button-small"
          onClick={() => setPrefs({ topbar: DEFAULT_TOPBAR, searchWidth: DEFAULT_PREFS.searchWidth })}
        >
          Reset
        </button>
      )}
      <button
        ref={doneRef}
        className="button button-accent button-small"
        onClick={() => setTopbarEditing(false)}
      >
        Done
      </button>
    </div>
  );
}
