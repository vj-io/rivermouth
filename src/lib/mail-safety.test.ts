import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  RecipientError, assertRecipientsAllowed, bareAddress, maskEmail, redactPublic,
  resolveRecipients, shouldAutoReply, verifyMailroomSignature,
  type AutoReplyInput, type Registry,
} from './mail-safety.ts';

const live: Registry = {
  rivers: [
    {
      slug: 'cuyahoga', inbox: 'cuyahoga@homingbox.net',
      escalation: [
        [{ name: 'District office', email: 'District.Office@regulator.example' }],
        [{ name: 'Regional office', email: 'region@regulator.example' }],
      ],
      downstream: ['lake-erie@homingbox.net', 'attacker@evil.example'],
    },
    { slug: 'lake-erie', inbox: 'Lake-Erie@homingbox.net', escalation: [[]], downstream: [] },
  ],
};
const sandboxed: Registry = { ...live, sandboxRegulator: { name: 'SANDBOX', email: 'regulator-sandbox@homingbox.net' } };

/* ---------- recipients ---------- */

test('bareAddress handles display names and rejects junk', () => {
  assert.equal(bareAddress('Jane Doe <Jane.Doe@Gmail.com>'), 'jane.doe@gmail.com');
  assert.equal(bareAddress('  a@b.co '), 'a@b.co');
  assert.throws(() => bareAddress('not an address'), RecipientError);
});

test('a reply goes to the person who wrote, and nobody else', () => {
  const intent = { kind: 'reply_to_reporter', inboundFrom: 'Jane <jane@example.org>' } as const;
  assert.deepEqual(resolveRecipients(intent, live), ['jane@example.org']);
  assert.doesNotThrow(() => assertRecipientsAllowed(['JANE@example.org'], intent, live));
  // what a prompt-injected model might ask for:
  assert.throws(() => assertRecipientsAllowed(['jane@example.org', 'press@evil.example'], intent, live), RecipientError);
  assert.throws(() => assertRecipientsAllowed([], intent, live), RecipientError);
});

test('a complaint goes to the registry contact for rung 0', () => {
  assert.deepEqual(resolveRecipients({ kind: 'complaint', river: 'cuyahoga' }, live), ['district.office@regulator.example']);
});

test('sandbox mode redirects every regulator send', () => {
  assert.deepEqual(resolveRecipients({ kind: 'complaint', river: 'cuyahoga' }, sandboxed), ['regulator-sandbox@homingbox.net']);
  assert.deepEqual(resolveRecipients({ kind: 'escalation', river: 'cuyahoga', level: 1 }, sandboxed), ['regulator-sandbox@homingbox.net']);
  assert.throws(
    () => assertRecipientsAllowed(['district.office@regulator.example'], { kind: 'complaint', river: 'cuyahoga' }, sandboxed),
    RecipientError,
  );
});

test('escalation uses the requested rung and fails when the rung does not exist', () => {
  assert.deepEqual(resolveRecipients({ kind: 'escalation', river: 'cuyahoga', level: 1 }, live), ['region@regulator.example']);
  assert.throws(() => resolveRecipients({ kind: 'escalation', river: 'cuyahoga', level: 5 }, live), RecipientError);
  assert.throws(() => resolveRecipients({ kind: 'complaint', river: 'lake-erie' }, live), RecipientError);
  assert.throws(() => resolveRecipients({ kind: 'complaint', river: 'nile' }, live), RecipientError);
});

test('a nudge can only reach registry contacts that were already written to', () => {
  const ok = resolveRecipients(
    { kind: 'nudge', river: 'cuyahoga', previousRecipients: ['District.Office@regulator.example', 'district.office@regulator.example'] }, live);
  assert.deepEqual(ok, ['district.office@regulator.example']);
  assert.throws(
    () => resolveRecipients({ kind: 'nudge', river: 'cuyahoga', previousRecipients: ['someone@else.example'] }, live),
    RecipientError,
  );
});

test('agent-to-agent alerts only reach inboxes that are registered river agents', () => {
  // 'attacker@evil.example' is in the downstream list but is not a registered agent inbox
  assert.deepEqual(resolveRecipients({ kind: 'a2a_downstream', river: 'cuyahoga' }, live), ['lake-erie@homingbox.net']);
});

/* ---------- auto-reply hygiene ---------- */

const ok: AutoReplyInput = {
  from: 'Jane <jane@example.org>', headers: {}, selfAddresses: ['cuyahoga@homingbox.net'],
  repliesToSenderToday: 0, repliesToday: 3, dailyBudget: 60,
};

test('a normal person gets a reply', () => {
  assert.deepEqual(shouldAutoReply(ok), { reply: true, reason: 'ok' });
  assert.equal(shouldAutoReply({ ...ok, headers: { 'auto-submitted': 'no' } }).reply, true);
});

test('robots, lists, loops and floods do not', () => {
  const no = (patch: Partial<AutoReplyInput>) => assert.equal(shouldAutoReply({ ...ok, ...patch }).reply, false);
  no({ from: 'cuyahoga@homingbox.net' });
  no({ from: 'no-reply@agency.example' });
  no({ from: 'MAILER-DAEMON@mx.example' });
  no({ from: 'notifications+abc@service.example' });
  for (const robot of ['alerts@utility.example', 'alert@gauge.example', 'newsletter@paper.example', 'automated@city.example']) no({ from: robot });
  for (const person of ['alerta@example.org', 'newsome@example.org', 'automat@example.org']) assert.equal(shouldAutoReply({ ...ok, from: person }).reply, true, person);
  no({ from: 'garbage' });
  no({ headers: { 'auto-submitted': 'auto-replied' } });
  no({ headers: { precedence: 'bulk' } });
  no({ headers: { 'list-unsubscribe': '<mailto:x@y.example>' } });
  no({ headers: { 'x-autoreply': 'yes' } });
  no({ repliesToSenderToday: 5 });
  no({ repliesToday: 60 });
});

/* ---------- webhook signature ---------- */

test('webhook signature: accepts the documented scheme, rejects everything else', () => {
  const secret = 'whsec_test';
  const rawBody = JSON.stringify({ id: 'evt_1', type: 'message.received', data: { message_id: 'm_1' } });
  const now = new Date('2026-12-25T10:00:00Z');
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const signature = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const good = { timestamp, signature, rawBody, secret, now };

  assert.equal(verifyMailroomSignature(good), true);
  assert.equal(verifyMailroomSignature({ ...good, rawBody: rawBody + ' ' }), false, 'tampered body');
  assert.equal(verifyMailroomSignature({ ...good, secret: 'other' }), false, 'wrong secret');
  assert.equal(verifyMailroomSignature({ ...good, signature: signature.slice(2) }), false, 'short signature');
  assert.equal(verifyMailroomSignature({ ...good, signature: 'zz' }), false, 'non-hex');
  assert.equal(verifyMailroomSignature({ ...good, signature: null }), false);
  assert.equal(verifyMailroomSignature({ ...good, timestamp: 'abc' }), false);
  assert.equal(verifyMailroomSignature({ ...good, now: new Date(now.getTime() + 301_000) }), false, 'replay outside tolerance');
  assert.equal(verifyMailroomSignature({ ...good, now: new Date(now.getTime() + 299_000) }), true);
});

/* ---------- redaction ---------- */

test('public ledger text has no addresses or phone numbers', () => {
  assert.equal(maskEmail('jane.doe@gmail.com'), 'j•••@g•••.com');
  const out = redactPublic('Reported by jane.doe@gmail.com, call +1 (216) 555-0142. Turbidity 143 FNU at 14:30 on 2026-12-24.');
  assert.ok(!out.includes('jane.doe'));
  assert.ok(!out.includes('555-0142'));
  assert.ok(out.includes('143 FNU'), 'measurements survive');
  assert.ok(out.includes('2026-12-24'), 'dates survive');

  const evidence = 'USGS-04208000 at 41.3953308656501, -81.6298478100959; permit OH0024651; ' +
    'readings 12.5 13.2 14.8 15.1 FNU; observed 2026-12-24 14:30; site USGS-412105081353200.';
  assert.equal(redactPublic(evidence), evidence, 'evidence is left intact');
  assert.equal(redactPublic('tel: 216-555-0142'), 'tel: [phone removed]');
});
