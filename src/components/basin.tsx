import lines from '../../config/river-lines.json';
import { layLine, toPath, type Course, type Frame, type XY } from './river-geo';

const COURSES = lines as Record<string, Course>;
/**
 * Both rivers in their true places, with the lake they share above them. We hold no shoreline for the
 * lake, so none is claimed: its colour starts at the two mouths and fades out.
 */
export function basin(f: Frame) {
  const all: Course = { lengthKm: 1, gauges: [], line: [...COURSES.maumee.line, ...COURSES.cuyahoga.line, [-83.4, 42.15], [-81.0, 42.15]] };
  const { project } = layLine(all, f);
  const river = (slug: string) => {
    const pts: XY[] = COURSES[slug].line.map(([x, y]) => project(x, y));
    return { slug, d: toPath(pts), mouth: pts[pts.length - 1] };
  };
  const rivers = ['maumee', 'cuyahoga'].map(river), [a, b] = rivers.map((r) => r.mouth), [left, top] = project(-83.05, 42.15);
  return { project, rivers, lake: `M${a.join(' ')}Q${(a[0] + b[0]) / 2} ${(a[1] + b[1]) / 2 + f.h * 0.05} ${b.join(' ')}L${f.w} ${(b[1] * 2 + top) / 3}L${f.w} ${top}L${left} ${top}Z` };
}

export function BasinGlyph({ className = '' }: { className?: string }) {
  const b = basin({ w: 150, h: 66, top: 4, right: 6, bottom: 4, left: 6 });
  return (
    <svg viewBox="0 0 150 66" className={className} aria-hidden="true">
      <path d={b.lake} fill="var(--color-shoal)" />
      {b.rivers.map((r) => (
        <g key={r.slug}>
          <path d={r.d} fill="none" strokeLinejoin="round" strokeLinecap="round" stroke="var(--color-river)" strokeWidth="1.6" />
          <circle cx={r.mouth[0]} cy={r.mouth[1]} r="2.6" fill="var(--color-river)" />
        </g>
      ))}
    </svg>
  );
}

const NAMES: Record<string, { name: string; at: [number, number]; anchor: 'start' | 'middle' | 'end' }> = {
  maumee: { name: 'Maumee River', at: [-84.0, 41.12], anchor: 'middle' }, cuyahoga: { name: 'Cuyahoga River', at: [-81.78, 41.2], anchor: 'end' },
};
/** The network as a chart: which water runs into which, and which has written ahead lately. */
export function BasinChart({ w, h, font, writing, className }: { w: number; h: number; font: number; writing: string[]; className: string }) {
  const b = basin({ w, h, top: 6, right: font, bottom: font, left: 6 }), s = w / 1200, id = `lake${w}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={className} aria-hidden="true">
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--color-shoal)" stopOpacity="0" /><stop offset="0.45" stopColor="var(--color-shoal)" /></linearGradient></defs>
      <path d={b.lake} fill={`url(#${id})`} />
      {b.rivers.map((r) => (
        <g key={r.slug} fill="none" strokeLinejoin="round" strokeLinecap="round">
          <path d={r.d} stroke="var(--color-shoal)" strokeWidth={30 * s + 8} />
          <path d={r.d} stroke="var(--color-river)" strokeWidth={7 * s + 1.5} />
          <path d={r.d} stroke="#fff" strokeOpacity="0.75" strokeWidth={1.6 * s + 0.4} strokeDasharray="12 34" className="flowing" />
          <circle cx={r.mouth[0]} cy={r.mouth[1]} r={9 * s + 2} fill="#fff" stroke={writing.includes(r.slug) ? 'var(--color-magenta)' : 'var(--color-ink)'} strokeWidth={3} />
        </g>
      ))}
      <g className="water" fill="var(--color-river)">
        <text x={b.project(-82.35, 41.86)[0]} y={b.project(-82.35, 41.86)[1]} textAnchor="middle" fontSize={font * 3} letterSpacing={font * 0.15}>Lake Erie</text>
        {b.rivers.map((r) => { const n = NAMES[r.slug], [x, y] = b.project(...n.at); return <text key={r.slug} x={x} y={y} textAnchor={n.anchor} fontSize={font * 1.7}>{n.name}</text>; })}
        <text x={b.project(-84.78, 40.8)[0]} y={b.project(-84.78, 40.8)[1]} fontSize={font * 1.15}>St. Marys River</text>
      </g>
      <g fontSize={font} fontWeight="600" fill="var(--color-ink)">
        <text x={b.rivers[0].mouth[0] - 16 * s - 6} y={b.rivers[0].mouth[1] - 10 * s - 4} textAnchor="end">Toledo</text>
        <text x={b.rivers[1].mouth[0] - 16 * s - 6} y={b.rivers[1].mouth[1] + font * 1.7} textAnchor="end">Cleveland</text>
      </g>
    </svg>
  );
}
