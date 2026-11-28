import { useSyncExternalStore } from 'react';

/**
 * Appearance and layout preferences. They're kept in this browser's storage
 * and applied as data attributes (and, for custom colors, CSS variables) on
 * <html>, which theme.css and layout.css read, so a change shows at once and
 * survives reloads.
 */

export const ACCENTS = ['flora', 'ocean', 'grape', 'rose', 'ember', 'gold', 'custom'] as const;
export const SURFACES = ['moss', 'neutral', 'black', 'custom'] as const;
export const DENSITIES = ['comfortable', 'compact'] as const;
export const SIDES = ['left', 'right'] as const;
export const WIDTHS = ['centered', 'full'] as const;
export const LOGO_COLORS = ['original', 'accent', 'custom'] as const;
export const STATUSES = ['online', 'ingame', 'studio'] as const;
export type StatusKind = (typeof STATUSES)[number];

/** Default presence colors, matching theme.css. */
export const DEFAULT_STATUS_COLORS: Record<StatusKind, string> = {
  online: '#4fb0f2',
  ingame: '#6cb317',
  studio: '#f0a23b',
};

/* ---------- Top bar layout ---------- */

/** Everything that can sit in the top bar, in its default order. */
export const TOPBAR_ITEMS = [
  'tab:home',
  'tab:discover',
  'tab:social',
  'tab:avatar',
  'tab:catalog',
  'tab:create',
  'tab:communities',
  'search',
  'back',
  'forward',
  'notifications',
  'requests',
  'mail',
  'trades',
  'cart',
  'robux',
  'settings',
  'account',
] as const;
export type TopbarItem = (typeof TOPBAR_ITEMS)[number];
/** A flexible gap: it takes up the free room, pushing what follows to the right. */
export type Spacer = `spacer:${string}`;
/** One place in the bar: an item or a spacer. */
export type BarSlot = TopbarItem | Spacer;
export const SPACER_MIN = 8;
export const SPACER_MAX = 600;
export const isSpacer = (s: string): s is Spacer => s.startsWith('spacer:');
export const newSpacer = (): Spacer =>
  `spacer:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** The top bar, left to right, plus what's hidden. */
export interface TopbarLayout {
  bar: BarSlot[];
  hidden: TopbarItem[];
  /** Fixed widths for spacers, in pixels. A spacer without one stretches to fill. */
  sizes?: Partial<Record<Spacer, number>>;
}

/** Items that can't be hidden, so there's always a way to your account and search. */
export const TOPBAR_REQUIRED: TopbarItem[] = ['account', 'search'];

export const DEFAULT_TOPBAR: TopbarLayout = {
  bar: [
    'tab:home',
    'tab:discover',
    'tab:social',
    'tab:avatar',
    'tab:catalog',
    'tab:create',
    'spacer:a',
    'search',
    'spacer:b',
    'notifications',
    'requests',
    'mail',
    'trades',
    'cart',
    'robux',
    'settings',
    'account',
  ],
  hidden: ['tab:communities', 'back', 'forward'],
};

export interface Prefs {
  accent: (typeof ACCENTS)[number];
  /** Used when accent is "custom". */
  customAccent: string;
  surface: (typeof SURFACES)[number];
  /** Used when surface is "custom". */
  customBg: string;
  density: (typeof DENSITIES)[number];
  sidebarSide: (typeof SIDES)[number];
  width: (typeof WIDTHS)[number];
  /** Offline friends listed in the sidebar without pressing Show. */
  showOffline: boolean;
  topbar: TopbarLayout;
  /** Widest the search box gets, in pixels (resizable in the top bar's edit mode). */
  searchWidth: number;
  /** The Flora logo's color: as drawn, following the accent, or a picked color. */
  logo: (typeof LOGO_COLORS)[number];
  customLogo: string;
  /** Presence colors (rings and dots); missing means the default. */
  statusColors: Partial<Record<StatusKind, string>>;
}

export const DEFAULT_PREFS: Prefs = {
  accent: 'flora',
  customAccent: '#6cb317',
  surface: 'moss',
  customBg: '#131513',
  density: 'comfortable',
  sidebarSide: 'left',
  width: 'centered',
  showOffline: false,
  topbar: DEFAULT_TOPBAR,
  searchWidth: 560,
  logo: 'original',
  customLogo: '#6cb317',
  statusColors: {},
};

const KEY = 'flora.prefs';

export const SEARCH_MIN = 220;
export const SEARCH_MAX = 900;

function oneOf<T extends string>(list: readonly T[], value: unknown, fallback: T): T {
  return list.includes(value as T) ? (value as T) : fallback;
}

const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/**
 * Keeps a saved layout valid: known items once each, unique spacers, and new
 * items added where they belong by default. Layouts saved before the bar was
 * one row (left / middle / right zones) become one row with spacers between.
 */
function cleanTopbar(raw: unknown, robuxHidden: boolean): TopbarLayout {
  const src = (raw && typeof raw === 'object' ? raw : null) as Record<string, unknown> | null;
  const list = (v: unknown) =>
    Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  let bar: string[];
  if (src && Array.isArray(src.bar)) bar = list(src.bar);
  else if (src && ('start' in src || 'end' in src)) {
    const center = list(src.center);
    bar = [
      ...list(src.start),
      'spacer:a',
      ...center,
      ...(center.length ? ['spacer:b'] : []),
      ...list(src.end),
    ];
  } else bar = [...DEFAULT_TOPBAR.bar];

  const out: TopbarLayout = { bar: [], hidden: [] };
  const seen = new Set<string>();
  for (const id of bar) {
    if (seen.has(id)) continue;
    if (isSpacer(id) || TOPBAR_ITEMS.includes(id as TopbarItem)) {
      seen.add(id);
      out.bar.push(id as BarSlot);
    }
  }
  for (const id of src ? list(src.hidden) : []) {
    if (seen.has(id) || !TOPBAR_ITEMS.includes(id as TopbarItem)) continue;
    seen.add(id);
    if (TOPBAR_REQUIRED.includes(id as TopbarItem)) out.bar.push(id as TopbarItem);
    else out.hidden.push(id as TopbarItem);
  }
  const fresh = !src;
  for (const item of DEFAULT_TOPBAR.bar) {
    if (seen.has(item) || isSpacer(item) || fresh) continue;
    seen.add(item);
    if (robuxHidden && item === 'robux') {
      out.hidden.push(item);
      continue;
    }
    // A new tab goes right after the tab it follows by default, so it sits with the others.
    if (item.startsWith('tab:')) {
      const order = DEFAULT_TOPBAR.bar;
      const before = order
        .slice(0, order.indexOf(item))
        .reverse()
        .find((x) => out.bar.includes(x));
      if (before) {
        out.bar.splice(out.bar.indexOf(before) + 1, 0, item);
        continue;
      }
    }
    // Other new items go just before the item that follows them by default (or the account menu).
    const order = DEFAULT_TOPBAR.bar;
    const after = order.slice(order.indexOf(item) + 1).find((x) => !isSpacer(x) && out.bar.includes(x));
    const at = out.bar.indexOf(after ?? 'account');
    if (at >= 0) out.bar.splice(at, 0, item);
    else out.bar.push(item);
  }
  for (const item of DEFAULT_TOPBAR.hidden) if (!seen.has(item) && !fresh) out.hidden.push(item);
  if (fresh)
    return {
      bar: [...DEFAULT_TOPBAR.bar],
      hidden: robuxHidden ? [...DEFAULT_TOPBAR.hidden, 'robux'] : [...DEFAULT_TOPBAR.hidden],
    };
  const sizes = (src?.sizes && typeof src.sizes === 'object' ? src.sizes : {}) as Record<string, unknown>;
  out.sizes = Object.fromEntries(
    out.bar.flatMap((s) => {
      const w = sizes[s];
      return isSpacer(s) && typeof w === 'number' && Number.isFinite(w)
        ? [[s, Math.round(Math.min(SPACER_MAX, Math.max(SPACER_MIN, w)))]]
        : [];
    }),
  );
  return out;
}

function load(): Prefs {
  let raw: Partial<Prefs> & { showRobux?: boolean } = {};
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch {
    // Unreadable or blocked storage: use the defaults.
  }
  const d = DEFAULT_PREFS;
  return {
    accent: oneOf(ACCENTS, raw.accent, d.accent),
    customAccent: isHex(raw.customAccent) ? raw.customAccent : d.customAccent,
    surface: oneOf(SURFACES, raw.surface, d.surface),
    customBg: isHex(raw.customBg) ? raw.customBg : d.customBg,
    density: oneOf(DENSITIES, raw.density, d.density),
    sidebarSide: oneOf(SIDES, raw.sidebarSide, d.sidebarSide),
    width: oneOf(WIDTHS, raw.width, d.width),
    showOffline: typeof raw.showOffline === 'boolean' ? raw.showOffline : d.showOffline,
    // The old "Show Robux" switch becomes hiding Robux in the top bar.
    topbar: cleanTopbar(raw.topbar, raw.showRobux === false),
    searchWidth:
      typeof raw.searchWidth === 'number'
        ? Math.round(Math.min(SEARCH_MAX, Math.max(SEARCH_MIN, raw.searchWidth)))
        : d.searchWidth,
    logo: oneOf(LOGO_COLORS, raw.logo, d.logo),
    customLogo: isHex(raw.customLogo) ? raw.customLogo : d.customLogo,
    statusColors: Object.fromEntries(
      STATUSES.flatMap((s) => (isHex(raw.statusColors?.[s]) ? [[s, raw.statusColors![s]!]] : [])),
    ),
  };
}

/* ---------- Custom colors ---------- */

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (c: [number, number, number]) =>
  '#' +
  c
    .map((v) =>
      Math.round(Math.min(255, Math.max(0, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

/** Blend toward another color; t = 0 keeps the color, 1 becomes the other. */
const mix = (hex: string, other: string, t: number) => {
  const a = rgb(hex);
  const b = rgb(other);
  return toHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
};

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Flora's text is always light, so a custom background is darkened until it still reads well. */
export function safeBackground(hex: string): string {
  let bg = hex;
  for (let i = 0; i < 20 && luminance(bg) > 0.05; i++) bg = mix(bg, '#000000', 0.15);
  return bg;
}

/** Everything the theme needs from one accent color. */
function accentVars(hex: string): Record<string, string> {
  const [r, g, b] = rgb(hex);
  const light = luminance(hex) > 0.35;
  return {
    '--accent': hex,
    '--accent-hover': mix(hex, '#ffffff', 0.12),
    '--accent-strong': mix(hex, '#000000', 0.18),
    '--accent-soft': `rgb(${r} ${g} ${b} / 0.15)`,
    // Text on the dark background: lift dark accents so they stay readable.
    '--accent-text': luminance(hex) < 0.25 ? mix(hex, '#ffffff', 0.4) : mix(hex, '#ffffff', 0.15),
    '--on-accent': light ? mix(hex, '#000000', 0.85) : '#ffffff',
  };
}

/** Surfaces, borders and skeletons stepped up from one background color. */
function surfaceVars(hex: string): Record<string, string> {
  const bg = safeBackground(hex);
  return {
    '--bg': bg,
    '--surface': mix(bg, '#ffffff', 0.03),
    '--surface-2': mix(bg, '#ffffff', 0.06),
    '--surface-3': mix(bg, '#ffffff', 0.1),
    '--border': mix(bg, '#ffffff', 0.07),
    '--border-strong': mix(bg, '#ffffff', 0.13),
    '--skeleton': mix(bg, '#ffffff', 0.05),
  };
}

/** HSL of a color: hue in degrees, saturation and lightness 0–1. */
function hsl(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

/** The logo is drawn in Flora green; this is that green. */
const LOGO_GREEN = '#6cb317';

/**
 * A CSS filter that shifts the green logo to another color: rotate the hue,
 * then scale saturation and brightness. Close enough for a two-tone mark.
 */
export function logoFilter(target: string): string {
  const [h0, s0, l0] = hsl(LOGO_GREEN);
  const [h1, s1, l1] = hsl(target);
  const rot = Math.round(h1 - h0);
  const sat = s0 ? (s1 / s0).toFixed(2) : '1';
  const bright = l0 ? (l1 / l0).toFixed(2) : '1';
  return `hue-rotate(${rot}deg) saturate(${sat}) brightness(${bright})`;
}

const CUSTOM_VARS = [
  ...Object.keys(accentVars('#000000')),
  ...Object.keys(surfaceVars('#000000')),
  '--logo-filter',
  '--status-online',
  '--status-ingame',
  '--status-studio',
];

/* ---------- Store ---------- */

let current = load();
const listeners = new Set<() => void>();

const PRESET_ACCENTS: Record<string, string> = {
  flora: '#6cb317',
  ocean: '#3b9ae8',
  grape: '#9b6ef0',
  rose: '#e8618f',
  ember: '#e8823b',
  gold: '#d9b22b',
};

/** The accent color in use, as hex. */
export const currentAccent = (p: Prefs) =>
  p.accent === 'custom' ? p.customAccent : PRESET_ACCENTS[p.accent];

function apply(p: Prefs) {
  const el = document.documentElement;
  el.dataset.accent = p.accent;
  el.dataset.surface = p.surface;
  el.dataset.density = p.density;
  el.dataset.sidebarSide = p.sidebarSide;
  el.dataset.width = p.width;
  el.style.setProperty('--search-width', `${p.searchWidth}px`);
  for (const name of CUSTOM_VARS) el.style.removeProperty(name);
  const vars: Record<string, string> = {
    ...(p.accent === 'custom' ? accentVars(p.customAccent) : {}),
    ...(p.surface === 'custom' ? surfaceVars(p.customBg) : {}),
    ...Object.fromEntries(Object.entries(p.statusColors).map(([s, hex]) => [`--status-${s}`, hex])),
  };
  const logo = p.logo === 'custom' ? p.customLogo : p.logo === 'accent' ? currentAccent(p) : null;
  if (logo && logo.toLowerCase() !== LOGO_GREEN) vars['--logo-filter'] = logoFilter(logo);
  for (const [name, value] of Object.entries(vars)) el.style.setProperty(name, value);
}

/** Call once before the first render so there's no flash of the default theme. */
export function applyPrefs() {
  apply(current);
}

export function setPrefs(patch: Partial<Prefs>) {
  current = { ...current, ...patch };
  apply(current);
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Storage unavailable; the change still applies until reload.
  }
  listeners.forEach((fn) => fn());
}

export const resetPrefs = () => setPrefs(DEFAULT_PREFS);

/* ---------- Top bar edit mode (not saved: it's a moment, not a setting) ---------- */

let editingTopbar = false;
const editListeners = new Set<() => void>();

export function setTopbarEditing(on: boolean) {
  editingTopbar = on;
  editListeners.forEach((fn) => fn());
}

export function useTopbarEditing(): boolean {
  return useSyncExternalStore(
    (fn) => {
      editListeners.add(fn);
      return () => editListeners.delete(fn);
    },
    () => editingTopbar,
  );
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
}
