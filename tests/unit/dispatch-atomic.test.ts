/** An edit, an approval, a discard or a send lands together with its ledger entry, and two processes finishing one send record it once. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
const { closeDb, db, usingEmbeddedDb } = await import('../../src/db/index.ts');
const { provisionInboxes } = await import('../../src/adapters/mail.ts');
const { exportLedger } = await import('../../src/lib/ledger.ts');
const { approveOutbound, createOutbound, discardOutbound, dispatchNext, editOutbound } = await import('../../src/outbound/dispatch.ts');

before(provisionInboxes);
after(closeDb);
let n = 0;
async function complaint() {
  const publicId = `MAU-2026-${String(++n).padStart(4, '0')}`;
  const [c] = await db.query<{ id: string }>("insert into cases (public_id, water_body, title, trigger, status) values ($1,'maumee','t','citizen_report','awaiting_approval') returning id", [publicId]);
  const { id } = await createOutbound({ waterBody: 'maumee', intent: { kind: 'complaint', river: 'maumee' }, subject: 'Request', body: 'Foam. Drafted by an AI agent.', caseId: c.id, requiresApproval: true, idempotencyKey: `complaint:${c.id}` });
  return { id, publicId, caseId: c.id };
}
const status = async (id: string) => (await db.query<{ status: string }>('select status from outbound_messages where id = $1', [id]))[0].status;
const approve = async (id: string) => approveOutbound(id, (await db.query<{ h: string }>('select content_sha256 as h from outbound_messages where id = $1', [id]))[0].h, 'Ada Guardian');
const kinds = async (publicId: string) => (await exportLedger(publicId)).map((e) => e.payload!.kind);

test('when the ledger entry cannot be written, the edit, the approval, the discard and the send are not recorded either', async () => {
  const o = await complaint();
  await db.query("alter table case_events add constraint broken check (kind not in ('edited', 'approved', 'discarded', 'sent')) not valid");
  try {
    await assert.rejects(editOutbound(o.id, { body: 'Other words.' }));
    assert.match((await db.query<{ b: string }>('select body_text as b from outbound_messages where id = $1', [o.id]))[0].b, /^Foam\./);
    await assert.rejects(approve(o.id));
    assert.equal(await status(o.id), 'awaiting_approval');
    await assert.rejects(discardOutbound(o.id, 'Ada Guardian', 'no'));
    assert.equal(await status(o.id), 'awaiting_approval');
  } finally { await db.query('alter table case_events drop constraint broken'); }
  await approve(o.id);
  assert.deepEqual([await status(o.id), await kinds(o.publicId)], ['approved', ['approved']]);
  await dispatchNext();
  assert.deepEqual([await status(o.id), await kinds(o.publicId)], ['sent', ['approved', 'sent']]);
});

test('two processes that finish the same send record it once', { skip: usingEmbeddedDb() && 'the embedded database has one process' }, async () => {
  const child = `
    const { dispatchNext } = await import('./src/outbound/dispatch.ts'); const { closeDb } = await import('./src/db/index.ts');
    const until = Number(process.argv[1]);
    const send = async (_i, _m, key) => { await new Promise((r) => setTimeout(r, until - Date.now())); return { id: 'p-' + key }; };
    console.log(JSON.stringify(await dispatchNext({ mail: { kind: 'local', send, reply: send } }))); await closeDb();`;
  for (let i = 0; i < 8; i++) {
    const o = await complaint();
    await approve(o.id);
    await db.query("update outbound_messages set status = 'sending' where id = $1", [o.id]); // left so by a crash
    const at = String(Date.now() + 5000);
    const env = { ...process.env, NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: '' } as unknown as NodeJS.ProcessEnv;
    const both = await Promise.all([1, 2].map(() => promisify(execFile)(process.execPath, ['--input-type=module', '-e', child, at], { env })));
    const reached = both.filter((r) => r.stdout.includes(o.id)).length;
    assert.equal(reached, 2, `both processes sent it, or this shows nothing: ${both.map((r) => r.stdout + r.stderr)}`);
    assert.deepEqual(await kinds(o.publicId), ['approved', 'sent'], `round ${i}`);
  }
});
