/** USGS Water Data OGC API. Written against fixtures/api/usgs.*.json. Owner: senses. */
import { z } from 'zod';
import { clean, getJson, SourceError } from './http.ts';

const BASE = 'https://api.waterdata.usgs.gov/ogcapi/v1/collections';
const MAX_PAGES = 100;

export const sourceUrl = (site: string): string => `https://waterdata.usgs.gov/monitoring-location/${site}/`;

const page = z.object({
  features: z.array(z.object({
    id: z.union([z.string(), z.number()]).optional(),
    geometry: z.object({ coordinates: z.array(z.number()) }).nullable().optional(),
    properties: z.record(z.string(), z.unknown()),
  })),
  links: z.array(z.object({ rel: z.string(), href: z.string() })).optional(),
});
type Feature = z.infer<typeof page>['features'][number];

const readingProps = z.object({
  monitoring_location_id: z.string(),
  parameter_code: z.string(),
  time: z.string(),
  value: z.union([z.string(), z.number()]).nullable(),
  unit_of_measure: z.string().nullable(),
  approval_status: z.string().nullable(),
  qualifier: z.union([z.array(z.string()), z.string()]).nullable(),
});

export interface UsgsReading {
  site: string; param: string; t: string; v: number; unit: string;
  approval: string | null;
  /** codes as published, comma separated */
  qualifier: string | null;
}

/** The answer names the next page, and the key travels with it: only the place first asked will do. */
function samePlace(href: string, asked: URL): string {
  const next = URL.parse(href, asked);
  if (next?.origin !== asked.origin || next.pathname !== asked.pathname) throw new SourceError('USGS pointed the next page somewhere else');
  return next.href;
}

/** Follows rel=next until there is none. */
async function items(collection: string, query: Record<string, string>): Promise<Feature[]> {
  const key = process.env.USGS_API_KEY;
  const headers: Record<string, string> = key ? { 'X-Api-Key': key } : {};
  let url: string | undefined = `${BASE}/${collection}/items?${new URLSearchParams({ f: 'json', ...query })}`;
  const asked = new URL(url);
  const out: Feature[] = [];
  for (let n = 0; url; n++) {
    if (n >= MAX_PAGES) throw new SourceError('USGS paging did not end');
    const parsed = page.safeParse(await getJson(url, headers));
    if (!parsed.success) throw new SourceError('USGS answered in a shape that was not expected');
    out.push(...parsed.data.features);
    const next = parsed.data.links?.find((l) => l.rel === 'next')?.href;
    url = next === undefined ? undefined : samePlace(next, asked);
  }
  return out;
}

/** Rows with no value, or the -999999 style "no measurement" sentinel, are dropped. */
function toReadings(features: Feature[]): UsgsReading[] {
  const out: UsgsReading[] = [];
  for (const f of features) {
    const p = readingProps.safeParse(f.properties);
    if (!p.success) continue;
    const { value, time, qualifier } = p.data;
    const v = value === null || value === '' ? NaN : Number(value);
    const ms = Date.parse(time);
    if (!Number.isFinite(v) || v <= -999999 || !Number.isFinite(ms)) continue;
    const q = qualifier === null ? '' : clean([qualifier].flat().join(','));
    out.push({
      site: p.data.monitoring_location_id, param: p.data.parameter_code, t: new Date(ms).toISOString(), v,
      unit: clean(p.data.unit_of_measure ?? ''), approval: p.data.approval_status, qualifier: q || null,
    });
  }
  return out;
}

export async function getSite(site: string): Promise<{ name: string; lat: number; lon: number; huc8: string | null }> {
  const [f] = await items('monitoring-locations', { id: site });
  const name = f?.properties.monitoring_location_name;
  const [lon, lat] = f?.geometry?.coordinates ?? [];
  if (typeof name !== 'string' || lat === undefined) throw new SourceError(`USGS has no location ${site}`);
  const huc = f.properties.hydrologic_unit_code;
  return { name: clean(name), lat, lon, huc8: typeof huc === 'string' ? huc.slice(0, 8) : null };
}

/** The last value of every series, however old: the caller must compare t with the clock. */
export async function getLatest(site: string): Promise<UsgsReading[]> {
  return toReadings(await items('latest-continuous', { monitoring_location_id: site, limit: '100' }));
}

export async function getSeries(site: string, param: string, start: Date, end: Date): Promise<UsgsReading[]> {
  const rows = toReadings(await items('continuous', {
    monitoring_location_id: site, parameter_code: param, limit: '50000',
    time: `${start.toISOString()}/${end.toISOString()}`,
  }));
  return rows.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
}

export interface Station { site: string; name: string; lat: number; lon: number }
/** Stream gauges (site type ST) among the given ids. */
export async function getStreamSites(sites: string[]): Promise<Station[]> {
  if (!sites.length) return [];
  const features = await items('monitoring-locations', { id: sites.join(','), limit: '500' });
  return features.flatMap((f) => {
    const { monitoring_location_name: name, site_type_code: type } = f.properties;
    const [lon, lat] = f.geometry?.coordinates ?? [];
    const id = f.properties.id ?? f.id;
    if (type !== 'ST' || typeof name !== 'string' || typeof id !== 'string' || lat === undefined) return [];
    return [{ site: id, name: clean(name), lat, lon }];
  });
}

/** Last value of every series in a box [west, south, east, north], dead sensors included. */
export async function getLatestInBox(bbox: [number, number, number, number]): Promise<UsgsReading[]> {
  return toReadings(await items('latest-continuous', { bbox: bbox.join(','), limit: '10000' }));
}
