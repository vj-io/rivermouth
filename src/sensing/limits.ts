/** Sensor limits, each with the measurement behind it. */

/** A reading older than this is not current. Gauges report every 15 minutes. */
export const STALE_HOURS = 6;

/**
 * Identical consecutive readings before a probe counts as stuck. Measured with
 * scripts/find-events.ts over 2026 at both Maumee gauges and 2024 to September 2025 at the
 * Cuyahoga (12,000 to 31,000 readings a series, 15 minutes apart). "max" is the longest run of one
 * value on a sensor with no fault code; the limit sits above it.
 */
export const FLATLINE_COUNT: Record<string, number> = {
  '63680': 24,  // turbidity, 0.1 FNU: p99.9 4 to 5, max 11. Limit 6 h.
  '00300': 192, // dissolved oxygen, 0.1 mg/L: p99.9 22 to 60, max 116 (29 h). Limit 2 days.
  '00400': 576, // pH, 0.1: p99.9 136 to 373, max 452 (4.7 days). Limit 6 days.
  '00095': 144, // conductance, 1 µS/cm: p99.9 17 to 25, max 92 (23 h). Limit 36 h.
};

/**
 * USGS qualifier codes that mean the value cannot be trusted. A year of the archive carried only
 * URBAN and FORCEINTERPOLATION, both kept (DECISIONS 5). Apart from DISCONTINUED, seen on an old
 * row, this list of fault words is unverified: none appeared in the archive that was read.
 */
const FAULTS = /^(EQUIP|EQP|MAINT|MNT|ICE|DISCONTINUED|BACKWATER)/i;
export const faultCode = (qualifier: string | null): boolean => !!qualifier?.split(',').some((q) => FAULTS.test(q));
