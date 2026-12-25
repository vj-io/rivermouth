/** What the guardian desk and the server log are told. Neither ever carries an address or a message body. */
import { db } from '../db/index.ts';
import { clip } from '../agent/words.ts';
import { redactPublic } from '../lib/mail-safety.ts';

type AlertKind = 'emergency' | 'injection' | 'agent_rejected' | 'failed' | 'held' | 'source_down' | 'send_failed';

/** One alert per thing; raising it again after it was cleared brings it back. */
export async function deskAlert(kind: AlertKind, waterBody: string, summary: string, ref: { table: string; id: string }): Promise<void> {
  await db.query(
    `insert into desk_alerts (kind, water_body, summary, ref_table, ref_id) values ($1,$2,$3,$4,$5)
     on conflict (kind, ref_table, ref_id) do update set summary = excluded.summary, created_at = now(), cleared_at = null`,
    [kind, waterBody, clip(redactPublic(summary), 600), ref.table, ref.id]);
}

export function logStep(step: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ step, ...fields }));
}
/** An error as it may be logged or stored: short and with no address in it. */
export const safeError = (e: unknown): string => redactPublic(e instanceof Error ? e.message : String(e)).slice(0, 300);
