import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { PAUSE } from '../../src/adapters/http.ts';
import { closeDb, db } from '../../src/db/index.ts';
import { detect, type Detected } from '../../src/sensing/detect.ts';
import { pollSensors } from '../../src/sensing/poll.ts';
import { saveReadings } from '../../src/sensing/readings.ts';
import { vitalsAt } from '../../src/sensing/vitals.ts';
import { sensorTools } from '../../src/sensing/tools.ts';
import { GET as yourRiver } from '../../src/app/api/your-river/route.ts';
import { GET as vitalsRoute } from '../../src/app/api/rivers/[slug]/vitals/route.ts';
import { GET as mapRoute } from '../../src/app/api/rivers/[slug]/map/route.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;

const SITE = 'USGS-04193500';
const STEP = 900_000;
const T0 = Date.parse('2026-06-01T00:00:00Z');
const at = (i: number) => new Date(T0 + i * STEP);

let down = false;
let urls: string[] = [];
before(() => {
  PAUSE.retryMs = 1;
  globalThis.fetch = (async (input: string) => {
    const url = String(input);
    urls.push(url);
    if (down) return new Response('no', { status: 503 });
    if (url.includes('open-meteo')) return Response.json({ hourly: { time: [], precipitation: [] } });
    return Response.json({ features: [] });
  }) as typeof fetch;
});
after(closeDb);

/** Eight days of a quiet river with one two-hour turbidity spike on day 7, at steady flow. */
const series = Array.from({ length: 768 }, (_, i) => ({
  i, turb: i >= 672 && i < 680 ? 200 : 10 + (i % 5), flow: 1000 + (i % 3),
}));
const store = (from: number, to: number) => saveReadings('live', series.slice(from, to).flatMap((r) => [
  { site: SITE, param: '63680', t: at(r.i).toISOString(), v: r.turb, approval: 'Provisional', qualifier: 'URBAN' },
  { site: SITE, param: '00060', t: at(r.i).toISOString(), v: r.flow, approval: 'Provisional', qualifier: null },
]));

test('an event is reported opened once and closed once as readings arrive', async () => {
  const seen: Detected[] = [];
  let have = 0;
  for (const upTo of [600, 674, 676, 678, 690, 700, 768]) {
    await store(have, upTo);
    have = upTo;
    seen.push(...await detect('live', at(upTo - 1)));
    assert.deepEqual(await detect('live', at(upTo - 1)), [], 'a second pass changes nothing');
  }
  assert.deepEqual(seen.map((d) => d.change), ['opened', 'closed']);
  assert.equal(seen[0].action, 'investigate');
  assert.equal(seen[0].anomaly.context_label, 'unexplained');
  assert.equal(seen[1].anomaly.id, seen[0].anomaly.id);
  assert.equal(seen[1].anomaly.peak_value, 200);
  assert.equal((await db.query('select 1 from anomalies')).length, 1);
});

test('a start that moves with a revised reading is still the same event', async () => {
  await db.query("update readings set v = 12 where site = $1 and param = '63680' and t = $2", [SITE, at(672).toISOString()]);
  assert.deepEqual(await detect('live', at(767)), []);
  assert.equal((await db.query('select 1 from anomalies')).length, 1);
});

test('two passes at once report each change once', async () => {
  await db.query('delete from anomalies');
  const open = await Promise.all([detect('live', at(676)), detect('live', at(676))]);
  assert.deepEqual(open.flat().map((d) => d.change), ['opened']);
  const closed = await Promise.all([detect('live', at(767)), detect('live', at(767))]);
  assert.deepEqual(closed.flat().map((d) => d.change), ['closed']);
});

test('fault-coded readings and events older than eight days raise nothing', async () => {
  await db.query('delete from anomalies');
  await db.query("update readings set qualifier = 'ICE' where site = $1 and param = '63680' and v > 100", [SITE]);
  assert.deepEqual(await detect('live', at(767)), []);
  await db.query("update readings set qualifier = 'URBAN' where site = $1 and param = '63680'", [SITE]);
  // Quiet readings carry on for another week, so the old spike is in view but too old to report.
  await saveReadings('live', Array.from({ length: 700 }, (_, k) => ({ site: SITE, param: '63680', t: at(768 + k).toISOString(), v: 10 + (k % 5), approval: null, qualifier: null })));
  assert.deepEqual(await detect('live', at(672 + 8 * 96 + 20)), []);
  await db.query('delete from readings where site = $1 and t > $2', [SITE, at(767).toISOString()]);
  assert.equal((await detect('live', at(767))).length, 2);
});

test('after the backfill a poll asks only for what is new', async () => {
  const recent = new Date(Date.now() - 2 * 3_600_000);
  await saveReadings('live', [{ site: 'USGS-04193500', param: '00010', t: recent.toISOString(), v: 4, approval: null, qualifier: null }]);
  urls = [];
  await pollSensors();
  const asked = (code: string) => new URL(urls.find((u) => u.includes('04193500') && u.includes(`parameter_code=${code}`))!).searchParams.get('time')!;
  assert.equal(Date.parse(asked('00010').split('/')[0]), recent.getTime() - 3_600_000);
  assert.ok(Date.now() - Date.parse(asked('00065').split('/')[0]) > 7.9 * 86_400_000);
});

test('vitals: fresh, fault-coded, stale and dark', async () => {
  const vital = async (asOf: Date, code = '63680') => (await vitalsAt('maumee', 'live', asOf))[0].vitals.find((v) => v.code === code)!;
  assert.equal((await vital(at(767))).state, 'normal');
  assert.equal((await vital(at(675))).state, 'unexplained');
  const old = await vital(at(767 + 100));
  assert.equal(old.state, 'unavailable');
  assert.equal(old.latest!.t, at(767).toISOString(), 'the last good reading keeps its own time');
  await db.query("update readings set qualifier = 'ICE' where site = $1 and param = '63680' and t = $2", [SITE, at(767).toISOString()]);
  assert.equal((await vital(at(767))).state, 'suspect');
  await db.query("update readings set qualifier = null, v = 40 where site = $1 and param = '63680' and t = $2", [SITE, at(767).toISOString()]);
  const high = await vital(at(767));
  assert.deepEqual([high.state, high.reason.startsWith('Above its usual range')], ['normal', true]);
  assert.match((await vital(at(700))).reason, /^Within its usual range/);
  const cuy = (await vitalsAt('cuyahoga', 'live', at(767)))[0];
  assert.equal(cuy.vitals.find((v) => v.code === '00400')!.state, 'dark');
  assert.ok((await vital(at(767))).series.length <= 168);
});

test('tools see nothing later than asOf, and say when they have nothing', async () => {
  const tools = sensorTools({ slug: 'maumee', source: 'live', asOf: at(600) });
  const r = await tools.get_series_summary({ param: '63680', start: at(500).toISOString(), end: at(767).toISOString() });
  const data = r.data as { max: number; points: unknown[]; last: [string, number] };
  assert.ok(data.max < 20 && data.points.length <= 24);
  assert.equal(data.last[0], at(600).toISOString());
  assert.match(r.source_url, /waterdata\.usgs\.gov/);
  await assert.rejects(tools.get_upstream_dischargers({}), /unavailable/);
  await assert.rejects(sensorTools({ slug: 'maumee', source: 'live', asOf: new Date('2027-01-01Z') }).get_current_conditions(), /unavailable/);
});

test('a source that is down raises one alert, clears on recovery and re-arms', async () => {
  const alerts = () => db.query<{ cleared_at: string | null }>("select cleared_at from desk_alerts where ref_id = $1", [`usgs:${SITE}`]);
  down = true;
  const first = await pollSensors();
  await pollSensors();
  assert.equal(first.polled.length, 0);
  assert.equal((await alerts()).length, 1);
  assert.equal((await alerts())[0].cleared_at, null);
  down = false;
  assert.ok((await pollSensors()).polled.includes(SITE));
  assert.notEqual((await alerts())[0].cleared_at, null);
  down = true;
  await pollSensors();
  assert.equal((await alerts())[0].cleared_at, null);
  down = false;
});

const near = (q: string) => yourRiver(new Request(`http://x.test/api/your-river?${q}`));

test('your-river rejects bad input and says why outside the United States', async () => {
  urls = [];
  for (const q of ['', 'lat=&lon=', 'lat=41.6', 'lat=abc&lon=-83', 'lat=91&lon=0', 'lat=41&lon=-181']) {
    assert.equal((await near(q)).status, 400, q);
  }
  const london = await (await near('lat=51.5074&lon=-0.1278')).json();
  assert.deepEqual(london.gauges, []);
  assert.match(london.note, /United States/);
  assert.equal(urls.length, 0, 'no lookup for any of these');
});

test('your-river rounds before it asks or caches, and lists only fresh stream gauges, nearest first', async () => {
  const feature = (site: string, t: number, lon: number, type = 'ST') => ({
    reading: { properties: { monitoring_location_id: site, parameter_code: '00060', time: new Date(t).toISOString(), value: '5', unit_of_measure: 'ft^3/s', approval_status: 'Provisional', qualifier: null } },
    place: { geometry: { coordinates: [lon, 41.65] }, properties: { id: site, monitoring_location_name: site, site_type_code: type } },
  });
  const now = Date.now();
  const all = [feature('USGS-00000001', now, -83.7), feature('USGS-00000002', now, -83.55), feature('USGS-00000003', now - 72 * 3_600_000, -83.54), feature('USGS-00000004', now, -83.54, 'LK')];
  globalThis.fetch = (async (input: string) => {
    urls.push(String(input));
    return Response.json({ features: all.map((f) => (String(input).includes('latest-continuous') ? f.reading : f.place)) });
  }) as typeof fetch;
  urls = [];
  const first = await (await near('lat=41.65432&lon=-83.53789')).json();
  assert.deepEqual(first.gauges.map((g: { site: string }) => g.site), ['USGS-00000002', 'USGS-00000001']);
  const asked = urls.length;
  assert.ok(asked >= 2 && !urls.join().includes('41.65432'));
  await near('lat=41.6501&lon=-83.5421');
  assert.equal(urls.length, asked, 'same rounded point is served from the cache');
  const [{ key }] = await db.query<{ key: string }>("select key from geo_cache where key like 'your-river:%'");
  assert.equal(key, 'your-river:41.65,-83.54');
});

test('routes: unknown river is 404, known ones answer with a cache header', async () => {
  const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
  for (const route of [vitalsRoute, mapRoute]) {
    assert.equal((await route(new Request('http://x.test'), params('nile'))).status, 404);
    const ok = await route(new Request('http://x.test'), params('maumee'));
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('Cache-Control')!, /max-age/);
  }
});
