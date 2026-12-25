/** The saved archive slices that replay plays: fixtures/replay/<id>.json. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Rain } from '../adapters/weather.ts';

const schema = z.object({
  slug: z.string(),
  /** the gauge the event is on */
  site: z.string(),
  title: z.string(),
  what: z.string(),
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  sources: z.array(z.string()),
  /** gauge -> parameter -> series; a row is [minutes after from, value] plus qualifier and approval where unusual */
  readings: z.record(z.string(), z.record(z.string(), z.object({
    approval: z.string().nullable(),
    qualifier: z.string().nullable(),
    rows: z.array(z.union([z.tuple([z.number(), z.number()]), z.tuple([z.number(), z.number(), z.string().nullable(), z.string().nullable()])])),
  }))),
  /** gauge -> [ISO time, mm in the hour ending then] */
  rain: z.record(z.string(), z.array(z.tuple([z.string(), z.number()]))),
});
export type ReplayFixture = z.infer<typeof schema>;

const dir = () => join(process.cwd(), 'fixtures', 'replay');
const cache = new Map<string, ReplayFixture>();

export function fixtureIds(): string[] {
  try {
    return readdirSync(dir()).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
  } catch { return []; }
}
/** The id is checked against the folder listing, so it can never name another file. */
export function readFixture(id: string): ReplayFixture {
  const have = cache.get(id);
  if (have) return have;
  if (!fixtureIds().includes(id)) throw new Error(`no such replay: ${id}`);
  const f = schema.parse(JSON.parse(readFileSync(join(dir(), `${id}.json`), 'utf8')));
  cache.set(id, f);
  return f;
}
/** start < t <= end */
export function fixtureRain(id: string, site: string, start: Date, end: Date): Rain[] {
  return (readFixture(id).rain[site] ?? []).flatMap(([t, mm]) => (Date.parse(t) > start.getTime() && Date.parse(t) <= end.getTime() ? [{ t, mm }] : []));
}

/** Every reading in the fixture as a database row. */
export function fixtureReadings(f: ReplayFixture) {
  const from = Date.parse(f.from);
  return Object.entries(f.readings).flatMap(([site, params]) => Object.entries(params).flatMap(([param, series]) =>
    series.rows.map(([min, v, ...own]) => ({
      site, param, v, t: new Date(from + min * 60_000).toISOString(),
      qualifier: own.length ? own[0]! : series.qualifier, approval: own.length ? own[1]! : series.approval,
    }))));
}
