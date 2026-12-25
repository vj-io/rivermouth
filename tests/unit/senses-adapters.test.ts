import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAUSE, SourceError, getJson } from '../../src/adapters/http.ts';
import { getLatest, getSeries, getSite } from '../../src/adapters/usgs.ts';
import { parseDischargers } from '../../src/adapters/nldi.ts';
import { compliance, parseRows } from '../../src/adapters/echo.ts';
import { parseRain } from '../../src/adapters/weather.ts';
import { recentNonCompliance } from '../../src/sensing/network.ts';

const fixture = (name: string) => JSON.parse(readFileSync(`fixtures/api/${name}.json`, 'utf8'));
let calls: string[] = [];
function answer(...responses: (unknown | number)[]) {
  calls = [];
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url));
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    return typeof r === 'number' ? new Response('no', { status: r }) : new Response(JSON.stringify(r));
  }) as typeof fetch;
}
beforeEach(() => { PAUSE.retryMs = 1; });

test('429 and 5xx are retried once, other errors not at all', async () => {
  answer(429, { ok: 1 });
  assert.deepEqual(await getJson('https://x.test/a'), { ok: 1 });
  assert.equal(calls.length, 2);
  answer(503);
  await assert.rejects(getJson('https://x.test/a'), SourceError);
  assert.equal(calls.length, 2);
  answer(404);
  await assert.rejects(getJson('https://x.test/a'), /HTTP 404/);
  assert.equal(calls.length, 1);
});

test('USGS series: real rows parse, nulls and -999999 are dropped, pages are followed', async () => {
  const slice = fixture('usgs.continuous.waterville-63680.slice');
  const extra = (value: string | null) => ({ ...slice.features[0], properties: { ...slice.features[0].properties, value } });
  answer(
    { ...slice, features: [...slice.features, extra(null), extra('-999999')], links: [{ rel: 'next', href: 'https://api.waterdata.usgs.gov/ogcapi/v1/collections/continuous/items?cursor=2' }] },
    { type: 'FeatureCollection', features: [extra('1.5')], links: [] });
  const rows = await getSeries('USGS-04193500', '63680', new Date('2026-12-16Z'), new Date('2026-12-17Z'));
  assert.equal(calls.length, 2);
  assert.equal(rows.length, slice.features.length + 1);
  assert.ok(rows.some((r) => r.qualifier === 'URBAN' && r.approval === 'Provisional'));
  assert.ok(rows.every((r) => r.v > -1 && r.t.endsWith('Z')));
});

test('USGS latest-continuous and monitoring-location fixtures parse, old dates kept as they are', async () => {
  answer(fixture('usgs.latest-continuous'));
  const latest = await getLatest('USGS-04208000');
  assert.ok(latest.length >= 7);
  assert.ok(latest.some((r) => r.param === '63680' && r.t.startsWith('2025-09-05')), 'a dead sensor keeps its old time');
  answer(fixture('usgs.monitoring-location'));
  assert.equal((await getSite('USGS-04208000')).name, 'Cuyahoga River at Independence OH');
});

test('NLDI outfalls collapse to one entry per permit', () => {
  const body = fixture('nldi.upstream-npdes');
  const list = parseDischargers(body);
  assert.ok(list.length > 30 && list.length < body.features.length, `${list.length} of ${body.features.length}`);
  assert.ok(list.every((d) => d.npdesId.length === 9 && Number.isFinite(d.lat)));
  assert.equal(new Set(list.map((d) => d.npdesId)).size, list.length);
});

test('ECHO rows parse; recent non-compliance comes only from what ECHO says', async () => {
  const rows = parseRows(fixture('echo.get_qid.compliance'));
  assert.equal(rows.OH0020591.inViolationNow, true);
  assert.equal(rows.OH0020591.quartersInSignificantNonCompliance, 4);
  assert.equal(rows.OH0033871.status, 'Terminated');
  assert.equal(recentNonCompliance(rows.OH0020591), true);
  assert.equal(recentNonCompliance(rows.OH0033871), false);
  assert.equal(recentNonCompliance(null), null);
  assert.equal(recentNonCompliance({ ...rows.OH0033871, inViolationNow: null }), null);
  const body = fixture('echo.get_qid.compliance');
  body.Results.Facilities[0].CWPSNCStatus = 'Noncompliance';
  assert.equal(Object.values(parseRows(body))[0].significant, true);
  assert.equal(rows.OH0020591.significant, false);
  answer(fixture('echo.get_facilities.by-permit'), fixture('echo.get_qid.compliance'));
  assert.equal(Object.keys(await compliance(['OH0033871', 'OH0020591', 'OH0021865'])).length, 3);
  assert.equal(calls.length, 2);
});

test('Open-Meteo fixture parses to UTC hours', () => {
  const rain = parseRain(fixture('open-meteo.precipitation'));
  assert.equal(rain.length, fixture('open-meteo.precipitation').hourly.time.length);
  assert.equal(rain[0].t, '2026-12-22T00:00:00.000Z');
});
