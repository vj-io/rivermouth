/** Replays archived USGS data through the live detector. Owner: senses. */
import { db, json, tx } from '../db/index.ts';
import { realNow } from '../lib/clock.ts';
import { getSettings, setSetting, type ReplayState } from '../lib/settings.ts';
import { detect, type Detected } from './detect.ts';
import { fixtureIds, fixtureReadings, readFixture } from './fixture.ts';
import { saveReadings } from './readings.ts';

export interface ReplayInfo { id: string; slug: string; title: string; from: string; to: string; what: string }

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** A day of archive per ten seconds. */
const SPEED = DAY / 10_000;
/** The detector runs at fixed three-hour points of archive time, so a slow or fast caller sees the same events. */
const STEP = 3 * HOUR;

export async function listReplays(): Promise<ReplayInfo[]> {
  return fixtureIds().map((id) => {
    const { slug, title, from, to, what } = readFixture(id);
    return { id, slug, title, from, to, what };
  });
}

export async function loadReplay(id: string): Promise<ReplayState> {
  const f = readFixture(id);
  await clearReplay();
  await saveReadings('replay', fixtureReadings(f));
  const state: ReplayState = {
    id, slug: f.slug, site: f.site, from: f.from, to: f.to,
    // The first seven days are the detector's baseline, so play starts a day before the event.
    cursor: new Date(Date.parse(f.from) + 7 * DAY).toISOString(),
    startedAt: realNow().toISOString(), done: false,
  };
  await setSetting('replay', state);
  return state;
}

let running: Promise<Detected[]> | null = null;

/** Moves the cursor on (about a day of archive per ten seconds of real time) and returns what the detector found. */
export function stepReplay(): Promise<Detected[]> {
  // A second caller waits for the pass in hand and gets nothing, so each change is acted on once.
  if (running) return running.then(() => []);
  return (running = advance().finally(() => { running = null; }));
}

async function advance(): Promise<Detected[]> {
  const state = (await getSettings()).replay;
  if (!state || state.done) return [];
  const start = Date.parse(state.from) + 7 * DAY;
  const end = Date.parse(state.to);
  // Worked out from the saved start time, so it carries on across a restart.
  const target = Math.min(end, start + (realNow().getTime() - Date.parse(state.startedAt)) * SPEED);
  const out: Detected[] = [];
  for (let at = Date.parse(state.cursor) + STEP; at <= target; at += STEP) {
    out.push(...await detect('replay', new Date(at)));
    // Saved only if the replay is still the one that was loaded when this pass began.
    const next: ReplayState = { ...state, cursor: new Date(at).toISOString(), done: at + STEP > end };
    const [kept] = await db.query(
      "update settings set value = $1::jsonb where key = 'replay' and value->>'startedAt' = $2 returning key", [json(next), state.startedAt]);
    if (!kept) return [];
  }
  return out;
}

export async function clearReplay(): Promise<void> {
  await tx(async (t) => {
    await t.query("delete from readings where source = 'replay'");
    await t.query("delete from anomalies a where source = 'replay' and not exists (select 1 from cases c where c.anomaly_id = a.id)");
    // A row a case points at stays, marked so that the next replay reports it again.
    await t.query("update anomalies set context = null, ended_at = null where source = 'replay'");
    await t.query("update settings set value = 'null'::jsonb where key = 'replay'");
  });
}
