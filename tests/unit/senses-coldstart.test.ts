import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { closeDb, db } from '../../src/db/index.ts';
import { getSettings } from '../../src/lib/settings.ts';
import { sensorTools } from '../../src/sensing/tools.ts';
import { pollSensors } from '../../src/sensing/poll.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
delete process.env.RUN_SCHEDULER;
after(closeDb);

const fixture = (name: string) => JSON.parse(readFileSync(`fixtures/api/${name}.json`, 'utf8'));
let usgs = 0;
globalThis.fetch = (async (input: string) => {
  const url = new URL(String(input));
  await new Promise((r) => setTimeout(r, 20));
  if (url.host === 'echodata.epa.gov') return Response.json(fixture(url.pathname.includes('get_qid') ? 'echo.get_qid.compliance' : 'echo.get_facilities.by-permit'));
  if (url.pathname.includes('/npdes')) return Response.json({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [-83.7, 41.4] }, properties: { identifier: 'OH0020591001' } }] });
  if (url.host === 'api.water.usgs.gov') return Response.json(fixture('nldi.downstream-mainstem-flowlines'));
  usgs++;
  return Response.json({ features: [{ properties: {
    monitoring_location_id: url.searchParams.get('monitoring_location_id'), parameter_code: url.searchParams.get('parameter_code'),
    time: new Date(Date.now() - 1_800_000).toISOString(), value: '5', unit_of_measure: '', approval_status: 'Provisional', qualifier: null } }] });
}) as typeof fetch;

test('a letter before the first poll waits for readings and the permit list, and polls only once', async () => {
  const tools = sensorTools({ slug: 'maumee', source: 'live', asOf: new Date() });
  // The scheduler's own poll starting at the same moment must be the same pass.
  const [seen, listed] = await Promise.all([tools.get_current_conditions(), tools.get_upstream_dischargers({}), pollSensors()]);
  assert.match(JSON.stringify(seen.data), /"state":"normal"/);
  assert.equal((listed.data as { total: number }).total, 1);
  assert.equal(usgs, 15, 'one request a series');
});

test('the cold-start read leaves the poll time to the scheduler, so its first detection still runs', async () => {
  await db.query('delete from readings');
  await db.query("update settings set value = 'null' where key = 'last_sensor_poll_at'");
  (globalThis as { __rivermouthWarmBy?: number }).__rivermouthWarmBy = undefined;
  await sensorTools({ slug: 'maumee', source: 'live', asOf: new Date() }).get_current_conditions();
  assert.equal((await getSettings()).last_sensor_poll_at, null);
});
