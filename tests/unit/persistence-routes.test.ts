import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
delete process.env.CRON_SECRET;
const g = globalThis as { __rivermouthTick?: unknown };
let ticks = 0;
g.__rivermouthTick = async () => { ticks++; return { ranAt: 'now', skipped: false, steps: [] }; };

const { closeDb, db } = await import('../../src/db/index.ts');
const { appendEvent } = await import('../../src/lib/ledger.ts');
const { verifyLedger } = await import('../../src/lib/ledger-hash.ts');
const { setSetting } = await import('../../src/lib/settings.ts');
const health = await import('../../src/app/api/health/route.ts');
const cron = await import('../../src/app/api/cron/tick/route.ts');
const ledger = await import('../../src/app/api/cases/[publicId]/ledger/route.ts');
after(closeDb);

test('the cron route does not exist without a secret, and needs exactly the right one', async () => {
  const call = async (authorization?: string) => (await cron.POST(new Request('http://x/', { method: 'POST', headers: authorization ? { authorization } : {} }))).status;
  assert.equal(await call('Bearer anything'), 404);
  process.env.CRON_SECRET = 'a-long-cron-secret';
  for (const bad of [undefined, 'a-long-cron-secret', 'Bearer ', 'Bearer a-long-cron-secre', 'Bearer a-long-cron-secret2', 'Basic a-long-cron-secret']) assert.equal(await call(bad), 401, String(bad));
  assert.equal(ticks, 0);
  assert.equal(await call('Bearer a-long-cron-secret'), 200);
  assert.equal(ticks, 1);
});

test('a case ledger is published in a form that verifies, and private entries stay sealed', async () => {
  const [c] = await db.query<{ id: string }>("insert into cases (public_id, water_body, title, trigger) values ('MAU-2026-0001','maumee','t','citizen_report') returning id");
  await appendEvent({ caseId: c.id, kind: 'opened', actor: 'agent', summary: 'Opened.' });
  await appendEvent({ caseId: c.id, kind: 'note', actor: 'guardian', summary: 'a private thought', public: false });
  const get = (publicId: string) => ledger.GET(new Request('http://x/'), { params: Promise.resolve({ publicId }) });
  const r = await get('MAU-2026-0001');
  const text = await r.text();
  assert.ok(!text.includes('private thought'));
  const body = JSON.parse(text);
  assert.equal(body.caseId, 'MAU-2026-0001');
  assert.equal(body.entries.length, 2);
  assert.equal((await verifyLedger(body.entries, body.caseId)).ok, true);
  assert.equal((await get('MAU-2026-0002')).status, 404);
  assert.equal((await get('\0')).status, 404);
});

test('health says what is running and holds no secrets, and turns 503 when the database is gone', async () => {
  await setSetting('last_tick_at', '2026-12-25T05:00:00.000Z');
  const r = await health.GET();
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.deepEqual(Object.keys(body), ['ok', 'db', 'lastTickAt', 'lastSensorPollAt', 'outboundEnabled', 'mail', 'model']);
  assert.deepEqual([body.ok, body.db, body.lastTickAt, body.lastSensorPollAt, body.outboundEnabled], [true, true, '2026-12-25T05:00:00.000Z', null, true]);

  await closeDb();
  process.env.DATABASE_URL = 'postgres://someone:hunter2@127.0.0.1:1/none';
  const down = await health.GET();
  const text = await down.text();
  assert.equal(down.status, 503);
  assert.deepEqual([JSON.parse(text).ok, JSON.parse(text).db], [false, false]);
  assert.ok(!text.includes('hunter2'));
  delete process.env.DATABASE_URL;
});
