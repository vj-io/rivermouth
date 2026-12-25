/** What a river page shows for its gauges, read from the database only. Owner: senses. */
import { sourceUrl } from '../adapters/usgs.ts';
import { db } from '../db/index.ts';
import { DEFAULT_RULES, median, robustScale } from '../lib/anomaly.ts';
import { realNow } from '../lib/clock.ts';
import { keep, renew } from '../lib/keep.ts';
import { getBodies } from '../lib/registry.ts';
import { bodyConfig } from '../lib/registry-file.ts';
import { getSettings } from '../lib/settings.ts';
import type { AnomalyRow, DataSource, GaugeVitals, Vital, VitalsPayload } from '../lib/types.ts';
import { faultCheck, trusted, type EventContext } from './detect.ts';
import { gaugesOf, paramInfo, replayedGauges, type RiverGauge } from './gauges.ts';
import { faultCode, STALE_HOURS } from './limits.ts';
import { readSeries, type StoredReading } from './readings.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

export async function getVitals(slug: string): Promise<VitalsPayload | null> {
  const body = bodyConfig(slug);
  if (!body) return null;
  const { replay, last_sensor_poll_at } = await getSettings();
  const playing = replay?.slug === slug ? replay : null;
  const source: DataSource = playing ? 'replay' : 'live';
  return {
    slug,
    mode: source,
    replay: playing ? { from: playing.from, to: playing.to, cursor: playing.cursor } : null,
    lastPollAt: last_sensor_poll_at,
    gauges: await vitalsAt(slug, source, playing ? new Date(playing.cursor) : realNow()),
  };
}

/**
 * A week of readings per gauge is the costliest read of a page: about three seconds on the live site's half CPU.
 * The scheduler does it when new readings arrive (renewVitals), and pages show what it kept. The limits here only
 * matter if the scheduler stops. A replay moves faster, so it is always read.
 */
export async function keptVitals(slug: string): Promise<VitalsPayload | null> {
  const { replay } = await getSettings();
  return replay?.slug === slug ? getVitals(slug) : keep(`vitals|${slug}`, () => getVitals(slug), 20 * MINUTE, 60 * MINUTE);
}
export async function renewVitals(): Promise<void> {
  const { replay } = await getSettings();
  for (const { slug } of await getBodies()) {
    if (replay?.slug !== slug) await renew(`vitals|${slug}`, () => getVitals(slug));
  }
}

/** The gauges as they looked at asOf: nothing later is read. */
export async function vitalsAt(slug: string, source: DataSource, asOf: Date): Promise<GaugeVitals[]> {
  const body = bodyConfig(slug);
  if (!body) return [];
  const replay = source === 'replay' ? (await getSettings()).replay : null;
  return Promise.all((replay?.slug === slug ? replayedGauges(slug, replay.id) : gaugesOf(body)).map(async (g) => {
    // A replay shows what the archive had, so today's dark sensors do not apply to it.
    const dark = source === 'live' && g.role === 'main' ? body.darkSensors : [];
    const vitals = await Promise.all([
      ...g.parameters.map((code) => vital(source, g, code, asOf)),
      ...dark.map(async (d): Promise<Vital> => ({
        code: d.code, ...paramInfo(d.code), latest: null, state: 'dark',
        reason: `This gauge has stopped reporting it. The newest value USGS returns is from ${d.lastReading}.`,
        baseline: null, series: [], lastSeen: d.lastReading,
      })),
    ]);
    const times = vitals.flatMap((v) => (v.latest ? [v.latest.t] : [])).sort();
    return {
      site: g.usgs, name: g.name, lat: g.lat, lon: g.lon, sourceUrl: sourceUrl(g.usgs),
      role: g.role, kmUpstream: g.kmUpstream, newestReadingAt: times.at(-1) ?? null, vitals,
    };
  }));
}

async function vital(source: DataSource, g: RiverGauge, code: string, asOf: Date): Promise<Vital> {
  const week = await readSeries(source, g.usgs, code, new Date(asOf.getTime() - 7 * DAY), asOf);
  const last: StoredReading | undefined = week.at(-1) ?? (await db.query<StoredReading>(
    'select t, v, approval, qualifier from readings where source = $1 and site = $2 and param = $3 and t <= $4 order by t desc limit 1',
    [source, g.usgs, code, asOf.toISOString()]))[0];
  const base: Vital = {
    code, ...paramInfo(code),
    latest: last ? { t: last.t, v: last.v, approval: last.approval, qualifier: last.qualifier } : null,
    state: 'normal', reason: 'Reporting.', baseline: null, series: hourly(week), lastSeen: null,
  };
  const rule = DEFAULT_RULES[code];
  const [event] = await db.query<AnomalyRow>(
    `select * from anomalies where water_body = $1 and site = $2 and param = $3 and source = $4
       and started_at <= $5 and (ended_at is null or ended_at > $5) order by started_at desc limit 1`,
    [g.slug, g.usgs, code, source, asOf.toISOString()]);
  if (rule) base.baseline = event ? band(code, event.baseline_median, event.baseline_scale) : baselineOf(trusted(week), code, asOf);

  const set = (state: Vital['state'], reason: string): Vital => ({ ...base, state, reason });
  if (!last) return set('unavailable', 'No reading has been received.');
  if (asOf.getTime() - Date.parse(last.t) > STALE_HOURS * HOUR) {
    return set('unavailable', `No new reading since ${utc(last.t)}.`);
  }
  if (faultCode(last.qualifier)) return set('suspect', `USGS flags this reading: ${last.qualifier}.`);
  if (!rule) return set('normal', 'Reporting. No alert rule applies to this measure on its own.');
  const fault = faultCheck(trusted(week), code, asOf);
  if (fault.suspect) return set('suspect', `The sensor may be at fault: ${fault.reasons.join('; ')}.`);
  if (!event) {
    const band = base.baseline;
    if (!band) return set('normal', 'Reporting. Not enough history yet to say what is usual.');
    const side = last.v > band.high ? 'Above' : last.v < band.low ? 'Below' : null;
    return set('normal', side
      ? `${side} its usual range for the past week, but not by enough, or not for long enough, to count as an event.`
      : 'Within its usual range for the past week.');
  }
  const moved = `${event.direction === 'high' ? 'Above' : 'Below'} its usual level since ${utc(event.started_at)}`;
  const context = event.context as EventContext | null;
  if (context?.healthy) return set('normal', context.rationale[0]);
  if (event.context_label === 'storm_explained') return set('normal', `${moved}, which fits ordinary storm runoff.`);
  if (event.context_label === 'unexplained') return set('unexplained', `${moved}, and neither rain nor river flow accounts for it.`);
  return set('watch', `${moved}; ${event.context_label === 'possible_road_salt' ? 'it may be road salt washing in' : 'it may be linked to the weather'}. Worth a look.`);
}

const utc = (t: string) => `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** The last reading of each hour: at most 168 points over seven days. */
function hourly(rows: StoredReading[]): [string, number][] {
  const by = new Map<number, [string, number]>();
  for (const r of rows) by.set(Math.floor(Date.parse(r.t) / HOUR), [r.t, r.v]);
  return [...by.values()].slice(-168);
}

/** The range inside which the detector would not fire on the z-score alone (z of 4). */
function band(code: string, med: number, scale: number): Vital['baseline'] {
  const rule = DEFAULT_RULES[code];
  return { median: med, low: Math.max(rule.plausibleMin, med - 4 * scale), high: Math.min(rule.plausibleMax, med + 4 * scale) };
}

/** Same window as the detector: the past week, leaving out the last six hours. */
function baselineOf(rows: StoredReading[], code: string, asOf: Date): Vital['baseline'] {
  const values = rows.filter((r) => Date.parse(r.t) <= asOf.getTime() - 6 * HOUR).map((r) => r.v);
  if (values.length < 48) return null;
  const med = median(values);
  return band(code, med, Math.max(robustScale(values, med), DEFAULT_RULES[code].minScale));
}
