/** Month-by-month pull of archived 15-minute USGS data, cached under .cache/. Used by find-events. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { getSeries } from '../src/adapters/usgs.ts';

/** [ISO time, value, approval, qualifier] */
export type Row = [string, number, string | null, string | null];

export const ARCHIVE = [
  // 12 months of both Maumee gauges. The Cuyahoga's chemistry sensors stopped in 2024 and 2025.
  { slug: 'maumee', site: 'USGS-04193500', from: '2026-01', to: '2026-12' },
  { slug: 'maumee', site: 'USGS-04183500', from: '2026-01', to: '2026-12' },
  { slug: 'cuyahoga', site: 'USGS-04208000', from: '2024-01', to: '2025-09' },
];
export const PARAMS = ['00060', '63680', '00300', '00400', '00095'];

export function months(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  for (;;) {
    const s = `${y}-${String(m).padStart(2, '0')}`;
    out.push(s);
    if (s >= to) return out;
    if (++m > 12) { m = 1; y++; }
  }
}
const file = (site: string, param: string, month: string) => `.cache/usgs/${site}-${param}-${month}.json`;

export async function pull(): Promise<void> {
  mkdirSync('.cache/usgs', { recursive: true });
  // One request per series for its missing months, then cached month by month.
  const jobs = ARCHIVE.flatMap((a) => PARAMS.map((p) => ({ site: a.site, p, want: months(a.from, a.to).filter((m) => !existsSync(file(a.site, p, m))) })))
    .filter((j) => j.want.length);
  console.log(`${jobs.length} series to fetch`);
  let waits = 0;
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const [from, to] = [j.want[0], j.want.at(-1)!].map((m) => m.split('-').map(Number));
    try {
      const rows = await getSeries(j.site, j.p, new Date(Date.UTC(from[0], from[1] - 1, 1)), new Date(Date.UTC(to[0], to[1], 1) - 1000));
      for (const m of j.want) {
        writeFileSync(file(j.site, j.p, m), JSON.stringify(rows.filter((r) => r.t.startsWith(m)).map((r): Row => [r.t, r.v, r.approval, r.qualifier])));
      }
      console.log(`${j.site} ${j.p}: ${rows.length} readings`);
    } catch (e) {
      console.log(`${j.site} ${j.p}: ${(e as Error).message}`);
      if (++waits > 15) break;
      jobs.unshift(j);
      // USGS allows a set number of requests an hour without a key.
      await new Promise((r) => setTimeout(r, 300_000));
    }
  }
  console.log(`done, ${jobs.length} series left`);
}

/** All cached months of one series, oldest first. */
export function load(site: string, param: string, from: string, to: string): Row[] {
  return months(from, to).flatMap((m) => (existsSync(file(site, param, m)) ? (JSON.parse(readFileSync(file(site, param, m), 'utf8')) as Row[]) : []));
}

if (import.meta.filename === process.argv[1]) await pull();
