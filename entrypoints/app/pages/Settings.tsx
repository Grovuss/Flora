import { useEffect, useState } from 'react';
import { getRedirectsEnabled, setRedirectsEnabled } from '@/utils/redirects';
import { robloxUrl } from '@/utils/roblox';
import { cacheStats, clearItemCache, type CacheStats } from '@/utils/itemCache';
import {
  deleteFloraAccount,
  getSession,
  onSessionChange,
  refreshMe,
  setVisibility,
  signIn,
  signOut,
  type FloraSession,
  type Visibility,
} from '@/utils/flora';
import { ConfirmDialog } from '../components/Bulk';
import { Icon } from '../components/Icon';
import { useTitle } from '../hooks';
import {
  ACCENTS,
  setTopbarEditing,
  DEFAULT_STATUS_COLORS,
  LOGO_COLORS,
  STATUSES,
  type StatusKind,
  DEFAULT_PREFS,
  DENSITIES,
  SIDES,
  SURFACES,
  WIDTHS,
  resetPrefs,
  safeBackground,
  setPrefs,
  usePrefs,
  type Prefs,
} from '../prefs';

/** Swatch colors match layout.css; shown even before a theme is picked. */
const ACCENT_INFO: Record<Prefs['accent'], { label: string; color: string }> = {
  flora: { label: 'Flora', color: '#6cb317' },
  ocean: { label: 'Ocean', color: '#3b9ae8' },
  grape: { label: 'Grape', color: '#9b6ef0' },
  rose: { label: 'Rose', color: '#e8618f' },
  ember: { label: 'Ember', color: '#e8823b' },
  gold: { label: 'Gold', color: '#d9b22b' },
  custom: { label: 'Custom', color: '' },
};

const SURFACE_INFO: Record<Prefs['surface'], { label: string; color: string }> = {
  moss: { label: 'Moss', color: '#131513' },
  neutral: { label: 'Graphite', color: '#141414' },
  black: { label: 'Black', color: '#000000' },
  custom: { label: 'Custom', color: '' },
};

const STATUS_LABELS: Record<StatusKind, string> = {
  online: 'Online',
  ingame: 'In a game',
  studio: 'In Studio',
};

const LABELS: Record<string, string> = {
  original: 'Original',
  accent: 'Match accent',
  custom: 'Custom',
  comfortable: 'Comfortable',
  compact: 'Compact',
  left: 'Left',
  right: 'Right',
  centered: 'Centered',
  full: 'Full width',
  everyone: 'Everyone',
  friends: 'Friends',
  nobody: 'Nobody',
};

function Segmented<T extends string>({
  options,
  value,
  onChange,
  labelledBy,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  labelledBy: string;
}) {
  return (
    <div className="segmented setting-control" role="group" aria-labelledby={labelledBy}>
      {options.map((o) => (
        <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)}>
          {LABELS[o] ?? o}
        </button>
      ))}
    </div>
  );
}

function Swatches<T extends string>({
  options,
  info,
  value,
  onChange,
  labelledBy,
  custom,
  onCustom,
  customNote,
}: {
  options: readonly T[];
  info: Record<T, { label: string; color: string }>;
  value: T;
  onChange: (v: T) => void;
  labelledBy: string;
  /** The custom color; picking one selects "custom". */
  custom: string;
  onCustom: (hex: string) => void;
  customNote?: string;
}) {
  const isCustom = value === ('custom' as T);
  return (
    <div className="swatch-row">
      <div className="swatches" role="group" aria-labelledby={labelledBy}>
        {options
          .filter((o) => o !== 'custom')
          .map((o) => (
            <button
              key={o}
              type="button"
              className="swatch"
              aria-pressed={value === o}
              onClick={() => onChange(o)}
            >
              <span className="swatch-dot" style={{ background: info[o].color }} />
              {info[o].label}
            </button>
          ))}
        {/* The whole swatch is the picker: clicking it opens the browser's color picker. */}
        <label className="swatch swatch-custom" aria-pressed={isCustom} title="Pick any color">
          <span className="swatch-dot" style={{ background: custom }}>
            <input
              type="color"
              value={custom}
              aria-label="Custom color"
              onChange={(e) => onCustom(e.target.value)}
              onClick={() => onChange('custom' as T)}
            />
          </span>
          Custom
        </label>
      </div>
      {isCustom && (
        <label className="hex-field">
          <span className="muted small">Hex</span>
          <input
            className="text-input"
            defaultValue={custom}
            key={custom}
            maxLength={7}
            spellCheck={false}
            onBlur={(e) => {
              const v = e.target.value.trim();
              const hex = v.startsWith('#') ? v : `#${v}`;
              if (/^#[0-9a-f]{6}$/i.test(hex)) onCustom(hex.toLowerCase());
              else e.target.value = custom;
            }}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
          {customNote && <span className="muted small">{customNote}</span>}
        </label>
      )}
    </div>
  );
}

function Appearance() {
  const prefs = usePrefs();
  const changed = (Object.keys(DEFAULT_PREFS) as (keyof Prefs)[]).some(
    (k) => JSON.stringify(prefs[k]) !== JSON.stringify(DEFAULT_PREFS[k]),
  );
  return (
    <>
      <section className="settings-group" aria-labelledby="group-theme">
        <h2 id="group-theme">Theme</h2>
        <div className="setting setting-stacked">
          <div className="setting-text">
            <span className="setting-label" id="set-accent">
              Accent color
            </span>
            <span className="setting-help">Buttons, links, rings and highlights.</span>
          </div>
          <Swatches
            options={ACCENTS}
            info={ACCENT_INFO}
            value={prefs.accent}
            onChange={(accent) => setPrefs({ accent })}
            labelledBy="set-accent"
            custom={prefs.customAccent}
            onCustom={(customAccent) => setPrefs({ accent: 'custom', customAccent })}
          />
        </div>
        <div className="setting setting-stacked">
          <div className="setting-text">
            <span className="setting-label" id="set-surface">
              Background
            </span>
            <span className="setting-help">Black saves power on OLED screens.</span>
          </div>
          <Swatches
            options={SURFACES}
            info={SURFACE_INFO}
            value={prefs.surface}
            onChange={(surface) => setPrefs({ surface })}
            labelledBy="set-surface"
            custom={prefs.customBg}
            onCustom={(customBg) => setPrefs({ surface: 'custom', customBg })}
            customNote={
              safeBackground(prefs.customBg) !== prefs.customBg
                ? 'Darkened a little so text stays readable.'
                : undefined
            }
          />
        </div>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label" id="set-logo">
              Logo color
            </span>
            <span className="setting-help">
              Keep Flora green, follow your accent color, or pick any color.
            </span>
          </div>
          <div className="setting-control logo-control">
            <img className="flora-logo logo-preview" src="/logo.png" alt="" />
            <Segmented
              options={LOGO_COLORS}
              value={prefs.logo}
              onChange={(logo) => setPrefs({ logo })}
              labelledBy="set-logo"
            />
            {prefs.logo === 'custom' && (
              <label className="status-pick" title="Pick the logo color">
                <span className="status-pick-ring" style={{ ['--ring' as string]: prefs.customLogo }}>
                  <input
                    type="color"
                    value={prefs.customLogo}
                    aria-label="Logo color"
                    onChange={(e) => setPrefs({ customLogo: e.target.value })}
                  />
                </span>
                {prefs.customLogo}
              </label>
            )}
          </div>
        </div>
        <div className="setting setting-stacked">
          <div className="setting-text">
            <span className="setting-label" id="set-status">
              Status colors
            </span>
            <span className="setting-help">
              The rings and dots that show who's online, in a game or in Studio. Click one to change it.
            </span>
          </div>
          <div className="status-colors" role="group" aria-labelledby="set-status">
            {STATUSES.map((s) => {
              const color = prefs.statusColors[s] ?? DEFAULT_STATUS_COLORS[s];
              return (
                <label key={s} className="status-pick">
                  <span className="status-pick-ring" style={{ ['--ring' as string]: color }}>
                    <input
                      type="color"
                      value={color}
                      aria-label={`${STATUS_LABELS[s]} color`}
                      onChange={(e) =>
                        setPrefs({ statusColors: { ...prefs.statusColors, [s]: e.target.value } })
                      }
                    />
                  </span>
                  {STATUS_LABELS[s]}
                </label>
              );
            })}
            {Object.keys(prefs.statusColors).length > 0 && (
              <button
                className="button button-quiet button-small"
                onClick={() => setPrefs({ statusColors: {} })}
              >
                Reset colors
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="group-layout">
        <h2 id="group-layout">Layout</h2>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label" id="set-density">
              Density
            </span>
            <span className="setting-help">Compact fits more on screen.</span>
          </div>
          <Segmented
            options={DENSITIES}
            value={prefs.density}
            onChange={(density) => setPrefs({ density })}
            labelledBy="set-density"
          />
        </div>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label" id="set-side">
              Friends sidebar
            </span>
            <span className="setting-help">
              Which side it sits on. Press [ anywhere to collapse or expand it.
            </span>
          </div>
          <Segmented
            options={SIDES}
            value={prefs.sidebarSide}
            onChange={(sidebarSide) => setPrefs({ sidebarSide })}
            labelledBy="set-side"
          />
        </div>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label" id="set-width">
              Page width
            </span>
            <span className="setting-help">Full width uses the whole window on big screens.</span>
          </div>
          <Segmented
            options={WIDTHS}
            value={prefs.width}
            onChange={(width) => setPrefs({ width })}
            labelledBy="set-width"
          />
        </div>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label" id="set-offline">
              Show offline friends
            </span>
            <span className="setting-help">List them in the sidebar without pressing Show.</span>
          </div>
          <Switch
            checked={prefs.showOffline}
            onChange={(showOffline) => setPrefs({ showOffline })}
            labelledBy="set-offline"
          />
        </div>
      </section>

      <section className="settings-group" aria-labelledby="group-topbar">
        <h2 id="group-topbar">Top bar</h2>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Arrange the top bar</span>
            <span className="setting-help">
              Edit the bar itself: drag tabs, search, Robux and the rest where you want them, drag the edge of
              search to resize it, or hide what you don't use. Hiding Robux is handy when streaming.
            </span>
          </div>
          <div className="setting-control">
            <button
              className="button button-small"
              onClick={() => {
                window.scrollTo({ top: 0 });
                setTopbarEditing(true);
              }}
            >
              Arrange top bar
            </button>
          </div>
        </div>
      </section>

      {changed && (
        <div className="settings-foot">
          <button className="button button-quiet" onClick={resetPrefs}>
            Reset all appearance settings
          </button>
        </div>
      )}
    </>
  );
}

function Switch({
  checked,
  onChange,
  disabled,
  labelledBy,
  describedBy,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  labelledBy: string;
  describedBy?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" />
    </button>
  );
}

export function Settings() {
  useTitle('Settings');
  const [redirects, setRedirects] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    getRedirectsEnabled().then(setRedirects, () => setRedirects(true));
  }, []);

  const toggleRedirects = async (next: boolean) => {
    setSaving(true);
    setError(false);
    try {
      await setRedirectsEnabled(next);
      setRedirects(next);
    } catch (err) {
      console.error('[Flora] Could not change redirects', err);
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  const version = browser.runtime.getManifest().version;

  return (
    <div className="settings">
      <h1>Settings</h1>

      <Appearance />

      <FloraAccount />

      <section className="settings-group" aria-labelledby="group-browsing">
        <h2 id="group-browsing">Browsing</h2>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label" id="set-redirects">
              Open roblox.com in Flora
            </span>
            <span className="setting-help" id="set-redirects-help">
              Roblox links open here instead. Sign-in, purchases and account settings always stay on Roblox.
            </span>
            {error && (
              <span className="setting-error" role="alert">
                That didn't save. Try again, or reload Flora from chrome://extensions.
              </span>
            )}
          </div>
          <Switch
            checked={redirects ?? true}
            onChange={toggleRedirects}
            disabled={redirects === null || saving}
            labelledBy="set-redirects"
            describedBy="set-redirects-help"
          />
        </div>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Roblox.com</span>
            <span className="setting-help">Open the regular Roblox home page once.</span>
          </div>
          <a className="button button-quiet" href={robloxUrl('/home')}>
            <Icon name="external" size={16} />
            Open
          </a>
        </div>
        <ItemCacheSetting />
      </section>

      <section className="settings-group" aria-labelledby="group-about">
        <h2 id="group-about">About</h2>
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Flora {version}</span>
            <span className="setting-help">
              Turning Roblox into the social platform it wishes it was. Not affiliated with Roblox
              Corporation.
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

/** How much the item cache holds, with a way to empty it. */
function ItemCacheSetting() {
  const [stats, setStats] = useState<CacheStats | null>(null);
  const [clearing, setClearing] = useState(false);
  const refresh = () => void cacheStats().then(setStats);
  useEffect(refresh, []);
  const size =
    stats?.modelBytes != null ? ` · ${(stats.modelBytes / 1024 / 1024).toFixed(1)} MB on disk` : '';
  return (
    <div className="setting">
      <div className="setting-text">
        <span className="setting-label">Item cache</span>
        <span className="setting-help">
          Avatar items, prices, thumbnails and 3D models kept on this computer so the Marketplace and Avatar
          pages open fast.{' '}
          {stats
            ? `${stats.items.toLocaleString()} items, ${stats.models.toLocaleString()} models${size}.`
            : 'Counting…'}
        </span>
      </div>
      <button
        className="button button-quiet"
        disabled={clearing || !stats || (stats.items === 0 && stats.models === 0)}
        onClick={async () => {
          setClearing(true);
          await clearItemCache();
          setClearing(false);
          refresh();
        }}
      >
        {clearing ? 'Clearing…' : 'Clear'}
      </button>
    </div>
  );
}

const VISIBILITIES: readonly Visibility[] = ['everyone', 'friends', 'nobody'];

/** Sign in with Roblox for Flora's own social features (statuses). */
function FloraAccount() {
  const [session, setSession] = useState<FloraSession | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    getSession().then((s) => {
      setSession(s);
      if (s) refreshMe().catch(() => {});
    });
    return onSessionChange(setSession);
  }, []);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-group" aria-labelledby="group-flora">
      <h2 id="group-flora">Flora account</h2>
      {session === undefined ? null : !session ? (
        <div className="setting">
          <div className="setting-text">
            <span className="setting-label">Sign in with Roblox</span>
            <span className="setting-help">
              Turns on custom statuses your friends can see. Roblox only tells Flora who you are; your
              password and cookies never leave Roblox.
            </span>
            {error && (
              <span className="setting-error" role="alert">
                {error}
              </span>
            )}
          </div>
          <button className="button" disabled={busy} onClick={() => run(signIn)}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </div>
      ) : (
        <>
          <div className="setting">
            <div className="setting-text">
              <span className="setting-label">
                {session.user.displayName} <span className="muted">@{session.user.username}</span>
              </span>
              <span className="setting-help">Signed in to Flora's social features.</span>
              {error && (
                <span className="setting-error" role="alert">
                  {error}
                </span>
              )}
            </div>
            <button className="button button-quiet" disabled={busy} onClick={() => run(signOut)}>
              Sign out
            </button>
          </div>
          <div className="setting">
            <div className="setting-text">
              <span className="setting-label" id="set-visibility">
                Who sees your status
              </span>
              <span className="setting-help">
                Friends means people who are your friends on Roblox and use Flora.
              </span>
            </div>
            <Segmented
              options={VISIBILITIES}
              value={session.user.visibility}
              onChange={(v) => run(() => setVisibility(v))}
              labelledBy="set-visibility"
            />
          </div>
          <div className="setting">
            <div className="setting-text">
              <span className="setting-label">Delete my Flora data</span>
              <span className="setting-help">
                Removes your status, friend list and account from Flora's server.
              </span>
            </div>
            <button className="button button-quiet" disabled={busy} onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          </div>
        </>
      )}
      {confirmDelete && (
        <ConfirmDialog
          title="Delete your Flora data?"
          body="Your status, friend list and Flora account are removed from Flora's server right away. Your Roblox account isn't affected. You can sign in again later."
          confirmLabel="Delete"
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            void run(deleteFloraAccount);
          }}
        />
      )}
    </section>
  );
}
