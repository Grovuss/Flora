import { useEffect, useRef, useState } from 'react';
import {
  acceptFriendRequest,
  blockUser,
  isBlocked,
  unblockUser,
  follow,
  getFriendshipStatus,
  isFollowing,
  robloxUrl,
  sendFriendRequest,
  unfollow,
  unfriend,
  type FriendshipStatus,
} from '@/utils/roblox';
import { friendsChanged } from '../friends';
import { ConfirmDialog } from './Bulk';

/** Friend, follow and "more" buttons on someone else's profile. */
export function ProfileActions({ myId, userId, name }: { myId: number; userId: number; name: string }) {
  const [friendship, setFriendship] = useState<FriendshipStatus | null>(null);
  const [following, setFollowing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<'friend' | 'follow' | null>(null);
  /** Roblox wanted a captcha (or refused): send them to Roblox for that one action. */
  const [onRoblox, setOnRoblox] = useState<'friend' | 'follow' | null>(null);
  const [menu, setMenu] = useState(false);
  const [confirmUnfriend, setConfirmUnfriend] = useState(false);
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState<boolean | null>(null);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const profileOnRoblox = robloxUrl(`/users/${userId}/profile`);

  useEffect(() => {
    let alive = true;
    setFriendship(null);
    setFollowing(null);
    setOnRoblox(null);
    getFriendshipStatus(myId, userId).then(
      (s) => alive && setFriendship(s),
      () => alive && setFriendship('NotFriends'),
    );
    setBlocked(null);
    isBlocked(userId).then(
      (b) => alive && setBlocked(b),
      () => alive && setBlocked(false),
    );
    isFollowing(userId).then(
      (f) => alive && setFollowing(f),
      () => alive && setFollowing(false),
    );
    return () => {
      alive = false;
    };
  }, [myId, userId]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

  const act = async (kind: 'friend' | 'follow', fn: () => Promise<unknown>, after: () => void) => {
    setBusy(kind);
    try {
      await fn();
      after();
    } catch {
      setOnRoblox(kind);
    } finally {
      setBusy(null);
    }
  };

  const friendButton = () => {
    if (onRoblox === 'friend') {
      return (
        <a className="button button-quiet" href={profileOnRoblox} title="Roblox wants to check it's you">
          Finish on Roblox
        </a>
      );
    }
    switch (friendship) {
      case null:
        return (
          <button className="button button-quiet" disabled>
            Add friend
          </button>
        );
      case 'Friends':
        return <span className="profile-chip">Friends</span>;
      case 'RequestSent':
        return (
          <button className="button button-quiet" disabled>
            Request sent
          </button>
        );
      case 'RequestReceived':
        return (
          <button
            className="button button-accent"
            disabled={busy === 'friend'}
            onClick={() =>
              act(
                'friend',
                () => acceptFriendRequest(userId),
                () => {
                  setFriendship('Friends');
                  friendsChanged();
                },
              )
            }
          >
            {busy === 'friend' ? 'Accepting…' : 'Accept request'}
          </button>
        );
      case 'NotFriends':
        return (
          <button
            className="button button-accent"
            disabled={busy === 'friend'}
            onClick={() =>
              act(
                'friend',
                () => sendFriendRequest(userId),
                () => setFriendship('RequestSent'),
              )
            }
          >
            {busy === 'friend' ? 'Sending…' : 'Add friend'}
          </button>
        );
    }
  };

  const followButton = () => {
    if (onRoblox === 'follow') {
      return (
        <a className="button button-quiet" href={profileOnRoblox} title="Roblox wants to check it's you">
          Follow on Roblox
        </a>
      );
    }
    return (
      <button
        className="button button-quiet"
        aria-pressed={!!following}
        disabled={following === null || busy === 'follow'}
        onClick={() =>
          following
            ? act(
                'follow',
                () => unfollow(userId),
                () => setFollowing(false),
              )
            : act(
                'follow',
                () => follow(userId),
                () => setFollowing(true),
              )
        }
      >
        {following ? 'Following' : 'Follow'}
      </button>
    );
  };

  return (
    <>
      {friendButton()}
      {friendship === 'Friends' && (
        <a className="button button-quiet" href={`#/chat/${userId}`}>
          Message
        </a>
      )}
      {followButton()}
      <div className="menu-wrap" ref={menuRef}>
        <button
          className="button button-quiet button-icon"
          aria-label="More"
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu((v) => !v)}
        >
          ⋯
        </button>
        {menu && (
          <div className="menu" role="menu">
            <button
              role="menuitem"
              className="menu-item"
              onClick={async () => {
                await navigator.clipboard
                  .writeText(`https://www.roblox.com/users/${userId}/profile`)
                  .catch(() => {});
                setCopied(true);
                window.setTimeout(() => {
                  setCopied(false);
                  setMenu(false);
                }, 900);
              }}
            >
              {copied ? 'Link copied' : 'Copy profile link'}
            </button>
            {friendship === 'Friends' && (
              <button
                role="menuitem"
                className="menu-item menu-item-danger"
                onClick={() => {
                  setMenu(false);
                  setConfirmUnfriend(true);
                }}
              >
                Unfriend
              </button>
            )}
            <button
              role="menuitem"
              className="menu-item menu-item-danger"
              disabled={blocked === null}
              onClick={() => {
                setMenu(false);
                setBlockError(null);
                if (blocked) {
                  void unblockUser(userId).then(
                    () => setBlocked(false),
                    () => setBlockError("Roblox didn't unblock them. Try again."),
                  );
                } else setConfirmBlock(true);
              }}
            >
              {blocked ? 'Unblock' : 'Block'}
            </button>
            {/* Reports go through Roblox's own safety form; there's no API for them. */}
            <a
              role="menuitem"
              className="menu-item"
              href={robloxUrl(`/abusereport/userprofile?id=${userId}`)}
              target="_blank"
              rel="noreferrer"
            >
              Report on Roblox
            </a>
          </div>
        )}
      </div>
      {blockError && (
        <span className="setting-error small" role="alert">
          {blockError}
        </span>
      )}
      {confirmBlock && (
        <ConfirmDialog
          title={`Block ${name}?`}
          body="They can't message you, chat with you, join your games or see you online. Blocking also unfriends them."
          confirmLabel="Block"
          danger
          onCancel={() => setConfirmBlock(false)}
          onConfirm={() => {
            setConfirmBlock(false);
            void blockUser(userId).then(
              () => {
                setBlocked(true);
                if (friendship === 'Friends') setFriendship('NotFriends');
                friendsChanged();
              },
              () => setBlockError("Roblox didn't block them. Try again."),
            );
          }}
        />
      )}
      {confirmUnfriend && (
        <ConfirmDialog
          title={`Unfriend ${name}?`}
          body="You'll stop seeing each other in your friends lists. You can send a new request later."
          confirmLabel="Unfriend"
          danger
          onCancel={() => setConfirmUnfriend(false)}
          onConfirm={() => {
            setConfirmUnfriend(false);
            void act(
              'friend',
              () => unfriend(userId),
              () => {
                setFriendship('NotFriends');
                friendsChanged();
              },
            );
          }}
        />
      )}
    </>
  );
}
