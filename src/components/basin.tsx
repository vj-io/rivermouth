import lines from '../../config/river-lines.json';
import { layLine, toPath, type Course, type Frame, type XY } from './river-geo';

const COURSES = lines as Record<string, Course>;
/**
 * Both rivers in their true places, with the lake they share above them. We hold no shoreline for the
 * lake, so none is drawn: it is the water the two mouths open into.
 */
export function basin(f: Frame) {
  const all: Course = { lengthKm: 1, gauges: [], line: [...COURSES.maumee.line, ...COURSES.cuyahoga.line, [-83.4, 42.05], [-81.0, 42.05]] };
  const { project } = layLine(all, f);
  const river = (slug: string) => {
    const c = COURSES[slug], pts = c.line.map(([x, y]) => project(x, y)) as XY[];
    return { slug, d: toPath(pts), mouth: pts[pts.length - 1], start: pts[0] };
  };
  return { project, rivers: ['maumee', 'cuyahoga'].map(river) };
}

export function BasinGlyph({ className = '' }: { className?: string }) {
  const f = { w: 150, h: 60, top: 4, right: 6, bottom: 4, left: 6 }, b = basin(f);
  const lake = b.project(-82.2, 42.0);
  return (
    <svg viewBox="0 0 150 60" className={className} aria-hidden="true">
      {b.rivers.map((r) => (
        <g key={r.slug} fill="none" strokeLinejoin="round" strokeLinecap="round">
          <path d={`M${r.mouth.join(' ')}Q${(r.mouth[0] + lake[0]) / 2} ${lake[1] + 6} ${lake.join(' ')}`} stroke="var(--color-shoal)" strokeWidth="14" />
          <path d={r.d} stroke="var(--color-river)" strokeWidth="1.6" />
          <circle cx={r.mouth[0]} cy={r.mouth[1]} r="2.6" fill="var(--color-river)" />
        </g>
      ))}
    </svg>
  );
}
