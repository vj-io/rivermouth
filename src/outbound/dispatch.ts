/** The only path to a send. Owner: voice. */
import { createHash } from 'node:crypto';
import { getMail, MailError, type MailAdapter, type SentMail } from '../adapters/mail.ts';
import { db, json, tx, type Db } from '../db/index.ts';
import { now, realNow } from '../lib/clock.ts';
import { appendEvent, type AppendInput, type LedgerKind } from '../lib/ledger.ts';
import { assertRecipientsAllowed, redactPublic, resolveRecipients, type SendIntent } from '../lib/mail-safety.ts';
import { called } from '../agent/words.ts';
import { bodyConfig } from '../lib/registry-file.ts';
import { getBody, getMailRegistry } from '../lib/registry.ts';
import { getSettings } from '../lib/settings.ts';
import type { Engine, OutboundIntent, OutboundStatus } from '../lib/types.ts';
import { autoReplyCheck, PHONE_LINE } from './budget.ts';
import { deskAlert, logStep, safeError } from './desk.ts';

export interface CreateOutbound {
  waterBody: string; intent: SendIntent; subject: string; body: string;
  caseId?: string; inboundId?: string; inReplyTo?: string; engine?: Engine;
  a2a?: { type: 'message' | 'task' | 'event'; data: unknown };
  nudgeNumber?: number; escalationLevel?: number;
  /** ignored, and treated as true, for complaints and escalations */
  requiresApproval: boolean;
  idempotencyKey: string;
}

/** not_found: no such message. changed: the text is not what was reviewed. wrong_state: too late, or already done. */
export class OutboundError extends Error {
  code: 'not_found' | 'changed' | 'wrong_state' | 'invalid';
  constructor(code: OutboundError['code'], message: string) { super(message); this.code = code; }
}

interface OutRow {
  id: string; case_id: string | null; water_body: string; intent: OutboundIntent; to_addresses: string[]; subject: string; body_text: string;
  in_reply_to: string | null; inbound_id: string | null; nudge_number: number | null; escalation_level: number | null;
  a2a_type: 'message' | 'task' | 'event' | null; a2a_data: unknown; status: OutboundStatus; content_sha256: string;
  requires_approval: boolean; approved_by: string | null; approved_at: string | null; idempotency_key: string; maybe_sent: boolean; revision: number;
  inbound_from: string | null; inbound_channel: string | null; inbound_headers: Record<string, string> | null;
  auto_nudge: boolean | null; case_status: string | null;
}
const SELECT = `select o.*, i.from_address as inbound_from, i.channel as inbound_channel, i.headers as inbound_headers, c.auto_nudge, c.status as case_status
  from outbound_messages o left join inbound_messages i on i.id = o.inbound_id left join cases c on c.id = o.case_id`;

const SPACING_MS = 20_000;
const MAX_TRIES = 5;
/** Complaints and escalations need a named person every time. No caller and no column can change that. */
const ALWAYS_APPROVED_BY_A_PERSON = new Set<OutboundIntent>(['complaint', 'escalation']);

export function contentHash(to: string[], subject: string, body: string): string {
  return createHash('sha256').update(JSON.stringify({ to: to.map((a) => a.toLowerCase()).sort(), subject, body })).digest('hex');
}

const cleanSubject = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200);
/**
 * The text with our own last lines under it: who wrote it, and that no agency is reached. They are always
 * put there again, word for word, so no edit and no writer can take them out or say something like them
 * instead. Empty when there is no other text.
 */
function cleanBody(body: string, waterBody: string): string {
  const footer = `--\nWritten by the AI agent for ${called(bodyConfig(waterBody)!)}, run by the Rivermouth project and its human guardians. This is a demonstration project: complaints go to a sandbox inbox that we own, not to a real agency.`;
  const text = body.replaceAll('\u0000', '').replace(/\r\n?/g, '\n').split(footer).map((part) => part.trim()).filter(Boolean).join('\n\n').slice(0, 12_000).trim();
  return text && `${text}\n\n${footer}`;
}

/** What a stored message is, worked out from trusted rows and never from what a caller or a model said. */
async function intentOf(q: Db, r: Pick<OutRow, 'intent' | 'water_body' | 'case_id' | 'inbound_id' | 'escalation_level'>): Promise<SendIntent> {
  const river = r.water_body;
  switch (r.intent) {
    case 'reply_to_reporter': {
      const [i] = await q.query<{ from_address: string }>('select from_address from inbound_messages where id = $1', [r.inbound_id]);
      if (!i) throw new OutboundError('invalid', 'a reply needs the message it answers');
      return { kind: r.intent, inboundFrom: i.from_address };
    }
    case 'nudge': {
      const sent = await q.query<{ to_addresses: string[] }>(
        "select to_addresses from outbound_messages where case_id = $1 and status = 'sent' and intent in ('complaint', 'escalation')", [r.case_id]);
      return { kind: r.intent, river, previousRecipients: sent.flatMap((s) => s.to_addresses) };
    }
    case 'escalation': return { kind: r.intent, river, level: r.escalation_level ?? -1 };
    default: return { kind: r.intent, river };
  }
}

/** Resolves recipients, hashes the content and stores the row. The caller never supplies an address. */
export async function createOutbound(o: CreateOutbound): Promise<{ id: string }> {
  const kind = o.intent.kind;
  const row = {
    intent: kind, water_body: o.waterBody, case_id: o.caseId ?? null, inbound_id: o.inboundId ?? null,
    escalation_level: o.intent.kind === 'escalation' ? o.intent.level : o.escalationLevel ?? null,
  };
  if ('river' in o.intent && o.intent.river !== o.waterBody) throw new OutboundError('invalid', 'a water body may only write for itself');
  const reg = await getMailRegistry();
  const to = resolveRecipients(o.intent, reg);
  assertRecipientsAllowed(to, await intentOf(db, row), reg);

  const subject = cleanSubject(o.subject), body = cleanBody(o.body, o.waterBody);
  if (!subject || !body) throw new OutboundError('invalid', 'a message needs a subject and a body');
  let needsApproval = o.requiresApproval || ALWAYS_APPROVED_BY_A_PERSON.has(kind);
  if (kind === 'nudge') {
    const [c] = await db.query<{ auto_nudge: boolean }>('select auto_nudge from cases where id = $1', [o.caseId]);
    needsApproval ||= !c?.auto_nudge;
  }
  const [made] = await db.query<{ id: string }>(
    `insert into outbound_messages (case_id, water_body, intent, to_addresses, subject, body_text, in_reply_to, inbound_id, engine, nudge_number,
       escalation_level, a2a_type, a2a_data, status, content_sha256, requires_approval, idempotency_key)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17) on conflict (idempotency_key) do nothing returning id`,
    [row.case_id, o.waterBody, kind, to, subject, body, o.inReplyTo ?? null, row.inbound_id, o.engine ?? null, o.nudgeNumber ?? null,
      row.escalation_level, o.a2a?.type ?? null, o.a2a ? json(o.a2a.data) : null, needsApproval ? 'awaiting_approval' : 'approved',
      contentHash(to, subject, body), needsApproval, o.idempotencyKey]);
  // The same step asked for twice gets the first row back.
  return made ?? (await db.query<{ id: string }>('select id from outbound_messages where idempotency_key = $1', [o.idempotencyKey]))[0];
}

const DRAFT_STATES: OutboundStatus[] = ['draft', 'awaiting_approval', 'approved', 'failed'];
async function lockDraft(t: Db, id: string, allowed: OutboundStatus[]): Promise<OutRow> {
  const [r] = await t.query<OutRow>('select * from outbound_messages where id = $1 for update', [id]);
  if (!r) throw new OutboundError('not_found', 'no such message');
  if (!allowed.includes(r.status)) throw new OutboundError('wrong_state', `this message is already ${r.status}`);
  return r;
}

/** Makes a change to a message and its ledger entry in one transaction. The case row is locked first, always, so two callers cannot deadlock. */
async function recorded(id: string, entry: (r: OutRow) => Omit<AppendInput, 'caseId'>, change: (t: Db) => Promise<unknown>): Promise<void> {
  const [r] = await db.query<OutRow>('select * from outbound_messages where id = $1', [id]);
  if (!r) throw new OutboundError('not_found', 'no such message');
  if (r.case_id) await appendEvent({ caseId: r.case_id, ...entry(r) }, change); else await tx(change);
}

/** Records a named human's approval of exactly this text. */
export async function approveOutbound(id: string, expectedHash: string, approvedBy: string): Promise<void> {
  const name = approvedBy.trim();
  if (!name) throw new OutboundError('invalid', 'an approval needs the name of the person giving it');
  const at = (await now()).toISOString();
  await recorded(id, (r) => ({ kind: 'approved', actor: 'guardian', summary: `${name} read and approved the ${LABEL[r.intent]}.`, data: { approved_by: name } }), async (t) => {
    const row = await lockDraft(t, id, ['draft', 'awaiting_approval', 'failed']);
    // Hashed again from the stored text, so a stale stored hash cannot approve anything.
    const hash = contentHash(row.to_addresses, row.subject, row.body_text);
    if (hash !== expectedHash) throw new OutboundError('changed', 'the message changed since it was shown; read it again');
    await t.query("update outbound_messages set status = 'approved', approved_by = $2, approved_at = $3, content_sha256 = $4, error = null where id = $1", [id, name, at, hash]);
  });
  state().tries.delete(id);
}

/** Any edit withdraws an earlier approval. */
export async function editOutbound(id: string, change: { subject?: string; body?: string }): Promise<{ contentHash: string }> {
  const [r] = await db.query<OutRow>('select * from outbound_messages where id = $1', [id]);
  if (!r) throw new OutboundError('not_found', 'no such message');
  if (!DRAFT_STATES.includes(r.status)) throw new OutboundError('wrong_state', `this message is already ${r.status}`);
  const subject = cleanSubject(change.subject ?? r.subject), body = cleanBody(change.body ?? r.body_text, r.water_body);
  if (!subject || !body) throw new OutboundError('invalid', 'a message needs a subject and a body');
  const hash = contentHash(r.to_addresses, subject, body);
  // The provider drops a second text under a key it has seen. New words after a try that may have arrived need a new key.
  const second = r.maybe_sent && hash !== r.content_sha256;
  await recorded(id, () => ({ kind: 'edited', actor: 'guardian', summary: `A guardian edited the ${LABEL[r.intent]}. It needs approval again.` }), async (t) => {
    const [saved] = await t.query(
      `update outbound_messages set subject = $2, body_text = $3, content_sha256 = $4, status = 'awaiting_approval', requires_approval = true,
         approved_by = null, approved_at = null, error = null, revision = revision + $8, maybe_sent = maybe_sent and $8 = 0
       where id = $1 and status = any($5) and subject = $6 and body_text = $7 and maybe_sent = $9 returning id`,
      [id, subject, body, hash, DRAFT_STATES, r.subject, r.body_text, second ? 1 : 0, r.maybe_sent]);
    if (!saved) throw new OutboundError('changed', 'the message changed while it was being edited');
  });
  if (second) await deskAlert('send_failed', r.water_body, `The first version of the ${LABEL[r.intent]} may have arrived. If you approve the new one, the recipient may get both.`, { table: 'outbound_messages', id });
  return { contentHash: hash };
}

/** The reason stays on the guardian desk; the public ledger only says that the draft was not sent. */
export async function discardOutbound(id: string, by: string, reason: string): Promise<void> {
  await recorded(id, (r) => ({ kind: 'discarded', actor: 'guardian', summary: `A guardian decided not to send the ${LABEL[r.intent]}.` }), async (t) => {
    const row = await lockDraft(t, id, DRAFT_STATES);
    await t.query("update outbound_messages set status = 'cancelled', error = $2 where id = $1", [id, `discarded by ${by}: ${reason}`.replaceAll('\u0000', '').slice(0, 500)]);
    if (row.intent === 'complaint') await t.query("update cases set status = 'draft' where id = $1 and status = 'awaiting_approval'", [row.case_id]);
  });
}

const LABEL: Record<OutboundIntent, string> = {
  reply_to_reporter: 'reply', complaint: 'complaint', nudge: 'follow-up', escalation: 'escalation', a2a_downstream: 'alert downstream',
};

/** Kept on globalThis because Next bundles routes separately. One process sends; the provider's idempotency key covers a second. */
interface SendState { inFlight: Set<string>; tries: Map<string, number>; quietUntil: number }
function state(): SendState {
  const g = globalThis as { __rivermouthSends?: SendState };
  return (g.__rivermouthSends ??= { inFlight: new Set(), tries: new Map(), quietUntil: 0 });
}

const isWeb = (r: OutRow) => r.intent === 'reply_to_reporter' && r.inbound_channel === 'web';
const isAutomatic = (r: OutRow) => r.intent === 'reply_to_reporter' && !r.requires_approval;

/**
 * Why a message may not go out now, and where it goes instead. Null when every check passes.
 * A row that is already being sent may have arrived. It is finished, not judged again: only its text,
 * its recipients and a person's approval still have to hold.
 */
async function refusal(r: OutRow): Promise<{ status: 'failed' | 'awaiting_approval' | 'cancelled'; reason: string } | null> {
  if (contentHash(r.to_addresses, r.subject, r.body_text) !== r.content_sha256) return { status: 'failed', reason: 'the text or the recipients changed after review' };
  try {
    assertRecipientsAllowed(r.to_addresses, await intentOf(db, r), await getMailRegistry());
  } catch { return { status: 'failed', reason: 'the registry does not allow this recipient' }; }
  const underWay = r.status === 'sending';
  if (!underWay && (r.intent === 'nudge' || r.intent === 'escalation') && ['responded', 'resolved', 'closed'].includes(r.case_status ?? '')) return { status: 'cancelled', reason: 'the case has been answered' };
  const needsPerson = ALWAYS_APPROVED_BY_A_PERSON.has(r.intent) || r.requires_approval || (!underWay && r.intent === 'nudge' && !r.auto_nudge);
  if (needsPerson && !(r.approved_by && r.approved_at)) return { status: 'awaiting_approval', reason: 'no guardian has approved it' };
  if (!underWay && isAutomatic(r)) {
    const d = await autoReplyCheck({ from: r.inbound_from!, headers: r.inbound_headers ?? {}, channel: r.inbound_channel! });
    if (!d.reply && !(d.overLimit && r.idempotency_key.startsWith(PHONE_LINE))) return { status: 'awaiting_approval', reason: d.reason };
  }
  return null;
}

/** Sends the oldest approved message if every check passes and the last send was at least 20 s ago. */
export async function dispatchNext(deps: { mail?: MailAdapter } = {}): Promise<{ sent: string | null; reason?: string }> {
  if ((await getSettings()).outbound_enabled !== true) return { sent: null, reason: 'outbound mail is paused' };
  const mail = deps.mail ?? await getMail();
  const s = state();
  const [last] = await db.query<{ at: string | null }>("select max(sent_at) as at from outbound_messages where delivery = 'agentboxd'");
  const spaced = !last.at || realNow().getTime() - Date.parse(last.at) >= SPACING_MS;
  // Letters answered on the site send no mail, so they never wait for the mail provider.
  const mailMayGo = spaced && s.inFlight.size === 0 && Date.now() >= s.quietUntil;
  // A row left in 'sending' by a crash comes first. It goes out again under the same idempotency key.
  const [r] = await db.query<OutRow>(
    `${SELECT} where o.status in ('approved', 'sending') and not (o.id = any($1::uuid[]))
       and ($2 or (o.intent = 'reply_to_reporter' and i.channel = 'web'))
       -- Mail that nobody has read yet may be the office's answer, and then this would be a needless reminder.
       and not (o.status = 'approved' and o.intent in ('nudge', 'escalation') and exists (
         select 1 from inbound_messages p where p.water_body = o.water_body and p.channel <> 'web' and p.status in ('received', 'triaged', 'investigated')))
     order by o.status desc, o.created_at limit 1`, [[...s.inFlight], mailMayGo]);
  if (!r) return { sent: null, reason: mailMayGo ? 'nothing to send' : 'waiting before the next send' };

  const no = await refusal(r);
  if (no) {
    await db.query(
      `update outbound_messages set status = $2, error = $3, requires_approval = requires_approval or $2 <> 'cancelled', approved_by = null, approved_at = null,
         maybe_sent = maybe_sent or status = 'sending'
       where id = $1 and status = $4`, [r.id, no.status, no.reason, r.status]);
    if (no.status === 'failed') await deskAlert('send_failed', r.water_body, `A ${LABEL[r.intent]} was stopped: ${no.reason}.`, { table: 'outbound_messages', id: r.id });
    logStep('dispatch_refused', { outbound: r.id, reason: no.reason });
    return { sent: null, reason: no.reason };
  }

  if (s.inFlight.has(r.id)) return { sent: null, reason: 'already being sent' };
  s.inFlight.add(r.id);
  try {
    // The claim fails if anyone edited, discarded or claimed the row since it was checked. One that was
    // already being sent had a try that nobody heard back from.
    const [claimed] = await db.query("update outbound_messages set status = 'sending', maybe_sent = maybe_sent or status = 'sending' where id = $1 and status = $2 and content_sha256 = $3 returning id", [r.id, r.status, r.content_sha256]);
    if (!claimed) return { sent: null, reason: 'the message changed while it was being checked' };
    const delivery = isWeb(r) ? 'web' : mail.kind;
    const sent = isWeb(r) ? null : await deliver(mail, r);
    await settle(r, delivery, sent);
    s.tries.delete(r.id);
    logStep('dispatched', { outbound: r.id, intent: r.intent, delivery });
    return { sent: r.id };
  } catch (e) {
    const tries = (s.tries.get(r.id) ?? 0) + 1;
    s.tries.set(r.id, tries);
    const reason = safeError(e);
    logStep('dispatch_failed', { outbound: r.id, tries, error: reason });
    // Only a plain refusal proves that this try did not arrive.
    const refused = e instanceof MailError && !e.retryable;
    const [row] = await db.query<{ maybe_sent: boolean }>('update outbound_messages set maybe_sent = maybe_sent or $2 where id = $1 returning maybe_sent', [r.id, !refused]);
    if (refused || tries >= MAX_TRIES) {
      // From here only a person can send it again, automatic answers included. That also puts it on the desk.
      await db.query("update outbound_messages set status = 'failed', error = $2, requires_approval = true where id = $1 and status = 'sending'", [r.id, reason]);
      await deskAlert('send_failed', r.water_body, `A ${LABEL[r.intent]} could not be sent: ${reason}.${row.maybe_sent ? ' It may have arrived all the same.' : ''}`, { table: 'outbound_messages', id: r.id });
    } else {
      // It may or may not have gone out. The row stays in 'sending' and the same key is used again.
      s.quietUntil = Date.now() + ((e instanceof MailError && e.retryAfterSeconds) || 60) * 1000;
    }
    return { sent: null, reason };
  } finally { s.inFlight.delete(r.id); }
}

async function deliver(mail: MailAdapter, r: OutRow): Promise<SentMail> {
  const inboxId = (await getBody(r.water_body))?.inboxId;
  if (!inboxId) throw new MailError('this water body has no inbox yet', true);
  const msg = {
    to: r.to_addresses, subject: r.subject, text: r.body_text,
    ...(r.a2a_type ? { type: r.a2a_type, data: r.a2a_data } : {}),
  };
  const key = r.revision ? `${r.idempotency_key}#${r.revision}` : r.idempotency_key;
  return r.in_reply_to ? mail.reply(inboxId, r.in_reply_to, msg, key) : mail.send(inboxId, msg, key);
}

const LEDGER: Partial<Record<OutboundIntent, LedgerKind>> = { complaint: 'sent', nudge: 'nudge_sent', escalation: 'escalated', reply_to_reporter: 'note' };

/** Records a send, once however many processes finish it: the row, the case and the ledger entry change together, with the case locked. */
async function settle(r: OutRow, delivery: 'agentboxd' | 'local' | 'web', sent: SentMail | null): Promise<void> {
  const kind = LEDGER[r.intent];
  const at = (await now()).toISOString();
  const mark = async (t: Db) => {
    const [row] = await t.query(
      "update outbound_messages set status = 'sent', delivery = $2, provider_message_id = $3, thread_id = $5, sent_at = $4, error = null where id = $1 and status = 'sending' returning id",
      [r.id, delivery, sent?.id ?? null, realNow().toISOString(), sent?.threadId ?? null]);
    if (!row || !r.case_id) return false;
    if (r.intent === 'complaint') {
      await t.query("update cases set status = case when status in ('draft', 'awaiting_approval') then 'sent' else status end, sent_at = coalesce(sent_at, $2), last_outbound_at = $2 where id = $1", [r.case_id, at]);
    } else if (r.intent === 'nudge') {
      await t.query('update cases set nudges_sent = greatest(nudges_sent, $3), last_outbound_at = $2 where id = $1', [r.case_id, at, r.nudge_number ?? 1]);
    } else if (r.intent === 'escalation') {
      await t.query('update cases set escalation_level = greatest(escalation_level, $3), last_outbound_at = $2 where id = $1', [r.case_id, at, r.escalation_level ?? 0]);
    }
    return !(await t.query("select 1 from case_events where case_id = $1 and data->>'message' = $2", [r.case_id, r.id])).length;
  };
  if (r.case_id && kind) await appendEvent({ caseId: r.case_id, kind, actor: 'agent', ...(await ledgerEntry(r)) }, mark); else await tx(mark);
}

async function ledgerEntry(r: OutRow): Promise<{ summary: string; data: Record<string, unknown> }> {
  // A reply to the person who wrote is theirs, so the ledger says only that it was sent.
  if (r.intent === 'reply_to_reporter') return { summary: 'Answered the person who wrote in.', data: { message: r.id } };
  const sandbox = (await getMailRegistry()).sandboxRegulator!;
  const to = sandbox.name;
  const summary = r.intent === 'complaint' ? `Complaint sent to ${to}. Approved by ${r.approved_by}.`
    : r.intent === 'nudge' ? `Follow-up ${r.nudge_number ?? 1} sent to ${to}.`
      : `Escalation to level ${r.escalation_level} sent to ${to}. Approved by ${r.approved_by}.`;
  const letter = { from: (await getBody(r.water_body))?.name ?? r.water_body, to, subject: redactPublic(r.subject), body: redactPublic(r.body_text), sandbox: r.to_addresses.includes(sandbox.email.toLowerCase()) };
  return { summary, data: { letter, message: r.id } };
}
