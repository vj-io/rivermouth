/** What a guardian can do, once guard.ts has let the request through. */
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { appendEvent } from '../lib/ledger.ts';
import { redactPublic } from '../lib/mail-safety.ts';
import { secretIsWeak } from '../lib/session.ts';
import { setSetting } from '../lib/settings.ts';
import { approveOutbound, discardOutbound, editOutbound } from '../outbound/dispatch.ts';
import { clearReplay, listReplays, loadReplay } from '../sensing/replay.ts';
import { Refused, notFound } from './guard.ts';

/** Text from a form: Postgres cannot hold a NUL character. */
const text = (max: number) => z.string().transform((s) => s.replaceAll('\0', '').trim()).pipe(z.string().min(1).max(max));
const notEmpty = [(o: object) => Object.values(o).some((v) => v !== undefined), 'nothing to change'] as const;

export const nothing = z.strictObject({});
export const loginInput = z.strictObject({ passcode: z.string().max(200) });
export const editInput = z.strictObject({ subject: text(200).optional(), body: text(8000).optional() }).refine(...notEmpty);
export const approveInput = z.strictObject({ contentHash: z.string().regex(/^[0-9a-f]{64}$/) });
export const discardInput = z.strictObject({ reason: text(300) });
export const caseInput = z.strictObject({
  status: z.enum(['resolved', 'closed']).optional(),
  /** public, shown on the ledger with the change of status */
  reason: text(300).optional(),
  autoNudge: z.boolean().optional(),
  /** private: the public ledger shows only its seal */
  note: text(2000).optional(),
}).refine((o) => o.status !== undefined || o.autoNudge !== undefined || o.note !== undefined, 'nothing to change');
export const settingsInput = z.strictObject({
  outboundEnabled: z.boolean().optional(),
  dailyAutoReplyBudget: z.int().min(0).max(500).optional(),
  dailyLlmBudgetUsd: z.number().min(0).max(100).optional(),
  sandboxScript: z.enum(['short', 'full']).optional(),
}).refine(...notEmpty);
export const clockInput = z.strictObject({ days: z.number().min(0).max(60) });
export const replayInput = z.discriminatedUnion('action', [z.strictObject({ action: z.literal('load'), id: z.string().max(100) }), z.strictObject({ action: z.literal('clear') })]);

/** A passcode of at least 16 characters, and no session secret under 32, or the desk stays locked. */
export function deskIsLocked(): boolean { return (process.env.GUARDIAN_PASSCODE ?? '').length < 16 || secretIsWeak(); }
export function passcodeMatches(given: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return !deskIsLocked() && timingSafeEqual(digest(given), digest(process.env.GUARDIAN_PASSCODE!));
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
async function mustExist(table: 'cases' | 'outbound_messages' | 'desk_alerts', id: string, what: string): Promise<void> {
  if (!UUID.test(id) || !(await db.query(`select 1 from ${table} where id = $1`, [id])).length) throw notFound(what);
}
/** dispatch.ts throws a plain Error when it will not do something; the guardian should see why. */
async function orSayWhy<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (e) { throw new Refused(409, 'not_possible', redactPublic(e instanceof Error ? e.message : String(e)).slice(0, 300)); }
}

export async function edit(id: string, change: { subject?: string; body?: string }, run = editOutbound) {
  await mustExist('outbound_messages', id, 'message');
  // An office's answer is matched to its case by the number in the subject. Without it the answer is lost and the case escalates.
  const [c] = await db.query<{ public_id: string }>('select c.public_id from outbound_messages o join cases c on c.id = o.case_id where o.id = $1 and o.intent <> \'reply_to_reporter\'', [id]);
  if (c && change.subject && !change.subject.includes(c.public_id)) change = { ...change, subject: `[Rivermouth ${c.public_id}] ${change.subject}` };
  return orSayWhy(() => run(id, change));
}
export async function approve(id: string, contentHash: string, who: string, run = approveOutbound) {
  await mustExist('outbound_messages', id, 'message');
  if (!process.env.GUARDIAN_NAME?.trim()) throw new Refused(409, 'guardian_unnamed', 'Set GUARDIAN_NAME first: every approval carries the name of the person who gave it.');
  await orSayWhy(() => run(id, contentHash, who));
}
export async function discard(id: string, who: string, reason: string, run = discardOutbound) {
  await mustExist('outbound_messages', id, 'message');
  await orSayWhy(() => run(id, who, reason));
}

const alreadySo = new Refused(409, 'already_done', 'This case is already finished.');
export async function changeCase(id: string, c: z.infer<typeof caseInput>, who: string): Promise<void> {
  await mustExist('cases', id, 'case');
  if (c.note) await appendEvent({ caseId: id, kind: 'note', actor: 'guardian', summary: c.note, data: { by: who }, public: false });
  if (c.autoNudge !== undefined) {
    const unchanged = new Error('unchanged');
    await appendEvent({
      caseId: id, kind: 'note', actor: 'guardian', data: { by: who, auto_nudge: c.autoNudge },
      summary: c.autoNudge ? `${who} approved follow-up reminders on this case in advance: same recipient, same thread.` : `${who} will approve each follow-up reminder on this case by hand.`,
    }, async (t) => {
      if (!(await t.query('update cases set auto_nudge = $2 where id = $1 and auto_nudge <> $2 returning id', [id, c.autoNudge])).length) throw unchanged;
    }).catch((e) => { if (e !== unchanged) throw e; });
  }
  if (c.status) {
    const from = c.status === 'closed' ? ['closed'] : ['resolved', 'closed'];
    await appendEvent({
      caseId: id, kind: c.status, actor: 'guardian', data: { by: who },
      summary: `${who} marked this case ${c.status}.${c.reason ? ` ${c.reason}` : ''}`,
    }, async (t) => {
      if (!(await t.query('update cases set status = $2 where id = $1 and status <> all($3::text[]) returning id', [id, c.status, from])).length) throw alreadySo;
    });
  }
}

export async function changeSettings(s: z.infer<typeof settingsInput>): Promise<void> {
  if (s.outboundEnabled !== undefined) await setSetting('outbound_enabled', s.outboundEnabled);
  if (s.dailyAutoReplyBudget !== undefined) await setSetting('daily_auto_reply_budget', s.dailyAutoReplyBudget);
  if (s.dailyLlmBudgetUsd !== undefined) await setSetting('daily_llm_budget_usd', s.dailyLlmBudgetUsd);
  if (s.sandboxScript !== undefined) await setSetting('sandbox_script', s.sandboxScript);
}

export async function clearAlert(id: string): Promise<void> {
  await mustExist('desk_alerts', id, 'alert');
  await db.query('update desk_alerts set cleared_at = coalesce(cleared_at, now()) where id = $1', [id]);
}

function demoOnly(): void {
  if (process.env.DEMO_CONTROLS !== 'true') throw notFound('control');
}
export async function setClock(days: number): Promise<void> {
  demoOnly();
  await setSetting('demo_clock_offset_seconds', Math.round(days * 86400));
}
export async function replay(input: z.infer<typeof replayInput>, sensing = { listReplays, loadReplay, clearReplay }): Promise<void> {
  demoOnly();
  if (input.action === 'clear') return sensing.clearReplay();
  // The id names a file, so only one we listed ourselves is passed on.
  if (!(await sensing.listReplays()).some((r) => r.id === input.id)) throw notFound('replay');
  await sensing.loadReplay(input.id);
}
