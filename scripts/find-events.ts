/**
 * Runs the live detector over the archived record and lists what it would have raised.
 *   node scripts/find-events.ts                       pull what is missing, then list events
 *   node scripts/find-events.ts --save <slug> <site> <param> <startedAt> "<title>" "<what>"
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { getSeries } from '../src/adapters/usgs.ts';
import { precipitation, type Rain } from '../src/adapters/weather.ts';
import { classifyContext, DEFAULT_RULES, DISCHARGE_CODE, scan, sensorFault } from '../src/lib/anomaly.ts';
import { allGauges, gaugesOf } from '../src/sensing/gauges.ts';
import { faultCode, FLATLINE_COUNT } from '../src/sensing/limits.ts';
import { bodyConfig } from '../src/lib/registry-file.ts';
import { ARCHIVE, load, PARAMS, pull, type Row } from './archive.ts';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const month = (d: Date) => d.toISOString().slice(0, 7);
const series = (rows: Row[]) => rows.filter((r) => !faultCode(r[3])).map(([t, v]) => ({ t, v }));

async function rainFor(site: string, from: string, to: string): Promise<Rain[]> {
  const file = `.cache/rain-${site}-${from}-${to}.json`;
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const g = allGauges().find((x) => x.usgs === site)!;
  const [y, m] = to.split('-').map(Number);
  const rain = await precipitation(g.lat, g.lon, new Date(`${from}-01T00:00:00Z`), new Date(Math.min(Date.now(), Date.UTC(y, m, 1))));
  mkdirSync('.cache', { recursive: true });
  writeFileSync(file, JSON.stringify(rain));
  return rain;
}

async function list() {
  await pull();
  const found: Record<string, unknown>[] = [];
  for (const a of ARCHIVE) {
    const flow = series(load(a.site, DISCHARGE_CODE, a.from, a.to));
    const rain = await rainFor(a.site, a.from, a.to);
    for (const [code, rule] of Object.entries(DEFAULT_RULES)) {
      const rows = load(a.site, code, a.from, a.to);
      const s = series(rows);
      const qualifiers: Record<string, number> = {};
      for (const r of rows) for (const q of r[3]?.split(',') ?? []) qualifiers[q] = (qualifiers[q] ?? 0) + 1;
      // Lengths of runs of one identical value, for the flat-line limits.
      const runs: number[] = [];
      for (let i = 0, n = 1; i < s.length; i++, n++) if (i === s.length - 1 || s[i + 1].v !== s[i].v) { runs.push(n); n = 0; }
      runs.sort((x, y) => x - y);
      const at = (p: number) => runs[Math.min(runs.length - 1, Math.floor(runs.length * p))];
      console.log(a.site, code, `n=${s.length}`, `flat p99=${at(0.99)} p99.9=${at(0.999)} max=${runs.at(-1)} over-limit=${runs.filter((r) => r >= FLATLINE_COUNT[code]).length}`, JSON.stringify(qualifiers));
      for (const ev of scan(s, rule)) {
        const start = Date.parse(ev.startedAt);
        const mm = rain.filter((h) => Date.parse(h.t) > start - DAY && Date.parse(h.t) <= start);
        const ctx = classifyContext(ev, flow, mm.length ? mm.reduce((x, h) => x + h.mm, 0) : null);
        // Would the detector have called the sensor faulty when the event opened?
        const upTo = s.filter((r) => Date.parse(r.t) <= start + HOUR).slice(-600);
        const fault = sensorFault(upTo, rule, new Date(start + HOUR), { flatlineCount: FLATLINE_COUNT[code] }).suspect;
        const hours = ((ev.endedAt ? Date.parse(ev.endedAt) : start) - start) / HOUR;
        // How much of the week of baseline and the event itself is actually there.
        const coverage = s.filter((r) => Date.parse(r.t) > start - 7 * DAY && Date.parse(r.t) <= start).length / 672;
        found.push({
          slug: a.slug, site: a.site, param: code, startedAt: ev.startedAt, endedAt: ev.endedAt, direction: ev.direction,
          hours: Math.round(hours * 10) / 10, readings: ev.readings, peak: ev.peakValue, median: Math.round(ev.baselineMedian * 10) / 10,
          z: Math.round(ev.peakZ * 10) / 10, label: ctx.label, flowRatio: ctx.dischargeRatio && Math.round(ctx.dischargeRatio * 100) / 100,
          rise6h: ctx.dischargeRise6h && Math.round(ctx.dischargeRise6h * 100) / 100, mm: ctx.precipMm24h && Math.round(ctx.precipMm24h * 10) / 10,
          coverage: Math.round(coverage * 100) / 100, fault, why: ev.reasons.join(),
        });
      }
    }
  }
  writeFileSync('.cache/events.json', JSON.stringify(found, null, 1));
  const counts: Record<string, number> = {};
  for (const e of found) counts[`${e.slug} ${e.label}`] = (counts[`${e.slug} ${e.label}`] ?? 0) + 1;
  console.log(`${found.length} events`, counts);
}

/** Eight days before the event to one day after it, every parameter of the river's gauges, and rain. */
async function save(slug: string, site: string, param: string, startedAt: string, title: string, what: string) {
  const from = new Date(Math.floor((Date.parse(startedAt) - 8 * DAY) / HOUR) * HOUR);
  const to = new Date(from.getTime() + 9 * DAY);
  const readings: Record<string, Record<string, unknown>> = {};
  const rain: Record<string, [string, number][]> = {};
  const gauges = gaugesOf(bodyConfig(slug)!);
  for (const g of gauges) {
    const codes = [...new Set([...g.parameters, ...(g.usgs === 'USGS-04208000' ? Object.keys(DEFAULT_RULES) : [])])];
    for (const code of codes) {
      // The pulled archive serves what it has, so only stage and temperature need asking for.
      const archived = ARCHIVE.some((a) => a.site === g.usgs && a.from <= month(from) && a.to >= month(to)) && PARAMS.includes(code);
      const rows = archived
        ? load(g.usgs, code, month(from), month(to))
          .filter(([t]) => Date.parse(t) >= from.getTime() && Date.parse(t) <= to.getTime())
          .map(([t, v, approval, qualifier]) => ({ t, v, approval, qualifier }))
        : await getSeries(g.usgs, code, from, to);
      if (!rows.length) continue;
      const [{ approval, qualifier }] = rows;
      // [minutes after `from`, value], with approval and qualifier only where they differ from the usual.
      (readings[g.usgs] ??= {})[code] = {
        approval, qualifier,
        rows: rows.map((r) => {
          const min = (Date.parse(r.t) - from.getTime()) / 60_000;
          return r.approval === approval && r.qualifier === qualifier ? [min, r.v] : [min, r.v, r.qualifier, r.approval];
        }),
      };
    }
    rain[g.usgs] = (await precipitation(g.lat, g.lon, new Date(from.getTime() - DAY), to)).map((h) => [h.t, h.mm]);
  }
  const id = `${slug}-${startedAt.slice(0, 10)}`;
  const body = JSON.stringify({
    slug, site, param, title, what, from: from.toISOString(), to: to.toISOString(),
    sources: [...gauges.map((g) => g.source), 'https://open-meteo.com/'], readings, rain,
  }) + '\n';
  mkdirSync('fixtures/replay', { recursive: true });
  writeFileSync(`fixtures/replay/${id}.json`, body);
  console.log(`fixtures/replay/${id}.json ${Math.round(body.length / 1024)} KB`);
}

const [flag, ...rest] = process.argv.slice(2);
if (flag === '--save') await save(...(rest as [string, string, string, string, string, string]));
else await list();
