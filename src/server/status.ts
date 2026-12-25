/**
 * What the pages need from modules other than the database: sensor vitals, the map, the model, the
 * guardian's session. A failure here reads as "unavailable" on the page and never takes it down.
 */
import { cache } from 'react';
import { llmStatus, type LlmStatus } from '../lib/llm.ts';
import { getSettings, type ReplayState } from '../lib/settings.ts';
import { isGuardian } from '../lib/session.ts';
import type { MapPayload, VitalsPayload } from '../lib/types.ts';
import { getMap } from '../sensing/network.ts';
import { getVitals } from '../sensing/vitals.ts';

async function orElse<T>(step: string, fallback: T, run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (e) {
    console.error(JSON.stringify({ step, error: e instanceof Error ? e.message : 'failed' }));
    return fallback;
  }
}
export const vitalsOf = cache((slug: string): Promise<VitalsPayload | null> => orElse('page_vitals', null, () => getVitals(slug)));
export const mapOf = cache((slug: string): Promise<MapPayload | null> => orElse('page_map', null, () => getMap(slug)));
/** Any doubt about the session means no. */
export const guardianHere = cache((): Promise<boolean> => orElse('page_session', false, isGuardian));

export interface SiteStatus {
  database: boolean; paused: boolean; clockDays: number; replay: ReplayState | null; model: LlmStatus; localMail: boolean;
}
export const siteStatus = cache(async (): Promise<SiteStatus> => {
  const s = await orElse('page_settings', null, getSettings);
  return {
    database: s !== null, paused: s?.outbound_enabled === false, clockDays: (s?.demo_clock_offset_seconds ?? 0) / 86_400, replay: s?.replay ?? null,
    model: await orElse<LlmStatus>('page_model', process.env.ANTHROPIC_API_KEY ? 'ready' : 'no_key', llmStatus),
    localMail: !process.env.AGENTBOXD_API_KEY,
  };
});
