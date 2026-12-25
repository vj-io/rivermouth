/** The two public doors: letters written on the site, and the mail provider's webhook. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deliverLocal } from '../../src/adapters/local-mail.ts';
import { provisionInboxes } from '../../src/adapters/mail.ts';
import { ingest, submitLetter, tokenHash } from '../../src/agent/pipeline.ts';
import { getLetter, postLetter } from '../../src/app/api/letters/handler.ts';
import { receive } from '../../src/app/api/webhooks/agentboxd/handler.ts';
import { closeDb, db } from '../../src/db/index.ts';
import { issueCookie } from '../../src/lib/session.ts';
import type { LetterView } from '../../src/lib/types.ts';
import { dispatchNext } from '../../src/outbound/dispatch.ts';
import { fixtureTools } from './voice-tools.ts';

process.env.PGLITE_DIR = 'memory://';
for (const k of ['DATABASE_URL', 'AGENTBOXD_API_KEY', 'ANTHROPIC_API_KEY']) delete process.env[k];
const SECRET = 'test-secret';
process.env.AGENTBOXD_WEBHOOK_SECRET = SECRET;
const deps = { tools: fixtureTools() };

before(provisionInboxes);
after(closeDb);

/* ---- letters --------------------------------------------------------------------------------- */

const open = async () => null;
const good = { to: 'maumee', subject: 'Foam', body: 'Thick foam and a smell of detergent below a pipe, 8 am.', place: 'Side Cut Metropark', waterColour: 14, lat: 41.56, lon: -83.67 };
const OURS = { host: 'rivermouth.example', origin: 'https://rivermouth.example', 'content-type': 'application/json' };
const post = (body: unknown, limit = open as Parameters<typeof postLetter>[1], headers: Record<string, string> = OURS) =>
  postLetter(new Request('http://x/api/letters', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }), limit, (l) => submitLetter(l, deps));
const stored = async () => Number((await db.query<{ n: string }>("select count(*) as n from inbound_messages where channel = 'web'"))[0].n);

test('a letter is accepted, followed and answered on its own private address', async () => {
  const res = await post(good);
  assert.equal(res.status, 201);
  const token = ((await res.json()) as { url: string }).url.split('/letters/')[1];
  const view = async () => (await (await getLetter(token)).json()) as LetterView;
  assert.equal((await view()).body, good.body);
  let v = await view();
  for (let i = 0; i < 300 && !v.reply; i++) { await dispatchNext(); await new Promise((f) => setTimeout(f, 20)); v = await view(); }
  assert.deepEqual([v.to, v.status, v.engine, v.reply!.engine], [{ slug: 'maumee', name: 'Maumee River' }, 'answered', 'rules', 'rules']);
  assert.match(v.caseId!, /^MAU-/);
  assert.ok(v.progress.length > 4 && Date.parse(v.reply!.sentAt) > 0);
  // Nothing about where the letter is kept, or what the agent thought of its writer.
  assert.deepEqual(Object.keys(v).sort(), ['body', 'caseId', 'engine', 'progress', 'receivedAt', 'reply', 'status', 'subject', 'to']);
  assert.equal((await getLetter(token)).headers.get('cache-control'), 'no-store');
});

test('a letter from a signed-in guardian opens a case that says it was a demonstration', async () => {
  const opening = async (cookie: string) => {
    const res = await post({ ...good, demo: true }, open, { ...OURS, cookie });
    const token = ((await res.json()) as { url: string }).url.split('/letters/')[1];
    const read = async () => (await db.query<{ summary: string; found: string; first: string }>(
      `select c.summary, c.findings->>'what_was_reported' as found, e.summary as first from inbound_messages i
       join cases c on c.id = i.case_id join case_events e on e.case_id = c.id and e.seq = 1 where i.letter_token_hash = $1`, [tokenHash(token)]))[0];
    let c = await read();
    for (let i = 0; i < 300 && !c; i++) { await new Promise((f) => setTimeout(f, 20)); c = await read(); }
    return c;
  };
  const ours = await opening(issueCookie().split(';')[0]);
  assert.equal(ours.first, 'Opened after a demonstration letter that we wrote ourselves.');
  for (const text of [ours.summary, ours.found]) assert.match(text, /^A demonstration letter, written by us, was about foam/);
  // Nobody else can claim it, or lose it, by what they send.
  for (const cookie of ['', 'rivermouth_guardian=9999999999999.forged']) {
    const theirs = await opening(cookie);
    assert.equal(theirs.first, 'Opened after a letter from a member of the public.');
    assert.match(theirs.summary, /^A member of the public wrote about foam/);
  }
});

test('a wrong, short or malformed token finds nothing', async () => {
  for (const t of ['A'.repeat(43), 'short', "' or 1=1 --", '']) assert.equal((await getLetter(t)).status, 404, t);
});

test('bad letters are refused and not stored', async () => {
  const n = await stored();
  const bad: [unknown, number][] = [
    ['{', 400], [[], 400], [{ ...good, to: 'thames' }, 400], [{ ...good, body: 'short' }, 400], [{ ...good, body: 'x'.repeat(4001) }, 400],
    [{ ...good, subject: 'x'.repeat(121) }, 400], [{ ...good, waterColour: 22 }, 400], [{ ...good, lat: 91 }, 400], [{ ...good, pad: 'x'.repeat(17_000) }, 413],
  ];
  for (const [b, status] of bad) assert.equal((await post(b)).status, status, JSON.stringify(b).slice(0, 80));
  assert.equal(await stored(), n);
  assert.equal((await post({ ...good, body: 'x'.repeat(4000) })).status, 201, 'the longest letter allowed');
});

test('another site cannot make its visitors post letters, and only JSON is read', async () => {
  const n = await stored(), never = async () => assert.fail('it must not use up the visitor\'s letters');
  const { origin, ...noOrigin } = OURS;
  const cases: [string, Record<string, string>, number][] = [
    ['another site', { ...OURS, origin: 'https://evil.example' }, 403], ['a sandboxed frame', { ...OURS, origin: 'null' }, 403], ['no origin', noOrigin, 403],
    // The types a page may send across sites without asking first.
    ...['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', ''].map((t): [string, Record<string, string>, number] => [t || 'no type', { ...OURS, 'content-type': t }, 415]),
  ];
  for (const [name, headers, status] of cases) {
    const res = await post(good, never, headers);
    assert.equal(res.status, status, name);
    assert.ok(((await res.json()) as { message: string }).message, 'the form can show why');
  }
  assert.equal(await stored(), n);
  assert.equal((await post(good, open, { ...OURS, 'content-type': 'application/json; charset=utf-8' })).status, 201);
});

test('the limiter is asked about six an hour, and its refusal is final', async () => {
  const n = await stored(), asked: unknown[] = [];
  const res = await post(good, async (_r, ...a) => { asked.push(a); return new Response(null, { status: 429 }); });
  assert.deepEqual([res.status, asked, await stored()], [429, [['letters', 6, 3600]], n]);
});

/* ---- the webhook ----------------------------------------------------------------------------- */

function hook(payload: unknown, o: { secret?: string; at?: number; body?: string } = {}) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload), ts = String(Math.floor((o.at ?? Date.now()) / 1000));
  return new Request('http://x/api/webhooks/agentboxd', {
    method: 'POST', body: o.body ?? raw,
    headers: { 'x-mailroom-timestamp': ts, 'x-mailroom-signature': createHmac('sha256', o.secret ?? SECRET).update(`${ts}.${raw}`).digest('hex') },
  });
}
const letterFor = (to = 'cuyahoga') => deliverLocal({ to: `${to}@inbox.invalid`, from: 'someone@example.org', subject: 'Hi', text: 'Is the river high today?' });
const envelope = (id: string, type = 'message.received', inbox = 'local:cuyahoga') => ({ id: 'evt', type, created_at: '', data: { inbox_id: inbox, thread_id: 't', message_id: id } });
const statusOf = async (id: string) => (await db.query<{ status: string; attempts: number }>('select status, attempts from inbound_messages where provider_message_id = $1', [id]));

test('a signed event answers 204 first, with the message already written down, and the work comes after', async () => {
  const id = await letterFor(), work: (() => Promise<void>)[] = [];
  const res = await receive(hook(envelope(id)), (w) => work.push(w), (m, i) => ingest(m, i, deps));
  assert.deepEqual([res.status, work.length, await statusOf(id)], [204, 1, [{ status: 'received', attempts: 0 }]]);
  await work[0]();
  assert.deepEqual(await statusOf(id), [{ status: 'answered', attempts: 1 }]);
  // The same message announced again, in both payload styles.
  const full = { type: 'message.enriched', data: { inbox: { id: 'local:cuyahoga', address: 'x' }, thread_id: 't', message: { id } } };
  // The service's own example, with our ids in it.
  const theirs = JSON.parse(readFileSync('fixtures/agentboxd/webhook-message-received.json', 'utf8'));
  theirs.data.inbox_id = 'local:cuyahoga'; theirs.data.message_id = id;
  for (const e of [envelope(id), full, theirs]) {
    const again: (() => Promise<void>)[] = [];
    assert.equal((await receive(hook(e), (w) => again.push(w), (m, i) => ingest(m, i, deps))).status, 204);
    assert.equal(again.length, 1, 'it was understood');
    await again[0]();
  }
  assert.deepEqual(await statusOf(id), [{ status: 'answered', attempts: 1 }]);
});

test('a request that is unsigned, forged, old, altered or unconfigured is refused and stores nothing', async () => {
  const id = await letterFor(), e = envelope(id), run = () => assert.fail('must not run');
  const cases: Record<string, Request> = {
    unsigned: new Request('http://x', { method: 'POST', body: JSON.stringify(e) }),
    forged: hook(e, { secret: 'other' }), old: hook(e, { at: Date.now() - 3_600_000 }), altered: hook(e, { body: JSON.stringify({ ...e, id: 'x' }) }),
  };
  for (const [name, r] of Object.entries(cases)) assert.equal((await receive(r, run)).status, 401, name);
  delete process.env.AGENTBOXD_WEBHOOK_SECRET;
  assert.equal((await receive(hook(e, { secret: '' }), run)).status, 401, 'no secret set');
  process.env.AGENTBOXD_WEBHOOK_SECRET = SECRET;
  assert.deepEqual(await statusOf(id), []);
});

test('mail the provider is holding back is written down too, so that a person hears of it', async () => {
  const id = await letterFor(), work: (() => Promise<void>)[] = [];
  const e = { type: 'message.received', data: { inbox: { id: 'local:cuyahoga' }, message: { id, withheld: true } } };
  assert.equal((await receive(hook(e), (w) => work.push(w), (m, i) => ingest(m, i, deps))).status, 204);
  assert.deepEqual([work.length, (await statusOf(id)).length], [1, 1]);
});

test('events that are not for a river are acknowledged and dropped', async () => {
  const id = await letterFor(), run = () => assert.fail('must not run');
  for (const e of [envelope(id, 'message.sent'), envelope(id, 'message.received', 'local:nowhere'), { type: 'message.received', data: {} }, []]) {
    assert.equal((await receive(hook(e), run)).status, 204);
  }
  assert.equal((await receive(hook('{'), run)).status, 400);
  assert.deepEqual(await statusOf(id), []);
});
