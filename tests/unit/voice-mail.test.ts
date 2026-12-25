import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Agentboxd } from 'agentboxd';
import { agentboxdMail } from '../../src/adapters/agentboxd.ts';
import { deliverLocal, localMail } from '../../src/adapters/local-mail.ts';
import { MailError, provisionInboxes } from '../../src/adapters/mail.ts';
import { closeDb, db } from '../../src/db/index.ts';
import { getBody, getSandboxInbox } from '../../src/lib/registry.ts';
import { approveOutbound, createOutbound, dispatchNext, editOutbound } from '../../src/outbound/dispatch.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
delete process.env.AGENTBOXD_API_KEY;
const epoch = new Date(0);
let maumee = '', sandbox = '';

before(async () => {
  const first = await provisionInboxes();
  assert.deepEqual(await provisionInboxes(), first, 'running it twice changes nothing');
  assert.equal(first.length, 4);
  maumee = (await getBody('maumee'))!.inboxId!;
  sandbox = (await getSandboxInbox())!.id;
});
after(closeDb);

test('local: mail between our inboxes arrives as a verified agent message, once, in the same thread', async () => {
  const msg = { to: ['regulator-sandbox@inbox.invalid'], subject: 'Request', text: 'Body\u0000' };
  const a = await localMail.send(maumee, msg, 'k1');
  assert.deepEqual(await localMail.send(maumee, msg, 'k1'), a, 'the same key returns the first message');
  const ids = await localMail.listRecent(sandbox, epoch);
  assert.equal(ids.length, 1);
  const got = await localMail.fetchMessage(ids[0]);
  assert.deepEqual([got.channel, got.agentVerified, got.from, got.text], ['agent', true, 'maumee@inbox.invalid', 'Body']);

  await localMail.reply(sandbox, got.id, { to: ['maumee@inbox.invalid'], subject: 'Request', text: 'Receipt' }, 'k2');
  const back = await localMail.fetchMessage((await localMail.listRecent(maumee, epoch))[0]);
  assert.equal(back.threadId, got.threadId);
  assert.equal(back.subject, 'Request', 'the subject given is the subject sent');
});

test('local: mail to a stranger is stored and delivered nowhere', async () => {
  const [{ n: before }] = await db.query<{ n: number }>("select count(*) as n from local_mail where direction = 'in'");
  await localMail.send(maumee, { to: ['someone@example.org'], subject: 's', text: 't' }, 'k3');
  const [{ n }] = await db.query<{ n: number }>("select count(*) as n from local_mail where direction = 'in'");
  assert.equal(n, before);
  assert.equal((await db.query("select 1 from local_mail where direction = 'out' and idempotency_key = 'k3'")).length, 1);
});

test('local: a letter from outside is ordinary email, never a verified agent', async () => {
  const id = await deliverLocal({ to: 'maumee@inbox.invalid', from: 'regulator-sandbox@inbox.invalid', subject: 's', text: 't' });
  const m = await localMail.fetchMessage(id);
  assert.deepEqual([m.channel, m.agentVerified], ['email', false]);
});

/* The real SDK over a fake HTTP server, so its own request building and error mapping run. */
type Reply = { status?: number; body?: unknown };
function provider(routes: Record<string, Reply>) {
  const calls: { method: string; path: string; body: Record<string, unknown> | null; key: string | null }[] = [];
  const fake = (async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url));
    const h = new Headers(init?.headers);
    calls.push({ method: init?.method ?? 'GET', path: u.pathname, body: init?.body ? JSON.parse(String(init.body)) : null, key: h.get('idempotency-key') });
    const r = routes[`${init?.method ?? 'GET'} ${u.pathname}`];
    if (!r) return Response.json({ error: { code: 'not_found', message: 'none' } }, { status: 404 });
    return Response.json(r.body ?? {}, { status: r.status ?? 200 });
  }) as typeof fetch;
  return { calls, mail: agentboxdMail(new Agentboxd({ apiKey: 'test', baseUrl: 'https://mail.test', fetch: fake }), fake) };
}
const message = (over: object) => ({
  id: 'm1', inbox_id: 'i1', thread_id: 't1', direction: 'inbound', from: 'Jane <jane@example.org>', to: [], reply_to: null, subject: 'Hi', text: 'full', extracted_text: 'new',
  headers: { 'X-Test': ['a', 'b'] }, labels: [], attachments: [], received_at: '2026-12-25T05:00:00Z', created_at: '2026-12-25T05:00:00Z', channel: 'email', ...over,
});
const out = { to: ['jane@example.org'], subject: 'Re: Hi', text: 'answer' };

test('agentboxd: what was approved is what is sent, subject and recipient included', async () => {
  // Everything the provider's own reply would need is there. It takes no subject and no recipient, so it must not be used.
  const { mail, calls } = provider({
    'GET /v1/messages/m1': { body: message({ subject: 'Your account is locked' }) },
    'POST /v1/inboxes/local%3Amaumee/messages/m1/reply': { body: { id: 'r1', thread_id: 't1' } }, 'POST /v1/inboxes/local%3Amaumee/messages/send': { body: { id: 's1', thread_id: 't9' } },
  });
  const [i] = await db.query<{ id: string }>("insert into inbound_messages (provider_message_id, water_body, channel, from_address, received_at) values ('m1', 'maumee', 'email', 'jane@example.org', now()) returning id");
  const { id } = await createOutbound({ waterBody: 'maumee', intent: { kind: 'reply_to_reporter', inboundFrom: 'jane@example.org' }, subject: 'First', body: 'I am an AI agent.', inboundId: i.id, inReplyTo: 'm1', requiresApproval: true, idempotencyKey: 'approved-subject' });
  const { contentHash } = await editOutbound(id, { subject: 'The subject a guardian approved' });
  await approveOutbound(id, contentHash, 'Ada Guardian');
  assert.deepEqual(await dispatchNext({ mail }), { sent: id });
  const [sent, ...more] = calls.filter((c) => c.method === 'POST');
  assert.deepEqual([more.length, sent.path, sent.body!.subject, sent.body!.to, sent.key], [0, '/v1/inboxes/local%3Amaumee/messages/send', 'The subject a guardian approved', ['jane@example.org'], 'approved-subject']);
  assert.deepEqual(await db.query('select provider_message_id, thread_id from outbound_messages where id = $1', [id]), [{ provider_message_id: 's1', thread_id: 't9' }]);
});

test('agentboxd: a hostile Reply-To cannot redirect an answer', async () => {
  const { mail, calls } = provider({ 'GET /v1/messages/m1': { body: message({ reply_to: 'press@evil.example' }) }, 'POST /v1/inboxes/i1/messages/send': { body: { id: 's1' } } });
  await mail.reply('i1', 'm1', out, 'key-1');
  assert.equal(calls.some((c) => c.path.endsWith('/reply')), false);
  assert.deepEqual([calls.at(-1)!.path, calls.at(-1)!.body!.to, calls.at(-1)!.key], ['/v1/inboxes/i1/messages/send', ['jane@example.org'], 'key-1']);
});

test('agentboxd: on the agent channel the signature names the sender, not the From header', async () => {
  const { mail } = provider({ 'GET /v1/messages/m1': { body: message({ channel: 'agent', from: 'maumee@homingbox.net', agent: { verified: true, from: 'stranger@homingbox.net' } }) } });
  const m = await mail.fetchMessage('m1');
  assert.deepEqual([m.from, m.agentVerified, m.text, m.headers['x-test']], ['stranger@homingbox.net', true, 'new', 'a, b']);
  const claimed = provider({ 'GET /v1/messages/m1': { body: message({ agent: { verified: true, from: 'x@homingbox.net' } }) } });
  assert.equal((await claimed.mail.fetchMessage('m1')).agentVerified, false, 'email is never verified, whatever it carries');
});

test('agentboxd: automatic mail is marked, unscanned files are not listed, withheld mail says so', async () => {
  const file = { id: 'a1', filename: 'x.jpg', content_type: 'image/jpeg', size_bytes: 5, available: true };
  const { mail } = provider({
    'GET /v1/messages/m1': { body: message({ auto_reply: true, attachments: [file], labels: ['virus-unscanned'] }) },
    'GET /v1/messages/m2': { body: message({ id: 'm2', attachments: [file], withheld: { state: 'held', reason: null, attachments: 0 } }) },
  });
  const m = await mail.fetchMessage('m1');
  assert.deepEqual([m.headers['auto-submitted'], m.attachments.length], ['auto-replied', 0]);
  const held = await mail.fetchMessage('m2');
  assert.deepEqual([held.withheld, held.attachments.length], [true, 1]);
});

test('agentboxd: refusals say whether to try again, and never quote an address', async () => {
  const fails = (status: number, code: string) => provider({ 'POST /v1/inboxes/i1/messages/send': { status, body: { error: { code, message: 'jane@example.org bounced', details: { retry_after_seconds: 40 } } } } }).mail
    .send('i1', out, 'k').then(() => assert.fail('should throw'), (e) => e as MailError);
  const [busy, gone, down] = [await fails(429, 'rate_limited'), await fails(422, 'recipient_suppressed'), await fails(503, 'unavailable')];
  assert.deepEqual([busy.retryable, busy.retryAfterSeconds, gone.retryable, down.retryable], [true, 40, false, true]);
  assert.ok(!gone.message.includes('@'));
});
