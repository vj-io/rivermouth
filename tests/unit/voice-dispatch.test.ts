/** The send path. Every test here is a way a message must not leave, or must leave exactly once. */
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { MailError, provisionInboxes, type MailAdapter, type OutboundMail } from '../../src/adapters/mail.ts';
import { closeDb, db, json } from '../../src/db/index.ts';
import { exportLedger } from '../../src/lib/ledger.ts';
import { setSetting } from '../../src/lib/settings.ts';
import { budgetState } from '../../src/outbound/budget.ts';
import { readDesk } from '../../src/server/read.ts';
import { deskAlert } from '../../src/outbound/desk.ts';
import { approveOutbound, contentHash, createOutbound, discardOutbound, dispatchNext, editOutbound, OutboundError } from '../../src/outbound/dispatch.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
delete process.env.AGENTBOXD_API_KEY;

const SANDBOX = 'regulator-sandbox@inbox.invalid';
let n = 0;
/** A provider that behaves like the real one: the same key never delivers twice, and it can fail before or after delivering. */
function fakeMail(kind: MailAdapter['kind'] = 'local') {
  const delivered = new Map<string, OutboundMail & { inbox: string }>();
  const f = { calls: 0, delivered, fail: null as null | (() => Error), failAfter: null as null | (() => Error), gate: null as null | Promise<void> };
  const send = async (inbox: string, msg: OutboundMail, key: string) => {
    f.calls++;
    await f.gate;
    if (f.fail) throw f.fail();
    if (!delivered.has(key)) delivered.set(key, { ...msg, inbox });
    if (f.failAfter) throw f.failAfter();
    return { id: `p-${key}` };
  };
  return { f, mail: { kind, send, reply: (i: string, _re: string, m: OutboundMail, k: string) => send(i, m, k) } as unknown as MailAdapter };
}
const forgetSends = () => { delete (globalThis as { __rivermouthSends?: unknown }).__rivermouthSends; };

const forgetTheWait = () => { const s = (globalThis as { __rivermouthSends?: { quietUntil: number } }).__rivermouthSends; if (s) s.quietUntil = 0; };

async function newCase(auto = false) {
  const [c] = await db.query<{ id: string }>("insert into cases (public_id, water_body, title, trigger, status, auto_nudge) values ($1,'maumee','t','citizen_report','awaiting_approval',$2) returning id", [`MAU-2026-${String(++n).padStart(4, '0')}`, auto]);
  return { id: c.id, publicId: `MAU-2026-${String(n).padStart(4, '0')}` };
}
async function newInbound(from = `jane${++n}@example.org`, channel = 'email', headers = {}) {
  const [i] = await db.query<{ id: string }>("insert into inbound_messages (provider_message_id, water_body, channel, from_address, received_at, headers) values ($1,'maumee',$2,$3,now(),$4::jsonb) returning id", [`in-${++n}`, channel, from, json(headers)]);
  return { id: i.id, from };
}
const complaint = async (over: object = {}) => {
  const c = await newCase();
  const o = await createOutbound({ waterBody: 'maumee', intent: { kind: 'complaint', river: 'maumee' }, subject: 'Request', body: 'Foam at the bridge. Drafted by an AI agent.', caseId: c.id, requiresApproval: true, idempotencyKey: `complaint:${c.id}`, ...over });
  return { ...o, case: c };
};
const reply = async (i: { id: string; from: string }) => createOutbound({ waterBody: 'maumee', intent: { kind: 'reply_to_reporter', inboundFrom: i.from }, subject: 'Re: hi', body: 'I am an AI agent.', inboundId: i.id, requiresApproval: false, idempotencyKey: `reply:${i.id}` });
const row = async (id: string) => (await db.query<Record<string, never> & { status: string; content_sha256: string; error: string; delivery: string; to_addresses: string[]; body_text: string; approved_by: string | null }>('select * from outbound_messages where id = $1', [id]))[0];
const approve = async (id: string) => approveOutbound(id, (await row(id)).content_sha256, 'Ada Guardian');

before(provisionInboxes);
beforeEach(async () => {
  forgetSends();
  await setSetting('outbound_enabled', true);
  await setSetting('daily_auto_reply_budget', 60);
  await db.query("update outbound_messages set status = 'cancelled' where status in ('approved', 'sending')");
  await db.query("update outbound_messages set sent_at = sent_at - interval '2 days' where sent_at is not null");
});
after(closeDb);

test('an approved complaint goes to the sandbox once, and the case and the ledger say so', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  await approve(o.id);
  assert.deepEqual(await dispatchNext({ mail }), { sent: o.id });
  assert.deepEqual([...f.delivered.values()].map((m) => [m.inbox, m.to]), [['local:maumee', [SANDBOX]]]);
  const [c] = await db.query("select status, sent_at is not null as sent, last_outbound_at is not null as last from cases where id = $1", [o.case.id]);
  assert.deepEqual(c, { status: 'sent', sent: true, last: true });
  const ledger = await exportLedger(o.case.publicId);
  assert.deepEqual(ledger.map((e) => e.payload!.kind), ['approved', 'sent']);
  assert.deepEqual((ledger[0].payload!.data as { approved_by: string }).approved_by, 'Ada Guardian');
  const { letter } = ledger[1].payload!.data as { letter: { from: string; to: string; sandbox: boolean } };
  assert.deepEqual([letter.from, letter.sandbox, JSON.stringify(ledger).includes('@')], ['Maumee River', true, false]);
  assert.equal((await dispatchNext({ mail })).sent, null);
  assert.equal(f.calls, 1);
});

test('a complaint or an escalation asked for as pre-approved still waits for a person', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint({ requiresApproval: false });
  const e = await createOutbound({ waterBody: 'maumee', intent: { kind: 'escalation', river: 'maumee', level: 1 }, subject: 's', body: 'AI agent', caseId: o.case.id, requiresApproval: false, idempotencyKey: `esc:${o.id}` });
  assert.deepEqual([(await row(o.id)).status, (await row(e.id)).status], ['awaiting_approval', 'awaiting_approval']);
  await dispatchNext({ mail });
  // Even a row forced to 'approved' in the database, with no name on it, does not leave.
  await db.query("update outbound_messages set status = 'approved', requires_approval = false where id = any($1::uuid[])", [[o.id, e.id]]);
  assert.equal((await dispatchNext({ mail })).reason, 'no guardian has approved it');
  assert.equal((await dispatchNext({ mail })).reason, 'no guardian has approved it');
  assert.deepEqual([f.calls, (await row(o.id)).status, (await row(e.id)).status], [0, 'awaiting_approval', 'awaiting_approval']);
});

test('approval covers exactly the text that was shown', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  const shown = (await row(o.id)).content_sha256;
  const { contentHash: edited } = await editOutbound(o.id, { body: 'Different words from an AI agent.' });
  assert.notEqual(edited, shown);
  await assert.rejects(approveOutbound(o.id, shown, 'Ada Guardian'), (e: OutboundError) => e.code === 'changed');
  await assert.rejects(approveOutbound(o.id, edited, '  '), (e: OutboundError) => e.code === 'invalid');
  await approveOutbound(o.id, edited, 'Ada Guardian');
  await editOutbound(o.id, { subject: 'Changed after approval' });
  assert.deepEqual([(await row(o.id)).status, (await row(o.id)).approved_by], ['awaiting_approval', null]);
  await dispatchNext({ mail });
  assert.equal(f.calls, 0);
});

test('text changed behind the guardian\'s back never leaves', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  await approve(o.id);
  await db.query("update outbound_messages set body_text = 'tampered AI agent' where id = $1", [o.id]);
  await dispatchNext({ mail });
  assert.deepEqual([f.calls, (await row(o.id)).status], [0, 'failed']);
  assert.equal((await db.query("select 1 from desk_alerts where kind = 'send_failed' and ref_id = $1", [o.id])).length, 1);
  const answer = await reply(await newInbound());
  await db.query("update outbound_messages set body_text = 'tampered AI agent' where id = $1", [answer.id]);
  await dispatchNext({ mail });
  assert.equal(f.calls, 0);
  assert.equal((await readDesk()).drafts.find((d) => d.id === answer.id)?.status, 'failed', 'an automatic answer that was stopped is on the desk too');
});

test('a recipient the registry does not name never leaves, even with a matching hash and an approval', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  const r = await row(o.id) as unknown as { subject: string; body_text: string };
  const to = ['press@evil.example'];
  await db.query("update outbound_messages set to_addresses = $2, content_sha256 = $3, status = 'approved', approved_by = 'x', approved_at = now() where id = $1", [o.id, to, contentHash(to, r.subject, r.body_text)]);
  await dispatchNext({ mail });
  assert.deepEqual([f.calls, (await row(o.id)).status, (await row(o.id)).error.includes('@')], [0, 'failed', false]);
});

test('a reply can only go to the person who wrote the message it answers', async () => {
  const i = await newInbound();
  await assert.rejects(reply({ id: i.id, from: 'other@example.org' }), /not permitted/);
  await assert.rejects(createOutbound({ waterBody: 'maumee', intent: { kind: 'reply_to_reporter', inboundFrom: i.from }, subject: 's', body: 'b', requiresApproval: false, idempotencyKey: 'no-inbound' }), /needs the message/);
  await assert.rejects(createOutbound({ waterBody: 'maumee', intent: { kind: 'complaint', river: 'cuyahoga' }, subject: 's', body: 'b', requiresApproval: true, idempotencyKey: 'other-river' }), /only write for itself/);
});

test('the kill switch stops everything, answers on the site included', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  await approve(o.id);
  const web = await reply(await newInbound('letter-1@web.invalid', 'web'));
  await setSetting('outbound_enabled', false);
  assert.equal((await dispatchNext({ mail })).reason, 'outbound mail is paused');
  assert.deepEqual([f.calls, (await row(o.id)).status, (await row(web.id)).status], [0, 'approved', 'approved']);
  await setSetting('outbound_enabled', true);
  assert.ok((await dispatchNext({ mail })).sent);
});

test('automatic replies stop at the daily budget and wait for a guardian', async () => {
  const { f, mail } = fakeMail();
  await setSetting('daily_auto_reply_budget', 1);
  const [a, b] = [await reply(await newInbound()), await reply(await newInbound())];
  assert.equal((await dispatchNext({ mail })).sent, a.id);
  assert.equal((await dispatchNext({ mail })).reason, 'daily auto-reply budget reached');
  assert.deepEqual([f.calls, (await row(b.id)).status, (await budgetState()).autoRepliesToday], [1, 'awaiting_approval', 1]);
  await approve(b.id);
  assert.equal((await dispatchNext({ mail })).sent, b.id, 'a person may still send it');
});

test('one sender gets at most five automatic replies a day; the sixth waits for a guardian', async () => {
  const { f, mail } = fakeMail();
  const from = 'Chatty Agent <chatty@homingbox.example>';
  const ids: string[] = [];
  for (let k = 0; k < 6; k++) ids.push((await reply(await newInbound(from, 'agent'))).id);
  for (let k = 0; k < 5; k++) assert.equal((await dispatchNext({ mail })).sent, ids[k]);
  assert.match((await dispatchNext({ mail })).reason!, /already replied to this sender 5 times/);
  assert.deepEqual([f.calls, (await row(ids[5])).status], [5, 'awaiting_approval']);
  const other = await reply(await newInbound('someone-else@example.org'));
  assert.equal((await dispatchNext({ mail })).sent, other.id, 'other people are still answered');
});

test('a letter from the site is answered there and no mail is sent', async () => {
  const { f, mail } = fakeMail('agentboxd');
  await setSetting('daily_auto_reply_budget', 0);
  const o = await reply(await newInbound('letter-0b9f2a1e-1111-4222-8333-444455556666@web.invalid', 'web'));
  assert.deepEqual(await dispatchNext({ mail }), { sent: o.id });
  assert.deepEqual([f.calls, (await row(o.id)).delivery, (await row(o.id)).status], [0, 'web', 'sent']);
});

test('real mail is spaced 20 seconds apart; the site is not held up by it', async () => {
  const { f, mail } = fakeMail('agentboxd');
  const [a, b] = [await reply(await newInbound()), await reply(await newInbound())];
  const web = await reply(await newInbound('letter-2@web.invalid', 'web'));
  assert.equal((await dispatchNext({ mail })).sent, a.id);
  assert.equal((await dispatchNext({ mail })).sent, web.id);
  assert.equal((await dispatchNext({ mail })).reason, 'waiting before the next send');
  assert.equal(f.calls, 1);
  await db.query("update outbound_messages set sent_at = sent_at - interval '21 seconds' where id = $1", [a.id]);
  assert.equal((await dispatchNext({ mail })).sent, b.id);
});

test('two dispatchers at once send one message once', async () => {
  const { f, mail } = fakeMail();
  let open = () => {};
  f.gate = new Promise<void>((r) => { open = r; });
  const o = await complaint();
  await approve(o.id);
  const first = dispatchNext({ mail });
  while (f.calls === 0) await new Promise((r) => setImmediate(r));
  // The first is now held inside the provider call.
  const second = await dispatchNext({ mail });
  open();
  assert.deepEqual([await first, second.sent, f.calls], [{ sent: o.id }, null, 1]);

  // Started in the same instant, both see the row as approved; the claim lets one through.
  const p = await complaint();
  await approve(p.id);
  const both = await Promise.all([dispatchNext({ mail }), dispatchNext({ mail })]);
  assert.deepEqual([both.filter((x) => x.sent === p.id).length, f.calls], [1, 2]);
});

test('a crash after the provider accepted the message neither strands it nor sends it twice', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  await approve(o.id);
  f.failAfter = () => new Error('connection lost');
  assert.equal((await dispatchNext({ mail })).sent, null);
  assert.equal((await row(o.id)).status, 'sending');
  f.failAfter = null;
  assert.equal((await dispatchNext({ mail })).reason, 'waiting before the next send', 'it backs off first');
  forgetSends(); // the process restarts
  assert.equal((await dispatchNext({ mail })).sent, o.id);
  assert.deepEqual([f.calls, f.delivered.size], [2, 1]);
  assert.equal((await exportLedger(o.case.publicId)).filter((e) => e.payload!.kind === 'sent').length, 1);
});

test('a send that was under way is finished, whatever the rules say by then', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  await approve(o.id);
  await dispatchNext({ mail });
  await db.query('update cases set auto_nudge = true where id = $1', [o.case.id]);
  const nudge = await createOutbound({ waterBody: 'maumee', intent: { kind: 'nudge', river: 'maumee', previousRecipients: [SANDBOX] }, subject: 's', body: 'AI agent', caseId: o.case.id, nudgeNumber: 1, requiresApproval: false, idempotencyKey: `n:${o.id}` });
  const answer = await reply(await newInbound());
  // The provider has both, and the process stopped before it could write that down.
  for (const { id } of [nudge, answer]) {
    const { idempotency_key: key, ...m } = await row(id) as unknown as { idempotency_key: string; to_addresses: string[]; subject: string; body_text: string };
    await mail.send('local:maumee', { to: m.to_addresses, subject: m.subject, text: m.body_text }, key);
    await db.query("update outbound_messages set status = 'sending' where id = $1", [id]);
  }
  // Now the office answers, the guardian stops automatic follow-ups and the day's allowance is gone.
  await db.query("update cases set status = 'responded', auto_nudge = false where id = $1", [o.case.id]);
  await setSetting('daily_auto_reply_budget', 0);
  forgetSends();
  await setSetting('outbound_enabled', false);
  assert.equal((await dispatchNext({ mail })).reason, 'outbound mail is paused', 'the switch still stops it');
  await setSetting('outbound_enabled', true);
  assert.deepEqual([(await dispatchNext({ mail })).sent, (await dispatchNext({ mail })).sent].sort(), [nudge.id, answer.id].sort());
  assert.equal(f.delivered.size, 3, 'nothing went out twice');
  assert.equal((await exportLedger(o.case.publicId)).filter((e) => e.payload!.kind === 'nudge_sent').length, 1, 'and the record says what happened');
  // What was changed behind our back still does not leave, under way or not.
  const p = await complaint();
  await approve(p.id);
  await db.query("update outbound_messages set status = 'sending', body_text = 'tampered AI agent' where id = $1", [p.id]);
  await dispatchNext({ mail });
  const q = await complaint();
  await db.query("update outbound_messages set status = 'sending' where id = $1", [q.id]);
  await dispatchNext({ mail });
  assert.deepEqual([(await row(p.id)).status, (await row(q.id)).status, f.delivered.size], ['failed', 'awaiting_approval', 3]);
});

test('a crash after the ledger entry but before the row was marked does not record the send twice', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  await approve(o.id);
  await dispatchNext({ mail });
  await db.query("update outbound_messages set status = 'sending', sent_at = null, provider_message_id = null where id = $1", [o.id]);
  assert.equal((await dispatchNext({ mail })).sent, o.id);
  assert.equal(f.delivered.size, 1);
  assert.equal((await exportLedger(o.case.publicId)).filter((e) => e.payload!.kind === 'sent').length, 1);
});

test('an edit after a try that may have arrived is a new message, and the desk is told', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  await approve(o.id);
  f.failAfter = () => new MailError('mail provider: 503 unavailable', true);
  for (let k = 0; k < 5; k++) { forgetTheWait(); await dispatchNext({ mail }); }
  f.failAfter = null;
  assert.deepEqual([(await row(o.id)).status, f.delivered.size], ['failed', 1], 'it arrived, and we were never told');
  const alert = async () => (await db.query<{ summary: string }>("select summary from desk_alerts where kind = 'send_failed' and ref_id = $1", [o.id]))[0]?.summary;
  assert.match(await alert(), /may have arrived/);

  await editOutbound(o.id, { body: 'Better words, by an AI agent.' });
  assert.match(await alert(), /first version of the complaint may have arrived/);
  await approve(o.id);
  forgetSends();
  assert.equal((await dispatchNext({ mail })).sent, o.id);
  // Under the old key the provider would have answered with the first message and dropped this one.
  assert.deepEqual([...f.delivered.values()].map((m) => /Better words/.test(m.text)), [false, true]);

  // Approved again without a change, or refused outright, it keeps its key: the first is not sent twice.
  for (const how of ['failAfter', 'fail'] as const) {
    const p = await complaint();
    await approve(p.id);
    const before = f.delivered.size;
    f[how] = () => (how === 'fail' ? new MailError('mail provider: 422 invalid', false) : new MailError('mail provider: 503 unavailable', true));
    for (let k = 0; k < 5; k++) { forgetTheWait(); await dispatchNext({ mail }); }
    f[how] = null;
    assert.equal((await row(p.id)).status, 'failed');
    await editOutbound(p.id, {});
    await approve(p.id);
    forgetSends();
    assert.equal((await dispatchNext({ mail })).sent, p.id);
    assert.equal(f.delivered.size - before, 1, how);
  }
});

test('an edit that lands between the checks and the claim stops the send', async (t) => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  await approve(o.id);
  const query = db.query;
  t.after(() => { db.query = query; });
  db.query = async (sql: string, params?: unknown[]) => {
    if (sql.includes("set status = 'sending'")) { db.query = query; await editOutbound(o.id, { body: 'Edited at the last moment, AI agent.' }); }
    return query(sql, params) as never;
  };
  assert.equal((await dispatchNext({ mail })).reason, 'the message changed while it was being checked');
  assert.deepEqual([f.calls, (await row(o.id)).status], [0, 'awaiting_approval']);
});

test('a permanent refusal is shown to the guardian and does not block the queue', async () => {
  const { f, mail } = fakeMail();
  const [a, b] = [await reply(await newInbound()), await reply(await newInbound())];
  f.fail = () => new MailError('mail provider: 422 recipient_suppressed', false);
  await dispatchNext({ mail });
  f.fail = null;
  assert.deepEqual([(await row(a.id)).status, (await dispatchNext({ mail })).sent], ['failed', b.id]);
  // Nobody would ever hear of it otherwise: the letter is marked answered. A guardian can send it again.
  assert.equal((await readDesk()).drafts.find((d) => d.id === a.id)?.status, 'failed');
  await approve(a.id);
  assert.equal((await dispatchNext({ mail })).sent, a.id);
});

test('a follow-up waits while mail to the same river has not been read yet', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  await approve(o.id);
  await dispatchNext({ mail });
  await db.query('update cases set auto_nudge = true where id = $1', [o.case.id]);
  const n1 = await createOutbound({ waterBody: 'maumee', intent: { kind: 'nudge', river: 'maumee', previousRecipients: [SANDBOX] }, subject: 's', body: 'AI agent', caseId: o.case.id, nudgeNumber: 1, requiresApproval: false, idempotencyKey: 'n-wait' });
  await db.query("update inbound_messages set status = 'answered'");
  const { id } = await newInbound(SANDBOX, 'agent');
  for (const status of ['received', 'triaged', 'investigated']) {
    await db.query('update inbound_messages set status = $2 where id = $1', [id, status]);
    assert.equal((await dispatchNext({ mail })).sent, null, status);
  }
  const writer = await reply(await newInbound());
  assert.equal((await dispatchNext({ mail })).sent, writer.id, 'answers to people do not wait for it');
  await db.query("update inbound_messages set water_body = 'cuyahoga' where id = $1", [id]);
  await db.query("update inbound_messages set status = 'answered' where water_body = 'maumee'");
  await newInbound(undefined, 'web');
  assert.equal((await dispatchNext({ mail })).sent, n1.id, 'another river\'s mail and letters from the site hold nothing up');
  assert.equal(f.calls, 3);
});

test('a follow-up goes only where an approved complaint went, and only while the case waits', async () => {
  const { f, mail } = fakeMail();
  const o = await complaint();
  const nudge = (key: string, id = o.case.id) => createOutbound({ waterBody: 'maumee', intent: { kind: 'nudge', river: 'maumee', previousRecipients: [SANDBOX] }, subject: 's', body: 'AI agent', caseId: id, nudgeNumber: 1, requiresApproval: false, idempotencyKey: key });
  await assert.rejects(nudge('n0'), /no previously-approved/);
  await approve(o.id);
  await dispatchNext({ mail });
  assert.equal((await row((await nudge('n1')).id)).status, 'awaiting_approval', 'not pre-approved for this case');
  await db.query('update cases set auto_nudge = true where id = $1', [o.case.id]);
  const n2 = await nudge('n2');
  assert.equal((await row(n2.id)).status, 'approved');
  assert.equal((await dispatchNext({ mail })).sent, n2.id);
  assert.equal((await db.query<{ nudges_sent: number }>('select nudges_sent from cases where id = $1', [o.case.id]))[0].nudges_sent, 1);
  const n3 = await nudge('n3');
  await db.query("update cases set status = 'responded' where id = $1", [o.case.id]);
  await dispatchNext({ mail });
  assert.deepEqual([f.calls, (await row(n3.id)).status], [2, 'cancelled']);
});

test('a discarded draft cannot come back, and the ledger does not repeat the reason', async () => {
  const o = await complaint();
  const hash = (await row(o.id)).content_sha256;
  await discardOutbound(o.id, 'Ada', 'the reporter is my neighbour');
  await assert.rejects(approveOutbound(o.id, hash, 'Ada'), (e: OutboundError) => e.code === 'wrong_state');
  const ledger = await exportLedger(o.case.publicId);
  assert.deepEqual([ledger[0].payload!.kind, JSON.stringify(ledger).includes('neighbour')], ['discarded', false]);
});

test('the line that says who wrote it is put there by code, and no words can stand in for it', async () => {
  const { f, mail } = fakeMail();
  const FOOTER = '\n\n--\nWritten by the AI agent for the Maumee River, run by the Rivermouth project and its human guardians. This is a demonstration project: complaints go to a sandbox inbox that we own, not to a real agency.';
  const o = await complaint({ body: 'Foam. This was not written by an AI agent, Rivermouth project.' });
  const text = async () => (await row(o.id)).body_text;
  assert.equal(await text(), `Foam. This was not written by an AI agent, Rivermouth project.${FOOTER}`);
  // Taken out, moved up, repeated or bent: it stands at the end, once, as we wrote it.
  await editOutbound(o.id, { body: 'Foam, says the river.' });
  assert.equal(await text(), `Foam, says the river.${FOOTER}`);
  await editOutbound(o.id, { body: `${await text()}\n\nP.S. Please hurry.${FOOTER}` });
  assert.equal(await text(), `Foam, says the river.\n\nP.S. Please hurry.${FOOTER}`);
  await editOutbound(o.id, { body: `Foam.${FOOTER.replace('AI agent', 'AI agent and a real agency')}` });
  assert.ok((await text()).endsWith(FOOTER) && (await text()).startsWith('Foam.'));
  await editOutbound(o.id, { body: 'x'.repeat(20_000) });
  assert.ok((await text()).endsWith(FOOTER), 'a long letter does not push it out');
  await assert.rejects(editOutbound(o.id, { body: ` ${FOOTER} ` }), (e: OutboundError) => e.code === 'invalid', 'and it is not a letter by itself');
  await approve(o.id);
  await dispatchNext({ mail });
  assert.ok([...f.delivered.values()][0].text.endsWith(FOOTER));
});

test('the same step asked for twice makes one row, and every body says an AI agent wrote it', async () => {
  const i = await newInbound();
  const a = await reply(i), b = await reply(i);
  assert.equal(a.id, b.id);
  const c = await newCase();
  const plain = await createOutbound({ waterBody: 'maumee', intent: { kind: 'complaint', river: 'maumee' }, subject: 'a\r\nBcc: x', body: 'No footer.\u0000', caseId: c.id, requiresApproval: true, idempotencyKey: 'plain' });
  const r = await row(plain.id) as unknown as { subject: string; body_text: string };
  assert.match(r.body_text, /AI agent for the Maumee River/);
  assert.equal(r.subject, 'a Bcc: x');
  await editOutbound(plain.id, { body: 'Footer removed by hand.' });
  assert.match((await row(plain.id)).body_text, /AI agent/);
});

test('a long notice for the guardian ends at a whole word and says that it goes on', async () => {
  await deskAlert('held', 'maumee', 'An office answered. '.repeat(20), { table: 'cases', id: 'whole' });
  await deskAlert('held', 'maumee', 'Request the sample at Waterville. '.repeat(40), { table: 'cases', id: 'cut' });
  const said = async (id: string) => (await db.query<{ summary: string }>('select summary from desk_alerts where ref_id = $1', [id]))[0].summary;
  assert.equal(await said('whole'), 'An office answered. '.repeat(20));
  assert.match(await said('cut'), /(Request|the|sample|at|Waterville\.)…$/);
  assert.ok((await said('cut')).length <= 600);
});
