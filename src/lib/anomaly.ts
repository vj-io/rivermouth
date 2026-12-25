/**
 * Rivermouth — sensor anomaly detection (pure functions, no I/O).
 *
 * Design goals
 *  - Robust to the things real 15-minute river data does: spikes, gaps, drift, storms.
 *  - Never "cry wolf": a single odd reading is not an event; a storm is not a spill.
 *  - Explainable: every event carries the numbers a human (or a regulator) can check.
 *
 * Method
 *  - Baseline = median / MAD of the trailing window, EXCLUDING a guard period right
 *    before the reading, so an event cannot contaminate its own baseline.
 *  - A reading "exceeds" when its robust z-score passes the rule's threshold in the
 *    rule's direction (plus optional minimum ratio / delta), or crosses a hard
 *    screening threshold.
 *  - An event opens after `persist` consecutive exceedances and closes after `clear`
 *    consecutive normal readings.
 *  - classifyContext() then asks the hydrologist's first question: "was it raining?"
 *
 * Screening thresholds here are defaults for triage, NOT regulatory determinations.
 * Run the tests: node --test src/lib/anomaly.test.ts   (Node >= 22.18, no deps)
 */

export interface Reading {
  /** ISO-8601 timestamp */
  t: string;
  /** numeric value in the parameter's unit */
  v: number;
}

export interface ParamRule {
  code: string;
  name: string;
  unit: string;
  /** which direction is worrying */
  direction: 'low' | 'high' | 'both';
  /** values outside this range are treated as sensor errors and ignored */
  plausibleMin: number;
  plausibleMax: number;
  /** hard screening thresholds: below hardMin / above hardMax always exceeds */
  hardMin?: number;
  hardMax?: number;
  /** floor for the robust scale, so a very flat baseline cannot make noise look huge */
  minScale: number;
  /** for 'high' exceedances: value must also be >= minRatio * baseline median */
  minRatio?: number;
  /** absolute change from baseline median required (in unit) */
  minDelta?: number;
}

/** USGS parameter codes used by Rivermouth, with default screening rules. */
export const DEFAULT_RULES: Record<string, ParamRule> = {
  '00300': {
    code: '00300', name: 'Dissolved oxygen', unit: 'mg/L', direction: 'low',
    plausibleMin: 0, plausibleMax: 20, hardMin: 4.0, minScale: 0.15, minDelta: 1.0,
  },
  '00400': {
    code: '00400', name: 'pH', unit: 'std units', direction: 'both',
    plausibleMin: 2, plausibleMax: 12, hardMin: 6.5, hardMax: 9.0, minScale: 0.05, minDelta: 0.4,
  },
  '63680': {
    code: '63680', name: 'Turbidity', unit: 'FNU', direction: 'high',
    plausibleMin: 0, plausibleMax: 4000, minScale: 1.0, minRatio: 3, minDelta: 15,
  },
  '00095': {
    code: '00095', name: 'Specific conductance', unit: 'µS/cm', direction: 'both',
    plausibleMin: 1, plausibleMax: 50000, minScale: 8, minDelta: 150,
  },
};

export const DISCHARGE_CODE = '00060';

export interface DetectOptions {
  /** trailing baseline length in hours (default 7 days) */
  baselineHours?: number;
  /** hours immediately before each reading excluded from its baseline (default 6) */
  guardHours?: number;
  /** minimum readings required in the baseline window (default 48 = 12 h of 15-min data) */
  minBaseline?: number;
  /** robust z-score threshold (default 4) */
  zThreshold?: number;
  /** consecutive exceedances needed to open an event (default 3 = 45 min) */
  persist?: number;
  /** consecutive normal readings needed to close an event (default 4 = 1 h) */
  clear?: number;
}

export type ExceedReason = 'z_high' | 'z_low' | 'below_threshold' | 'above_threshold';

export interface AnomalyEvent {
  code: string;
  name: string;
  unit: string;
  direction: 'low' | 'high';
  startedAt: string;
  /** null while the event is still open at the end of the series */
  endedAt: string | null;
  peakAt: string;
  peakValue: number;
  /** robust z at the peak (signed) */
  peakZ: number;
  baselineMedian: number;
  baselineScale: number;
  baselineCount: number;
  reasons: ExceedReason[];
  /** number of exceeding readings inside the event */
  readings: number;
}

const HOUR = 3_600_000;

export function median(xs: number[]): number {
  if (xs.length === 0) return NaN;
  // A typed array sorts numbers several times faster, and this runs once or twice per reading.
  const s = Float64Array.from(xs).sort();
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Median absolute deviation scaled to be comparable to a standard deviation. */
export function robustScale(xs: number[], med: number): number {
  return 1.4826 * median(xs.map((x) => Math.abs(x - med)));
}

function isPlausible(v: number, rule: ParamRule): boolean {
  return Number.isFinite(v) && v >= rule.plausibleMin && v <= rule.plausibleMax;
}

interface Verdict {
  exceeds: boolean;
  direction: 'low' | 'high' | null;
  z: number;
  reasons: ExceedReason[];
}

function judge(v: number, med: number, scale: number, rule: ParamRule, zThreshold: number): Verdict {
  const z = (v - med) / scale;
  const reasons: ExceedReason[] = [];
  let direction: 'low' | 'high' | null = null;

  const wantsHigh = rule.direction === 'high' || rule.direction === 'both';
  const wantsLow = rule.direction === 'low' || rule.direction === 'both';

  if (wantsHigh && z >= zThreshold) {
    const ratioOk = rule.minRatio === undefined || (med > 0 ? v >= rule.minRatio * med : true);
    const deltaOk = rule.minDelta === undefined || v - med >= rule.minDelta;
    if (ratioOk && deltaOk) { reasons.push('z_high'); direction = 'high'; }
  }
  if (wantsLow && z <= -zThreshold) {
    const deltaOk = rule.minDelta === undefined || med - v >= rule.minDelta;
    if (deltaOk) { reasons.push('z_low'); direction = 'low'; }
  }
  if (rule.hardMin !== undefined && v < rule.hardMin) { reasons.push('below_threshold'); direction = 'low'; }
  if (rule.hardMax !== undefined && v > rule.hardMax) { reasons.push('above_threshold'); direction = 'high'; }

  return { exceeds: reasons.length > 0, direction, z, reasons };
}

/**
 * Scan a time-ordered series and return every anomaly event in it.
 * Works for both live use (look at the last event; endedAt === null means "happening now")
 * and replay of historical data.
 */
export function scan(series: Reading[], rule: ParamRule, opts: DetectOptions = {}): AnomalyEvent[] {
  const baselineMs = (opts.baselineHours ?? 168) * HOUR;
  const guardMs = (opts.guardHours ?? 6) * HOUR;
  const minBaseline = opts.minBaseline ?? 48;
  const zThreshold = opts.zThreshold ?? 4;
  const persist = opts.persist ?? 3;
  const clear = opts.clear ?? 4;

  const pts = series
    .filter((r) => isPlausible(r.v, rule))
    .map((r) => ({ ms: Date.parse(r.t), t: r.t, v: r.v }))
    .filter((p) => Number.isFinite(p.ms))
    .sort((a, b) => a.ms - b.ms);

  const events: AnomalyEvent[] = [];
  let open: AnomalyEvent | null = null;
  let run: { t: string; v: number; verdict: Verdict; med: number; scale: number; n: number }[] = [];
  let normalStreak = 0;
  let lo = 0; // first index inside the baseline window
  let hi = 0; // first index NOT inside the baseline window (exclusive upper bound)

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    while (lo < i && pts[lo].ms < p.ms - baselineMs) lo++;
    while (hi < i && pts[hi].ms <= p.ms - guardMs) hi++;

    // While an event is open, freeze the baseline at its pre-event value so a long
    // event cannot slowly teach the baseline that "polluted" is normal.
    let med: number, scale: number, n: number;
    if (open) {
      med = open.baselineMedian; scale = open.baselineScale; n = open.baselineCount;
    } else {
      const window = pts.slice(lo, hi).map((q) => q.v);
      n = window.length;
      if (n < minBaseline) { run = []; continue; }
      med = median(window);
      scale = Math.max(robustScale(window, med), rule.minScale);
    }

    const verdict = judge(p.v, med, scale, rule, zThreshold);

    if (!open) {
      if (verdict.exceeds) {
        run.push({ t: p.t, v: p.v, verdict, med, scale, n });
        if (run.length >= persist) {
          const first = run[0];
          open = {
            code: rule.code, name: rule.name, unit: rule.unit,
            direction: verdict.direction ?? 'high',
            startedAt: first.t, endedAt: null,
            peakAt: first.t, peakValue: first.v, peakZ: first.verdict.z,
            baselineMedian: first.med, baselineScale: first.scale, baselineCount: first.n,
            reasons: [], readings: 0,
          };
          for (const r of run) absorb(open, r.t, r.v, r.verdict);
          run = [];
          normalStreak = 0;
        }
      } else {
        run = [];
      }
    } else if (verdict.exceeds) {
      absorb(open, p.t, p.v, verdict);
      normalStreak = 0;
    } else {
      normalStreak++;
      if (normalStreak >= clear) {
        open.endedAt = p.t;
        events.push(open);
        open = null;
        normalStreak = 0;
      }
    }
  }
  if (open) events.push(open);
  return events;
}

function absorb(ev: AnomalyEvent, t: string, v: number, verdict: Verdict): void {
  ev.readings++;
  for (const r of verdict.reasons) if (!ev.reasons.includes(r)) ev.reasons.push(r);
  const more = ev.direction === 'low' ? v < ev.peakValue : v > ev.peakValue;
  if (more || ev.readings === 1) { ev.peakValue = v; ev.peakAt = t; ev.peakZ = verdict.z; }
}

/* ------------------------------------------------------------------------- */
/* Sensor-fault heuristics                                                   */
/* ------------------------------------------------------------------------- */

export interface FaultCheck {
  suspect: boolean;
  reasons: string[];
}

/**
 * Cheap checks that catch the commonest "the sensor is lying" cases before anyone
 * is alarmed: a flat-lined probe, impossible values, or a stale feed.
 */
export function sensorFault(
  series: Reading[],
  rule: ParamRule,
  now: Date,
  opts: { flatlineCount?: number; staleHours?: number } = {},
): FaultCheck {
  const flatlineCount = opts.flatlineCount ?? 12;
  const staleMs = (opts.staleHours ?? 6) * HOUR;
  const reasons: string[] = [];
  if (series.length === 0) return { suspect: true, reasons: ['no data'] };

  const tail = series.slice(-flatlineCount);
  if (tail.length === flatlineCount && tail.every((r) => r.v === tail[0].v)) {
    reasons.push(`flat-lined: ${flatlineCount} identical readings (${tail[0].v} ${rule.unit})`);
  }
  const implausible = series.slice(-24).filter((r) => !isPlausible(r.v, rule)).length;
  if (implausible >= 3) reasons.push(`${implausible} implausible values in the last 24 readings`);

  const lastMs = Date.parse(series[series.length - 1].t);
  if (now.getTime() - lastMs > staleMs) {
    reasons.push(`stale feed: last reading ${Math.round((now.getTime() - lastMs) / HOUR)} h old`);
  }
  return { suspect: reasons.length > 0, reasons };
}

/* ------------------------------------------------------------------------- */
/* Hydrologic context: "was it raining?"                                     */
/* ------------------------------------------------------------------------- */

export type ContextLabel =
  | 'storm_explained'    // consistent with ordinary storm runoff; log, don't alarm
  | 'storm_associated'   // weather-linked but still worth a human look (e.g. DO sag after rain)
  | 'possible_road_salt' // winter conductance spike with melt/rain
  | 'unexplained';       // flat flow, no rain: investigate

export interface ContextResult {
  label: ContextLabel;
  /** suggested handling */
  action: 'log' | 'review' | 'investigate';
  dischargeRatio: number | null;
  dischargeRise6h: number | null;
  precipMm24h: number | null;
  rationale: string[];
}

export interface ContextOptions {
  /** discharge at-or-above this multiple of its baseline counts as "high flow" (default 1.5) */
  highFlowRatio?: number;
  /** fractional rise over the 6 h before the event that counts as "rising" (default 0.25) */
  risingFraction?: number;
  /** 24 h precipitation (mm) that counts as "it rained" (default 5) */
  rainMm?: number;
}

function valueAtOrBefore(pts: { ms: number; v: number }[], ms: number): number | null {
  let best: number | null = null;
  for (const p of pts) { if (p.ms <= ms) best = p.v; else break; }
  return best;
}

export function classifyContext(
  ev: AnomalyEvent,
  discharge: Reading[],
  precipMm24h: number | null = null,
  opts: ContextOptions = {},
): ContextResult {
  const highFlowRatio = opts.highFlowRatio ?? 1.5;
  const risingFraction = opts.risingFraction ?? 0.25;
  const rainMm = opts.rainMm ?? 5;

  const start = Date.parse(ev.startedAt);
  const peak = Date.parse(ev.peakAt);
  const q = discharge
    .map((r) => ({ ms: Date.parse(r.t), v: r.v }))
    .filter((p) => Number.isFinite(p.ms) && Number.isFinite(p.v) && p.v >= 0)
    .sort((a, b) => a.ms - b.ms);

  const base = q.filter((p) => p.ms >= start - 168 * HOUR && p.ms <= start - 6 * HOUR).map((p) => p.v);
  const during = q.filter((p) => p.ms >= start - 6 * HOUR && p.ms <= Math.max(peak, start)).map((p) => p.v);
  const qBase = base.length >= 12 ? median(base) : null;
  const qMax = during.length ? Math.max(...during) : null;
  const dischargeRatio = qBase && qMax !== null && qBase > 0 ? qMax / qBase : null;

  const qStart = valueAtOrBefore(q, start);
  const qBefore = valueAtOrBefore(q, start - 6 * HOUR);
  const dischargeRise6h = qStart !== null && qBefore !== null && qBefore > 0 ? (qStart - qBefore) / qBefore : null;

  const highFlow = dischargeRatio !== null && dischargeRatio >= highFlowRatio;
  const rising = dischargeRise6h !== null && dischargeRise6h >= risingFraction;
  const rained = precipMm24h !== null && precipMm24h >= rainMm;
  const wet = highFlow || rising || rained;
  const month = new Date(start).getUTCMonth() + 1;
  const winter = month === 11 || month === 12 || month <= 3;

  const rationale: string[] = [];
  if (dischargeRatio !== null) rationale.push(`discharge peaked at ${dischargeRatio.toFixed(2)}× its 7-day median`);
  else rationale.push('no usable discharge record for the baseline window');
  if (dischargeRise6h !== null) rationale.push(`discharge changed ${(dischargeRise6h * 100).toFixed(0)}% in the 6 h before onset`);
  if (precipMm24h !== null) rationale.push(`${precipMm24h.toFixed(1)} mm of precipitation in the prior 24 h`);

  const result = (label: ContextLabel, action: ContextResult['action'], why: string): ContextResult => ({
    label, action, dischargeRatio, dischargeRise6h, precipMm24h, rationale: [...rationale, why],
  });

  if (ev.code === '63680' && wet) {
    return result('storm_explained', 'log', 'turbidity normally rises with storm runoff; this matches the flow record');
  }
  if (ev.code === '00095') {
    if (ev.direction === 'low' && wet) {
      return result('storm_explained', 'log', 'conductance normally drops when rain dilutes the river');
    }
    if (ev.direction === 'high' && winter && (wet || (dischargeRatio !== null && dischargeRatio >= 1.1) || (precipMm24h ?? 0) >= 1)) {
      return result('possible_road_salt', 'review', 'winter conductance spike with melt or rain is the classic road-salt signature');
    }
  }
  if (ev.code === '00300' && wet) {
    return result('storm_associated', 'review', 'oxygen sags after storms can accompany sewer overflows; worth a human look');
  }
  if (ev.code === '00400' && wet) {
    return result('storm_associated', 'review', 'pH shifts during runoff are common but not always benign');
  }
  if (dischargeRatio === null) {
    return result('unexplained', 'review', precipMm24h === null ? 'no flow or rain data to rule weather in or out' : 'little rain fell nearby, but without a flow record a storm upstream cannot be ruled out');
  }
  return result('unexplained', 'investigate', precipMm24h === null
    ? 'flow was steady, so a storm does not explain this; the rain record was unavailable'
    : 'flow was steady and there was no significant rain: weather does not explain this');
}
