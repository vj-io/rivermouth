/** USGS stream gauges near a point, for /api/your-river. */
import { getLatestInBox, getStreamSites, sourceUrl } from '../adapters/usgs.ts';
import { db, json } from '../db/index.ts';
import { realNow } from '../lib/clock.ts';
import type { NearbyGauge } from '../lib/types.ts';
import { paramInfo } from './gauges.ts';

const KM = 40, MAX = 8, LIVE_MS = 48 * 3_600_000, DAY = 24 * 3_600_000;
const SHOWN = ['00060', '00065', '00010', '00095', '00300', '00400', '63680'];

/** Rough boxes: the lower 48, Alaska, Hawaii, Puerto Rico. */
const US = [[24.4, 49.4, -125, -66.9], [51, 72, -180, -129], [18.8, 22.4, -160.4, -154.7], [17.8, 18.6, -67.4, -65.2]];
export const inUnitedStates = (lat: number, lon: number) => US.some(([s, n, w, e]) => lat >= s && lat <= n && lon >= w && lon <= e);

export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(bLat - aLat) / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(rad(bLon - aLon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** lat and lon must already be rounded to 2 decimals. Throws when USGS is unavailable. */
export async function nearbyGauges(lat: number, lon: number): Promise<NearbyGauge[]> {
  const now = realNow().getTime();
  const key = `your-river:${lat},${lon}`;
  const [hit] = await db.query<{ value: NearbyGauge[]; fetched_at: string }>('select value, fetched_at from geo_cache where key = $1', [key]);
  const found = hit && now - Date.parse(hit.fetched_at) < DAY ? hit.value : await fetchNearby(lat, lon, now);
  if (found !== hit?.value) {
    await db.query(
      `insert into geo_cache (key, value, source_url, fetched_at) values ($1, $2::jsonb, $3, $4)
       on conflict (key) do update set value = excluded.value, fetched_at = excluded.fetched_at`,
      [key, json(found), 'https://waterdata.usgs.gov/', new Date(now).toISOString()]);
    // Anyone can add a place, so the ones past their day are thrown away.
    await db.query("delete from geo_cache where key like 'your-river:%' and fetched_at < $1", [new Date(now - DAY).toISOString()]);
  }
  // A cached reading may have aged past the limit since it was fetched.
  return found.map((g) => ({ ...g, live: g.live.filter((r) => now - Date.parse(r.t) <= LIVE_MS) })).filter((g) => g.live.length);
}

async function fetchNearby(lat: number, lon: number, now: number): Promise<NearbyGauge[]> {
  const dLat = KM / 111, dLon = KM / (111 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const rows = await getLatestInBox([lon - dLon, lat - dLat, lon + dLon, lat + dLat].map((x) => Number(x.toFixed(4))) as [number, number, number, number]);
  const live = new Map<string, Map<string, NearbyGauge['live'][number]>>();
  // Oldest first, so the newest series wins where a gauge has two of one parameter.
  for (const r of rows.sort((a, b) => a.t.localeCompare(b.t))) {
    if (!SHOWN.includes(r.param) || now - Date.parse(r.t) > LIVE_MS) continue;
    const params = live.get(r.site) ?? live.set(r.site, new Map()).get(r.site)!;
    params.set(r.param, { code: r.param, ...paramInfo(r.param), v: r.v, t: r.t });
  }
  return (await getStreamSites([...live.keys()]))
    .map((s) => ({
      site: s.site, name: s.name, lat: s.lat, lon: s.lon,
      distanceKm: Math.round(distanceKm(lat, lon, s.lat, s.lon) * 10) / 10,
      sourceUrl: sourceUrl(s.site), live: [...(live.get(s.site)?.values() ?? [])],
    }))
    .filter((g) => g.distanceKm <= KM && g.live.length)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, MAX);
}
