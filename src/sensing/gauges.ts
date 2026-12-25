/** The registry's gauges, parameter names, and the record of which sources are down. */
import { db } from '../db/index.ts';
import { DEFAULT_RULES } from '../lib/anomaly.ts';
import { bodyConfig, loadRegistryFile, type Gauge, type WaterBodyConfig } from '../lib/registry-file.ts';
import { readFixture } from './fixture.ts';

export interface RiverGauge extends Gauge { slug: string; role: 'main' | 'sentinel'; kmUpstream: number | null; parameters: string[] }

export function gaugesOf(body: WaterBodyConfig): RiverGauge[] {
  if (!body.site) return [];
  return [
    { ...body.site, slug: body.slug, role: 'main', kmUpstream: null, parameters: body.parameters },
    ...body.sentinels.map((s): RiverGauge => ({ ...s, slug: body.slug, role: 'sentinel' })),
  ];
}
export const allGauges = (): RiverGauge[] => loadRegistryFile().rivers.flatMap(gaugesOf);

/**
 * A replayed gauge reports what the archive held, which can be more than today: the Cuyahoga
 * still had its chemistry sensors in 2025.
 */
export function replayedGauges(slug: string, replayId: string): RiverGauge[] {
  const { readings } = readFixture(replayId);
  const body = bodyConfig(slug);
  return body ? gaugesOf(body).map((g) => ({ ...g, parameters: Object.keys(readings[g.usgs] ?? {}) })) : [];
}

const OTHER: Record<string, { name: string; unit: string }> = {
  '00060': { name: 'Discharge', unit: 'ft³/s' },
  '00065': { name: 'Gage height', unit: 'ft' },
  '00010': { name: 'Water temperature', unit: '°C' },
};
export function paramInfo(code: string): { name: string; unit: string } {
  const p = DEFAULT_RULES[code] ?? OTHER[code];
  return p ? { name: p.name, unit: p.unit } : { name: `USGS parameter ${code}`, unit: '' };
}

/**
 * One desk alert per source, raised when it fails and cleared when it answers again. A cleared
 * row is re-armed, so the next outage shows too. `id` names the source, e.g. usgs:USGS-04193500.
 */
export async function sourceStatus(id: string, slug: string | null, error: string | null): Promise<void> {
  if (error === null) {
    await db.query("update desk_alerts set cleared_at = now() where kind = 'source_down' and ref_table = 'source' and ref_id = $1 and cleared_at is null", [id]);
    return;
  }
  await db.query(
    `insert into desk_alerts (kind, water_body, summary, ref_table, ref_id) values ('source_down', $1, $2, 'source', $3)
     on conflict (kind, ref_table, ref_id) do update set cleared_at = null, created_at = now(), summary = excluded.summary
     where desk_alerts.cleared_at is not null`,
    [slug, `Data source unavailable: ${error}`.slice(0, 300), id]);
}
