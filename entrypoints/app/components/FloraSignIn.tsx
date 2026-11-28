/**
 * Asking you to sign in to Flora: a slim banner under the top bar on every
 * page, and a bigger panel on pages that need it (Social).
 */
import { useState } from 'react';
import { FloraError, signIn } from '@/utils/flora';
import { useFlora } from '../flora';
import { Icon } from './Icon';

const HIDE_KEY = 'flora.signInBannerHiddenAt';
/** Hiding the banner lasts a week, then it asks once more. */
const HIDE_MS = 7 * 24 * 60 * 60 * 1000;

function useSignIn() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn();
    } catch (err) {
      // Closing the window isn't worth an error.
      if (!(err instanceof FloraError && err.message === 'Sign-in was cancelled.'))
        setError(err instanceof Error ? err.message : "Couldn't sign in. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

const hiddenRecently = () => {
  try {
    return Date.now() - Number(localStorage.getItem(HIDE_KEY) ?? 0) < HIDE_MS;
  } catch {
    return false;
  }
};

/** Under the top bar while you're not signed in to Flora. */
export function SignInBanner() {
  const { session } = useFlora();
  const [hidden, setHidden] = useState(hiddenRecently);
  const { busy, error, run } = useSignIn();
  if (session !== null || hidden) return null;

  const hide = () => {
    try {
      localStorage.setItem(HIDE_KEY, String(Date.now()));
    } catch {
      // Storage blocked: it just hides until the next reload.
    }
    setHidden(true);
  };

  return (
    <div className="signin-banner" role="region" aria-label="Sign in to Flora">
      <img src="/logo.png" alt="" width={22} height={22} />
      <p className="signin-banner-text">
        <strong>Sign in to Flora with Roblox</strong> to post on Social, set a status, and see your friends'
        statuses.
        {error && (
          <span className="signin-banner-error" role="alert">
            {' '}
            {error}
          </span>
        )}
      </p>
      <button className="button button-accent button-small" disabled={busy} onClick={run}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      <button
        className="signin-banner-close"
        onClick={hide}
        aria-label="Hide for a week"
        title="Hide for a week"
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

/** A whole-page prompt for pages that only work signed in. */
export function SignInPanel({ title, children }: { title: string; children: React.ReactNode }) {
  const { busy, error, run } = useSignIn();
  return (
    <section className="signin-panel">
      <img src="/logo.png" alt="" width={56} height={56} />
      <h1>{title}</h1>
      <p>{children}</p>
      <p className="muted">
        Roblox only tells Flora who you are. Your password and cookies never leave Roblox.
      </p>
      {error && (
        <p className="setting-error" role="alert">
          {error}
        </p>
      )}
      <button className="button button-accent" disabled={busy} onClick={run}>
        {busy ? 'Signing in…' : 'Sign in with Roblox'}
      </button>
    </section>
  );
}
