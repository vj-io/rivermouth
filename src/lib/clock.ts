/**
 * Two clocks. realNow() is for sensors, staleness and anything compared with a data provider's
 * timestamps. now() adds the demo offset and is for follow-ups, the case timeline and the ledger.
 */
import { getSettings } from './settings.ts';

export const realNow = (): Date => new Date();
export async function clockOffsetSeconds(): Promise<number> {
  return (await getSettings()).demo_clock_offset_seconds;
}
export async function now(): Promise<Date> {
  return new Date(Date.now() + (await clockOffsetSeconds()) * 1000);
}
