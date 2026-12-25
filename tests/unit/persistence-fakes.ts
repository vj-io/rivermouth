/** Stand-ins for the send path (owned by voice): they write the same rows the real one is specified to write. */
import { randomUUID } from 'node:crypto';
import { db, json } from '../../src/db/index.ts';
import { now } from '../../src/lib/clock.ts';
import { appendEvent } from '../../src/lib/ledger.ts';
import { resolveRecipients } from '../../src/lib/mail-safety.ts';
import { getMailRegistry } from '../../src/lib/registry.ts';
import type { CreateOutbound } from '../../src/outbound/dispatch.ts';

export async function createOutbound(o: CreateOutbound): Promise<{ id: string }> {
  const to = resolveRecipients(o.intent, await getMailRegistry());
  const approval = o.requiresApproval || o.intent.kind === 'complaint' || o.intent.kind === 'escalation';
  const [r] = await db.query<{ id: string }>(
    `insert into outbound_messages (case_id, water_body, intent, to_addresses, subject, body_text, nudge_number, escalation_level, a2a_type, a2a_data, status, requires_approval, content_sha256, idempotency_key, engine)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,'x',$13,$14) returning id`,
    [o.caseId ?? null, o.waterBody, o.intent.kind, to, o.subject, o.body, o.nudgeNumber ?? null, o.escalationLevel ?? null, o.a2a?.type ?? null,
      o.a2a ? json(o.a2a.data) : null, approval ? 'awaiting_approval' : 'approved', approval, o.idempotencyKey, o.engine ?? null]);
  return r;
}

const caseRow = async (id: string) => (await db.query<{ water_body: string; public_id: string }>('select water_body, public_id from cases where id = $1', [id]))[0];
export async function draftNudge(caseId: string, number: number, _total: number, requiresApproval: boolean) {
  const c = await caseRow(caseId);
  const reg = await getMailRegistry();
  const o = await createOutbound({ waterBody: c.water_body, caseId, intent: { kind: 'nudge', river: c.water_body, previousRecipients: [reg.sandboxRegulator!.email] }, subject: `[Rivermouth ${c.public_id}] t`, body: `nudge ${number}`, nudgeNumber: number, requiresApproval, idempotencyKey: `nudge:${caseId}:${number}` });
  return { outboundId: o.id };
}
export async function draftEscalation(caseId: string, toLevel: number) {
  const c = await caseRow(caseId);
  const o = await createOutbound({ waterBody: c.water_body, caseId, intent: { kind: 'escalation', river: c.water_body, level: toLevel }, subject: `[Rivermouth ${c.public_id}] t`, body: `escalation ${toLevel}`, escalationLevel: toLevel, requiresApproval: true, idempotencyKey: `escalation:${caseId}:${toLevel}` });
  return { outboundId: o.id };
}
export async function discardOutbound(id: string, _by: string, _reason: string): Promise<void> {
  const r = await db.query("update outbound_messages set status = 'cancelled' where id = $1 and status in ('draft','awaiting_approval','approved') returning id", [id]);
  if (!r.length) throw new Error('this message can no longer be discarded');
}
/** Sends the oldest approved message and moves its case on, as dispatch() is specified to. */
export async function dispatchNext(): Promise<{ sent: string | null }> {
  const at = (await now()).toISOString();
  const [o] = await db.query<{ id: string; case_id: string | null; intent: string; nudge_number: number | null; escalation_level: number | null }>(
    `update outbound_messages set status = 'sent', sent_at = $1, provider_message_id = $2 where id = (select id from outbound_messages where status = 'approved' order by created_at limit 1) returning *`, [at, `sent_${randomUUID()}`]);
  if (!o) return { sent: null };
  if (o.case_id) {
    await db.query(
      `update cases set status = case when status in ('draft','awaiting_approval') then 'sent' else status end, sent_at = coalesce(sent_at, $2), last_outbound_at = $2,
         nudges_sent = nudges_sent + $3, escalation_level = greatest(escalation_level, $4) where id = $1`, [o.case_id, at, o.intent === 'nudge' ? 1 : 0, o.escalation_level ?? 0]);
    await appendEvent({ caseId: o.case_id, kind: o.intent === 'nudge' ? 'nudge_sent' : o.intent === 'escalation' ? 'escalated' : 'sent', actor: 'agent', summary: 'sent' });
  }
  return { sent: o.id };
}

let n = 0;
/** A case whose complaint was sent just now. */
export async function sentCase(river: string, change: Record<string, unknown> = {}): Promise<{ id: string; public_id: string }> {
  const at = new Date().toISOString();
  const row: Record<string, unknown> = { public_id: `${river.slice(0, 3).toUpperCase()}-2026-${String(++n).padStart(4, '0')}`, water_body: river, title: 't', trigger: 'citizen_report', status: 'sent', sent_at: at, last_outbound_at: at, ...change };
  const keys = Object.keys(row);
  const [c] = await db.query<{ id: string; public_id: string }>(`insert into cases (${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')}) returning id, public_id`, Object.values(row));
  return c;
}
