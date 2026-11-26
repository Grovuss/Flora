import { Fragment } from 'react';
import { getHeadshots, getUsersByName, type UserSummary } from '@/utils/roblox';
import { useAsync } from '../hooks';
import { to } from '../router';

/**
 * "@name" where the @ starts a word (so emails don't count). Roblox usernames
 * are 3–20 letters, digits or underscores.
 */
const MENTION = /(^|[^\w@])@([A-Za-z0-9_]{3,20})(?![\w@])/g;

/**
 * Text with every @username that's a real Roblox account shown as a chip
 * (headshot + display name) linking to that profile. Unknown names stay plain text.
 */
export function Mentions({ text }: { text: string }) {
  const names = [...new Set([...text.matchAll(MENTION)].map((m) => m[2].toLowerCase()))];
  const users = useAsync(async () => {
    if (!names.length) return new Map<string, UserSummary & { headshot?: string }>();
    const found = await getUsersByName(names);
    const faces = await getHeadshots(
      [...found.values()].map((u) => u.id),
      '48x48',
    ).catch(() => new Map<number, string>());
    return new Map([...found].map(([k, u]) => [k, { ...u, headshot: faces.get(u.id) }]));
  }, [names.join(',')]);
  if (!names.length || !users.data?.size) return <>{text}</>;

  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(MENTION)) {
    const user = users.data.get(m[2].toLowerCase());
    if (!user) continue;
    const at = m.index! + m[1].length;
    parts.push(text.slice(last, at));
    parts.push(
      <a key={at} className="mention" href={to(`/users/${user.id}/profile`)} title={user.displayName}>
        <span className="mention-face">{user.headshot && <img src={user.headshot} alt="" />}</span>@
        {user.name}
      </a>,
    );
    last = at + 1 + m[2].length;
  }
  parts.push(text.slice(last));
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>{p}</Fragment>
      ))}
    </>
  );
}
