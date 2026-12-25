import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RULES, classifyContext, median, robustScale, scan, sensorFault,
  type Reading,
} from './anomaly.ts';

/* ---------- deterministic synthetic 15-minute data ---------- */

const STEP = 15 * 60 * 1000;
const T0 = Date.parse('2026-06-01T00:00:00Z');

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
}

/** `days` of readings: base + diurnal swing + small noise. */
function series(days: number, base: number, swing: number, noise: number, seed = 1, t0 = T0): Reading[] {
  const rnd = lcg(seed);
  const out: Reading[] = [];
  for (let i = 0; i < days * 96; i++) {
    const hour = (i % 96) / 4;
    const v = base + swing * Math.sin(((hour - 9) / 24) * 2 * Math.PI) + noise * rnd();
    out.push({ t: new Date(t0 + i * STEP).toISOString(), v: Math.round(v * 100) / 100 });
  }
  return out;
}

/** Overwrite `count` readings starting at index `at` using fn(originalValue, offset). */
function inject(s: Reading[], at: number, count: number, fn: (v: number, k: number) => number): Reading[] {
  return s.map((r, i) => (i >= at && i < at + count ? { t: r.t, v: fn(r.v, i - at) } : r));
}

const DO = DEFAULT_RULES['00300'];
const PH = DEFAULT_RULES['00400'];
const TURB = DEFAULT_RULES['63680'];
const SC = DEFAULT_RULES['00095'];

/* ---------- statistics ---------- */

test('median and robustScale', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.ok(Number.isNaN(median([])));
  // MAD of [1..9] around 5 is 2 -> scaled 2.9652
  assert.ok(Math.abs(robustScale([1, 2, 3, 4, 5, 6, 7, 8, 9], 5) - 2.9652) < 1e-9);
});

/* ---------- detection ---------- */

test('clean dissolved-oxygen record with a normal diurnal cycle raises nothing', () => {
  assert.deepEqual(scan(series(10, 9, 1.2, 0.2), DO), []);
});

test('oxygen sag is detected once, with the numbers a reviewer needs', () => {
  const at = 8 * 96 + 20;
  const s = inject(series(10, 9, 1.2, 0.2), at, 10, () => 3.4);
  const events = scan(s, DO);
  assert.equal(events.length, 1);
  const ev = events[0];
  assert.equal(ev.direction, 'low');
  assert.equal(ev.startedAt, s[at].t);
  assert.equal(ev.peakValue, 3.4);
  assert.equal(ev.readings, 10);
  assert.ok(ev.reasons.includes('z_low'));
  assert.ok(ev.reasons.includes('below_threshold'));
  assert.ok(ev.peakZ < -4);
  assert.ok(ev.baselineMedian > 8 && ev.baselineMedian < 10);
  assert.ok(ev.endedAt !== null, 'event should close once readings recover');
});

test('a single spiked reading is not an event', () => {
  const s = inject(series(10, 12, 2, 1, 2), 8 * 96, 1, () => 400);
  assert.deepEqual(scan(s, TURB), []);
});

test('two spiked readings are still below the persistence bar', () => {
  const s = inject(series(10, 12, 2, 1, 2), 8 * 96, 2, () => 400);
  assert.deepEqual(scan(s, TURB), []);
});

test('sentinel / impossible values are ignored rather than alarmed on', () => {
  const s = inject(series(10, 9, 1.2, 0.2), 8 * 96, 6, () => -999999);
  assert.deepEqual(scan(s, DO), []);
});

test('an event still running at the end of the record is reported as open', () => {
  const base = series(10, 12, 2, 1, 3);
  const at = base.length - 8;
  const events = scan(inject(base, at, 8, (v) => v * 9), TURB);
  assert.equal(events.length, 1);
  assert.equal(events[0].endedAt, null);
});

test('a long event stays one event: the baseline is frozen while it is open', () => {
  const at = 8 * 96;
  const s = inject(series(12, 9, 1.2, 0.2), at, 96 * 2, () => 3.0); // 48 h sag
  const events = scan(s, DO);
  assert.equal(events.length, 1);
  assert.equal(events[0].readings, 96 * 2);
});

test('pH excursions are caught in both directions', () => {
  const up = scan(inject(series(10, 7.8, 0.15, 0.04, 4), 8 * 96, 8, () => 9.4), PH);
  const down = scan(inject(series(10, 7.8, 0.15, 0.04, 4), 8 * 96, 8, () => 5.9), PH);
  assert.equal(up.length, 1);
  assert.equal(up[0].direction, 'high');
  assert.ok(up[0].reasons.includes('above_threshold'));
  assert.equal(down.length, 1);
  assert.equal(down[0].direction, 'low');
});

test('small turbidity wiggles do not pass the ratio/delta guards', () => {
  // +10 FNU on a 12 FNU base is a large z on a quiet baseline but not a real event
  const s = inject(series(10, 12, 0.5, 0.2, 5), 8 * 96, 12, (v) => v + 10);
  assert.deepEqual(scan(s, TURB), []);
});

test('needs a minimum baseline before judging anything', () => {
  const s = inject(series(1, 9, 1.2, 0.2).slice(0, 30), 20, 8, () => 3.0);
  assert.deepEqual(scan(s, DO), []);
});

/* ---------- hydrologic context ---------- */

test('turbidity spike with a rising river is storm-explained', () => {
  const at = 8 * 96 + 10;
  const turb = inject(series(10, 12, 2, 1, 6), at, 24, (v) => v * 8);
  const flow = inject(series(10, 400, 10, 8, 7), at - 8, 60, (v, k) => v * (1 + Math.min(k, 12) / 6));
  const ev = scan(turb, TURB)[0];
  const ctx = classifyContext(ev, flow, 14.2);
  assert.equal(ctx.label, 'storm_explained');
  assert.equal(ctx.action, 'log');
  assert.ok((ctx.dischargeRatio ?? 0) > 1.5);
});

test('the same spike with flat flow and no rain is unexplained', () => {
  const at = 8 * 96 + 10;
  const turb = inject(series(10, 12, 2, 1, 6), at, 24, (v) => v * 8);
  const flow = series(10, 400, 10, 8, 7);
  const ctx = classifyContext(scan(turb, TURB)[0], flow, 0);
  assert.equal(ctx.label, 'unexplained');
  assert.equal(ctx.action, 'investigate');
});

test('rain alone (no gauge response yet) still explains turbidity', () => {
  const at = 8 * 96 + 10;
  const turb = inject(series(10, 12, 2, 1, 6), at, 24, (v) => v * 8);
  const ctx = classifyContext(scan(turb, TURB)[0], series(10, 400, 10, 8, 7), 9);
  assert.equal(ctx.label, 'storm_explained');
});

test('winter conductance spike with a little melt reads as possible road salt', () => {
  const winter = Date.parse('2026-01-05T00:00:00Z');
  const at = 8 * 96 + 10;
  const sc = inject(series(10, 700, 20, 10, 8, winter), at, 20, (v) => v + 900);
  const flow = inject(series(10, 400, 10, 8, 9, winter), at - 6, 40, (v) => v * 1.2);
  const ev = scan(sc, SC)[0];
  assert.equal(ev.direction, 'high');
  const ctx = classifyContext(ev, flow, 2);
  assert.equal(ctx.label, 'possible_road_salt');
  assert.equal(ctx.action, 'review');
});

test('the same conductance spike in summer with flat flow is unexplained', () => {
  const at = 8 * 96 + 10;
  const sc = inject(series(10, 700, 20, 10, 8), at, 20, (v) => v + 900);
  const ctx = classifyContext(scan(sc, SC)[0], series(10, 400, 10, 8, 9), 0);
  assert.equal(ctx.label, 'unexplained');
});

test('oxygen sag during high flow is flagged for review, not dismissed', () => {
  const at = 8 * 96 + 10;
  const oxy = inject(series(10, 9, 1.2, 0.2), at, 12, () => 3.6);
  const flow = inject(series(10, 400, 10, 8, 7), at - 8, 60, (v) => v * 2.5);
  const ctx = classifyContext(scan(oxy, DO)[0], flow, 20);
  assert.equal(ctx.label, 'storm_associated');
  assert.equal(ctx.action, 'review');
});

test('with no flow or rain data the verdict is cautious', () => {
  const at = 8 * 96 + 10;
  const turb = inject(series(10, 12, 2, 1, 6), at, 24, (v) => v * 8);
  const ctx = classifyContext(scan(turb, TURB)[0], [], null);
  assert.equal(ctx.label, 'unexplained');
  assert.equal(ctx.action, 'review');
});

test('what was not measured is never called steady or dry', () => {
  const at = 8 * 96 + 10;
  const ev = scan(inject(series(10, 12, 2, 1, 6), at, 24, (v) => v * 8), TURB)[0];
  const noFlow = classifyContext(ev, [], 0);
  assert.deepEqual([noFlow.label, noFlow.action], ['unexplained', 'review'], 'a storm upstream cannot be ruled out without the flow');
  assert.doesNotMatch(noFlow.rationale.join(' '), /steady/);
  const noRain = classifyContext(ev, series(10, 400, 10, 8, 7), null);
  assert.deepEqual([noRain.label, noRain.action], ['unexplained', 'investigate'], 'a steady river had no storm');
  assert.doesNotMatch(noRain.rationale.join(' '), /no significant rain/);
  assert.match(noRain.rationale.join(' '), /rain record was unavailable/);
});

/* ---------- sensor faults ---------- */

test('flat-lined probe is suspect', () => {
  const s = inject(series(2, 9, 1.2, 0.2), 2 * 96 - 12, 12, () => 7.77);
  const f = sensorFault(s, DO, new Date(Date.parse(s[s.length - 1].t) + STEP));
  assert.equal(f.suspect, true);
  assert.match(f.reasons.join(' '), /flat-lined/);
});

test('stale feed is suspect', () => {
  const s = series(2, 9, 1.2, 0.2);
  const f = sensorFault(s, DO, new Date(Date.parse(s[s.length - 1].t) + 9 * 3_600_000));
  assert.equal(f.suspect, true);
  assert.match(f.reasons.join(' '), /stale feed/);
});

test('healthy feed is not suspect', () => {
  const s = series(2, 9, 1.2, 0.2);
  const f = sensorFault(s, DO, new Date(Date.parse(s[s.length - 1].t) + STEP));
  assert.deepEqual(f, { suspect: false, reasons: [] });
});
