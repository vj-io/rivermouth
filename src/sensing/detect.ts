/** Runs the detector over stored readings and records anomalies. Owner: senses. */
import { precipitation } from '../adapters/weather.ts';
import { db, json } from '../db/index.ts';
import { classifyContext, DEFAULT_RULES, DISCHARGE_CODE, scan, sensorFault, type ContextResult, type Reading } from '../lib/anomaly.ts';
import { realNow } from '../lib/clock.ts';
import { getSettings, type ReplayState } from '../lib/settings.ts';
import type { AnomalyRow, DataSource } from '../lib/types.ts';
import { fixtureRain } from './fixture.ts';
import { faultCode, FLATLINE_COUNT, HEALTHY, isHealthy, STALE_HOURS } from './limits.ts';
import { allGauges, replayedGauges, sourceStatus, type RiverGauge } from './gauges.ts';
import { readSeries, type StoredReading } from './readings.ts';

export interface Detected { anomaly: AnomalyRow; action: 'log' | 'review' | 'investigate'; change: 'opened' | 'closed' }

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** What is stored as anomalies.context. rationale is what the pages show a reader. */
export type EventContext = ContextResult & { healthy?: boolean };

/** Events that started longer ago than this are left as they are. */
const RECENT = 8 * DAY;
/** How far back the detector reads: a week of baseline before the oldest event it may report. */
const WINDOW = RECENT + 7 * DAY;

/** Readings the detector may trust: fault-coded ones are left out. */
export const trusted = (rows: StoredReading[]) => rows.filter((r) => !faultCode(r.qualifier));

export function faultCheck(rows: Reading[], param: string, asOf: Date) {
  return sensorFault(rows, DEFAULT_RULES[param], asOf, { flatlineCount: FLATLINE_COUNT[param], staleHours: STALE_HOURS });
}

/** Returns only what changed since the last call. asOf limits what the detector may see (replay). */
export async function detect(source: DataSource, asOf: Date = realNow()): Promise<Detected[]> {
  let replay: ReplayState | null = null;
  if (source === 'replay') {
    replay = (await getSettings()).replay;
    if (!replay) return [];
  }
  const out: Detected[] = [];
  for (const gauge of replay ? replayedGauges(replay.slug, replay.id) : allGauges()) {
    for (const param of gauge.parameters) {
      if (DEFAULT_RULES[param]) await detectSeries(source, replay, gauge, param, asOf, out);
    }
  }
  return out;
}

async function detectSeries(source: DataSource, replay: ReplayState | null, gauge: RiverGauge, param: string, asOf: Date, out: Detected[]) {
  const key = [gauge.slug, gauge.usgs, param, source];
  const match = 'water_body = $1 and site = $2 and param = $3 and source = $4';
  const open = await db.query<AnomalyRow>(`select * from anomalies where ${match} and ended_at is null`, key);
  // An event that is still open keeps its own week of baseline in view, however old it gets.
  const from = Math.min(asOf.getTime() - WINDOW, ...open.map((a) => Date.parse(a.started_at) - 7 * DAY - DAY));
  const series = trusted(await readSeries(source, gauge.usgs, param, new Date(from), asOf));
  if (faultCheck(series, param, asOf).suspect) {
    await db.query(`update anomalies set sensor_suspect = true where ${match} and ended_at is null`, key);
    return;
  }

  let discharge: StoredReading[] | null = null;
  for (const ev of scan(series, DEFAULT_RULES[param])) {
    const recent = Date.parse(ev.startedAt) >= asOf.getTime() - RECENT;
    if (!recent && !open.some((a) => Date.parse(a.started_at) === Date.parse(ev.startedAt))) continue;
    // Matched by overlap as well as by start, so a revised reading cannot open the same event twice.
    const [row] = await db.query<AnomalyRow>(
      `select * from anomalies where ${match} and (started_at = $5 or
         (direction = $6 and started_at <= $7 and coalesce(ended_at, 'infinity') >= $5)) order by started_at limit 1`,
      [...key, ev.startedAt, ev.direction, ev.endedAt ?? asOf.toISOString()]);
    // context is null only on a replayed row kept for its case and waiting to be replayed again.
    if (row?.ended_at && row.context !== null) continue;
    discharge ??= trusted(await readSeries(source, gauge.usgs, DISCHARGE_CODE, new Date(from), asOf));
    const before = row?.context as EventContext | null | undefined;
    const stored = before?.precipMm24h ?? null;
    const precip = stored ?? await rain24h(replay, gauge, new Date(ev.startedAt));
    let ctx: EventContext = classifyContext(ev, discharge, precip);
    // One way only: an event that has once left the healthy range is never healthy again.
    if (isHealthy(param, ev.peakValue) && (!before || before.healthy)) {
      const note = `${ev.direction === 'high' ? 'Higher' : 'Lower'} than usual for this river, but ${HEALTHY[param].still}.`;
      // The last line is classifyContext's verdict ("worth a human look"), which no longer holds.
      ctx = { ...ctx, action: 'log', healthy: true, rationale: [note, ...ctx.rationale.slice(0, -1)] };
    }
    const values = [ev.peakAt, ev.peakValue, ev.peakZ, ev.baselineMedian, ev.baselineScale, ev.reasons, ctx.label, json(ctx)];

    let id = row?.id;
    let opened = false;
    if (row) {
      // Opened as healthy and now out of the range: report it as opened again, once.
      const worsened = !!before?.healthy && !ctx.healthy && (await db.query(
        "update anomalies set context = context - 'healthy' where id = $1 and context ->> 'healthy' = 'true' returning id", [id])).length > 0;
      await db.query(
        `update anomalies set peak_at = $2, peak_value = $3, peak_z = $4, baseline_median = $5, baseline_scale = $6,
           reasons = $7, context_label = $8, context = $9::jsonb, sensor_suspect = false where id = $1`, [id, ...values]);
      opened = row.context === null || worsened;
    } else {
      const [made] = await db.query<{ id: string }>(
        `insert into anomalies (water_body, site, param, source, direction, started_at, peak_at, peak_value, peak_z,
           baseline_median, baseline_scale, reasons, context_label, context)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
         on conflict (water_body, site, param, started_at, source) do nothing returning id`,
        [...key, ev.direction, ev.startedAt, ...values]);
      // Another pass got there first: it reports the opening.
      if (!made) continue;
      id = made.id;
      opened = true;
    }
    if (opened) out.push(await report(id!, ctx, 'opened'));
    if (ev.endedAt) {
      const [closed] = await db.query<{ id: string }>(
        'update anomalies set ended_at = $2 where id = $1 and ended_at is null returning id', [id, ev.endedAt]);
      if (closed) out.push(await report(closed.id, ctx, 'closed'));
    }
  }
}

async function report(id: string, ctx: ContextResult, change: Detected['change']): Promise<Detected> {
  const [anomaly] = await db.query<AnomalyRow>('select * from anomalies where id = $1', [id]);
  return { anomaly, action: ctx.action, change };
}

/** Rain in the 24 hours before the event, or null when it cannot be had. */
async function rain24h(replay: ReplayState | null, gauge: RiverGauge, start: Date): Promise<number | null> {
  const from = new Date(start.getTime() - DAY);
  try {
    const hours = replay ? fixtureRain(replay.id, gauge.usgs, from, start) : await precipitation(gauge.lat, gauge.lon, from, start);
    if (!replay) await sourceStatus('open-meteo', null, null);
    return hours.length ? hours.reduce((sum, h) => sum + h.mm, 0) : null;
  } catch (e) {
    await sourceStatus('open-meteo', null, (e as Error).message);
    return null;
  }
}

