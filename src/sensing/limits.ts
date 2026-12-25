/** Sensor limits, each with the measurement behind it. */
export const STALE_HOURS = 6;
export const FLATLINE_COUNT: Record<string, number> = { '63680': 12, '00300': 192, '00400': 480, '00095': 48 };
const FAULTS = /^(EQUIP|MAINT|ICE|DISCONTINUED|BACKWATER)/i;
export const faultCode = (qualifier: string | null): boolean => !!qualifier?.split(',').some((q) => FAULTS.test(q));
