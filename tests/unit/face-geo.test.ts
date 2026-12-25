import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levels, sourceName } from '../../src/components/format.ts';
import { DRIFT_KM_PER_HOUR, kmBetween, layLine, placeSoundings, soundings, tint, type Course } from '../../src/components/river-geo.ts';

const lines = JSON.parse(readFileSync('config/river-lines.json', 'utf8')) as Record<string, Course>;
const rivers = (JSON.parse(readFileSync('config/rivers.json', 'utf8')) as { rivers: { slug: string; site: { usgs: string; lat: number; lon: number } | null; sentinels: { usgs: string; lat: number; lon: number }[] }[] }).rivers;
const frame = { w: 1000, h: 800, top: 60, right: 60, bottom: 60, left: 60 };

test('a gauge found by distance along the line is where its coordinates say', () => {
  let checked = 0;
  for (const r of rivers) for (const g of [r.site, ...r.sentinels]) {
    if (!g) continue;
    const course = lines[r.slug], line = layLine(course, frame);
    const [x, y] = line.at(course.gauges.find((c) => c.site === g.usgs)!.km), [gx, gy] = line.project(g.lon, g.lat);
    const pxPerKm = Math.hypot(...[0, 1].map((i) => line.project(...(course.line[0] as [number, number]))[i] - line.project(...(course.line[40] as [number, number]))[i])) / kmBetween(course.line[0], course.line[40]);
    assert.ok(Math.hypot(x - gx, y - gy) / pxPerKm < 2.5, `${g.usgs} is ${(Math.hypot(x - gx, y - gy) / pxPerKm).toFixed(1)} km off`);
    checked++;
  }
  assert.equal(checked, 3);
});

test('a sounding shows the reading taken when that water passed the gauge above it', () => {
  const asOf = Date.parse('2026-12-25T12:00:00Z');
  const hourly = (base: number): [string, number][] => Array.from({ length: 168 }, (_, i) => [new Date(asOf - (167 - i) * 3_600_000).toISOString(), base + 167 - i]);
  const s = soundings(200, [{ name: 'lower', km: 160, series: hourly(1000) }, { name: 'upper', km: 100, series: hourly(0) }], asOf, 5);
  assert.equal(s[0].km, 100);
  assert.ok(s.every((x) => x.km >= 100), 'nothing upstream of the first gauge');
  for (const x of s) {
    const hoursAgo = (x.gauge === 'lower' ? x.v - 1000 : x.v);
    assert.ok(Math.abs(hoursAgo - x.kmSince / DRIFT_KM_PER_HOUR) <= 0.51, `${x.km}: ${hoursAgo}`);
    assert.equal(x.gauge, x.km >= 160 ? 'lower' : 'upper');
  }
  assert.deepEqual(soundings(200, [{ name: 'silent', km: 100, series: [['2026-12-01T00:00:00Z', 5]] }], asOf, 5), [], 'an old reading is not placed as if it were recent');
});

test('numerals never touch each other or a taken place', () => {
  const line = layLine(lines.maumee, frame);
  const taken = [{ x: 300, y: 500, w: 120, h: 30 }];
  const items = Array.from({ length: 40 }, (_, i) => ({ km: 132 + i * 4, label: '331' }));
  const placed = placeSoundings(line, items, 15, [24, 48], taken, frame);
  assert.ok(placed.length >= 25, `only ${placed.length} placed`);
  const all = [...placed.map((p) => ({ x: p.x, y: p.y, w: 31, h: 20 })), ...taken];
  for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) * 2 >= a.w + b.w || Math.abs(a.y - b.y) * 2 >= a.h + b.h);
});

test('muddier water is browner', () => {
  assert.equal(tint(null), 'rgb(11 85 99)');
  assert.equal(tint(5), 'rgb(11 85 99)');
  assert.equal(tint(4000), 'rgb(138 90 18)');
  const red = (s: string) => Number(s.match(/\d+/)![0]);
  assert.ok(red(tint(40)) < red(tint(98)) && red(tint(98)) < red(tint(331)));
});

test('a value axis has two or three round levels inside its range, written with the digits they need', () => {
  const texts = (lo: number, hi: number) => levels(lo, hi).map((l) => l.label);
  assert.deepEqual(texts(0, 640), ['0', '500']);
  assert.deepEqual(texts(4880, 22200), ['5,000', '10,000', '15,000', '20,000'].filter((_, i) => i % 2));
  assert.deepEqual(texts(7.4, 8.6), ['7.5', '8.0', '8.5']);
  assert.deepEqual(texts(7.9, 8.14), ['7.9', '8.0', '8.1']);
  let checked = 0;
  for (let i = 0; i < 600; i++) {
    const lo = (i % 97) * 1.37 ** (i % 13), hi = lo + 10 ** ((i % 41) / 8 - 1), got = levels(lo, hi);
    assert.ok(got.length === 2 || got.length === 3, `${lo} to ${hi}: ${got.length}`);
    for (const l of got) { assert.ok(l.v >= lo - 1e-9 && l.v <= hi + 1e-9, `${l.v} in ${lo} to ${hi}`); assert.equal(Number(l.label.replaceAll(',', '')), l.v); checked++; }
    assert.equal(new Set(got.map((l) => l.label)).size, got.length);
  }
  assert.ok(checked > 1200);
});
test('only the hosts we read from are named as a source', () => {
  for (const [url, name] of [
    ['https://waterdata.usgs.gov/monitoring-location/USGS-04193500/', 'USGS'], ['https://api.water.usgs.gov/nldi/linked-data/x', 'USGS'], ['https://echo.epa.gov/detailed-facility-report?fid=1', 'EPA ECHO'], ['https://open-meteo.com/', 'Open-Meteo'],
    // Every host whose address the adapters give as a source, so that no real one falls through.
    ['https://api.waterdata.usgs.gov/a', 'USGS'], ['https://api.water.usgs.gov/nldi/a', 'USGS'], ['https://echodata.epa.gov/a', 'EPA'], ['https://api.open-meteo.com/v1', 'Open-Meteo'], ['https://archive-api.open-meteo.com/v1', 'Open-Meteo'],
    ['https://evil.example/a', null], ['https://usgs.gov.evil.example/', null], ['https://evil.example/waterdata.usgs.gov/', null], ['https://notusgs.gov/', null], ['https://usgs.gov@evil.example/', null], ['javascript:alert(1)//usgs.gov', null], ['http://usgs.gov/', null], ['usgs.gov', null], ['', null],
  ] as const) assert.equal(sourceName(url), name, url);
});
