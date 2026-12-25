/** USGS Network-Linked Data Index. Written against fixtures/api/nldi.*.json. Owner: senses. */
import type { FeatureCollection } from 'geojson';
import { z } from 'zod';
import { clean, getJson, SourceError } from './http.ts';

const BASE = 'https://api.water.usgs.gov/nldi/linked-data/nwissite';
export const navigationUrl = (site: string, mode: 'UM' | 'UT' | 'DM', what: 'flowlines' | 'npdes', km: number) =>
  `${BASE}/${site}/navigation/${mode}/${what}?distance=${km}`;

const collection = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(z.object({
    type: z.literal('Feature'),
    geometry: z.object({ type: z.string(), coordinates: z.array(z.unknown()) }),
    properties: z.record(z.string(), z.unknown()),
  })),
});

export interface Discharger { npdesId: string; name: string; lat: number; lon: number; comid: string | null; uri: string | null }

function parse(body: unknown): FeatureCollection {
  const p = collection.safeParse(body);
  if (!p.success) throw new SourceError('NLDI answered in a shape that was not expected');
  return p.data as FeatureCollection;
}

/**
 * NLDI lists outfalls: a permit id (9 characters) with a 3-digit outfall number after it.
 * One entry per permit, at its first outfall.
 */
export function parseDischargers(body: unknown): Discharger[] {
  const byPermit = new Map<string, Discharger>();
  for (const f of parse(body).features) {
    const id = f.properties?.identifier;
    if (typeof id !== 'string' || f.geometry.type !== 'Point') continue;
    const npdesId = clean(id.length === 12 ? id.slice(0, 9) : id);
    const [lon, lat] = f.geometry.coordinates as number[];
    const { name, comid, uri } = f.properties as Record<string, unknown>;
    if (byPermit.has(npdesId)) continue;
    byPermit.set(npdesId, {
      npdesId, lat, lon,
      name: clean(typeof name === 'string' && name !== id ? name : npdesId),
      comid: comid == null ? null : String(comid),
      uri: typeof uri === 'string' ? clean(uri) : null,
    });
  }
  return [...byPermit.values()];
}

/** Permitted dischargers upstream, tributaries included. NLDI can take 15 s. */
export async function upstreamDischargers(site: string, km: number): Promise<Discharger[]> {
  return parseDischargers(await getJson(navigationUrl(site, 'UT', 'npdes', km)));
}

export async function flowlines(site: string, mode: 'UM' | 'UT' | 'DM', km: number): Promise<FeatureCollection> {
  return parse(await getJson(navigationUrl(site, mode, 'flowlines', km)));
}
