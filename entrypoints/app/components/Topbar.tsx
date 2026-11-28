import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useChatWatch } from '../chatWatch';
import { getHeadshots, getInbox, getRobux, robloxUrl, type UserSummary } from '@/utils/roblox';
import { formatCompact, formatNumber } from '../format';
import { useAsync } from '../hooks';
import { NOTIFICATIONS_PATH, SETTINGS_PATH, SOCIAL_PATH, sectionOf, to } from '../router';
import { useSocialWatch } from '../socialWatch';
import { useFlora } from '../flora';
import { CartButton } from '../cart';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { SearchBox } from './SearchBox';
import { isSpacer, usePrefs, useTopbarEditing, type TopbarItem } from '../prefs';
import { BarTray, EditItem, SearchResizer, useBarDrag } from './TopbarEditor';

/** Top-bar sections. Their order and place in the bar come from Settings. */
export const TABS: Record<
  Extract<TopbarItem, `tab:${string}`>,
  { section: string; label: string; href: string; external?: boolean }
> = {
  'tab:home': { section: 'home', label: 'Home', href: to('/home') },
  'tab:discover': { section: 'discover', label: 'Games', href: to('/charts') },
  'tab:social': { section: 'social', label: 'Social', href: to(SOCIAL_PATH) },
  'tab:avatar': { section: 'avatar', label: 'Avatar', href: to('/my/avatar') },
  'tab:catalog': { section: 'catalog', label: 'Marketplace', href: to('/catalog') },
  'tab:create': {
    section: 'create',
    label: 'Create',
    href: 'https://create.roblox.com/dashboard/creations',
    external: true,
  },
  'tab:communities': { section: 'communities', label: 'Communities', href: to('/communities') },
};

/** Names for every top-bar item, for Settings. */
export const TOPBAR_LABELS: Record<TopbarItem, string> = {
  ...Object.fromEntries(Object.entries(TABS).map(([id, t]) => [id, t.label])),
  search: 'Search',
  notifications: 'Social notifications',
  requests: 'Friends & requests',
  mail: 'Messages',
  trades: 'Trade offers',
  cart: 'Cart',
  robux: 'Robux',
  back: 'Back',
  forward: 'Forward',
  settings: 'Settings',
  account: 'Account',
} as Record<TopbarItem, string>;

const REFRESH_MS = 60_000;

/**
 * A value that stays fresh: loaded once, then again every minute and whenever
 * you come back to the tab. The last value stays on screen while it reloads.
 */
function useLive<T>(load: () => Promise<T>, key: unknown): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    let alive = true;
    const run = () =>
      load().then(
        (v) => alive && setValue(v),
        () => undefined,
      );
    run();
    const onVisible = () => document.visibilityState === 'visible' && run();
    const timer = window.setInterval(run, REFRESH_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return value;
}

/** Exact up to 99,999 so small balances read precisely; compact above that. */
const formatRobux = (n: number) => (n < 100_000 ? formatNumber(n) : formatCompact(n));

/** Robux balance; opens Flora's Robux page. */
function RobuxCount({ me }: { me: UserSummary }) {
  const robux = useLive(() => getRobux(me.id), me.id);
  if (robux === undefined) return null;
  return (
    <a className="topbar-chip robux" href={to('/transactions')} title={`${formatNumber(robux)} Robux`}>
      <Icon name="robux" size={17} />
      <span>{formatRobux(robux)}</span>
    </a>
  );
}

/** An icon link with a count badge when there's something waiting. */
function InboxLink({
  icon,
  label,
  count,
  href,
}: {
  icon: 'friend-add' | 'mail' | 'trade' | 'bell';
  label: string;
  count: number | null;
  href: string;
}) {
  const n = count ?? 0;
  const text = n ? `${label}: ${formatNumber(n)}` : label;
  return (
    <a className="topbar-icon" href={href} aria-label={text} title={text}>
      <Icon name={icon} size={19} />
      {n > 0 && <span className="topbar-badge">{n > 99 ? '99+' : n}</span>}
    </a>
  );
}

function AccountMenu({ me }: { me: UserSummary }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const headshot = useAsync(async () => (await getHeadshots([me.id])).get(me.id), [me.id]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="account" ref={root}>
      <button
        className="account-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar src={headshot.data} name={me.displayName} size={34} />
      </button>
      {open && (
        <div className="menu" role="menu" onClick={() => setOpen(false)}>
          <div className="menu-head">
            <span className="menu-name">{me.displayName}</span>
            <span className="menu-handle">@{me.name}</span>
          </div>
          <a role="menuitem" className="menu-item" href={to(`/users/${me.id}/profile`)}>
            <Icon name="avatar" size={18} />
            Your profile
          </a>
          <a role="menuitem" className="menu-item" href={to(SETTINGS_PATH)}>
            <Icon name="settings" size={18} />
            Settings
          </a>
          <a role="menuitem" className="menu-item" href={robloxUrl('/home')}>
            <Icon name="external" size={18} />
            Roblox.com
          </a>
        </div>
      )}
    </div>
  );
}

export function Topbar({
  path,
  me,
  showBrand,
  sidebar,
}: {
  /** Collapse state of the friends sidebar, when there is one. */
  sidebar?: { collapsed: boolean; onToggle: () => void };
  path: string;
  me: UserSummary | null | undefined;
  showBrand: boolean;
}) {
  const active = sectionOf(path);
  const layout = usePrefs().topbar;
  const editing = useTopbarEditing();
  const drag = useBarDrag(TOPBAR_LABELS);
  const chatUnread = useChatWatch().unread;
  const socialUnseen = useSocialWatch().unseen;
  const flora = useFlora().session;
  const inbox = useLive(() => (me ? getInbox() : Promise.resolve(null)), me?.id);

  const item = (id: TopbarItem) => {
    if (id.startsWith('tab:')) {
      const t = TABS[id as keyof typeof TABS];
      return (
        <a
          className="nav-tab"
          href={t.href}
          aria-current={active === t.section ? 'page' : undefined}
          {...(t.external ? { target: '_blank', rel: 'noreferrer' } : {})}
        >
          {t.label}
        </a>
      );
    }
    switch (id) {
      case 'search':
        return <SearchBox path={path} />;
      case 'notifications':
        return (
          (flora || editing) && (
            <InboxLink
              icon="bell"
              label="Mentions and replies"
              count={socialUnseen}
              href={to(NOTIFICATIONS_PATH)}
            />
          )
        );
      case 'requests':
        return (
          (inbox || editing) && (
            <InboxLink
              icon="friend-add"
              label="Friend requests"
              count={inbox?.friendRequests ?? 0}
              href={to('/users/friends?tab=requests')}
            />
          )
        );
      case 'mail':
        return (
          (inbox || editing) && (
            <InboxLink
              icon="mail"
              label="Messages"
              count={(inbox?.messages ?? 0) + chatUnread}
              href={to(chatUnread || !inbox?.messages ? '/chat' : '/my/messages')}
            />
          )
        );
      case 'trades':
        return (
          (!!inbox?.trades || editing) && (
            <InboxLink icon="trade" label="Trade offers" count={inbox?.trades ?? 0} href={to('/trades')} />
          )
        );
      case 'back':
      case 'forward':
        return (
          <button
            type="button"
            className="topbar-icon"
            aria-label={id === 'back' ? 'Back' : 'Forward'}
            title={id === 'back' ? 'Back (Alt+Left)' : 'Forward (Alt+Right)'}
            onClick={() => (id === 'back' ? history.back() : history.forward())}
          >
            <Icon name={id} size={19} />
          </button>
        );
      case 'settings':
        return (
          <a
            className="topbar-icon"
            href={to(SETTINGS_PATH)}
            aria-label="Flora settings"
            title="Flora settings"
            aria-current={active === 'settings' ? 'page' : undefined}
          >
            <Icon name="gear" size={19} />
          </a>
        );
      case 'cart':
        return me && <CartButton />;
      case 'robux':
        return me && <RobuxCount me={me} />;
      case 'account':
        return me && <AccountMenu me={me} />;
    }
  };

  return (
    <header className={`topbar${editing ? ' is-editing' : ''}`}>
      {sidebar && (
        <button
          className="sidebar-toggle"
          onClick={sidebar.onToggle}
          aria-label={sidebar.collapsed ? 'Expand friends sidebar' : 'Collapse friends sidebar'}
          aria-expanded={!sidebar.collapsed}
          title={`${sidebar.collapsed ? 'Expand' : 'Collapse'} friends ( [ )`}
        >
          <Icon name="sidebar" size={20} />
        </button>
      )}
      {showBrand && (
        <a className="topbar-brand" href={to('/home')} aria-label="Flora home">
          <img className="flora-logo" src="/logo.png" alt="" width={30} height={30} />
        </a>
      )}
      <div className="topbar-items" {...(editing ? drag.areaProps('bar') : {})}>
        {layout.bar.map((id) =>
          editing ? (
            <EditItem key={id} slot={id} drag={drag} extra={id === 'search' ? <SearchResizer /> : undefined}>
              {isSpacer(id)
                ? 'Spacer'
                : item(id) || <span className="bar-edit-placeholder">{TOPBAR_LABELS[id]}</span>}
            </EditItem>
          ) : isSpacer(id) ? (
            <span
              key={id}
              className={`topbar-spacer${layout.sizes?.[id] !== undefined ? ' is-sized' : ''}`}
              style={
                layout.sizes?.[id] !== undefined
                  ? ({ '--spacer-width': `${layout.sizes[id]}px` } as CSSProperties)
                  : undefined
              }
              aria-hidden="true"
            />
          ) : (
            <Fragment key={id}>{item(id)}</Fragment>
          ),
        )}
      </div>
      {editing && <BarTray drag={drag} labels={TOPBAR_LABELS} />}
    </header>
  );
}
