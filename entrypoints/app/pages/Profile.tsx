import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  getAvatars,
  getFavoriteGames,
  getFollowerCount,
  getFollowingCount,
  getFriendCount,
  getGameScreenshots,
  getHeadshots,
  getPresences,
  getUser,
  getUserGames,
  getUsernameHistory,
  playUrl,
  robloxUrl,
  type UserSummary,
} from '@/utils/roblox';
import { backgroundUrl } from '@/utils/flora';
import { Avatar, presenceStatus } from '../components/Avatar';
import { BannerEdit, BioEdit, SaveBar, StatusEdit, useProfileEdit } from '../components/ProfileEdit';
import { ProfileActions } from '../components/ProfileActions';
import { FloraBadge, ThoughtBubble, useFloraProfile } from '../flora';
import { Mentions } from '../components/Mentions';
import { Icon } from '../components/Icon';
import { ErrorState, Skeleton } from '../components/States';
import { formatCompact, formatDate } from '../format';
import { statusOf } from '../friends';
import { useAsync, useTitle } from '../hooks';
import { PROFILE_TABS, profilePath, to, type ProfileTab } from '../router';
import {
  BadgesTab,
  CreationsTab,
  FavoritesTab,
  FriendsTab,
  GroupsTab,
  InventoryTab,
  usePeople,
} from './ProfileTabs';
import { ProfileOverview } from './ProfileLayout';
import { ProfileSocial } from './Social';
import { StaffTools } from '../components/StaffTools';

const TAB_LABEL: Record<ProfileTab, string> = {
  about: 'Overview',
  social: 'Social',
  creations: 'Creations',
  badges: 'Badges',
  groups: 'Groups',
  favorites: 'Favorites',
  inventory: 'Inventory',
  friends: 'Friends',
};

async function loadProfile(userId: number) {
  const [user, headshots, presences, friends, followers, following, pastNames] = await Promise.all([
    getUser(userId),
    getHeadshots([userId], '420x420'),
    getPresences([userId]).catch(() => new Map()),
    getFriendCount(userId).catch(() => null),
    getFollowerCount(userId).catch(() => null),
    getFollowingCount(userId).catch(() => null),
    getUsernameHistory(userId).catch(() => [] as string[]),
  ]);
  return {
    user,
    headshot: headshots.get(userId),
    presence: presences.get(userId),
    counts: { friends, followers, following },
    pastNames,
  };
}

/** Roblox has no profile banners, so borrow a screenshot from their best game or top favorite. */
async function loadBanner(userId: number): Promise<string | null> {
  const made = await getUserGames(userId).catch(() => []);
  const source = made[0] ?? (await getFavoriteGames(userId).catch(() => []))[0];
  if (!source) return null;
  const shots = await getGameScreenshots(source.id).catch(() => []);
  return shots[0] ?? null;
}

const STATUS_TEXT = { online: 'Online', ingame: 'In a game', studio: 'In Studio' } as const;

/** A few friends under the avatar, with a link to the full tab. */
function SideFriends({
  userId,
  isMe,
  total,
  onSeeAll,
}: {
  userId: number;
  isMe: boolean;
  total: number | null;
  onSeeAll: () => void;
}) {
  const people = usePeople(userId, 'friends', isMe);
  const list = people.data ?? [];
  if (people.error || (people.data && list.length === 0)) return null;

  return (
    <section className="side-section">
      <div className="side-head">
        <h2>Friends</h2>
        <button className="side-link" onClick={onSeeAll}>
          See all{total !== null ? ` ${formatCompact(total)}` : ''}
        </button>
      </div>
      <div className="side-friends">
        {people.loading &&
          Array.from({ length: 8 }, (_, i) => <Skeleton key={i} height={52} width={52} round />)}
        {list.slice(0, 8).map((f) => (
          <a key={f.id} className="side-friend" href={to(`/users/${f.id}/profile`)} title={f.displayName}>
            <Avatar src={f.headshot} name={f.displayName} size={52} status={statusOf(f)} />
            <span>{f.displayName}</span>
          </a>
        ))}
      </div>
    </section>
  );
}

export function Profile({
  userId,
  initialTab,
  me,
}: {
  userId: number;
  initialTab: ProfileTab;
  me: UserSummary | null | undefined;
}) {
  const state = useAsync(() => loadProfile(userId), [userId]);
  const flora = useFloraProfile(userId);
  const backgroundId = flora?.backgroundId ?? null;
  const custom = useAsync(async () => (backgroundId ? backgroundUrl(backgroundId) : null), [backgroundId]);
  // Only borrow a game screenshot once we know they haven't picked a background.
  const wantsGameBanner = flora !== undefined && (!backgroundId || (!custom.loading && !custom.data));
  const banner = useAsync(
    async () => (wantsGameBanner ? loadBanner(userId) : null),
    [userId, wantsGameBanner],
  );
  const bannerSrc = custom.data ?? banner.data;
  /** Your bio right after you changed it here, before Roblox's copy catches up. */
  const [savedBio, setSavedBio] = useState<string | null>(null);
  useEffect(() => setSavedBio(null), [userId]);
  const avatar = useAsync(async () => (await getAvatars([userId], '720x720')).get(userId), [userId]);
  const [tab, setTab] = useState<ProfileTab>(initialTab);
  const tabRefs = useRef<Partial<Record<ProfileTab, HTMLButtonElement | null>>>({});
  useTitle(state.data?.user.displayName);

  // A new link to another tab of the same profile (e.g. from roblox.com).
  useEffect(() => setTab(initialTab), [initialTab]);

  const selectTab = (next: ProfileTab, focus = false) => {
    setTab(next);
    // Keep the URL shareable without triggering a page change.
    history.replaceState(null, '', to(profilePath(userId, next)));
    if (focus) tabRefs.current[next]?.focus();
  };

  // Social only shows for people who use Flora (or when a link opened it directly).
  const tabs = PROFILE_TABS.filter((t) => t !== 'social' || !!flora || tab === 'social');

  const onTabKey = (e: KeyboardEvent) => {
    const i = tabs.indexOf(tab);
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    selectTab(tabs[(i + step + tabs.length) % tabs.length], true);
  };

  const seeAllFriends = () => {
    selectTab('friends');
    tabRefs.current.friends?.scrollIntoView({ block: 'nearest' });
  };

  const data = state.data;
  const bio = savedBio ?? data?.user.description ?? '';
  const isMe = me?.id === userId;
  const edit = useProfileEdit({ myId: userId, profile: flora, bio, onBioSaved: setSavedBio });
  const editing = isMe && edit.editing;
  useEffect(() => edit.stop(), [userId]);

  const startEditing = () => {
    edit.begin();
    // The sections live on the Overview tab.
    if (tab !== 'about') selectTab('about');
  };

  const path = profilePath(userId);
  if (state.error) return <ErrorState path={path} what="this profile" />;

  const status = presenceStatus(data?.presence?.userPresenceType);
  const inGamePlace = status === 'ingame' ? data?.presence?.placeId : null;
  const where = data?.presence?.lastLocation;
  const statusText =
    status === 'ingame' && where
      ? `Playing ${where}`
      : status === 'studio' && where
        ? `Editing ${where}`
        : status && STATUS_TEXT[status];

  return (
    <div className={`profile${editing ? ' is-editing' : ''}`}>
      {editing ? (
        <BannerEdit edit={edit} fallback={banner.data ?? bannerSrc} />
      ) : (
        <div className={`profile-banner${custom.data ? ' is-custom' : ''}`}>
          {bannerSrc && <img src={bannerSrc} alt="" />}
        </div>
      )}

      <div className="profile-wrap">
        <header className="profile-top">
          <div className="profile-photo-wrap">
            <div className={'profile-photo' + (status ? ` ring-${status}` : '')}>
              {data?.headshot ? <img src={data.headshot} alt="" /> : <Skeleton height="100%" round />}
            </div>
            {editing && edit.signedIn ? (
              <StatusEdit edit={edit} />
            ) : (
              <ThoughtBubble userId={userId} place="profile" />
            )}
          </div>
          <div className="profile-titles">
            {data ? (
              <>
                <h1 className="profile-name">
                  {data.user.displayName}
                  {data.user.hasVerifiedBadge && (
                    <span className="verified" title="Verified">
                      <Icon name="verified" size={20} />
                    </span>
                  )}
                  <FloraBadge userId={userId} size={24} showUsers />
                </h1>
                <p className="profile-handle">
                  <span>@{data.user.name}</span>
                  {statusText && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className={`profile-status status-text-${status}`}>
                        <span className={`status-dot status-${status}`} aria-hidden="true" />
                        {statusText}
                      </span>
                    </>
                  )}
                </p>
              </>
            ) : (
              <>
                <Skeleton height={34} width={220} />
                <Skeleton height={16} width={140} />
              </>
            )}
          </div>
          {data && (
            <div className="profile-actions">
              {inGamePlace && !isMe && (
                <a className="button button-accent" href={playUrl(inGamePlace, data.presence?.gameId)}>
                  Join game
                </a>
              )}
              {isMe ? (
                !editing && (
                  <button className="button button-accent" onClick={startEditing}>
                    <Icon name="edit" size={16} />
                    Edit profile
                  </button>
                )
              ) : me ? (
                <>
                  <ProfileActions myId={me.id} userId={userId} name={data.user.displayName} />
                  {flora && <StaffTools userId={userId} name={data.user.displayName} rank={flora.rank} />}
                </>
              ) : (
                <a className="button button-quiet" href={robloxUrl(path)}>
                  View on Roblox
                </a>
              )}
            </div>
          )}
        </header>

        <div className="profile-layout">
          <aside className="profile-side">
            {data && (
              <>
                {editing ? (
                  <BioEdit edit={edit} />
                ) : (
                  bio.trim() && (
                    <p className="profile-bio">
                      <Mentions text={bio.trim()} />
                    </p>
                  )
                )}
                <div className="profile-facts">
                  <p className="profile-counts">
                    {(['friends', 'followers', 'following'] as const).map((key) =>
                      data.counts[key] === null ? null : (
                        <span key={key}>
                          <strong>{formatCompact(data.counts[key]!)}</strong> {key}
                        </span>
                      ),
                    )}
                  </p>
                  <p className="profile-meta">
                    <span>Joined {formatDate(data.user.created)}</span>
                    {data.pastNames.length > 0 && (
                      <span className="past-names" title={`Previously: ${data.pastNames.join(', ')}`}>
                        {data.pastNames.length} previous {data.pastNames.length === 1 ? 'name' : 'names'}
                      </span>
                    )}
                  </p>
                </div>
              </>
            )}

            <section className="side-section">
              <div className="side-head">
                <h2>Avatar</h2>
                {isMe && (
                  <a className="side-link side-link-accent" href={to('/my/avatar')}>
                    Change outfit
                  </a>
                )}
              </div>
              <figure className="side-avatar">
                {avatar.data ? <img src={avatar.data} alt="Full-body avatar" /> : <Skeleton height="100%" />}
              </figure>
            </section>

            <SideFriends
              userId={userId}
              isMe={isMe}
              total={data?.counts.friends ?? null}
              onSeeAll={seeAllFriends}
            />
          </aside>

          <div className="profile-main">
            <div className="tabs" role="tablist" aria-label="Profile sections" onKeyDown={onTabKey}>
              {tabs.map((t) => (
                <button
                  key={t}
                  ref={(el) => {
                    tabRefs.current[t] = el;
                  }}
                  role="tab"
                  id={`tab-${t}`}
                  className="tab"
                  aria-selected={tab === t}
                  aria-controls="profile-panel"
                  tabIndex={tab === t ? 0 : -1}
                  onClick={() => selectTab(t)}
                >
                  {TAB_LABEL[t]}
                </button>
              ))}
            </div>

            <div className="tab-panel" role="tabpanel" id="profile-panel" aria-labelledby={`tab-${tab}`}>
              {tab === 'about' && (
                <ProfileOverview
                  userId={userId}
                  isMe={isMe}
                  layout={flora?.layout}
                  edit={
                    editing
                      ? {
                          layout: edit.draft.layout,
                          onChange: (layout) => edit.set({ layout }),
                          signedIn: edit.signedIn,
                        }
                      : undefined
                  }
                />
              )}
              {tab === 'social' && <ProfileSocial userId={userId} usesFlora={flora} />}
              {tab === 'creations' && <CreationsTab userId={userId} />}
              {tab === 'favorites' && <FavoritesTab userId={userId} />}
              {tab === 'groups' && <GroupsTab userId={userId} />}
              {tab === 'inventory' && <InventoryTab userId={userId} />}
              {tab === 'badges' && <BadgesTab userId={userId} />}
              {tab === 'friends' && (
                <FriendsTab
                  userId={userId}
                  isMe={isMe}
                  counts={data?.counts ?? { friends: null, followers: null, following: null }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
      {editing && <SaveBar edit={edit} />}
    </div>
  );
}
