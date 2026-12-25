/** The first minutes after a start: a letter can arrive before the first poll and permit list. */
import { db } from '../db/index.ts';
import { realNow } from '../lib/clock.ts';
import { bodyConfig } from '../lib/registry-file.ts';
import { STALE_HOURS } from './limits.ts';
import { facilitiesOf, refreshNetwork } from './network.ts';
import { readSensors } from './poll.ts';

export const WAIT = { ms: 20_000 };
/** One deadline for the process: after it, nothing waits again, however the sources are doing. */
const g = globalThis as { __rivermouthWarmBy?: number };

/** Resolves once this river has current readings and a permit list, or when the wait is over. */
export async function firstData(slug: string): Promise<void> {
  // A process told not to run the scheduler does not fetch on its own.
  const site = bodyConfig(slug)?.site?.usgs;
  if (!site || process.env.RUN_SCHEDULER === 'false' || (g.__rivermouthWarmBy && Date.now() >= g.__rivermouthWarmBy)) return;
  const [read] = await db.query(
    "select 1 from readings where source = 'live' and site = $1 and t > $2 limit 1",
    [site, new Date(realNow().getTime() - STALE_HOURS * 3_600_000).toISOString()]);
  const listed = (await facilitiesOf(slug)).length > 0;
  if (read && listed) return;
  g.__rivermouthWarmBy ??= Date.now() + WAIT.ms;
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.all([read ? null : readSensors(), listed ? null : refreshNetwork()]).catch(() => {}),
    new Promise((r) => { timer = setTimeout(r, g.__rivermouthWarmBy! - Date.now()); }),
  ]);
  clearTimeout(timer);
}
