/**
 * What the pages need from modules other than the database: sensor vitals, the map, the model, the
 * guardian's session. A failure here reads as "unavailable" on the page and never takes it down.
 */
import { cache } from 'react';
import { keep } from '../lib/keep.ts';
import { llmStatus, type LlmStatus } from '../lib/llm.ts';
import { getSettings, type ReplayState } from '../lib/settings.ts';
import { isGuardian } from '../lib/session.ts';
import type { MapPayload, VitalsPayload } from '../lib/types.ts';
import { budgetState, type BudgetState } from '../outbound/budget.ts';
import { getMap } from '../sensing/network.ts';
import { listReplays, type ReplayInfo } from '../sensing/replay.ts';
import { getVitals } from '../sensing/vitals.ts';

async function orElse<T>(step: string, fallback: T, run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (e) {
    console.error(JSON.stringify({ step, error: e instanceof Error ? e.message : 'failed' }));
    return fallback;
  }
}
/** Read once for the whole page. */
const settingsOf = cache(getSettings);
/** A week of readings per gauge is the costliest read of a page, and they change every 15 minutes. A replay moves faster, so it is always read. */
export const vitalsOf = cache((slug: string): Promise<VitalsPayload | null> => orElse('page_vitals', null, async () => {
  const { replay } = await settingsOf();
  return replay?.slug === slug ? getVitals(slug) : keep(`vitals|${slug}`, () => getVitals(slug));
}));
export const mapOf = cache((slug: string): Promise<MapPayload | null> => orElse('page_map', null, () => keep(`map|${slug}`, () => getMap(slug))));
/** Any doubt about the session means no. */
export const guardianHere = cache((): Promise<boolean> => orElse('page_session', false, isGuardian));

export interface SiteStatus {
  database: boolean; paused: boolean; clockDays: number; replay: ReplayState | null; model: LlmStatus; localMail: boolean;
}
export const siteStatus = cache(async (): Promise<SiteStatus> => {
  const [s, model] = await Promise.all([
    orElse('page_settings', null, settingsOf),
    orElse<LlmStatus>('page_model', process.env.ANTHROPIC_API_KEY ? 'ready' : 'no_key', llmStatus),
  ]);
  return {
    database: s !== null, paused: s?.outbound_enabled === false, clockDays: (s?.demo_clock_offset_seconds ?? 0) / 86_400, replay: s?.replay ?? null,
    model, localMail: !process.env.AGENTBOXD_API_KEY,
  };
});

/** Guardian only. The replay and demo clock controls are off unless this copy asks for them. */
export async function deskStatus(): Promise<{ budget: BudgetState | null; demo: boolean; replays: ReplayInfo[]; script: 'short' | 'full' }> {
  const demo = process.env.DEMO_CONTROLS === 'true';
  return {
    budget: await orElse('page_budget', null, budgetState), demo, replays: demo ? await orElse('page_replays', [], listReplays) : [],
    script: await orElse('page_settings', 'short' as const, async () => (await getSettings()).sandbox_script),
  };
}
