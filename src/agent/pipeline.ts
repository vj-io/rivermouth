/** Turns a message or an anomaly into findings, a reply and sometimes a case. Owner: voice. */
import type { LetterCreated, LetterInput } from '../lib/types.ts';
/** Stores a message once and processes it. Safe to call twice with the same id. */
export async function ingest(providerMessageId: string, inboxId: string): Promise<void> { throw new Error('not built yet'); }
/** A letter written on the site. Stores it and starts processing in the background. */
export async function submitLetter(input: LetterInput): Promise<LetterCreated> { throw new Error('not built yet'); }
/** Retries messages stuck in received or triaged for over a minute, up to three attempts. */
export async function sweep(): Promise<number> { throw new Error('not built yet'); }
/** Investigates a sensor anomaly; opens a case with a drafted complaint when the findings call for it. */
export async function investigateAnomaly(anomalyId: string): Promise<{ caseId: string | null }> { throw new Error('not built yet'); }
