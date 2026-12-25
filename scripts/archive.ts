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
  const jobs = ARCHIVE.flatMap((a) => PARAMS.flatMap((p) => months(a.from, a.to).map((m) => ({ site: a.site, p, m }))))
    .filter((j) => !existsSync(file(j.site, j.p, j.m)));
  console.log(`${jobs.length} month files to fetch`);
  let done = 0, failed = 0;
  const worker = async () => {
    for (let j = jobs.shift(); j; j = jobs.shift()) {
      const [y, mo] = j.m.split('-').map(Number);
      try {
        const rows = await getSeries(j.site, j.p, new Date(Date.UTC(y, mo - 1, 1)), new Date(Date.UTC(y, mo, 1) - 1000));
        writeFileSync(file(j.site, j.p, j.m), JSON.stringify(rows.map((r): Row => [r.t, r.v, r.approval, r.qualifier])));
        if (++done % 25 === 0) console.log(`${done} fetched`);
      } catch (e) {
        failed++;
        console.log(`${j.site} ${j.p} ${j.m}: ${(e as Error).message}`);
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  console.log(`done: ${done} fetched, ${failed} failed`);
}

/** All cached months of one series, oldest first. */
export function load(site: string, param: string, from: string, to: string): Row[] {
  return months(from, to).flatMap((m) => (existsSync(file(site, param, m)) ? (JSON.parse(readFileSync(file(site, param, m), 'utf8')) as Row[]) : []));
}

if (import.meta.filename === process.argv[1]) await pull();
