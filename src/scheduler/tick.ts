/** One pass of everything the project does on its own. Owner: persistence. */
export interface TickReport { ranAt: string; skipped: boolean; steps: { step: string; ms: number; ok: boolean; detail?: string }[] }
/** Overlapping calls return skipped: true. One failing step never stops the others. */
export async function runTick(): Promise<TickReport> { throw new Error('not built yet'); }
/** Starts the in-process loop once per process. */
export function startScheduler(): void { throw new Error('not built yet'); }
