import { loginUrl, robloxUrl } from '@/utils/roblox';
import { Icon } from './Icon';

export function Skeleton({
  height = 16,
  width = '100%',
  round = false,
}: {
  height?: number | string;
  width?: number | string;
  round?: boolean;
}) {
  return <span className="skeleton" style={{ height, width, borderRadius: round ? 999 : undefined }} />;
}

export function OpenOnRoblox({ path, label = 'Open on Roblox.com' }: { path: string; label?: string }) {
  return (
    <a className="button button-quiet" href={robloxUrl(path)}>
      <Icon name="external" size={16} />
      {label}
    </a>
  );
}

export function ErrorState({ path, what = 'this page' }: { path: string; what?: string }) {
  return (
    <div className="notice">
      <h2>Couldn't load {what}</h2>
      <p>Roblox didn't answer the way Flora expected. It may be down, or this may not exist.</p>
      <OpenOnRoblox path={path} />
    </div>
  );
}

export function SignedOut() {
  return (
    <div className="notice">
      <img className="flora-logo" src="/logo.png" alt="" width={72} height={72} />
      <h2>Sign in to Roblox</h2>
      <p>Flora uses your Roblox login in this browser. Sign in on Roblox, then come back.</p>
      <a className="button button-accent" href={loginUrl}>
        Sign in on Roblox.com
      </a>
    </div>
  );
}
