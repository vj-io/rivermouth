/** Every guardian route is found on disk, so a new one without the checks turns this file red. */
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { globSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
const SITE = 'https://rivermouth.test';
Object.assign(process.env, { SESSION_SECRET: 'a-secret-for-this-test-file-only-0', PUBLIC_BASE_URL: SITE, GUARDIAN_NAME: 'Test Guardian', DEMO_CONTROLS: 'true' });

const { closeDb, db } = await import('../../src/db/index.ts');
const { issueCookie, validSession } = await import('../../src/lib/session.ts');
const { getSettings } = await import('../../src/lib/settings.ts');
const { exportLedger } = await import('../../src/lib/ledger.ts');
const desk = await import('../../src/guardian/desk.ts');

type Handler = (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;
const root = new URL('../../src/app/api/guardian/', import.meta.url).pathname;
const routes: { name: string; method: string; handler: Handler }[] = [];
for (const file of globSync('**/route.ts', { cwd: root })) {
  const mod = await import(root + file) as Record<string, Handler>;
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) if (mod[method]) routes.push({ name: `${method} ${file.replace('/route.ts', '')}`, method, handler: mod[method] });
}
const route = (name: string) => { const r = routes.find((x) => x.name === name); assert.ok(r, `no route ${name}`); return r; };

// Slightly ahead, because the sign-out route is called here too and ends whatever was issued up to that millisecond.
const cookie = (at = Date.now() + 5) => issueCookie(at).split(';')[0];
interface Call { cookie?: string | null; origin?: string | null; type?: string | null; body?: string; id?: string; host?: string; ip?: string }
function call(r: { method: string; handler: Handler }, o: Call = {}): Promise<Response> {
  const headers = new Headers({ host: o.host ?? 'rivermouth.test', 'x-forwarded-for': o.ip ?? '203.0.113.1' });
  if (o.cookie !== null) headers.set('cookie', o.cookie ?? cookie());
  if (o.origin !== null) headers.set('origin', o.origin ?? SITE);
  if (o.type !== null) headers.set('content-type', o.type ?? 'application/json');
  const body = r.method === 'GET' ? undefined : new TextEncoder().encode(o.body ?? '{}');
  return r.handler(new Request('http://internal:3000/x', { method: r.method, headers, body }), { params: Promise.resolve({ id: o.id ?? randomUUID() }) });
}
const send = (name: string, body: unknown, o: Call = {}) => call(route(name), { ...o, body: JSON.stringify(body) });

let caseId = '';
let n = 0;
before(async () => { await db.query('select 1'); });
beforeEach(async () => {
  await db.query('delete from rate_limits');
  await db.query('delete from guardian_actions');
  const [c] = await db.query<{ id: string }>("insert into cases (public_id, water_body, title, trigger, status, sent_at) values ($1,'maumee','t','citizen_report','sent', now()) returning id", [`MAU-2026-${String(++n).padStart(4, '0')}`]);
  caseId = c.id;
});
after(closeDb);

const protectedRoutes = routes.filter((r) => !r.name.endsWith(' login'));

test('the desk has the routes the design names', () => {
  assert.deepEqual(routes.map((r) => r.name).sort(), [
    'PATCH cases/[id]', 'PATCH outbound/[id]', 'PATCH settings', 'POST alerts/[id]/clear', 'POST clock', 'POST login', 'POST logout',
    'POST outbound/[id]/approve', 'POST outbound/[id]/discard', 'POST replay',
  ]);
});

test('every route refuses a missing, expired or changed session, another site, and a form post', async () => {
  const good = cookie();
  const bad: [string, Call, number][] = [
    ['no session', { cookie: null }, 401],
    ['expired session', { cookie: cookie(Date.now() - 8 * 3600_000 - 1000) }, 401],
    ['changed session', { cookie: good.slice(0, -1) + (good.endsWith('0') ? '1' : '0') }, 401],
    ['another site', { origin: 'https://evil.example' }, 403],
    ['a lookalike site', { origin: 'https://rivermouth.test.evil.example' }, 403],
    ['no origin', { origin: null }, 403],
    ['an opaque origin', { origin: 'null' }, 403],
    ['a form post', { type: 'application/x-www-form-urlencoded' }, 415],
    ['plain text', { type: 'text/plain' }, 415],
    ['no content type', { type: null }, 415],
  ];
  for (const r of protectedRoutes) {
    for (const [what, o, want] of bad) assert.equal((await call(r, o)).status, want, `${r.name}: ${what}`);
    // the same call with nothing wrong gets past the checks, so the refusals above mean something
    assert.ok(![401, 403, 415].includes((await call(r)).status), `${r.name}: a good request`);
  }
  assert.equal(protectedRoutes.length * bad.length, 90);
});

test('bad JSON, unknown fields and very long bodies are refused before anything happens', async () => {
  const settings = route('PATCH settings');
  assert.equal((await call(settings, { body: '{' })).status, 400);
  assert.equal((await send('PATCH settings', { outboundEnabled: false, admin: true })).status, 400);
  assert.equal((await send('PATCH settings', { x: 'y'.repeat(70_000) })).status, 413);
  assert.equal((await getSettings()).outbound_enabled, true);
  assert.equal((await db.query('select 1 from guardian_actions')).length, 0);
});

test('the origin may match the address the browser used even when the configured one is wrong', async () => {
  const r = await send('PATCH settings', { dailyAutoReplyBudget: 59 }, { origin: 'http://localhost:3103', host: 'localhost:3103' });
  assert.equal(r.status, 200);
});

test('settings: mail can be paused, budgets have limits, and who did it is recorded', async () => {
  assert.equal((await send('PATCH settings', { outboundEnabled: false, dailyLlmBudgetUsd: 2.5, sandboxScript: 'full' })).status, 200);
  const s = await getSettings();
  assert.deepEqual([s.outbound_enabled, s.daily_llm_budget_usd, s.sandbox_script], [false, 2.5, 'full']);
  const [a] = await db.query('select who, action, detail, done from guardian_actions');
  assert.deepEqual(a, { who: 'Test Guardian', action: 'settings', detail: { path: '/x', outboundEnabled: false, dailyLlmBudgetUsd: 2.5, sandboxScript: 'full' }, done: true });
  for (const bad of [{ dailyLlmBudgetUsd: -1 }, { dailyLlmBudgetUsd: 1e9 }, { dailyAutoReplyBudget: 1.5 }, { sandboxScript: 'live' }, {}]) {
    assert.equal((await send('PATCH settings', bad)).status, 400, JSON.stringify(bad));
  }
  await send('PATCH settings', { outboundEnabled: true, dailyLlmBudgetUsd: 5, sandboxScript: 'short' });
});

test('the demo clock moves 0 to 60 days and only when demo controls are on', async () => {
  assert.equal((await send('POST clock', { days: 30 })).status, 200);
  assert.equal((await getSettings()).demo_clock_offset_seconds, 30 * 86400);
  for (const days of [-1, 61, '3', null]) assert.equal((await send('POST clock', { days })).status, 400, String(days));
  assert.equal((await send('POST clock', { days: 0 })).status, 200);
  assert.equal((await getSettings()).demo_clock_offset_seconds, 0);
  process.env.DEMO_CONTROLS = 'false';
  assert.equal((await send('POST clock', { days: 3 })).status, 404);
  assert.equal((await send('POST replay', { action: 'clear' })).status, 404);
  process.env.DEMO_CONTROLS = 'true';
  assert.equal((await getSettings()).demo_clock_offset_seconds, 0);
});

test('a case is resolved once, on the public ledger, with the guardian named', async () => {
  const both = await Promise.all([send('PATCH cases/[id]', { status: 'resolved', reason: 'The drain was fixed.' }, { id: caseId }), send('PATCH cases/[id]', { status: 'resolved' }, { id: caseId })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const [c] = await db.query<{ status: string; public_id: string }>('select status, public_id from cases where id = $1', [caseId]);
  assert.equal(c.status, 'resolved');
  const l = await exportLedger(c.public_id);
  assert.equal(l.length, 1);
  assert.equal(l[0].payload!.kind, 'resolved');
  assert.equal(l[0].payload!.actor, 'guardian');
  assert.match(l[0].payload!.summary, /Test Guardian/);
  assert.equal((await send('PATCH cases/[id]', { status: 'closed' }, { id: caseId })).status, 200);
  assert.equal((await send('PATCH cases/[id]', { status: 'resolved' }, { id: caseId })).status, 409, 'closed is final');
  assert.equal((await send('PATCH cases/[id]', { status: 'sent' }, { id: caseId })).status, 400);
});

test('a note stays private; a pre-approval is public and written once', async () => {
  assert.equal((await send('PATCH cases/[id]', { note: 'Called the \u0000district office.' }, { id: caseId })).status, 200);
  assert.equal((await send('PATCH cases/[id]', { autoNudge: true }, { id: caseId })).status, 200);
  assert.equal((await send('PATCH cases/[id]', { autoNudge: true }, { id: caseId })).status, 200);
  const [c] = await db.query<{ auto_nudge: boolean; public_id: string }>('select auto_nudge, public_id from cases where id = $1', [caseId]);
  assert.equal(c.auto_nudge, true);
  const l = await exportLedger(c.public_id);
  assert.equal(l.length, 2);
  assert.equal(l[0].payload, null);
  assert.match(l[1].payload!.summary, /Test Guardian/);
  assert.equal((await db.query<{ summary: string }>('select summary from case_events where case_id = $1 and seq = 1', [caseId]))[0].summary, 'Called the district office.');
});

test('unknown and malformed ids are not found', async () => {
  for (const id of [randomUUID(), "1' or 1=1", '..']) {
    assert.equal((await send('PATCH cases/[id]', { note: 'x' }, { id })).status, 404, id);
    assert.equal((await send('POST alerts/[id]/clear', {}, { id })).status, 404, id);
    assert.equal((await send('POST outbound/[id]/approve', { contentHash: 'a'.repeat(64) }, { id })).status, 404, id);
  }
});

test('an alert is cleared', async () => {
  const [a] = await db.query<{ id: string }>("insert into desk_alerts (kind, summary) values ('held', 'x') returning id");
  assert.equal((await send('POST alerts/[id]/clear', {}, { id: a.id })).status, 200);
  assert.ok((await db.query<{ cleared_at: string | null }>('select cleared_at from desk_alerts where id = $1', [a.id]))[0].cleared_at);
});

test('approval passes on the hash the guardian saw and their name, and says why when refused', async () => {
  const [o] = await db.query<{ id: string }>("insert into outbound_messages (case_id, water_body, intent, to_addresses, subject, body_text, content_sha256, idempotency_key, status) values ($1,'maumee','complaint','{a@inbox.invalid}','s','b',$2,$3,'awaiting_approval') returning id", [caseId, 'a'.repeat(64), `k${n}`]);
  const seen: unknown[][] = [];
  await desk.approve(o.id, 'a'.repeat(64), 'Test Guardian', async (...a) => { seen.push(a); });
  assert.deepEqual(seen, [[o.id, 'a'.repeat(64), 'Test Guardian']]);
  await assert.rejects(desk.approve(o.id, 'b'.repeat(64), 'Test Guardian', async () => { throw new Error('the text changed; was going to jane.doe@example.com'); }),
    (e: Error & { status?: number }) => e.status === 409 && /the text changed/.test(e.message) && !e.message.includes('jane.doe'));
  for (const contentHash of ['', 'xyz', 'a'.repeat(63)]) assert.equal((await send('POST outbound/[id]/approve', { contentHash }, { id: o.id })).status, 400);
  delete process.env.GUARDIAN_NAME;
  const unnamed = await send('POST outbound/[id]/approve', { contentHash: 'a'.repeat(64) }, { id: o.id });
  assert.deepEqual([unnamed.status, (await unnamed.json()).error], [409, 'guardian_unnamed'], 'approval needs a named guardian');
  process.env.GUARDIAN_NAME = 'Test Guardian';
});

test('an edited subject keeps the case number, because answers are matched to the case by it', async () => {
  const [o] = await db.query<{ id: string }>("insert into outbound_messages (case_id, water_body, intent, to_addresses, subject, body_text, content_sha256, idempotency_key) values ($1,'maumee','complaint','{a@inbox.invalid}','s','b','x',$2) returning id", [caseId, `edit${n}`]);
  const [{ public_id }] = await db.query<{ public_id: string }>('select public_id from cases where id = $1', [caseId]);
  const saved: unknown[] = [];
  const run = async (_id: string, c: { subject?: string; body?: string }) => { saved.push(c); return { contentHash: 'h' }; };
  await desk.edit(o.id, { subject: 'Foam at Side Cut' }, run);
  await desk.edit(o.id, { subject: `[Rivermouth ${public_id}] Foam` }, run);
  await desk.edit(o.id, { body: 'only the text' }, run);
  assert.deepEqual(saved, [{ subject: `[Rivermouth ${public_id}] Foam at Side Cut` }, { subject: `[Rivermouth ${public_id}] Foam` }, { body: 'only the text' }]);
  await db.query("update outbound_messages set intent = 'reply_to_reporter' where id = $1", [o.id]);
  await desk.edit(o.id, { subject: 'Your letter' }, run);
  assert.deepEqual(saved.at(-1), { subject: 'Your letter' }, 'a reply to a person needs no case number');
});

test('only a replay on the list can be loaded', async () => {
  const loaded: string[] = [];
  const deps = { listReplays: async () => [{ id: 'maumee-2026-04-01', slug: 'maumee', title: '', from: '', to: '', what: '' }], loadReplay: async (id: string) => { loaded.push(id); return {} as never; }, clearReplay: async () => {} };
  await assert.rejects(desk.replay({ action: 'load', id: '../../.env' }, deps), (e: Error & { status?: number }) => e.status === 404);
  await desk.replay({ action: 'load', id: 'maumee-2026-04-01' }, deps);
  assert.deepEqual(loaded, ['maumee-2026-04-01']);
});

const passcode = 'correct horse battery';
test('login: locked without a long passcode, refused when wrong, and a session when right', async () => {
  const login = (p: string, o: Call = {}) => send('POST login', { passcode: p }, { cookie: null, ...o });
  delete process.env.GUARDIAN_PASSCODE;
  assert.equal((await login('')).status, 503);
  process.env.GUARDIAN_PASSCODE = 'fifteen-letters';
  assert.equal((await login('fifteen-letters')).status, 503);
  process.env.GUARDIAN_PASSCODE = passcode;
  assert.equal((await login(passcode, { origin: 'https://evil.example' })).status, 403);
  const wrong = await login(passcode + 'x');
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get('set-cookie'), null);
  const right = await login(passcode);
  assert.equal(right.status, 200);
  assert.equal(await validSession(right.headers.get('set-cookie')!.split(';')[0]), true);
});

test('login: a session secret under 32 characters locks the desk like a short passcode', async () => {
  process.env.GUARDIAN_PASSCODE = passcode;
  const good = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = 'x'.repeat(31);
  const r = await send('POST login', { passcode }, { cookie: null });
  assert.deepEqual([r.status, (await r.json()).error, r.headers.get('set-cookie')], [503, 'locked', null]);
  process.env.SESSION_SECRET = good;
  assert.equal((await send('POST login', { passcode }, { cookie: null })).status, 200);
});

test('signing out ends every session, on every device, and a new sign-in works', async () => {
  process.env.GUARDIAN_PASSCODE = passcode;
  const signIn = async () => (await send('POST login', { passcode }, { cookie: null })).headers.get('set-cookie')!.split(';')[0];
  const try_ = async (c: string) => (await send('PATCH settings', { outboundEnabled: true }, { cookie: c })).status;
  const pause = () => new Promise((r) => setTimeout(r, 3)); // the cookie's time has whole milliseconds
  const [laptop, phone] = [await signIn(), await signIn()];
  await pause();
  assert.deepEqual([await try_(laptop), await try_(phone)], [200, 200]);
  assert.equal((await send('POST logout', {}, { cookie: 'rivermouth_guardian=1.x' })).status, 401);
  assert.equal(await try_(phone), 200, 'only a guardian can end sessions');
  const out = await send('POST logout', {}, { cookie: laptop });
  assert.match(out.headers.get('set-cookie')!, /Max-Age=0/);
  assert.deepEqual([await try_(laptop), await try_(phone)], [401, 401]);
  await pause();
  assert.equal(await try_(await signIn()), 200);
});

test('login: five tries per client, and a flood from many addresses never shuts the guardian out', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 900_000 }); // a window of its own that cannot end half-way
  process.env.GUARDIAN_PASSCODE = passcode;
  const tryFrom = async (ip: string, p = 'wrong passcode') => (await send('POST login', { passcode: p }, { cookie: null, ip })).status;
  for (let i = 0; i < 5; i++) assert.equal(await tryFrom('203.0.113.77'), 401);
  assert.equal(await tryFrom('203.0.113.77', passcode), 429);
  for (let i = 0; i < 150; i++) assert.equal(await tryFrom(`198.51.100.${i}`), 401);
  assert.equal(await tryFrom('198.51.100.200', passcode), 200);
});
