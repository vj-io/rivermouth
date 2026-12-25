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

/** One pass over every gauge and sentinel, with an 8-day backfill the first time a series is seen. */
export async function pollSensors(): Promise<PollResult> {
  const now = realNow();
  const result: PollResult = { polled: [], errors: [] };
  await Promise.all(allGauges().map(async (g) => {
    try {
      for (const param of g.parameters) {
        const [last] = await db.query<{ t: string | null }>(
          "select max(t) as t from readings where source = 'live' and site = $1 and param = $2", [g.usgs, param]);
        const from = Math.max(now.getTime() - 8 * DAY, last.t ? Date.parse(last.t) - OVERLAP : 0);
        await saveReadings('live', await getSeries(g.usgs, param, new Date(from), now));
      }
      result.polled.push(g.usgs);
      await sourceStatus(`usgs:${g.usgs}`, g.slug, null);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      result.errors.push({ site: g.usgs, error });
      await sourceStatus(`usgs:${g.usgs}`, g.slug, `${g.name}: ${error}`);
    }
  }));
  // Stamped even when every source failed, so the scheduler does not retry every 30 seconds.
  await setSetting('last_sensor_poll_at', now.toISOString());
  return result;
}
