import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { closeDb, db } from '../../src/db/index.ts';
import { sensorTools } from '../../src/sensing/tools.ts';
import { WAIT } from '../../src/sensing/warm.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
delete process.env.RUN_SCHEDULER;
after(closeDb);
// Sources that never answer.
globalThis.fetch = (() => new Promise<Response>(() => {})) as typeof fetch;

test('the wait is bounded, once, however many tools are asked', async () => {
  assert.equal(WAIT.ms, 20_000);
  WAIT.ms = 3000;
  await db.query('select 1'); // boot first, so only the wait is timed
  const tools = sensorTools({ slug: 'maumee', source: 'live', asOf: new Date() });
  const started = Date.now();
  await assert.rejects(tools.get_current_conditions(), /unavailable/);
  assert.ok(Date.now() - started >= 2900, 'it did wait');
  const second = Date.now();
  await assert.rejects(tools.get_upstream_dischargers({}), /unavailable/);
  await assert.rejects(tools.get_current_conditions(), /unavailable/);
  assert.ok(Date.now() - second < 2000, `${Date.now() - started} ms`);
});
