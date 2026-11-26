import { to } from '../router';
import { formatCompact } from '../format';

export function GameCard({
  placeId,
  name,
  icon,
  visits,
}: {
  placeId: number;
  name: string;
  icon?: string;
  visits?: number;
}) {
  return (
    <a className="game-card" href={to(`/games/${placeId}`)}>
      <span className="game-card-icon">{icon && <img src={icon} alt="" loading="lazy" />}</span>
      <span className="game-card-name">{name}</span>
      {visits !== undefined && <span className="game-card-meta">{formatCompact(visits)} visits</span>}
    </a>
  );
}

/** Wide card with a screenshot, used for "Jump back in". */
export function CoverCard({
  placeId,
  name,
  cover,
  meta,
}: {
  placeId: number;
  name: string;
  cover?: string;
  meta?: string;
}) {
  return (
    <a className="cover-card" href={to(`/games/${placeId}`)}>
      <span className="cover">{cover && <img src={cover} alt="" loading="lazy" />}</span>
      <span className="cover-name">{name}</span>
      {meta && <span className="cover-meta">{meta}</span>}
    </a>
  );
}

export function GameGrid({ children }: { children: React.ReactNode }) {
  return <div className="game-grid">{children}</div>;
}
