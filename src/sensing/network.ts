/** River lines and permitted dischargers, cached in the database. Owner: senses. */
import type { FeatureCollection } from 'geojson';
import { compliance, reportUrl, type Compliance } from '../adapters/echo.ts';
import { flowlines, navigationUrl, upstreamDischargers } from '../adapters/nldi.ts';
import { db, json, tx } from '../db/index.ts';
import { realNow } from '../lib/clock.ts';
import { bodyConfig, loadRegistryFile } from '../lib/registry-file.ts';
import type { MapPayload } from '../lib/types.ts';
import { gaugesOf, sourceStatus } from './gauges.ts';

const DAY = 86_400_000;
const lastTry = new Map<string, number>();

interface Cached { riverline: FeatureCollection; downstreamLine: FeatureCollection; dischargersAt: string; complianceAt: string | null }

async function cached(slug: string): Promise<{ value: Cached; fetched_at: string } | null> {
  const [r] = await db.query<{ value: Cached; fetched_at: string }>('select value, fetched_at from geo_cache where key = $1', [`network:${slug}`]);
  return r ?? null;
}

/** Refreshes the cache when it is older than a day. Safe to call every tick. */
export async function refreshNetwork(): Promise<void> {
  for (const body of loadRegistryFile().rivers) {
    if (!body.site) continue;
    const now = realNow();
    const have = await cached(body.slug);
    // A half-refreshed cache (no compliance) is retried, but not on every 30-second tick.
    if (have && have.value.complianceAt && now.getTime() - Date.parse(have.fetched_at) < DAY) continue;
    if (now.getTime() - (lastTry.get(body.slug) ?? 0) < 15 * 60_000) continue;
    lastTry.set(body.slug, now.getTime());

    const site = body.site.usgs;
    const km = body.upstreamSearchKm ?? 60;
    try {
      const [found, riverline, downstreamLine] = await Promise.all([
        upstreamDischargers(site, km), flowlines(site, 'UM', km), flowlines(site, 'DM', 60)]);
      await sourceStatus(`nldi:${body.slug}`, body.slug, null);

      let records: Record<string, Compliance> | null = null;
      try {
        records = await compliance(found.map((f) => f.npdesId));
        await sourceStatus(`echo:${body.slug}`, body.slug, null);
      } catch (e) {
        await sourceStatus(`echo:${body.slug}`, body.slug, (e as Error).message);
      }

      // A terminated permit is not a permitted discharger.
      const rows = found.filter((f) => records?.[f.npdesId]?.status !== 'Terminated').map((f) => ({
        npdes_id: f.npdesId, name: records?.[f.npdesId]?.name ?? f.name, lat: f.lat, lon: f.lon, comid: f.comid,
        compliance: records?.[f.npdesId] ?? null,
      }));
      // When ECHO is down, the list we already have is better than one with the records blanked
      // and the terminated permits back in it.
      const keep = !records && (await facilitiesOf(body.slug)).length > 0;
      await tx(async (t) => {
        if (!keep) await t.query(
          `insert into facilities (npdes_id, water_body, name, lat, lon, comid, compliance, echo_url)
           select npdes_id, $2, name, lat, lon, comid, nullif(compliance, 'null'::jsonb), 'https://echo.epa.gov/detailed-facility-report?fid=' || npdes_id
           from jsonb_to_recordset($1::jsonb) as r(npdes_id text, name text, lat double precision, lon double precision, comid text, compliance jsonb)
           on conflict (npdes_id, water_body) do update set
             name = case when excluded.compliance is null then facilities.name else excluded.name end,
             lat = excluded.lat, lon = excluded.lon, comid = excluded.comid,
             compliance = coalesce(excluded.compliance, facilities.compliance), fetched_at = now()`,
          [json(rows), body.slug]);
        if (!keep) await t.query('delete from facilities where water_body = $1 and not (npdes_id = any($2::text[]))', [body.slug, rows.map((r) => r.npdes_id)]);
        const value: Cached = {
          riverline, downstreamLine, dischargersAt: now.toISOString(),
          complianceAt: records ? now.toISOString() : have?.value.complianceAt ?? null,
        };
        await t.query(
          `insert into geo_cache (key, value, source_url, fetched_at) values ($1, $2::jsonb, $3, $4)
           on conflict (key) do update set value = excluded.value, source_url = excluded.source_url, fetched_at = excluded.fetched_at`,
          [`network:${body.slug}`, json(value), navigationUrl(site, 'UT', 'npdes', km), now.toISOString()]);
      });
    } catch (e) {
      await sourceStatus(`nldi:${body.slug}`, body.slug, (e as Error).message);
    }
  }
}

/** Recent means ECHO says it is in violation now or in significant non-compliance. Unknown stays null. */
export function recentNonCompliance(c: Compliance | null): boolean | null {
  if (!c) return null;
  if (c.significant || c.inViolationNow) return true;
  return c.inViolationNow === false ? false : null;
}

export interface Facility { npdes_id: string; name: string; lat: number; lon: number; compliance: Compliance | null; fetched_at: string }
export const facilitiesOf = (slug: string) => db.query<Facility>(
  'select npdes_id, name, lat, lon, compliance, fetched_at from facilities where water_body = $1 order by npdes_id', [slug]);

/** From the cache only. */
export async function getMap(slug: string): Promise<MapPayload | null> {
  const body = bodyConfig(slug);
  if (!body) return null;
  const have = await cached(slug);
  const sources: MapPayload['sources'] = [];
  if (have && body.site) {
    sources.push({ label: 'River network: USGS NLDI', url: navigationUrl(body.site.usgs, 'UM', 'flowlines', body.upstreamSearchKm ?? 60), fetchedAt: have.value.dischargersAt });
    if (have.value.complianceAt) sources.push({ label: 'Permit and compliance records: EPA ECHO', url: 'https://echo.epa.gov/', fetchedAt: have.value.complianceAt });
  }
  return {
    slug,
    riverline: have?.value.riverline ?? null,
    downstreamLine: have?.value.downstreamLine ?? null,
    gauges: gaugesOf(body).map((g) => ({ site: g.usgs, name: g.name, lat: g.lat, lon: g.lon, role: g.role })),
    dischargers: (await facilitiesOf(slug)).map((f) => ({
      npdesId: f.npdes_id, name: f.name, lat: f.lat, lon: f.lon,
      recentNonCompliance: recentNonCompliance(f.compliance), reportUrl: reportUrl(f.npdes_id),
    })),
    sources,
  };
}
