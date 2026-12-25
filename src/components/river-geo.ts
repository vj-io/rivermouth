/** The river line as geometry: projection, positions along the course, and where soundings go. Pure. */
export type XY = [number, number];
export interface Course { lengthKm: number; gauges: { site: string; km: number }[]; line: number[][] }
export interface Frame { w: number; h: number; top: number; right: number; bottom: number; left: number }

// Trigonometry differs in the last digit between Node and browsers, and the server's drawing must match the browser's.
const cut = ([x, y]: XY, p = 100): XY => [Math.round(x * p) / p, Math.round(y * p) / p];
const R = 6371.0088, rad = (d: number) => (d * Math.PI) / 180;
export function kmBetween([a, b]: number[], [c, d]: number[]): number {
  const h = Math.sin(rad(d - b) / 2) ** 2 + Math.cos(rad(b)) * Math.cos(rad(d)) * Math.sin(rad(c - a) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Water is assumed to move at this speed when a past reading is placed on the line. A rough guide, and the page says so. */
export const DRIFT_KM_PER_HOUR = 0.6 * 3.6;

export interface Line {
  lengthKm: number;
  project: (lon: number, lat: number) => XY;
  at: (km: number) => XY;
  /** unit normal of the river's general direction, to the right of the flow on screen */
  normal: (km: number) => XY;
  slice: (from: number, to: number) => XY[];
}
/** Lays a course into a frame. Longitude is scaled by the cosine of the middle latitude, so shapes and distances are true. */
export function layLine(course: Course, f: Frame): Line {
  const xs = course.line.map((p) => p[0]), ys = course.line.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const k = Math.cos(rad((y0 + y1) / 2));
  const s = Math.min((f.w - f.left - f.right) / ((x1 - x0) * k), (f.h - f.top - f.bottom) / (y1 - y0));
  const project = (lon: number, lat: number): XY => cut([f.left + (lon - x0) * k * s, f.top + (y1 - lat) * s]);
  const pts = course.line.map(([lon, lat]) => project(lon, lat));

  const run = [0];
  for (let i = 1; i < course.line.length; i++) run.push(run[i - 1] + kmBetween(course.line[i - 1], course.line[i]));
  // The stored line is simplified, so it is a little short. Stretch it back to the measured length.
  const stretch = course.lengthKm / run[run.length - 1];
  const kms = run.map((r) => r * stretch);

  const at = (km: number): XY => {
    const q = Math.max(0, Math.min(course.lengthKm, km));
    let i = 1;
    while (i < kms.length - 1 && kms[i] < q) i++;
    const t = (q - kms[i - 1]) / (kms[i] - kms[i - 1] || 1);
    return cut([pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])]);
  };
  const normal = (km: number): XY => {
    const [a, b] = [at(km - 9), at(km + 9)];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return cut([-(b[1] - a[1]) / d, (b[0] - a[0]) / d], 1e4);
  };
  const slice = (from: number, to: number): XY[] => [at(from), ...pts.filter((_, i) => kms[i] > from && kms[i] < to), at(to)];
  return { lengthKm: course.lengthKm, project, at, normal, slice };
}

export const toPath = (pts: XY[]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');

/** A calm curve beside the river for its name to sit on. Give it upstream to downstream, or the other way where that reads left to right. */
export function nameCurve(line: Line, from: number, to: number, offset: number): XY[] {
  const pts: XY[] = [];
  for (let km = Math.min(from, to); km <= Math.max(from, to); km += 6) {
    let x = 0, y = 0, n = 0;
    for (let d = -24; d <= 24; d += 6) { const p = line.at(km + d); x += p[0]; y += p[1]; n++; }
    const [a, b] = [line.at(km - 30), line.at(km + 30)], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    pts.push([x / n - ((b[1] - a[1]) / d) * offset, y / n + ((b[0] - a[0]) / d) * offset]);
  }
  return from > to ? pts.reverse() : pts;
}
export function toCurve(pts: XY[]): string {
  let d = `M${pts[0].map((v) => v.toFixed(1)).join(' ')}`;
  for (let i = 1; i < pts.length - 1; i++) d += `Q${pts[i].map((v) => v.toFixed(1)).join(' ')} ${((pts[i][0] + pts[i + 1][0]) / 2).toFixed(1)} ${((pts[i][1] + pts[i + 1][1]) / 2).toFixed(1)}`;
  return d;
}

/* ---- soundings -------------------------------------------------------------------------------- */

export interface Sounding { km: number; gauge: string; t: string; v: number; kmSince: number }
/**
 * Past readings placed about where that water has got to: a reading taken h hours ago sits
 * h x DRIFT_KM_PER_HOUR downstream of its gauge. Upstream of the first gauge there is nothing to place.
 */
export function soundings(lengthKm: number, gauges: { name: string; km: number; series: [string, number][] }[], asOf: number, stepKm: number): Sounding[] {
  const sorted = [...gauges].sort((a, b) => a.km - b.km);
  const out: Sounding[] = [];
  if (!sorted.length) return out;
  for (let km = sorted[0].km; km < lengthKm - 0.5; km += stepKm) {
    const g = sorted.findLast((x) => x.km <= km)!;
    const want = asOf - ((km - g.km) / DRIFT_KM_PER_HOUR) * 3_600_000;
    let best: [string, number] | null = null;
    for (const p of g.series) if (!best || Math.abs(Date.parse(p[0]) - want) < Math.abs(Date.parse(best[0]) - want)) best = p;
    // Two hours is the widest gap in hourly points that still counts as "that hour".
    if (best && Math.abs(Date.parse(best[0]) - want) <= 2 * 3_600_000) out.push({ km, gauge: g.name, t: best[0], v: best[1], kmSince: km - g.km });
  }
  return out;
}

export interface Box { x: number; y: number; w: number; h: number }
const hits = (a: Box, b: Box) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;
/** Puts each numeral beside the line, alternating banks, and leaves out any that would touch something. */
export function placeSoundings<T extends { km: number; label: string }>(line: Line, items: T[], font: number, offsets: [near: number, far: number], taken: Box[], frame: Frame): (T & { x: number; y: number })[] {
  const boxes = [...taken];
  const course = line.slice(0, line.lengthKm);
  const out: (T & { x: number; y: number })[] = [];
  items.forEach((s, i) => {
    const [px, py] = line.at(s.km), [nx, ny] = line.normal(s.km);
    const order = [[1, 0], [-1, 0], [1, 1], [-1, 1]].map((_, j, all) => all[(i + j) % 4]);
    for (const [side, tier] of order) {
      const o = offsets[tier] * side;
      const box = { x: px + nx * o, y: py + ny * o, w: s.label.length * font * 0.52 + 10, h: font * 1.35 };
      const clear = box.x - box.w / 2 > 2 && box.x + box.w / 2 < frame.w - 2 && box.y - box.h / 2 > 2 && box.y + box.h / 2 < frame.h - 2
        && !boxes.some((b) => hits(b, box))
        && !course.some(([x, y]) => Math.abs(x - box.x) < box.w / 2 + 4 && Math.abs(y - box.y) < box.h / 2 + 4);
      if (clear) { boxes.push(box); out.push({ ...s, x: +box.x.toFixed(1), y: +box.y.toFixed(1) }); return; }
    }
  });
  return out;
}

/** River colour for a turbidity: clear water keeps the plain river colour, 400 FNU and above is silt. */
export function tint(fnu: number | null): string {
  const t = fnu === null ? 0 : Math.max(0, Math.min(1, Math.log(Math.max(fnu, 10) / 10) / Math.log(40)));
  const [a, b] = [[11, 85, 99], [138, 90, 18]];
  return `rgb(${a.map((c, i) => Math.round(c + (b[i] - c) * t)).join(' ')})`;
}

/**
 * The course unrolled down a page: how far the river swings from its own general direction, cut into
 * n reaches. Each starts and ends on the centre line, so they join whatever height each is drawn at.
 * Paths are in a 100 x 100 box.
 */
export function meander(line: Line, n: number): string[] {
  const swing = (km: number) => {
    let x = 0, y = 0;
    for (let d = -16; d <= 16; d += 4) { const p = line.at(km + d); x += p[0] / 9; y += p[1] / 9; }
    const p = line.at(km), [nx, ny] = line.normal(km);
    return (p[0] - x) * nx + (p[1] - y) * ny;
  };
  const S = 26, reach = line.lengthKm / n;
  const cuts = Array.from({ length: n }, (_, i) => {
    const v = Array.from({ length: S + 1 }, (_, j) => swing(i * reach + (j / S) * reach));
    // Flattened towards each end, so that neighbouring reaches meet running the same way.
    return v.map((q, j) => (q - v[0] - ((v[S] - v[0]) * j) / S) * Math.min(1, (6 * j * (S - j)) / S ** 2));
  });
  const most = Math.max(...cuts.flat().map(Math.abs)) || 1;
  return cuts.map((c) => toPath(c.map((q, j) => [50 + (q / most) * 34, (j / S) * 100])));
}
