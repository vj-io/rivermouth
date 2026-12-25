/** Pulls the newest readings from USGS into the readings table. Owner: senses. */
import { getSeries } from '../adapters/usgs.ts';
import { db } from '../db/index.ts';
import { realNow } from '../lib/clock.ts';
import { setSetting } from '../lib/settings.ts';
import { allGauges, sourceStatus } from './gauges.ts';
import { saveReadings } from './readings.ts';

export interface PollResult { polled: string[]; errors: { site: string; error: string }[] }

const DAY = 86_400_000;
/** Re-read this much of what is already stored, because provisional values get revised. */
const OVERLAP = 3_600_000;

// On globalThis so the scheduler and a letter's investigation share one pass across Next's bundles.
const g = globalThis as { __rivermouthRead?: Promise<PollResult> };

/** One pass over every gauge and sentinel, with an 8-day backfill the first time a series is seen. */
export async function pollSensors(): Promise<PollResult> {
  const now = realNow();
  const result = await readSensors();
  // Stamped even when every source failed, so the scheduler does not retry every 30 seconds.
  await setSetting('last_sensor_poll_at', now.toISOString());
  return result;
}

/** The pass without the stamp: the scheduler runs the detector only after a poll it stamped itself. */
export function readSensors(): Promise<PollResult> {
  return (g.__rivermouthRead ??= readAll().finally(() => { g.__rivermouthRead = undefined; }));
}

async function readAll(): Promise<PollResult> {
  const now = realNow();
  const result: PollResult = { polled: [], errors: [] };
  await Promise.all(allGauges().map(async (gauge) => {
    let failed: string | null = null;
    // One parameter failing must not stop the others being read.
    for (const param of gauge.parameters) {
      try {
        const [last] = await db.query<{ t: string | null }>(
          "select max(t) as t from readings where source = 'live' and site = $1 and param = $2", [gauge.usgs, param]);
        const from = Math.max(now.getTime() - 8 * DAY, last.t ? Date.parse(last.t) - OVERLAP : 0);
        await saveReadings('live', await getSeries(gauge.usgs, param, new Date(from), now));
      } catch (e) {
        failed = e instanceof Error ? e.message : String(e);
      }
    }
    if (failed === null) result.polled.push(gauge.usgs);
    else result.errors.push({ site: gauge.usgs, error: failed });
    await sourceStatus(`usgs:${gauge.usgs}`, gauge.slug, failed === null ? null : `${gauge.name}: ${failed}`);
  }));
  return result;
}
