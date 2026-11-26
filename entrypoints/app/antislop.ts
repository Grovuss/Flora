import { useEffect, useState } from 'react';
import { checkThumbnail, getAntiSlop, onAntiSlopChange, type Verdict } from '@/utils/antislop';

/** Whether anti-slop is switched on (and has a key), kept in sync with Settings. */
export function useAntiSlopOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => getAntiSlop().then((s) => setOn(s.enabled && !!s.apiKey), () => setOn(false));
    read();
    return onAntiSlopChange(read);
  }, []);
  return on;
}

/**
 * Filters a list of games down to the first `count` whose thumbnails aren't
 * AI-generated. Only those are checked, so each row costs at most `count`
 * checks plus one per game it hides. Games whose check is still running
 * come back in `pending`, so their thumbnail can stay blank until cleared.
 */
export function useSlopFilter<T extends { universeId: number }>(
  games: T[],
  covers: Map<number, string> | undefined,
  count: number,
) {
  const on = useAntiSlopOn();
  const [verdicts, setVerdicts] = useState<Map<string, Verdict | null>>(new Map());

  const urlOf = (g: T) => covers?.get(g.universeId);
  const flagged = (g: T) => {
    const url = urlOf(g);
    return !!url && verdicts.get(url)?.ai === true;
  };

  const visible = on ? games.filter((g) => !flagged(g)) : games;
  const shown = visible.slice(0, count);
  const hidden = games.length - visible.length;

  const wanted = on ? shown.map(urlOf).filter((u): u is string => !!u && !verdicts.has(u)) : [];
  const wantedKey = wanted.join('|');

  useEffect(() => {
    let alive = true;
    for (const url of wanted) {
      checkThumbnail(url).then((v) => {
        if (alive) setVerdicts((m) => new Map(m).set(url, v));
      });
    }
    return () => {
      alive = false;
    };
  }, [wantedKey]);

  const pending = new Set(
    on ? shown.filter((g) => urlOf(g) && !verdicts.has(urlOf(g)!)).map((g) => g.universeId) : [],
  );

  return { shown, hidden, pending, total: visible.length };
}
