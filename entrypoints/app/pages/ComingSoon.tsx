import { OpenOnRoblox } from '../components/States';
import { useTitle } from '../hooks';

export function ComingSoon({ title, path }: { title: string; path: string }) {
  useTitle(title);
  return (
    <div className="notice">
      <img className="flora-logo" src="/logo.png" alt="" width={72} height={72} />
      <h2>{title} isn't in Flora yet</h2>
      <p>It's on the way. Until then, you can open it on Roblox.</p>
      <OpenOnRoblox path={path} />
    </div>
  );
}
