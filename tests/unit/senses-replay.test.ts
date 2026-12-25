import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { closeDb, db } from '../../src/db/index.ts';
import { getSettings, setSetting } from '../../src/lib/settings.ts';
import { fixtureIds } from '../../src/sensing/fixture.ts';
import { clearReplay, listReplays, loadReplay, stepReplay } from '../../src/sensing/replay.ts';
import { sensorTools } from '../../src/sensing/tools.ts';
import { getVitals } from '../../src/sensing/vitals.ts';
import type { Detected } from '../../src/sensing/detect.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
globalThis.fetch = (async () => { throw new Error('a replay must not touch the network'); }) as typeof fetch;
after(closeDb);

/** Plays to a moment `hours` of archive after play starts, by moving the saved start time back. */
async function playTo(hours: number, loadedAt: number) {
  await setSetting('replay', { ...(await getSettings()).replay!, startedAt: new Date(loadedAt - (hours / 24) * 10_000 - 5).toISOString() });
  return stepReplay();
}
const summary = (d: Detected) => [d.change, d.action, d.anomaly.param, d.anomaly.started_at, d.anomaly.ended_at, d.anomaly.peak_value, d.anomaly.context_label];
const count = async (sql: string) => (await db.query<{ n: number }>(`select count(*) n from ${sql}`))[0].n;

const expected: Record<string, string> = { 'cuyahoga-2025-07-25': 'storm_explained', 'maumee-2026-11-18': 'unexplained' };

test('both events are on file and small', async () => {
  assert.deepEqual(fixtureIds(), Object.keys(expected));
  assert.equal((await listReplays()).length, 2);
  for (const id of fixtureIds()) assert.ok(statSync(`fixtures/replay/${id}.json`).size < 300_000, id);
});

for (const [id, label] of Object.entries(expected)) {
  test(`${id}: the same anomalies every time, in one go or across a restart`, async () => {
    const runs: unknown[][] = [];
    for (const steps of [[48], [7, 13, 14, 30, 48]]) {
      const state = await loadReplay(id);
      const found: Detected[] = [];
      for (const h of steps) {
        const step = await playTo(h, Date.parse(state.startedAt));
        const { cursor } = (await getSettings()).replay!;
        for (const { anomaly: a } of step) assert.ok(a.started_at <= cursor && (a.ended_at ?? '') <= cursor, `${a.started_at} seen at ${cursor}`);
        found.push(...step);
      }
      assert.equal((await getSettings()).replay!.done, true);
      assert.ok(found.every((d) => d.anomaly.source === 'replay'));
      runs.push(found.map(summary));
    }
    assert.ok(runs[0].length >= 2);
    assert.ok(runs[0].every((r) => (r as unknown[]).includes(label)), JSON.stringify(runs[0]));
    assert.deepEqual(runs[1], runs[0]);
    assert.equal(await count("readings where source = 'live'"), 0);
    assert.equal(await count("anomalies where source = 'live'"), 0);
  });
}

test('while loaded, vitals and tools show the replay only up to its cursor; clearing removes it', async () => {
  const state = await loadReplay('cuyahoga-2025-07-25');
  await setSetting('replay', { ...(await getSettings()).replay!, startedAt: new Date(Date.parse(state.startedAt) - 12_505).toISOString() });
  const [first, second] = await Promise.all([stepReplay(), stepReplay()]);
  assert.ok(first.length > 0);
  assert.deepEqual(second, [], 'a second caller must not be handed the same changes');
  const vitals = (await getVitals('cuyahoga'))!;
  const turbidity = vitals.gauges[0].vitals.find((v) => v.code === '63680')!;
  assert.equal(vitals.mode, 'replay');
  assert.ok(turbidity.latest!.t <= vitals.replay!.cursor);
  const asOf = new Date(vitals.replay!.cursor);
  const r = await sensorTools({ slug: 'cuyahoga', source: 'replay', asOf }).get_weather({ start: state.from, end: state.to });
  assert.ok((r.data as { points_mm: [string, number][] }).points_mm.every(([t]) => t <= asOf.toISOString()));

  await clearReplay();
  assert.equal(await count("readings where source = 'replay'"), 0);
  assert.equal(await count('anomalies'), 0);
  assert.equal((await getSettings()).replay, null);
  assert.equal((await getVitals('cuyahoga'))!.mode, 'live');
  assert.deepEqual(await stepReplay(), []);
});
