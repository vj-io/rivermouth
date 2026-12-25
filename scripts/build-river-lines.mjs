// Builds config/river-lines.json: each river's real main-stem course, source to mouth, as one
// line. Input: USGS NLDI main-stem flowlines above (UM) and below (DM) the gauge.
//   node scripts/build-river-lines.mjs            fetches from the NLDI
//   node scripts/build-river-lines.mjs <folder>   reads <slug>_um.json and <slug>_dm.json
import { readFileSync, writeFileSync } from 'node:fs';

const NLDI = 'https://api.water.usgs.gov/nldi/linked-data/nwissite';
const registry = JSON.parse(readFileSync('config/rivers.json', 'utf8'));
const dir = process.argv[2];
const R = 6371.0088, rad = (d) => (d * Math.PI) / 180;
const km = ([a, b], [c, d]) => {
  const h = Math.sin(rad(d - b) / 2) ** 2 + Math.cos(rad(b)) * Math.cos(rad(d)) * Math.sin(rad(c - a) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
async function load(slug, site, mode, dist) {
  const url = `${NLDI}/${site}/navigation/${mode}/flowlines?distance=${dist}`;
  const j = dir ? JSON.parse(readFileSync(`${dir}/${slug}_${mode.toLowerCase()}.json`, 'utf8')) : await (await fetch(url)).json();
  return { url, segs: j.features.map((f) => ({ id: f.properties.nhdplus_comid, pts: f.geometry.coordinates.map((c) => [c[0], c[1]]) })) };
}
/** Joins segments (each drawn downstream) by matching endpoints. */
function chain(segs) {
  const key = (p) => p.map((x) => x.toFixed(6)).join();
  const uniq = [...new Map(segs.map((s) => [s.id, s])).values()];
  const byStart = new Map(uniq.map((s) => [key(s.pts[0]), s]));
  const ends = new Set(uniq.map((s) => key(s.pts.at(-1))));
  const heads = uniq.filter((s) => !ends.has(key(s.pts[0])));
  let best = [];
  for (const h of heads) {
    const out = [...h.pts], seen = new Set([h.id]);
    for (let s = byStart.get(key(out.at(-1))); s && !seen.has(s.id); s = byStart.get(key(out.at(-1)))) { seen.add(s.id); out.push(...s.pts.slice(1)); }
    if (out.length > best.length) best = out;
  }
  return { line: best, heads: heads.length, used: uniq.length };
}
/** Douglas-Peucker on a locally scaled plane; tolerance in km. */
function simplify(pts, tol) {
  const k = Math.cos(rad(pts[0][1])), P = pts.map(([x, y]) => [x * 111.32 * k, y * 110.57]);
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let m = 0, mi = -1;
    const [ax, ay] = P[a], dx = P[b][0] - ax, dy = P[b][1] - ay, L = dx * dx + dy * dy || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const t = Math.max(0, Math.min(1, ((P[i][0] - ax) * dx + (P[i][1] - ay) * dy) / L));
      const d = Math.hypot(P[i][0] - ax - t * dx, P[i][1] - ay - t * dy);
      if (d > m) { m = d; mi = i; }
    }
    if (m > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const kmAt = (line, p) => {
  let best = Infinity, at = 0, run = 0;
  line.forEach((q, i) => { if (i) run += km(line[i - 1], q); const d = km(p, q); if (d < best) { best = d; at = run; } });
  return { at, off: best, total: run };
};
const out = {};
for (const r of registry.rivers.filter((x) => x.site)) {
  const up = await load(r.slug, r.site.usgs, 'UM', 260), dn = await load(r.slug, r.site.usgs, 'DM', 60);
  const c = chain([...up.segs, ...dn.segs]);
  const g = kmAt(c.line, [r.site.lon, r.site.lat]);
  const gauges = [{ site: r.site.usgs, km: +g.at.toFixed(1) }, ...r.sentinels.map((s) => ({ site: s.usgs, km: +kmAt(c.line, [s.lon, s.lat]).at.toFixed(1) }))];
  console.log(r.slug, { points: c.line.length, heads: c.heads, segments: c.used, lengthKm: +g.total.toFixed(1), gaugeOffLineKm: +g.off.toFixed(2), kmToMouth: +(g.total - g.at).toFixed(1), gauges, ends: [c.line[0], c.line.at(-1)] });
  const line = simplify(c.line, 0.12).map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]);
  out[r.slug] = { source: up.url, lengthKm: +g.total.toFixed(1), gauges, line };
  console.log('  simplified to', line.length);
}
writeFileSync('config/river-lines.json', JSON.stringify(out) + '\n');
