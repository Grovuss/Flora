import { PresenceType } from '@/utils/roblox';

export type Status = 'online' | 'ingame' | 'studio' | undefined;

export function presenceStatus(type: number | undefined): Status {
  if (type === PresenceType.Online) return 'online';
  if (type === PresenceType.InGame) return 'ingame';
  if (type === PresenceType.InStudio) return 'studio';
  return undefined;
}

/** Round avatar; presence shows as a colored ring around it. */
export function Avatar({
  src,
  name,
  size = 48,
  status,
}: {
  src?: string;
  name: string;
  size?: number;
  status?: Status;
}) {
  return (
    <span className={`avatar${status ? ` ring ring-${status}` : ''}`} style={{ width: size, height: size }}>
      {src ? (
        <img src={src} alt="" loading="lazy" />
      ) : (
        <span className="avatar-fallback" style={{ fontSize: size * 0.4 }}>
          {(name || '?').slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}
