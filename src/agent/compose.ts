/** Writes replies, complaints, nudges and escalation notes as outbound rows. Never sends. Owner: voice. */
import { db } from '../db/index.ts';
import { createOutbound } from '../outbound/dispatch.ts';
import { RecipientError } from '../lib/mail-safety.ts';
import { loadRegistryFile, type WaterBodyConfig } from '../lib/registry-file.ts';
import { getBody } from '../lib/registry.ts';
import { ask, LlmError, MODELS } from '../lib/llm.ts';
import { complaintSchema, replySchema, type Findings } from '../lib/schemas.ts';
import type { Engine } from '../lib/types.ts';
import { appendOnce } from './cases.ts';
import { citedLinks, NOT_ASSERTING, textProblems, type TextCheck } from './checks.ts';
import { prompt } from './prompts.ts';
import { complaintByRules, escalationByRules, nudgeByRules, replyByRules, type ComplaintInput, type ReplyInput } from './rules.ts';
import { facilitiesOf, material as asMaterial, think, type Thought } from './steps.ts';
import { called, caseUrl, clip, saidTime, sourceLabel, tidy, writtenTimes } from './words.ts';

const guardian = (): string | null => process.env.GUARDIAN_NAME?.trim() || null;
const REPLAY_LINE = 'REPLAY OF ARCHIVED DATA. This letter was made for a demonstration from USGS readings recorded on the dates below. Nothing in it is happening now.';

/* ---- the reply to the person who wrote -------------------------------------------------------- */

/** Sends a text back to its writer with every reason it may not be used. */
function mustPass(body: string, c: TextCheck): void {
  const problems = textProblems(body, c);
  if (problems.length) throw new LlmError(problems.join('; '));
}

function nextStep(i: ReplyInput): string {
  if (i.caseId && i.drafted) return `case ${i.caseId} is open, and a human guardian will read a drafted request for investigation before anything is sent.`;
  if (i.caseId) return `this is recorded under case ${i.caseId}, where a human guardian decides what happens next.`;
  if (i.triage.missing.length) return 'you need one or two more details before you can take this further.';
  return i.triage.category === 'pollution_report' ? 'no case was opened, and they can write again with the place and time if they see it again.' : 'nothing further is needed, and they can write again at any time.';
}

export async function composeReply(i: ReplyInput & { slug: string; channel: string }): Promise<{ subject: string; body: string; engine: Engine }> {
  const { findings, triage } = i;
  // A thank-you needs no thinking about.
  const { value: text, engine }: Thought<string> = !findings ? { value: replyByRules(i), engine: 'rules' } : await think('compose', async () => {
    const material = JSON.stringify({ findings, observations: triage.observations, question: triage.question, place: triage.location.description, missing: triage.missing, ...(i.feeder && { readings_from: `${i.feeder}, which flows into ${i.bodyName}. ${i.bodyName} has no gauge of its own.` }) });
    const facilityNames = await facilitiesOf(i.slug);
    const { body } = await ask({
      purpose: 'compose', model: MODELS.reasoning(), effort: 'low', schema: replySchema.pick({ body: true }), content: [asMaterial(material)],
      system: `${prompt('compose', 'Shared rules')}\n\n${prompt('compose', 'Reply', { WATER_BODY_NAME: i.bodyName, LANGUAGE: triage.language, NEXT_STEP: nextStep(i) + (alsoTell(i) && ' The offices they can tell themselves are named below your reply.') })}`,
      check(r) { mustPass(r.body, { kind: 'reply', links: new Set(), facilityNames, material, caseId: i.caseId, maxLength: 1600 }); return r; },
    });
    return writtenTimes(body.trim());
  }, () => replyByRules(i));
  const links = i.findings ? citedLinks(i.findings) : [];
  const { emergency } = loadRegistryFile();
  return {
    engine,
    // An answer by mail to a forged sender must not carry a stranger's words to them. On the site only the writer reads it.
    subject: i.channel !== 'web' ? ownSubject(i.bodyName) : `Re: ${clip(tidy(i.subject).replace(/^(?:re:\s*)+/i, '') || 'your letter', 110)}`,
    body: [
      // Put there by code, word for word, so no writer can leave it out or change it.
      i.triage.emergency ? emergency.text : null,
      text,
      i.caseId ? `Case ${i.caseId}: ${caseUrl(i.caseId)}` : null,
      links.length ? `What I checked:\n${links.map((u) => `- ${sourceLabel(u)}: ${u}`).join('\n')}` : null,
      // Who wrote it and where complaints go is added to every message by dispatch.
      `Nothing is sent to any authority without a guardian's approval.${alsoTell(i)} Sensor readings are provisional USGS data. ${i.channel === 'web' ? 'To add details, write another letter.' : 'Reply to this email to add details.'}`,
    ].filter(Boolean).join('\n\n'),
  };
}

/** Danger has the phone numbers at the top already. */
const alsoTell = (i: ReplyInput): string => i.triage.emergency ? ' If you want an agency to act, please report it to them as well.'
  : i.caseId || i.triage.category === 'pollution_report' ? " If you want an agency to act, please report it to them as well: an oil or chemical spill to the U.S. National Response Center at 1-800-424-8802 (24 hours), anything else to your state's environmental agency." : '';

const ownSubject = (bodyName: string): string => `Your letter to ${bodyName}`;

/** The phone numbers and nothing else, for a letter about danger that gets no full answer. Not one word of it comes from the letter. */
export const phoneLine = (body: WaterBodyConfig): { subject: string; body: string } => ({
  subject: ownSubject(called(body)),
  body: `${loadRegistryFile().emergency.text}\n\nThank you for writing to ${called(body)}. I am an AI agent and cannot send help. I have told our human guardians about your letter, but a phone call is faster.`,
});

/* ---- letters to an office, for a guardian ----------------------------------------------------- */

interface CaseFile {
  id: string; public_id: string; water_body: string; trigger: string; status: string; findings: Findings;
  opened_at: string; sent_at: string | null; nudges_sent: number; received_at: string | null;
  /** made from a replay of archived data */
  replayed: boolean;
}
async function readCase(caseId: string): Promise<{ c: CaseFile; body: WaterBodyConfig }> {
  // A letter's full findings are on its own private row. The case holds only what the public may read.
  const [c] = await db.query<CaseFile>(
    `select c.*, coalesce((select i.findings from inbound_messages i where i.case_id = c.id and i.findings is not null order by i.created_at limit 1), c.findings) as findings, (select min(received_at) from inbound_messages i where i.case_id = c.id) as received_at,
       exists (select 1 from anomalies a where a.id = c.anomaly_id and a.source = 'replay') as replayed from cases c where c.id = $1`, [caseId]);
  if (!c) throw new Error('no such case');
  return { c, body: (await getBody(c.water_body))! };
}
const existing = async (key: string): Promise<string | null> =>
  (await db.query<{ id: string }>('select id from outbound_messages where idempotency_key = $1', [key]))[0]?.id ?? null;

const signature = (body: WaterBodyConfig): string => {
  const name = guardian();
  const who = name ? `${name}, guardian for ${called(body)} with the Rivermouth project` : `a human guardian for ${called(body)} with the Rivermouth project`;
  return `${name ? `${name}\nGuardian, ${body.name}\n\n` : ''}Drafted by an AI agent and reviewed, edited and approved by ${who}. The reporter's identity is withheld by default.`;
};
const draftCreated = (caseId: string, intent: string, what: string) => appendOnce({
  caseId, kind: 'draft_created', actor: 'agent', data: { intent }, summary: `${what} drafted. It waits for a guardian to read and approve it.`,
});

const HEADINGS = ['Summary', 'Observations', 'What we do not know', 'Request'];
async function complaintByModel(i: ComplaintInput, c: CaseFile, body: WaterBodyConfig): Promise<{ headline: string; body: string }> {
  const sources = citedLinks(i.findings).map((url, n) => ({ number: n + 1, what: sourceLabel(url), url }));
  const material = JSON.stringify({ findings: i.findings, came_from: i.trigger, received_at: saidTime(i.receivedAt), sources });
  const facilityNames = await facilitiesOf(c.water_body);
  return ask({
    purpose: 'compose', model: MODELS.reasoning(), effort: 'medium', schema: complaintSchema, content: [asMaterial(material)],
    system: `${prompt('compose', 'Shared rules')}\n\n${prompt('compose', 'Complaint', { WATER_BODY_NAME: called(body) })}`,
    check(r) {
      const same = { links: new Set<string>(), facilityNames, material, caseId: c.public_id };
      mustPass(r.headline, { ...same, kind: 'reply', maxLength: 90 });
      mustPass(r.body, { ...same, kind: 'complaint', maxLength: 2600 });
      const lines = r.body.split('\n').map((l) => l.trim()), at = HEADINGS.map((h) => lines.findIndex((l) => l === h || l.startsWith(`${h}:`)));
      if (at.some((n, k) => n < 0 || (k > 0 && n < at[k - 1]))) throw new LlmError(`it needs these headings, each on its own line and in this order: ${HEADINGS.join(', ')}`);
      if (i.findings.public_record.length && !r.body.includes(NOT_ASSERTING)) throw new LlmError('the public record section lacks its opening sentence');
      if (i.trigger === 'citizen_report' && !/reported by a member of the public/i.test(r.body)) throw new LlmError('it does not say what was reported by a member of the public');
      if ([...r.body.matchAll(/\[(\d+)\]/g)].some((m) => !(Number(m[1]) >= 1 && Number(m[1]) <= sources.length))) throw new LlmError('it cites a source number that does not exist');
      return { headline: writtenTimes(r.headline.trim()), body: writtenTimes(r.body.trim()) };
    },
  });
}

/** Throws RecipientError when the registry has nobody to write to: the case then waits for a guardian. */
export async function draftComplaint(caseId: string): Promise<{ outboundId: string }> {
  const { c, body } = await readCase(caseId);
  const key = `complaint:${c.id}`;
  let outboundId = await existing(key);
  if (!outboundId) {
    if (!body.escalation[0]?.length) throw new RecipientError(`the registry has no office to write to for ${body.name}`);
    const input: ComplaintInput = { findings: c.findings, receivedAt: c.received_at ?? c.opened_at, trigger: c.trigger };
    const { value: text, engine } = await think('compose', () => complaintByModel(input, c, body), () => complaintByRules(input));
    // Taken before 'draft_created' is written, and never again: the guardian approves this exact text.
    const [seal] = await db.query<{ hash: string }>('select hash from case_events where case_id = $1 order by seq desc limit 1', [c.id]);
    const links = citedLinks(c.findings);
    const full = [
      c.replayed ? REPLAY_LINE : null,
      text.body,
      links.length ? `Sources\n${links.map((u, n) => `${n + 1}. ${sourceLabel(u)}: ${u}`).join('\n')}` : null,
      `Case page: ${caseUrl(c.public_id)}`,
      signature(body),
      seal ? `Ledger seal: ${c.public_id}-${seal.hash.slice(0, 16)}` : null,
    ].filter(Boolean).join('\n\n');
    outboundId = (await createOutbound({
      waterBody: c.water_body, intent: { kind: 'complaint', river: c.water_body }, subject: `[Rivermouth ${c.public_id}] ${c.replayed ? '[REPLAY] ' : ''}Request to investigate: ${text.headline.replace(/^Replay of archived data: /, '')}`, body: full,
      caseId: c.id, engine, requiresApproval: true, idempotencyKey: key,
    })).id;
  }
  await db.query("update cases set status = 'awaiting_approval' where id = $1 and status = 'draft'", [c.id]);
  await draftCreated(c.id, 'complaint', 'Complaint');
  return { outboundId };
}

/** The complaint as it went out, and where to answer so that the thread stays whole. Follow-ups take their words from here only: a guardian approved these. */
async function thread(caseId: string): Promise<{ subject: string; about: string; body: string; to: string[]; replyTo: string | null }> {
  const [sent] = await db.query<{ subject: string; body_text: string; to_addresses: string[]; provider_message_id: string | null }>(
    "select subject, body_text, to_addresses, provider_message_id from outbound_messages where case_id = $1 and intent = 'complaint' and status = 'sent'", [caseId]);
  if (!sent) throw new Error('nothing has been sent on this case yet');
  const [heard] = await db.query<{ provider_message_id: string }>(
    'select provider_message_id from inbound_messages where case_id = $1 and from_address = any($2) order by received_at desc limit 1', [caseId, sent.to_addresses]);
  const about = sent.subject.replace(/^(?:re:\s*|\[[^\]]*\]\s*)*(?:request to investigate:\s*)?/i, '') || 'the report as first sent';
  return { subject: sent.subject, about, body: sent.body_text, to: sent.to_addresses, replyTo: heard?.provider_message_id ?? sent.provider_message_id };
}

export async function draftNudge(caseId: string, number: number, total: number, requiresApproval: boolean): Promise<{ outboundId: string }> {
  const { c, body } = await readCase(caseId);
  const key = `nudge:${c.id}:${number}`;
  const have = await existing(key);
  if (have) return { outboundId: have };
  const t = await thread(c.id);
  const text = nudgeByRules({ publicId: c.public_id, sentAt: c.sent_at!, headline: t.about, number, total });
  const { id } = await createOutbound({
    waterBody: c.water_body, intent: { kind: 'nudge', river: c.water_body, previousRecipients: t.to }, subject: `Re: ${t.subject.replace(/^(?:re:\s*)+/i, '')}`,
    body: `${c.replayed ? `${REPLAY_LINE}\n\n` : ''}${text}\n\nCase page: ${caseUrl(c.public_id)}\n\n${followUpFooter(body, requiresApproval)}`,
    caseId: c.id, inReplyTo: t.replyTo ?? undefined, engine: 'rules', nudgeNumber: number, requiresApproval, idempotencyKey: key,
  });
  if (requiresApproval) await draftCreated(c.id, 'nudge', `Follow-up ${number}`);
  return { outboundId: id };
}
/** A follow-up the guardian allowed in advance was not read one by one, so it does not claim to have been. */
const followUpFooter = (body: WaterBodyConfig, requiresApproval: boolean): string => (requiresApproval ? signature(body)
  : `Sent without a second reading: ${guardian() ?? 'a human guardian'} approved the original report and allowed this follow-up in advance.`);

export async function draftEscalation(caseId: string, toLevel: number): Promise<{ outboundId: string }> {
  const { c, body } = await readCase(caseId);
  const key = `escalation:${c.id}:${toLevel}`;
  const have = await existing(key);
  if (have) return { outboundId: have };
  const t = await thread(c.id);
  const note = escalationByRules({ publicId: c.public_id, sentAt: c.sent_at!, headline: t.about, nudges: c.nudges_sent });
  const { id } = await createOutbound({
    waterBody: c.water_body, intent: { kind: 'escalation', river: c.water_body, level: toLevel }, subject: `[Rivermouth ${c.public_id}] ${c.replayed ? '[REPLAY] ' : ''}No full answer yet: ${clip(t.about, 90)}`,
    body: `${c.replayed ? `${REPLAY_LINE}\n\n` : ''}${note}\n\nCase page: ${caseUrl(c.public_id)}\n\n${signature(body)}\n\n---- The report as first sent ----\n\n${t.body}`,
    caseId: c.id, engine: 'rules', escalationLevel: toLevel, requiresApproval: true, idempotencyKey: key,
  });
  await draftCreated(c.id, 'escalation', `Escalation to level ${toLevel}`);
  return { outboundId: id };
}
