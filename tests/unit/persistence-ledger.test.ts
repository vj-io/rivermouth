import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
const { closeDb, db } = await import('../../src/db/index.ts');
const { appendEvent, exportLedger } = await import('../../src/lib/ledger.ts');

let caseId = '';
before(async () => {
  const [c] = await db.query<{ id: string }>("insert into cases (public_id, water_body, title, trigger, status) values ('CUY-2026-0009','cuyahoga','t','citizen_report','sent') returning id");
  caseId = c.id;
});
after(closeDb);

const flag = () => appendEvent({ caseId, kind: 'flagged_stale', actor: 'system', summary: 's' }, async (t) => {
  const rows = await t.query('update cases set stale_flagged = true where id = $1 and not stale_flagged returning id', [caseId]);
  if (!rows.length) throw new Error('already flagged');
});

test('a change and its ledger entry are written together or not at all', async () => {
  await assert.rejects(appendEvent({ caseId, kind: 'flagged_stale', actor: 'system', summary: 's' }, async (t) => {
    await t.query('update cases set stale_flagged = true where id = $1', [caseId]);
    throw new Error('crash');
  }), /crash/);
  assert.equal((await db.query<{ stale_flagged: boolean }>('select stale_flagged from cases'))[0].stale_flagged, false);
  assert.equal((await exportLedger('CUY-2026-0009')).length, 0);

  const all = await Promise.allSettled([flag(), flag(), flag()]);
  assert.equal(all.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await exportLedger('CUY-2026-0009')).length, 1);
});
