/** Loads and validates config/rivers.json. Pure file read: no database. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const contact = z.object({ name: z.string(), email: z.string() });
const gauge = z.object({
  usgs: z.string().regex(/^USGS-\d{8,15}$/),
  name: z.string(),
  lat: z.number(),
  lon: z.number(),
  huc8: z.string().nullable(),
  drainageSqMi: z.number().nullable(),
  source: z.url(),
});
const body = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  kind: z.enum(['river', 'lake']),
  caseprefix: z.string().regex(/^[A-Z]{3}$/),
  inboxUsername: z.string(),
  inbox: z.string(),
  site: gauge.extend({ kmToMouth: z.number().nullable() }).nullable(),
  /** gauges further upstream on the same river, read as an early warning */
  sentinels: z.array(gauge.extend({ kmUpstream: z.number().nullable(), parameters: z.array(z.string()) })),
  /** USGS parameter codes the gauge reports now */
  parameters: z.array(z.string()),
  /** parameters the gauge used to report, with the newest reading the API still returns */
  darkSensors: z.array(z.object({ code: z.string(), name: z.string(), lastReading: z.string() })),
  upstreamSearchKm: z.number().optional(),
  blurb: z.string(),
  escalation: z.array(z.array(contact)),
  /** slugs of the water bodies this one flows into */
  downstream: z.array(z.string()),
});
const file = z.object({
  sandboxRegulator: contact.extend({ slug: z.string(), inboxUsername: z.string() }),
  rivers: z.array(body).min(1),
  followupPolicy: z.object({
    nudgeDays: z.array(z.number()), escalateDays: z.number(), staleFlagDays: z.number(),
    ackGraceDays: z.number(), maxEscalationLevel: z.number(),
  }),
  emergency: z.object({ text: z.string(), source: z.url() }),
});
export type RegistryFile = z.infer<typeof file>;
export type WaterBodyConfig = z.infer<typeof body>;
export type Gauge = z.infer<typeof gauge>;

let cached: RegistryFile | undefined;
export function loadRegistryFile(): RegistryFile {
  return (cached ??= file.parse(JSON.parse(readFileSync(join(process.cwd(), 'config', 'rivers.json'), 'utf8'))));
}
/** Whose gauge speaks for this water: its own, or for a lake without one, that of a river flowing into it, the nearest when a place is given. */
export function gaugedBody(b: WaterBodyConfig, at?: { lat: number | null; lon: number | null }): WaterBodyConfig | null {
  if (b.site) return b;
  const { lat = null, lon = null } = at ?? {};
  const feeders = loadRegistryFile().rivers.filter((r) => r.site && r.downstream.includes(b.slug));
  // A degree of longitude is about three quarters of a degree of latitude here. Enough to tell which river is nearer.
  const far = (r: WaterBodyConfig) => (lat === null || lon === null ? 0 : Math.hypot(r.site!.lat - lat, (r.site!.lon - lon) * 0.75));
  return feeders.sort((x, y) => far(x) - far(y))[0] ?? null;
}
export function bodyConfig(slug: string): WaterBodyConfig | null {
  return loadRegistryFile().rivers.find((r) => r.slug === slug) ?? null;
}
