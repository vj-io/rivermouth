/** Healthy water that is unusual for its own week is logged, never warned about. */
import { test, after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { MailAdapter } from '../../src/adapters/mail.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
const { closeDb, db } = await import('../../src/db/index.ts');
const { detect } = await import('../../src/sensing/detect.ts');
const { saveReadings } = await import('../../src/sensing/readings.ts');
const { vitalsAt } = await import('../../src/sensing/vitals.ts');
const { makeTicker } = await import('../../src/scheduler/tick.ts');

const SITE = 'USGS-04193500';
const T0 = Date.parse('2026-06-01T00:00:00Z');
const at = (i: number) => new Date(T0 + i * 900_000);

before(() => {
  globalThis.fetch = (async () => Response.json({ hourly: { time: [], precipitation: [] } })) as typeof fetch;
});
after(closeDb);

let sent: string[] = [];
let clock = at(0);
let have = 0;
beforeEach(async () => {
  for (const table of ['anomalies', 'readings', 'event_tasks']) await db.query(`delete from ${table}`);
  sent = [];
  have = 0;
});

const none = async () => 0;
/** One pass of the real scheduler over the real detector; only what would leave the process is faked. */
async function tick() {
  await db.query("delete from settings where key = 'scheduler_lease'");
  const report = await makeTicker({
    provisionInboxes: async () => [], getMail: async () => ({ kind: 'local', listRecent: async () => [] }) as unknown as MailAdapter,
    ingest: async () => {}, sweep: none, pollSensors: async () => ({ polled: [], errors: [] }),
    detect: () => detect('live', clock), stepReplay: async () => [],
    sendDownstreamAlert: async (_id, type) => { sent.push(type); }, recordSentAlerts: async () => {},
    investigateAnomaly: async () => ({ caseId: null }),
    runFollowups: none, runSandboxRegulator: none, dispatchNext: async () => ({ sent: null }), refreshNetwork: async () => {}, renewVitals: async () => {},
    log: () => {}, patienceMs: 20_000,
  })();
  assert.deepEqual(report.steps.filter((s) => !s.ok), []);
}

/** Adds readings (and steady flow) after the ones already there, then ticks three times. */
async function arrive(param: string, values: number[]) {
  await saveReadings('live', values.flatMap((v, k) => [
    { site: SITE, param, t: at(have + k).toISOString(), v, approval: 'Provisional', qualifier: null },
    { site: SITE, param: '00060', t: at(have + k).toISOString(), v: 1000 + ((have + k) % 3), approval: 'Provisional', qualifier: null },
  ]));
  have += values.length;
  clock = at(have - 1);
  for (let i = 0; i < 3; i++) await tick();
}
const quiet = (v: number) => Array.from({ length: 700 }, (_, i) => v + (i % 2) / 10);
const held = (v: number) => Array<number>(8).fill(v);
const row = async () => {
  const rows = await db.query<{ ended_at: string | null; peak_value: number; context: { healthy?: boolean; rationale: string[] } }>('select ended_at, peak_value, context from anomalies');
  assert.equal(rows.length, 1);
  return rows[0];
};
const tasks = async () => (await db.query<{ task: string }>('select task from event_tasks order by task')).map((t) => t.task);

test('the Antwerp shape, 12.3 falling to 11: logged with a reason, no warning and no all clear', async () => {
  await arrive('00300', quiet(12.3));
  await arrive('00300', held(11));
  const open = await row();
  assert.equal(open.peak_value, 11);
  assert.equal(open.context.healthy, true);
  assert.match(open.context.rationale[0], /^Lower than usual for this river, but still at least 6 mg\/L/);
  assert.doesNotMatch(open.context.rationale.join(' '), /worth a|does not explain/, 'no verdict that calls it a problem');
  const seen = (await vitalsAt('maumee', 'live', clock))[0].vitals.find((v) => v.code === '00300')!;
  assert.equal(seen.state, 'normal');
  assert.equal(seen.reason, open.context.rationale[0]);
  await arrive('00300', held(12.3));
  assert.ok((await row()).ended_at, 'the event closed');
  assert.deepEqual(await tasks(), []);
  assert.deepEqual(sent, []);
});

test('a fall to 5.5 warns, and clears when it ends', async () => {
  await arrive('00300', quiet(12.3));
  await arrive('00300', held(5.5));
  assert.equal((await row()).context.healthy, undefined);
  await arrive('00300', held(12.3));
  assert.deepEqual(sent, ['upstream_anomaly', 'all_clear']);
});

test('healthy first, then below the range: warns once', async () => {
  await arrive('00300', quiet(12.3));
  await arrive('00300', held(11));
  assert.deepEqual(sent, []);
  await arrive('00300', held(5.5));
  await arrive('00300', held(5.4));
  assert.deepEqual(sent, ['upstream_anomaly']);
  assert.deepEqual(await tasks(), ['alert', 'investigate']);
  const open = await row();
  assert.equal(open.context.healthy, undefined);
  assert.doesNotMatch(open.context.rationale.join(' '), /6 mg\/L/);
  await arrive('00300', held(12.3));
  assert.deepEqual(sent, ['upstream_anomaly', 'all_clear']);
});

test('pH 8.2 to 8.8 is logged', async () => {
  await arrive('00400', quiet(8.2));
  await arrive('00400', held(8.8));
  assert.match((await row()).context.rationale[0], /^Higher than usual for this river, but still inside the pH range of 6.5 to 9.0/);
  await arrive('00400', held(8.2));
  assert.deepEqual(await tasks(), []);
});

test('pH 8.2 to 9.2 warns', async () => {
  await arrive('00400', quiet(8.2));
  await arrive('00400', held(9.2));
  assert.equal((await row()).peak_value, 9.2);
  assert.deepEqual(sent, ['upstream_anomaly']);
});
