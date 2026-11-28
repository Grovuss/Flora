import { useEffect, useState } from 'react';
import { startHeartbeat } from '@/utils/heartbeat';
import { warmOwnedItems } from '@/utils/itemCache';
import { getAuthenticatedUser } from '@/utils/roblox';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LaunchToast } from './components/LaunchToast';
import { Sidebar } from './components/Sidebar';
import { ErrorState, SignedOut, Skeleton } from './components/States';
import { Topbar } from './components/Topbar';
import { CartProvider } from './cart';
import { FloraProvider } from './flora';
import { FriendsProvider } from './friends';
import { useAsync } from './hooks';
import { ComingSoon } from './pages/ComingSoon';
import { Discover } from './pages/Discover';
import { Friends } from './pages/Friends';
import { Game } from './pages/Game';
import { Messages } from './pages/Messages';
import { Chat } from './pages/Chat';
import { ChatWatchProvider } from './chatWatch';
import { SocialWatchProvider } from './socialWatch';
import { Marketplace } from './pages/Marketplace';
import { Item } from './pages/Item';
import { Avatar } from './pages/Avatar';
import { Communities } from './pages/Communities';
import { BadgePage, EventPage, PassPage } from './pages/Details';
import { Robux } from './pages/Robux';
import { Trades } from './pages/Trades';
import { Home } from './pages/Home';
import { Profile } from './pages/Profile';
import { Search } from './pages/Search';
import { Settings } from './pages/Settings';
import { Social } from './pages/Social';
import { SignInBanner } from './components/FloraSignIn';
import { useRoute } from './router';

const COLLAPSE_KEY = 'flora.sidebarCollapsed';

/** Sidebar collapsed state, remembered per browser (best effort). */
function useCollapsed() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggle = () =>
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      } catch {
        // Storage unavailable; the choice just won't persist.
      }
      return next;
    });
  return [collapsed, toggle] as const;
}

export function App() {
  const { path, route } = useRoute();
  const me = useAsync(getAuthenticatedUser, []);
  // undefined while loading, null when signed out
  const meValue = me.loading ? undefined : (me.data ?? null);

  // Once you're signed in and the page has settled, quietly cache your items and their models.
  const myId = me.data?.id;
  useEffect(() => {
    if (!myId) return;
    const t = window.setTimeout(() => void warmOwnedItems(myId), 5000);
    return () => window.clearTimeout(t);
  }, [myId]);
  // Shows you online on Roblox while you're using Flora, like Roblox's own site does.
  useEffect(() => (myId ? startHeartbeat() : undefined), [myId]);
  const [collapsed, toggleCollapsed] = useCollapsed();
  const hasSidebar = meValue !== null;

  // Block body on purpose: newer Chrome returns a Promise from scrollTo, and
  // React treats anything an effect returns as its cleanup function.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);

  const page = () => {
    switch (route.name) {
      case 'home':
        if (me.loading) return <Skeleton height={56} width={360} />;
        if (me.error) return <ErrorState path={path} what="your account" />;
        if (!me.data) return <SignedOut />;
        return <Home me={me.data} />;
      case 'game':
        return <Game key={route.placeId} placeId={route.placeId} path={path} me={meValue} />;
      case 'profile':
        return <Profile key={route.userId} userId={route.userId} initialTab={route.tab} me={meValue} />;
      case 'friends':
        return <Friends key={route.tab} me={meValue} initialTab={route.tab} />;
      case 'messages':
        return <Messages key={route.tab} me={meValue} initialTab={route.tab} />;
      case 'chat':
        return (
          <Chat
            key={route.userId ?? route.conversationId ?? 'list'}
            me={meValue}
            withUser={route.userId}
            conversationId={route.conversationId}
          />
        );
      case 'settings':
        return <Settings />;
      case 'discover':
        return <Discover />;
      case 'search':
        return <Search key={route.query} query={route.query} initialTab={route.tab} />;
      case 'avatar':
        return <Avatar me={meValue} />;
      case 'marketplace':
        return <Marketplace />;
      case 'item':
        return (
          <Item key={`${route.itemType}:${route.id}`} itemType={route.itemType} id={route.id} me={meValue} />
        );
      case 'communities':
        return <Communities me={meValue} groupId={route.groupId} view={route.view} />;
      case 'trades':
        return <Trades me={meValue} />;
      case 'robux':
        return <Robux me={meValue} />;
      case 'badge':
        return <BadgePage key={route.id} id={route.id} me={meValue} />;
      case 'pass':
        return <PassPage key={route.id} id={route.id} me={meValue} />;
      case 'event':
        return <EventPage key={route.id} id={route.id} me={meValue} />;
      case 'myInventory':
        return meValue ? (
          <Profile key={meValue.id} userId={meValue.id} initialTab="inventory" me={meValue} />
        ) : (
          <ComingSoon title="Inventory" path={path} />
        );
      case 'social':
        return <Social view={route.view} />;
      case 'soon':
        return <ComingSoon title={route.title} path={path} />;
    }
  };

  return (
    <FriendsProvider me={meValue}>
      <ChatWatchProvider me={meValue}>
        <FloraProvider>
          <SocialWatchProvider
            onNotificationsPage={route.name === 'social' && route.view.page === 'notifications'}
          >
            <CartProvider me={meValue}>
              <div
                className={`shell${hasSidebar ? '' : ' no-sidebar'}${collapsed ? ' sidebar-collapsed' : ''}`}
              >
                {hasSidebar && <Sidebar collapsed={collapsed} onToggle={toggleCollapsed} />}
                <div className="center">
                  <Topbar
                    path={path}
                    me={meValue}
                    showBrand={!hasSidebar}
                    sidebar={hasSidebar ? { collapsed, onToggle: toggleCollapsed } : undefined}
                  />
                  {meValue && route.name !== 'social' && <SignInBanner />}
                  <main className="page">
                    <ErrorBoundary resetKey={path}>{page()}</ErrorBoundary>
                  </main>
                </div>
              </div>
              <LaunchToast />
            </CartProvider>
          </SocialWatchProvider>
        </FloraProvider>
      </ChatWatchProvider>
    </FriendsProvider>
  );
}
