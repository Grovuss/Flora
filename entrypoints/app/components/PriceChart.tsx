import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon';

interface Point {
  date: string;
  price: number;
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const short = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 10_000
      ? `${Math.round(n / 1000)}K`
      : n.toLocaleString();

/** Even, readable steps for the price axis (e.g. 0, 100K, 200K, 300K). */
function ticks(max: number): number[] {
  const raw = max / 3;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  return [0, step, step * 2, step * 3].filter((t) => t <= max * 1.15 || t === 0);
}

/**
 * A limited's sale price over time: one 2px line, a recessive grid, and a
 * crosshair with the day's price on hover. "Table" shows the same numbers.
 */
export function PriceChart({ points }: { points: Point[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const height = 200;
  const pad = { top: 12, right: 12, bottom: 24, left: 52 };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { path, xs, ys, yTicks, top } = useMemo(() => {
    const max = Math.max(...points.map((p) => p.price));
    const yTicks = ticks(max);
    const top = Math.max(max, yTicks[yTicks.length - 1]);
    const t0 = new Date(points[0].date).getTime();
    const t1 = new Date(points[points.length - 1].date).getTime();
    const w = width - pad.left - pad.right;
    const h = height - pad.top - pad.bottom;
    const xs = points.map((p) =>
      t1 === t0 ? pad.left + w / 2 : pad.left + ((new Date(p.date).getTime() - t0) / (t1 - t0)) * w,
    );
    const ys = points.map((p) => pad.top + h - (p.price / top) * h);
    const path = xs.map((x, i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${ys[i].toFixed(1)}`).join('');
    return { path, xs, ys, yTicks, top };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, width]);

  const h = height - pad.top - pad.bottom;
  const onMove = (e: React.PointerEvent) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
    setHover(best);
  };
  const first = points[0];
  const last = points[points.length - 1];

  return (
    <div className="price-chart" ref={box}>
      <div className="price-chart-head">
        <span className="muted small">
          {day(first.date)} – {day(last.date)} · {points.length} days with sales
        </span>
        <button className="button button-quiet button-small" onClick={() => setTable((t) => !t)}>
          {table ? 'Chart' : 'Table'}
        </button>
      </div>
      {table ? (
        <div className="price-table-wrap">
          <table className="price-table">
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col">Average sale</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map((p) => (
                <tr key={p.date}>
                  <td>{day(p.date)}</td>
                  <td>{p.price.toLocaleString()} Robux</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          className="price-chart-plot"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={`Average sale price from ${day(first.date)} to ${day(last.date)}, latest ${last.price.toLocaleString()} Robux`}
        >
          <svg width={width} height={height} aria-hidden="true">
            {yTicks.map((t) => {
              const y = pad.top + h - (t / top) * h;
              return (
                <g key={t}>
                  <line className="price-chart-grid" x1={pad.left} x2={width - pad.right} y1={y} y2={y} />
                  <text className="price-chart-label" x={pad.left - 8} y={y + 4} textAnchor="end">
                    {short(t)}
                  </text>
                </g>
              );
            })}
            <text className="price-chart-label" x={pad.left} y={height - 6}>
              {day(first.date)}
            </text>
            <text className="price-chart-label" x={width - pad.right} y={height - 6} textAnchor="end">
              {day(last.date)}
            </text>
            <path className="price-chart-line" d={path} />
            {hover !== null && (
              <>
                <line
                  className="price-chart-cross"
                  x1={xs[hover]}
                  x2={xs[hover]}
                  y1={pad.top}
                  y2={pad.top + h}
                />
                <circle className="price-chart-dot" cx={xs[hover]} cy={ys[hover]} r={5} />
              </>
            )}
          </svg>
          {hover !== null && (
            <div
              className="price-chart-tip"
              style={{
                left: Math.min(Math.max(xs[hover], 70), width - 70),
                top: Math.max(ys[hover] - 12, 0),
              }}
            >
              <span className="muted small">{day(points[hover].date)}</span>
              <b>
                <Icon name="robux" size={13} />
                {points[hover].price.toLocaleString()}
              </b>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
