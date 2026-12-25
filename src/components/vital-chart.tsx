'use client';
/** Seven days of one measure, with the band it usually keeps to. The table under it says the same in words. */
import { useState } from 'react';
import type { Vital, VitalState } from '@/lib/types';
import { levels, num, shortDay, when } from './format';

const W = 600, H = 150, HOUR = 3_600_000;
export interface Mark { from: string; to: string; state: VitalState }

export function VitalChart({ vital: v, name, from, to, marks }: { vital: Vital; name: string; from: number; to: number; marks: Mark[] }) {
  const [at, setAt] = useState<number | null>(null);
  const s = v.series;
  const values = s.map((p) => p[1]).concat(v.baseline ? [v.baseline.low, v.baseline.high] : []);
  const [lo, hi] = [Math.min(...values), Math.max(...values)], pad = (hi - lo) * 0.08 || 1;
  // A measure that is never below zero gets no level below zero.
  const axis = levels(lo < 0 ? lo - pad : Math.max(0, lo - pad), hi + pad);
  const X = (t: string | number) => +(((typeof t === 'number' ? t : Date.parse(t)) - from) / (to - from) * W).toFixed(1);
  const Y = (n: number) => +(H - ((n - lo + pad) / (hi - lo + 2 * pad)) * H).toFixed(1);
  // A silence of more than three hours is shown as a gap, never drawn across.
  const d = s.map(([t, n], i) => `${i && Date.parse(t) - Date.parse(s[i - 1][0]) <= 3 * HOUR ? 'L' : 'M'}${X(t)} ${Y(n)}`).join('');
  const i = at ?? s.length - 1, [t, n] = s[i];
  const midnights: number[] = [];
  for (let m = Math.ceil(from / (24 * HOUR)) * 24 * HOUR; m < to; m += 24 * HOUR) midnights.push(m);
  const nearest = (x: number) => s.reduce((best, p, j) => (Math.abs(X(p[0]) - x) < Math.abs(X(s[best][0]) - x) ? j : best), 0);
  const text = `${num(n, v.code)} ${v.unit}, ${when(t)}`;
  return (
    <div className="grid grid-cols-[3rem_minmax(0,1fr)]">
      <div className="relative text-13 text-ink-soft" aria-hidden="true">
        {axis.map((l) => <span key={l.v} data-level={l.v} className="absolute right-1.5 -translate-y-1/2 leading-none" style={{ top: `${(Y(l.v) / H) * 100}%` }}>{l.label}</span>)}
      </div>
      <div
        role="slider" tabIndex={0} aria-label={`${name} over the last 7 days`} aria-valuemin={0} aria-valuemax={s.length - 1} aria-valuenow={i} aria-valuetext={text}
        className="relative cursor-crosshair border-b border-ink"
        onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); setAt(nearest(((e.clientX - b.left) / b.width) * W)); }}
        onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const to = { ArrowLeft: i - 1, ArrowDown: i - 1, ArrowRight: i + 1, ArrowUp: i + 1, PageDown: i - 24, PageUp: i + 24, Home: 0, End: s.length - 1 }[e.key];
          if (to !== undefined) { e.preventDefault(); setAt(Math.max(0, Math.min(s.length - 1, to))); }
        }}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-24 w-full md:h-32" aria-hidden="true">
          {v.baseline && <rect x="0" width={W} y={Y(v.baseline.high)} height={Math.max(1, Y(v.baseline.low) - Y(v.baseline.high))} fill="var(--color-shoal)" />}
          {v.baseline && <line x1="0" x2={W} y1={Y(v.baseline.median)} y2={Y(v.baseline.median)} stroke="var(--color-river)" strokeWidth="1" strokeDasharray="2 5" vectorEffect="non-scaling-stroke" />}
          {axis.map((l) => <line key={l.v} x1="0" x2={W} y1={Y(l.v)} y2={Y(l.v)} stroke="var(--color-shoal-2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
          {midnights.map((m) => <line key={m} x1={X(m)} x2={X(m)} y1="0" y2={H} stroke="var(--color-shoal-2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
          <path d={d} fill="none" stroke="var(--color-river)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {marks.map((m) => <rect key={m.from} x={Math.max(0, X(m.from))} width={Math.max(4, X(m.to) - Math.max(0, X(m.from)))} y={H - 7} height="7" fill={m.state === 'unexplained' ? 'var(--color-magenta)' : 'var(--color-silt)'} />)}
          {at !== null && <line x1={X(t)} x2={X(t)} y1="0" y2={H} stroke="var(--color-ink)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
        </svg>
        <span aria-hidden="true" className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-ink" style={{ left: `${(X(t) / W) * 100}%`, top: `${(Y(n) / H) * 100}%` }} />
      </div>
      <div className="relative col-start-2 h-5 overflow-hidden text-13 text-ink-soft" aria-hidden="true">
        {midnights.map((m, j) => <span key={m} className={`absolute whitespace-nowrap pl-1 ${j % 2 ? 'max-sm:hidden' : ''}`} style={{ left: `${(X(m) / W) * 100}%` }}>{X(m) < W * 0.86 && shortDay(new Date(m).toISOString())}</span>)}
      </div>
      <p className="col-start-2 flex flex-wrap justify-between gap-x-6 text-15" aria-hidden="true"><span>{text}</span><span className="text-ink-soft max-md:hidden">This week {num(Math.min(...s.map((p) => p[1])), v.code)} to {num(Math.max(...s.map((p) => p[1])), v.code)}</span></p>
    </div>
  );
}

/** The same week as words: each day's lowest and highest reading. */
export function DayTable({ vital: v, name }: { vital: Vital; name: string }) {
  const days = new Map<string, number[]>();
  for (const [t, n] of v.series) { const k = t.slice(0, 10); days.set(k, [...(days.get(k) ?? []), n]); }
  return (
    <details className="ml-12 text-15">
      <summary className="text-river underline underline-offset-2">Day by day</summary>
      <table className="mt-2 w-full max-w-sm text-left">
        <caption className="sr-only">{name}, lowest and highest hourly reading each day, in {v.unit}</caption>
        <thead><tr className="border-b border-ink"><th scope="col">Day (UTC)</th><th scope="col" className="text-right">Lowest</th><th scope="col" className="text-right">Highest</th></tr></thead>
        <tbody>{[...days].map(([k, ns]) => <tr key={k} className="border-b border-shoal-2"><th scope="row" className="font-normal">{shortDay(k)}</th><td className="text-right">{num(Math.min(...ns), v.code)}</td><td className="text-right">{num(Math.max(...ns), v.code)}</td></tr>)}</tbody>
      </table>
    </details>
  );
}
