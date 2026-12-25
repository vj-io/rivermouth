import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAUSE } from '../../src/adapters/http.ts';
import { closeDb, db } from '../../src/db/index.ts';
import { getMap, refreshNetwork } from '../../src/sensing/network.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
after(closeDb);

const fixture = (name: string) => JSON.parse(readFileSync(`fixtures/api/${name}.json`, 'utf8'));
const outfall = (id: string) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [-83.7, 41.4] }, properties: { identifier: id } });
let echoDown = false;
let cutShort = false;
PAUSE.retryMs = 1;
globalThis.fetch = (async (input: string) => {
  const url = String(input);
  if (url.includes('echodata')) {
    if (echoDown) return new Response('no', { status: 503 });
    if (!url.includes('get_qid')) return Response.json(fixture('echo.get_facilities.by-permit'));
    const body = fixture('echo.get_qid.compliance');
    // ECHO found three: only the first page has rows, and it holds one.
    if (cutShort) body.Results.Facilities = url.includes('pageno=1') ? body.Results.Facilities.slice(1, 2) : [];
    return Response.json(body);
  }
  if (url.includes('/npdes')) return Response.json({ type: 'FeatureCollection', features: ['OH0033871001', 'OH0020591001', 'OH0021865001'].map(outfall) });
  return Response.json(fixture('nldi.downstream-mainstem-flowlines'));
}) as typeof fetch;

test('terminated permits are left out, and an ECHO outage does not blank or re-add anything', async () => {
  await refreshNetwork();
  const first = (await getMap('maumee'))!;
  assert.deepEqual(first.dischargers.map((d) => [d.npdesId, d.recentNonCompliance]), [['OH0020591', true], ['OH0021865', true]]);
  assert.equal(first.dischargers[0].name, 'VILLAGE OF WOODVILLE');
  assert.ok(first.riverline!.features.length > 0 && first.sources.length === 2);

  echoDown = true;
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 2 * 86_400_000 });
  await refreshNetwork();
  mock.timers.reset();
  assert.deepEqual((await getMap('maumee'))!.dischargers, first.dischargers);
  assert.equal((await db.query("select 1 from desk_alerts where ref_id = 'echo:maumee' and cleared_at is null")).length, 1);
});

test('a first fetch with ECHO down or cut short lists nothing, rather than counting terminated permits', async () => {
  await db.query('delete from facilities');
  await db.query('delete from geo_cache');
  const count = async () => (await getMap('maumee'))!.dischargers.length;
  const later = async (days: number) => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() + days * 86_400_000 });
    await refreshNetwork();
    mock.timers.reset();
  };
  echoDown = true;
  await later(10);
  assert.equal(await count(), 0);
  echoDown = false;
  cutShort = true;
  await later(20);
  assert.equal(await count(), 0, 'fewer records than ECHO said it found');
  cutShort = false;
  await later(30);
  assert.equal(await count(), 2);
  assert.ok((await getMap('maumee'))!.sources.some((s) => /terminated permits are not counted/i.test(s.label)));
});
