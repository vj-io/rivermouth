/** How numbers, times and measures are written on every page. Pure. */
const DIGITS: Record<string, number> = { '00060': 0, '00095': 0, '00300': 1, '00400': 1, '00010': 1, '00065': 2 };
export function num(v: number, code = ''): string {
  const d = DIGITS[code] ?? (Math.abs(v) >= 100 ? 0 : 1);
  return v.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: code === '00300' || code === '00400' ? d : 0 });
}
const part = (t: string, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleString('en-GB', { timeZone: 'UTC', ...o });
/** 25 Dec, 14:30 UTC */
export const when = (t: string) => `${part(t, { day: 'numeric', month: 'short' })}, ${part(t, { hour: '2-digit', minute: '2-digit' })} UTC`;
/** 25 December 2026 */
export const day = (t: string) => part(t, { day: 'numeric', month: 'long', year: 'numeric' });
export const shortDay = (t: string) => part(t, { day: 'numeric', month: 'short' });
/** "2025-09-05" -> 5 September 2025, "2024-10" -> October 2024 */
export const lastSeen = (s: string) => (s.length > 7 ? day(s) : part(`${s}-01`, { month: 'long', year: 'numeric' }));
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What each measure means to someone who has never seen one. */
export const PLAIN: Record<string, { name: string; gloss: string }> = {
  '00060': { name: 'Flow', gloss: 'how much water is going past' },
  '00065': { name: 'Water level', gloss: 'height of the water at the gauge' },
  '00010': { name: 'Temperature', gloss: 'of the water' },
  '00095': { name: 'Conductance', gloss: 'dissolved salts, road salt among them' },
  '00300': { name: 'Dissolved oxygen', gloss: 'what fish breathe' },
  '00400': { name: 'pH', gloss: 'acid below 7, alkaline above' },
  '63680': { name: 'Turbidity', gloss: 'how cloudy the water is' },
};
export const plainName = (code: string, fallback = code) => PLAIN[code]?.name ?? fallback;
/** "Maumee River at Waterville OH" -> Waterville */
export const placeOf = (gauge: string) => gauge.replace(/^.* (?:at|near) /, '').replace(/ [A-Z]{2}$/, '');
export const CASE_STATUS: Record<string, string> = {
  draft: 'Being drafted', awaiting_approval: 'Waiting for the guardian', sent: 'Waiting for an answer', acknowledged: 'Acknowledged, no answer yet',
  responded: 'Answered', resolved: 'Resolved', closed: 'Closed',
};
