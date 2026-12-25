import { limit } from '../../../lib/rate-limit.ts';
import { inUnitedStates, nearbyGauges } from '../../../sensing/nearby.ts';

export const dynamic = 'force-dynamic';

const bad = () => Response.json({ error: 'lat and lon must be numbers, lat -90 to 90, lon -180 to 180' }, { status: 400 });

export async function GET(request: Request) {
  // Each new place costs two requests from the USGS quota the sensor poll also lives on (1,000 an
  // hour without a key), so everyone together gets 200 lookups.
  const over = await limit(request, 'your-river', 30, 3600, 200);
  if (over) return over;
  const q = new URL(request.url).searchParams;
  const [a, b] = [q.get('lat'), q.get('lon')];
  // Checked as text first: Number('') and Number(null) are both 0.
  if (!a?.trim() || !b?.trim()) return bad();
  const lat = Math.round(Number(a) * 100) / 100, lon = Math.round(Number(b) * 100) / 100;
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return bad();
  if (!inUnitedStates(lat, lon)) return Response.json({ gauges: [], note: 'This covers the United States only, where USGS gauges are.' });
  try {
    const gauges = await nearbyGauges(lat, lon);
    return Response.json(gauges.length ? { gauges } : { gauges, note: 'No USGS stream gauge with a reading in the last 48 hours within about 40 km.' });
  } catch {
    return Response.json({ error: 'USGS data is unavailable right now' }, { status: 503 });
  }
}
