/** Open-Meteo hourly precipitation. Written against fixtures/api/open-meteo.precipitation.json. Owner: senses. */
import { z } from 'zod';
import { getJson, SourceError } from './http.ts';

const schema = z.object({ hourly: z.object({ time: z.array(z.string()), precipitation: z.array(z.number().nullable()) }) });
const DAY = 86_400_000;

export const sourceUrl = 'https://open-meteo.com/';
export interface Rain { t: string; mm: number }

export function parseRain(body: unknown): Rain[] {
  const p = schema.safeParse(body);
  if (!p.success) throw new SourceError('Open-Meteo answered in a shape that was not expected');
  const { time, precipitation } = p.data.hourly;
  // Each value is the sum for the hour ending at its time. Times are UTC without a suffix.
  return time.flatMap((t, i) => (precipitation[i] == null ? [] : [{ t: new Date(`${t}Z`).toISOString(), mm: precipitation[i] }]));
}

/**
 * Hourly rain with start < t <= end. The archive host lags a few days, so anything recent comes
 * from the forecast host, which keeps 92 past days.
 */
export async function precipitation(lat: number, lon: number, start: Date, end: Date): Promise<Rain[]> {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const recent = Date.now() - start.getTime() < 80 * DAY;
  const host = recent ? 'https://api.open-meteo.com/v1/forecast' : 'https://archive-api.open-meteo.com/v1/archive';
  const q = new URLSearchParams({
    latitude: String(lat), longitude: String(lon), hourly: 'precipitation', timezone: 'UTC',
    start_date: day(start), end_date: day(end),
  });
  return parseRain(await getJson(`${host}?${q}`)).filter((r) => Date.parse(r.t) > start.getTime() && Date.parse(r.t) <= end.getTime());
}
