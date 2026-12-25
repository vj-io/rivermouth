import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { InboundMail, MailAdapter, OutboundMail } from '../../src/adapters/mail.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
process.env.SANDBOX_REGULATOR_AUTOREPLY = 'true';
const { closeDb, db } = await import('../../src/db/index.ts');
const { setSetting } = await import('../../src/lib/settings.ts');
const { setSandboxInbox } = await import('../../src/lib/registry.ts');
const { runSandboxRegulator } = await import('../../src/scheduler/sandbox.ts');
const fake = await import('./persistence-fakes.ts');

const SANDBOX = 'regulator-sandbox@inbox.invalid';
const LABEL = '[SANDBOX REPLY: simulated for demonstration, not from a real agency]';
let inbox: InboundMail[] = [];
let sent: { from: string; to: string; msg: OutboundMail; key: string }[] = [];
let crashAfterSend = false;
/** Behaves like the real adapter where it matters here: the same idempotency key sends once. */
const adapter = {
  kind: 'local',
  listRecent: async (id: string, since: Date) => inbox.filter((m) => m.inboxId === id && Date.parse(m.receivedAt) >= since.getTime()).map((m) => m.id),
  fetchMessage: async (id: string) => inbox.find((m) => m.id === id)!,
  reply: async (inboxId: string, to: string, msg: OutboundMail, key: string) => {
    if (!sent.some((s) => s.key === key)) sent.push({ from: inboxId, to, msg, key });
    if (crashAfterSend) { crashAfterSend = false; throw new Error('crash'); }
    return { id: 'r' };
  },
} as unknown as MailAdapter;
const run = () => runSandboxRegulator(async () => adapter);

/** Puts mail in the sandbox inbox, by default from the Maumee and a minute old. */
function arrive(o: Partial<InboundMail> & { ageSeconds?: number }): InboundMail {
  const m: InboundMail = { id: randomUUID(), inboxId: 'sbx', threadId: null, channel: 'agent', from: 'Maumee River <maumee@inbox.invalid>', subject: 's', text: 't', headers: {}, attachments: [], agentVerified: true, data: null, withheld: false, receivedAt: new Date(Date.now() - (o.ageSeconds ?? 60) * 1000).toISOString(), ...o };
  inbox.push(m);
  return m;
}
/** A letter of the given kind that dispatch has sent, and its copy in the sandbox inbox. */
async function letter(c: { id: string; public_id: string }, intent: 'complaint' | 'nudge' | 'escalation', number = 0, ageSeconds = 60) {
  await db.query(
    `insert into outbound_messages (case_id, water_body, intent, to_addresses, subject, body_text, nudge_number, status, content_sha256, idempotency_key) values ($1,'maumee',$2,$3,'s','b',$4,'sent','x',$5)`,
    [c.id, intent, [SANDBOX], intent === 'nudge' ? number : null, randomUUID()]);
  return arrive({ subject: `[Rivermouth ${c.public_id}] Request to investigate`, ageSeconds });
}

beforeEach(async () => {
  await db.query('truncate cases, outbound_messages, case_events, sandbox_replies cascade');
  inbox = []; sent = [];
  await setSandboxInbox({ id: 'sbx', address: SANDBOX });
  await db.query("update water_bodies set inbox_id = slug, inbox_address = slug || '@inbox.invalid'");
  await setSetting('sandbox_script', 'short');
  await setSetting('outbound_enabled', true);
});
after(closeDb);

test('a complaint gets one labelled receipt, from the sandbox to the river that wrote', async () => {
  const c = await fake.sentCase('maumee');
  const m = await letter(c, 'complaint');
  for (let i = 0; i < 3; i++) await run();
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].from, sent[0].to, sent[0].msg.to, sent[0].msg.subject], ['sbx', m.id, ['maumee@inbox.invalid'], `Re: ${m.subject}`]);
  assert.equal(sent[0].msg.text.split('\n')[0], LABEL);
  assert.match(sent[0].msg.text, /reference SBX-2026-0001\b/);
  assert.doesNotMatch(sent[0].msg.text, /\{\{/);
});

test('a pause pressed between two replies stops the second, which goes out once mail is on again', async () => {
  for (let i = 0; i < 2; i++) await letter(await fake.sentCase('maumee'), 'complaint');
  const pausing = { ...adapter, reply: async (...a: Parameters<MailAdapter['reply']>) => { const r = await adapter.reply(...a); await setSetting('outbound_enabled', false); return r; } } as MailAdapter;
  assert.equal(await runSandboxRegulator(async () => pausing), 1);
  assert.equal(sent.length, 1);
  await setSetting('outbound_enabled', true);
  assert.equal(await run(), 1);
  assert.equal(new Set(sent.map((x) => x.to)).size, 2);
});

test('it waits its delay in real time, whatever the demo clock says', async () => {
  await letter(await fake.sentCase('maumee'), 'complaint', 0, 5);
  await setSetting('demo_clock_offset_seconds', 30 * 86400);
  assert.equal(await run(), 0);
  inbox[0].receivedAt = new Date(Date.now() - 21_000).toISOString();
  assert.equal(await run(), 1);
  await setSetting('demo_clock_offset_seconds', 0);
});

test('the full script answers each step differently and keeps one reference for a case', async () => {
  await setSetting('sandbox_script', 'full');
  const [a, b] = [await fake.sentCase('maumee'), await fake.sentCase('maumee')];
  await letter(a, 'complaint'); await run();
  await letter(b, 'complaint'); await run();
  await letter(a, 'nudge', 1); await run();
  await letter(a, 'nudge', 2); await run();
  await letter(a, 'escalation'); await run();
  const said = sent.map((s) => s.msg.text);
  assert.deepEqual(said.map((t) => t.match(/SBX-2026-(\d+)/)![1]), ['0001', '0002', '0001', '0001', '0001']);
  for (const [i, re] of [/automated receipt/, /automated receipt/, /logged and assigned/, /inspector visited/, /handled by the district office/].entries()) assert.match(said[i], re);
  assert.match(said[3], new RegExp(`on \\d{1,2} \\w+ ${new Date().getUTCFullYear()}`));
});

test('several letters waiting at once are matched in the order they were written', async () => {
  await setSetting('sandbox_script', 'full');
  const c = await fake.sentCase('maumee');
  await letter(c, 'complaint', 0, 60); await letter(c, 'nudge', 1, 50);
  assert.equal(await run(), 2);
  assert.match(sent[0].msg.text, /automated receipt/);
  assert.match(sent[1].msg.text, /logged and assigned/);
});

test('a step the script does not answer stays silent', async () => {
  await letter(await fake.sentCase('maumee'), 'escalation');
  for (let i = 0; i < 2; i++) assert.equal(await run(), 0);
  assert.equal(sent.length, 0);
});

test('nobody but our own rivers gets an answer', async () => {
  const c = await fake.sentCase('maumee');
  await letter(c, 'complaint');
  const real = inbox.pop()!;
  for (const o of [
    { from: 'stranger@example.com', channel: 'email' as const, agentVerified: false },
    { from: 'maumee@inbox.invalid.evil.example', agentVerified: true },
    { from: 'maumee@inbox.invalid', channel: 'agent' as const, agentVerified: false },
    { from: SANDBOX, agentVerified: true },
    { from: 'not an address', agentVerified: true },
  ]) arrive({ ...o, subject: real.subject });
  assert.equal(await run(), 0);
  assert.equal(sent.length, 0);
  inbox.push(real);
  assert.equal(await run(), 1, 'the real letter is still answered');
});

test('a crash after the reply left does not send a second one', async () => {
  await letter(await fake.sentCase('maumee'), 'complaint');
  crashAfterSend = true;
  await assert.rejects(run(), /crash/);
  assert.equal(await run(), 1);
  assert.equal(await run(), 0);
  assert.equal(sent.length, 1);
  assert.match(sent[0].msg.text, /SBX-2026-0001/);
});

test('it is silent when mail is paused, when it is switched off, and it does not look when nothing is waiting', async () => {
  await letter(await fake.sentCase('maumee'), 'complaint');
  await setSetting('outbound_enabled', false);
  assert.equal(await run(), 0);
  await setSetting('outbound_enabled', true);
  process.env.SANDBOX_REGULATOR_AUTOREPLY = 'false';
  assert.equal(await run(), 0);
  process.env.SANDBOX_REGULATOR_AUTOREPLY = 'true';
  assert.equal(await run(), 1);
  assert.equal(await runSandboxRegulator(async () => { throw new Error('should not ask for mail'); }), 0);
});
