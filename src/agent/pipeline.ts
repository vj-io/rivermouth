/** Turns a message or an anomaly into findings, a reply and sometimes a case. Owner: voice. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { getMail, replySubject, type InboundMail, type MailAdapter } from '../adapters/mail.ts';
import { db, json, tx } from '../db/index.ts';
import { now, realNow } from '../lib/clock.ts';
import { bareAddress, redactPublic } from '../lib/mail-safety.ts';
import { bodyConfig, gaugedBody, loadRegistryFile, type WaterBodyConfig } from '../lib/registry-file.ts';
import { getBodies, getSandboxInbox } from '../lib/registry.ts';
import { getSettings } from '../lib/settings.ts';
import type { Findings, Triage } from '../lib/schemas.ts';
import type { AnomalyRow, Engine, InboundStatus, LetterCreated, LetterInput } from '../lib/types.ts';
import { autoReplyCheck, PHONE_LINE, takePlace } from '../outbound/budget.ts';
import { deskAlert, logStep, safeError } from '../outbound/desk.ts';
import { createOutbound } from '../outbound/dispatch.ts';
import { sensorTools, type SensorTools } from '../sensing/tools.ts';
import { handleAgentMessage } from './a2a.ts';
import { appendOnce, openCase } from './cases.ts';
import { citedLinks } from './checks.ts';
import { composeReply, draftComplaint, phoneLine } from './compose.ts';
import { Toolbox } from './facts.ts';
import { anomalyFindingsByRules, answerLine, findingsByRules, publicFindings, triageByRules } from './rules.ts';
import { investigateEvent, investigateLetter, letterText, readAnswer, triageLetter } from './steps.ts';
import { called, clip, publicBase, tidy } from './words.ts';

/** What the pipeline reaches out to. Tests hand in their own. */
export interface Deps { mail?: MailAdapter; tools?: typeof sensorTools; onAgentMessage?: typeof handleAgentMessage }

export interface InboundRow {
  id: string; provider_message_id: string; water_body: string; thread_id: string | null; channel: 'email' | 'agent' | 'web';
  from_address: string; subject: string | null; body_text: string | null; headers: Record<string, string>;
  attachments: { id: string; filename: string; content_type: string; size: number }[];
  received_at: string; sender_proven: boolean | null; triage: Triage | null; findings: Findings | null; engine: Engine | null;
  attempts: number; status: InboundStatus; case_id: string | null; error: string | null;
}

const MAX_ATTEMPTS = 3;
const clean = (s: string) => s.replaceAll('\u0000', '');
/** Kept on globalThis because Next bundles routes separately. The attempts column covers a second process. */
const running = (): Set<string> => ((globalThis as { __rivermouthRuns?: Set<string> }).__rivermouthRuns ??= new Set());

/** Writes down that a message exists, before anything is done with it. A crash from here on leaves a row for the sweep to pick up. */
export async function noteArrival(providerMessageId: string, inboxId: string): Promise<boolean> {
  // Only a water body's inbox has letters for the pipeline: the sandbox regulator answers its own.
  const body = (await getBodies()).find((b) => b.inboxId === inboxId);
  if (!body) return false;
  await db.query(
    "insert into inbound_messages (provider_message_id, water_body, channel, from_address, received_at) values ($1,$2,'email','',$3) on conflict (provider_message_id) do nothing",
    [providerMessageId, body.slug, realNow().toISOString()]);
  return true;
}

/** Stores a message once and processes it. Safe to call twice with the same id. */
export async function ingest(providerMessageId: string, inboxId: string, deps: Deps = {}): Promise<void> {
  if (!await noteArrival(providerMessageId, inboxId)) return;
  // A first arrival, or one the provider was holding back and may have released.
  const [r] = await db.query<{ id: string }>(
    `update inbound_messages set attempts = attempts + 1, status = 'received'
     where provider_message_id = $1 and ((attempts = 0 and status = 'received') or (status = 'held' and error = 'withheld')) returning id`, [providerMessageId]);
  if (r) await run(r.id, deps);
}

/** A letter written on the site. Stores it and starts processing in the background. */
export async function submitLetter(input: LetterInput, deps: Deps = {}): Promise<LetterCreated> {
  const token = randomBytes(32).toString('base64url'), id = randomUUID();
  // What the writer picked rather than wrote. Kept apart from their words, which are shown back to them.
  const picked = { place: input.place, lat: input.lat, lon: input.lon, water_colour: input.waterColour };
  const [r] = await db.query<{ id: string }>(
    `insert into inbound_messages (provider_message_id, water_body, channel, from_address, subject, body_text, headers, received_at, letter_token_hash, is_demo, attempts)
     values ($1,$2,'web',$3,$4,$5,$6::jsonb,$7,$8,$9,1) returning id`,
    [`web_${id}`, input.to, `letter-${id}@web.invalid`, clean(input.subject), clean(input.body),
      json(Object.fromEntries(Object.entries(picked).filter(([, v]) => v != null).map(([k, v]) => [k, clean(String(v))]))), realNow().toISOString(), tokenHash(token), input.demo ?? false]);
  run(r.id, deps).catch((e) => logStep('inbound_failed', { inbound: r.id, error: safeError(e) }));
  return { url: `${publicBase()}/letters/${token}` };
}
export const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Retries messages that have made no progress for over a minute, up to three attempts. */
export async function sweep(deps: Deps = {}): Promise<number> {
  const stuck = await db.query<{ id: string; attempts: number; water_body: string }>(
    `select id, attempts, water_body from inbound_messages
     where status in ('received', 'triaged', 'investigated') and not (id = any($1::uuid[]))
       and greatest(created_at, coalesce((progress->-1->>'at')::timestamptz, created_at)) < $2 order by created_at limit 5`,
    [[...running()], new Date(realNow().getTime() - 60_000).toISOString()]);
  let retried = 0;
  for (const s of stuck) {
    if (s.attempts >= MAX_ATTEMPTS) { await giveUp(s.id); continue; }
    // Two sweeps that saw the same row cannot both take it.
    const [r] = await db.query('update inbound_messages set attempts = attempts + 1 where id = $1 and attempts = $2 returning id', [s.id, s.attempts]);
    if (!r) continue;
    await run(s.id, deps);
    retried++;
  }
  return retried;
}

async function run(id: string, deps: Deps): Promise<void> {
  if (running().has(id)) return;
  running().add(id);
  const began = Date.now();
  try {
    await work(id, deps);
    logStep('inbound_done', { inbound: id, ms: Date.now() - began });
  } catch (e) {
    logStep('inbound_failed', { inbound: id, ms: Date.now() - began, error: safeError(e) });
    const [r] = await db.query<{ attempts: number }>('update inbound_messages set error = $2 where id = $1 returning attempts', [id, safeError(e)]);
    if (r.attempts >= MAX_ATTEMPTS) await giveUp(id);
  } finally { running().delete(id); }
}
async function giveUp(id: string): Promise<void> {
  const [r] = await db.query<{ water_body: string }>("update inbound_messages set status = 'failed' where id = $1 returning water_body", [id]);
  await deskAlert('failed', r.water_body, 'A letter could not be processed after three tries.', { table: 'inbound_messages', id });
}

/** Public-safe: the writer sees these on the letter page as they happen. */
async function step(id: string, what: string, detail: string): Promise<void> {
  await db.query('update inbound_messages set progress = progress || $2::jsonb where id = $1', [id, json([{ at: realNow().toISOString(), step: what, detail }])]);
}
async function finish(id: string, status: InboundStatus, engine: Engine | null = null, error: string | null = null): Promise<void> {
  await db.query('update inbound_messages set status = $2, engine = coalesce($3, engine), error = $4 where id = $1', [id, status, engine, error]);
}
async function hold(r: InboundRow, code: string, summary: string): Promise<void> {
  await finish(r.id, 'held', null, code);
  await deskAlert('held', r.water_body, summary, { table: 'inbound_messages', id: r.id });
}

async function load(id: string): Promise<InboundRow> {
  return (await db.query<InboundRow>('select * from inbound_messages where id = $1', [id]))[0];
}

async function work(id: string, deps: Deps): Promise<void> {
  const r = await load(id);
  if (r.channel === 'web') return letter(r, deps);

  // Always read again from the provider: what a webhook or an earlier try said is not trusted.
  const mail = await (deps.mail ?? await getMail()).fetchMessage(r.provider_message_id);
  const from = addressOf(mail.from);
  await db.query(
    `update inbound_messages set thread_id = $2, channel = $3, from_address = $4, subject = $5, body_text = $6, headers = $7::jsonb, attachments = $8::jsonb,
       received_at = $9, agent_verified = $10, sender_proven = $11 where id = $1`,
    [id, mail.threadId, mail.channel, from, clean(mail.subject), clean(mail.text).slice(0, 20_000), json(mail.headers).replaceAll('\\u0000', ''),
      json(mail.attachments.map((a) => ({ id: a.id, filename: a.filename, content_type: a.contentType, size: a.size }))).replaceAll('\\u0000', ''),
      mail.receivedAt, mail.channel === 'agent' ? mail.agentVerified : null, mail.channel === 'email' && mail.senderProven === true]);
  const row = await load(id);
  const doubt: [code: string, summary: string] | null = mail.withheld ? ['withheld', 'The mail provider is holding a message back for screening.'] : await doubtful(mail, from);
  if (doubt) {
    // An answer could reach someone who never wrote, so a person hears of it and nobody else.
    if (triageByRules(letterText(row)).emergency) await urgent(row);
    return hold(row, ...doubt);
  }

  if (mail.channel === 'agent') {
    const sandbox = await getSandboxInbox();
    if (mail.agentVerified && from === sandbox?.address) return officeAnswered(row, mail);
    if (mail.data != null || (await getBodies()).some((b) => b.inboxAddress === from)) {
      const verdict = await (deps.onAgentMessage ?? handleAgentMessage)(row.water_body, { ...mail, from });
      return finish(id, verdict === 'accepted' ? 'answered' : 'ignored', null, verdict === 'accepted' ? null : 'agent message rejected');
    }
    if (!mail.agentVerified) return hold(row, 'unverified', 'A message from an agent the mail provider could not verify.');
    // A person may well write from an Agentboxd inbox. Theirs is an ordinary letter, trusted no further than email.
  }
  return letter(row, deps);
}
/** The bare address, or a marker that no reply can be sent to. */
const NOBODY = 'unknown sender';
function addressOf(from: string): string { try { return bareAddress(from); } catch { return NOBODY; } }

/** Why the sender may not be who the message says, or null. */
async function doubtful(mail: InboundMail, from: string): Promise<[code: string, summary: string] | null> {
  if (mail.authFailed) return ['sender not proven', 'A letter failed the mail provider\'s check of its sender. It was not answered. Read it yourself.'];
  if (from === NOBODY) return ['no single sender', 'A letter does not name exactly one sender. It was not answered. Read it yourself.'];
  // Anyone can write an office's name in a From header. The sandbox office itself arrives as a verified agent.
  const offices = [(await getSandboxInbox())?.address, ...loadRegistryFile().rivers.flatMap((b) => b.escalation.flat().map((o) => o.email.toLowerCase()))];
  if (mail.channel === 'email' && offices.includes(from)) return ['claims to be an office', 'A letter says it comes from an office in our registry, and nothing proves it. It was not answered. Read it yourself.'];
  return null;
}

const urgent = (r: InboundRow) => deskAlert('emergency', r.water_body, 'A letter describes something urgent. Read it now.', { table: 'inbound_messages', id: r.id });

/* ---- letters from people ---------------------------------------------------------------------- */

const READ_AS: Record<Triage['category'], string> = {
  pollution_report: 'It reports something seen in or near the water.', question: 'It asks a question.', appreciation: 'It is a kind word, and needs no checking.',
  recipient_reply: 'It is about a case.', out_of_scope: 'It does not seem to be about the water.', abusive_or_spam: 'It does not look like a letter to the river.',
};

async function letter(r: InboundRow, deps: Deps): Promise<void> {
  const body = bodyConfig(r.water_body)!;
  const replyKey = `reply:${r.id}`;
  if ((await db.query('select 1 from outbound_messages where idempotency_key = $1', [replyKey])).length) return finish(r.id, 'answered');

  // Robots are not answered. People past the daily limit wait for a guardian, with nothing lost.
  const may = await autoReplyCheck({ from: r.from_address, headers: r.channel === 'web' ? {} : r.headers, channel: r.channel });
  if (!may.reply && !may.overLimit) return finish(r.id, 'ignored', null, may.reason);

  // Danger comes before every limit, every category and every model.
  const danger = triageByRules(letterText(r)).emergency;
  if (danger) await urgent(r);
  const full = may.overLimit ? may.reason : r.channel === 'web' ? null : await takePlace(r.id, r.from_address);
  if (full) {
    if (danger) await sendPhoneLine(r, body);
    return hold(r, 'limit', `A letter waits for a guardian: ${full}.`);
  }

  let triage = r.triage, triageEngine = r.engine ?? 'rules';
  if (!triage) {
    ({ value: triage, engine: triageEngine } = await triageLetter(r, body));
    await db.query("update inbound_messages set triage = $2::jsonb, engine = $3, status = 'triaged' where id = $1", [r.id, json(triage), triageEngine]);
    if (triage.category !== 'pollution_report' && triageByRules(letterText(r)).category === 'pollution_report') {
      await deskAlert('held', r.water_body, 'The fixed rules read a letter as a pollution report and the model did not. Read it yourself.', { table: 'inbound_messages', id: r.id });
    }
    await step(r.id, 'Read the letter', triage.emergency ? 'It describes something urgent. The human guardians have been alerted.' : READ_AS[triage.category]);
    if (triage.injection_suspected) await step(r.id, 'Found orders in the letter', 'None of them are followed. A human guardian has been told.');
  }
  if (triage.injection_suspected) await deskAlert('injection', r.water_body, 'A letter tried to give the agent orders. None were followed.', { table: 'inbound_messages', id: r.id });
  if (triage.emergency && !danger) await urgent(r);

  let emergency = triage.emergency;
  const gauged = gaugedBody(body, triage.location);
  const answer = async (findings: Findings | null, found: Engine, publicId: string | null, drafted: boolean) => {
    const text = await composeReply({
      slug: r.water_body, bodyName: called(body), hasGauge: !!body.site, feeder: gauged && gauged !== body ? called(gauged) : undefined, triage: { ...triage, emergency }, findings, caseId: publicId, drafted, subject: r.subject ?? '', channel: r.channel,
    });
    await createOutbound({
      waterBody: r.water_body, intent: { kind: 'reply_to_reporter', inboundFrom: r.from_address }, subject: answerSubject(r) ?? text.subject, body: text.body, inboundId: r.id,
      caseId: (await load(r.id)).case_id ?? undefined, inReplyTo: r.channel === 'web' ? undefined : r.provider_message_id,
      engine: text.engine, requiresApproval: false, idempotencyKey: replyKey,
    });
    await step(r.id, 'Wrote an answer', 'It is on its way.');
    // Called the model's work only when every step was.
    await finish(r.id, 'answered', [triageEngine, found, text.engine].includes('rules') ? 'rules' : 'model');
  };

  switch (triage.category) {
    case 'abusive_or_spam':
    case 'out_of_scope':
      if (emergency) {
        await sendPhoneLine(r, body);
        await step(r.id, 'Sent the emergency numbers', 'A human guardian has been alerted.');
        return finish(r.id, 'answered', 'rules');
      }
      await step(r.id, 'Set it aside', 'No reply was written.');
      return finish(r.id, 'ignored', triageEngine);
    case 'recipient_reply':
      if (emergency) await sendPhoneLine(r, body);
      // An office's answer counts only when it comes from the inbox we wrote to. This one did not.
      return hold(r, 'not the recipient', 'Someone wrote about a case from an address we did not write to. It changes nothing on the case.');
    case 'appreciation':
      return answer(null, triageEngine, null, false);
  }

  let findings = r.findings, found = r.engine ?? triageEngine;
  const asOf = realNow();
  const tools = () => toolsFor(deps, { slug: gauged?.slug ?? r.water_body, source: 'live', asOf });
  if (!findings) {
    const box = new Toolbox(tools(), (what, detail) => step(r.id, what, detail));
    ({ value: findings, engine: found } = await investigateLetter({ row: r, body, triage, asOf, box, mail: deps.mail ?? await getMail() }));
    await db.query("update inbound_messages set findings = $2::jsonb, engine = $3, status = 'investigated' where id = $1", [r.id, json(findings), found]);
  }

  // The investigation can see a danger the first reading missed. The phone line and the alert follow from either.
  if (findings.recommended_action === 'emergency_referral' && !triage.emergency) {
    emergency = true;
    await urgent(r);
  }

  const report = triage.category === 'pollution_report';
  if ((report && !citedLinks(findings).length) || (triage.language !== 'en' && found === 'rules')) {
    await deskAlert('held', r.water_body, triage.language === 'en' ? 'A report could not be checked against any source. Read it yourself.' : 'A letter is not in English. Read it yourself.', { table: 'inbound_messages', id: r.id });
  }

  let publicId: string | null = null, drafted = false;
  const earlier = report ? await caseOfThread(r) : null;
  if (earlier) {
    publicId = earlier.publicId;
    await db.query('update inbound_messages set case_id = $2 where id = $1', [r.id, earlier.id]);
    await appendOnce({ caseId: earlier.id, kind: 'note', actor: 'reporter', summary: 'The person who reported this wrote again with more details.', data: { message: r.id } });
  } else if (report && deservesCase(findings, triage) && !triage.injection_suspected) {
    const written = letterText(r);
    // The public version is always the fixed rules' own text, so they look as well.
    const rules = found === 'rules' ? findings
      : await findingsByRules({ body, triage, letter: written, asOf, photos: 0 }, new Toolbox(tools(), async () => {}));
    const c = await openCase({
      slug: r.water_body, findings: publicFindings(findings, rules, { body, triage }), engine: found,
      from: { inboundId: r.id, address: r.from_address, point: written.lat != null && written.lon != null ? { lat: written.lat, lon: written.lon } : null },
    });
    publicId = c.publicId;
    await step(r.id, 'Opened a case', `${c.publicId}, on the public ledger.`);
    drafted = await complain(c.id, body);
    if (drafted) await step(r.id, 'Drafted a request to investigate', 'It waits for a human guardian to read it.');
  }
  return answer(findings, found, publicId, drafted);
}

/** The writer's own subject, so that the answer stays in their thread. Only for a proven sender: a faked letter must not put its words in someone else's inbox. */
const answerSubject = (r: InboundRow): string | null => (r.sender_proven && r.subject?.trim() ? replySubject(r.subject) : null);

/** One a day for each writer, whatever their letters are like: the key is the same for the second. */
async function sendPhoneLine(r: InboundRow, body: WaterBodyConfig): Promise<void> {
  const writer = createHash('sha256').update(r.from_address).digest('hex').slice(0, 32), line = phoneLine(body);
  await createOutbound({
    waterBody: r.water_body, intent: { kind: 'reply_to_reporter', inboundFrom: r.from_address }, subject: answerSubject(r) ?? line.subject, body: line.body, inboundId: r.id,
    inReplyTo: r.channel === 'web' ? undefined : r.provider_message_id, engine: 'rules', requiresApproval: false,
    idempotencyKey: `${PHONE_LINE}${realNow().toISOString().slice(0, 10)}:${writer}`,
  });
}

/** An emergency needs a record as much as anything else, and its reply still puts the phone first. No case without a place to inspect and one checked fact. */
function deservesCase(f: Findings, t: Triage): boolean {
  return f.recommended_action !== 'reply_only' && !t.missing.includes('location') && citedLinks(f).length > 0;
}

/** Someone adding details to a letter that already opened a case gets that case, not a second one. Our own answer may have begun a new thread. */
async function caseOfThread(r: InboundRow): Promise<{ id: string; publicId: string } | null> {
  if (r.case_id) return null;
  const [c] = r.thread_id ? await db.query<{ id: string; publicId: string }>(
    `select c.id, c.public_id as "publicId" from inbound_messages i join cases c on c.id = i.case_id
     where i.from_address = $2 and i.water_body = $3 and i.id <> $4
       and (i.thread_id = $1 or exists (select 1 from outbound_messages o where o.inbound_id = i.id and o.thread_id = $1)) limit 1`, [r.thread_id, r.from_address, r.water_body, r.id]) : [];
  return c ?? null;
}

/** False when the registry has no office for this water body: the case then waits for a guardian. */
async function complain(caseId: string, body: WaterBodyConfig): Promise<boolean> {
  if (body.escalation[0]?.length) { await draftComplaint(caseId); return true; }
  await deskAlert('held', body.slug, `A case on ${body.name} has no office to write to. Decide what happens next.`, { table: 'cases', id: caseId });
  return false;
}

function toolsFor(deps: Deps, ctx: Parameters<typeof sensorTools>[0]): SensorTools {
  try { return (deps.tools ?? sensorTools)(ctx); } catch (e) {
    logStep('tools_unavailable', { slug: ctx.slug, error: safeError(e) });
    const down = async () => { throw new Error('unavailable'); };
    return { get_current_conditions: down, get_series_summary: down, get_weather: down, get_upstream_dischargers: down, get_facility_record: down };
  }
}

/* ---- answers from the office we wrote to ------------------------------------------------------- */

/** The public ledger carries no @ at all, not even in a masked address. */
const noAddress = (s: string): string => redactPublic(s).replaceAll('@', ' at ');

async function officeAnswered(r: InboundRow, mail: InboundMail): Promise<void> {
  // By the number in the subject, or else by the thread: people do change subject lines.
  const number = r.subject?.match(/\b[A-Z]{3}-\d{4}-\d{4}\b/)?.[0] ?? '';
  const [c] = await db.query<{ id: string; public_id: string }>(
    `select c.id, c.public_id from cases c join outbound_messages o on o.case_id = c.id
     where c.water_body = $2 and o.status = 'sent' and $3 = any(o.to_addresses) and (c.public_id = $1 or o.thread_id = $4)
     order by c.public_id = $1 desc limit 1`, [number, r.water_body, r.from_address, r.thread_id]);
  if (!c) return hold(r, 'no case', 'An answer from an office belongs to no case that we wrote to it about.');

  const { value: a, engine } = await readAnswer(r);
  const at = (await now()).toISOString();
  const status = a.kind === 'substantive' || a.kind === 'closure' ? 'responded' : a.kind === 'auto_ack' ? null : 'acknowledged';
  await tx(async (t) => {
    // A machine receipt moves the time and nothing else.
    await t.query(
      `update cases set last_inbound_at = $2, last_inbound_kind = case when $3 = 'auto_ack' then coalesce(last_inbound_kind, $3) else $3 end,
         status = case when $4::text is null or status in ('resolved', 'closed') or (status = 'responded' and $4 = 'acknowledged') then status else $4 end where id = $1`,
      [c.id, at, a.kind, status]);
    await t.query('update inbound_messages set case_id = $2 where id = $1', [r.id, c.id]);
  });
  const { sandboxRegulator } = loadRegistryFile();
  await appendOnce({
    // A model's own summary cites nothing, so the ledger gets our fixed line. Their letter is below it, as they wrote it.
    caseId: c.id, kind: 'reply_received', actor: 'recipient', summary: answerLine(a.kind, a.reference_number),
    data: {
      letter: { from: sandboxRegulator.name, to: bodyConfig(r.water_body)!.name, subject: noAddress(r.subject ?? ''), body: noAddress(clean(mail.text)), sandbox: true },
      kind: a.kind, reference_number: a.reference_number, message: r.id,
    },
  });
  if (a.referred_to || a.requests.length) {
    // Shown to a person as a suggestion. Never turned into a recipient.
    await deskAlert('held', r.water_body, `An office answered case ${c.public_id}. ${a.summary} ${a.referred_to ? `It names another office: ${tidy(a.referred_to)}. ` : ''}${a.requests.length ? `It asks: ${tidy(a.requests.join('; '))}` : ''}`, { table: 'inbound_messages', id: r.id });
  }
  return finish(r.id, 'answered', engine);
}

/* ---- the sensors ------------------------------------------------------------------------------ */

/** Investigates a sensor anomaly; opens a case with a drafted complaint when the findings call for it. */
export async function investigateAnomaly(anomalyId: string, deps: Deps = {}): Promise<{ caseId: string | null }> {
  const [a] = await db.query<AnomalyRow>('select * from anomalies where id = $1', [anomalyId]);
  if (!a) throw new Error('no such anomaly');
  const body = bodyConfig(a.water_body)!;
  let id = a.case_id;
  if (!id) {
    // A replay knows only what the archive knew at its cursor.
    const { replay } = await getSettings();
    const asOf = a.source === 'replay' ? new Date(replay?.cursor ?? a.peak_at) : realNow();
    const box = new Toolbox(toolsFor(deps, { slug: a.water_body, source: a.source, asOf }), async () => {});
    const { value: full, engine } = await investigateEvent({ anomaly: a, body, asOf, box });
    if (full.recommended_action === 'reply_only') return { caseId: null };
    // No letter, so no private row either: the draft is written from the public version too.
    const findings = publicFindings(full, engine === 'rules' ? full : await anomalyFindingsByRules(a, body, asOf, box), null);
    const replayed = a.source === 'replay';
    if (replayed) {
      // Said by code, so that no writer can leave it out.
      findings.headline = clip(`Replay of archived data: ${findings.headline}`, 140);
      findings.what_was_reported = clip(`This is a replay of archived USGS data, not something happening now. ${findings.what_was_reported}`, 400);
    }
    id = (await openCase({ slug: a.water_body, findings, engine, from: { anomalyId, replayed } })).id;
  }
  await complain(id, body);
  return { caseId: id };
}
