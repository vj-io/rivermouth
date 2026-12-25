/** Reading rows in and out of the database. */
import { db, json } from '../db/index.ts';
import type { DataSource } from '../lib/types.ts';

export interface StoredReading { t: string; v: number; approval: string | null; qualifier: string | null }

export async function saveReadings(source: DataSource, rows: (StoredReading & { site: string; param: string })[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 2000) {
    await db.query(
      `insert into readings (site, param, t, v, approval, qualifier, source)
       select distinct on (site, param, t) site, param, t, v, approval, qualifier, $2
       from jsonb_to_recordset($1::jsonb) as r(site text, param text, t timestamptz, v double precision, approval text, qualifier text)
       on conflict (site, param, t, source) do update set v = excluded.v, approval = excluded.approval, qualifier = excluded.qualifier`,
      [json(rows.slice(i, i + 2000)), source]);
  }
}

/** Oldest first, from <= t <= to. */
export function readSeries(source: DataSource, site: string, param: string, from: Date, to: Date): Promise<StoredReading[]> {
  return db.query<StoredReading>(
    'select t, v, approval, qualifier from readings where source = $1 and site = $2 and param = $3 and t >= $4 and t <= $5 order by t',
    [source, site, param, from.toISOString(), to.toISOString()]);
}
