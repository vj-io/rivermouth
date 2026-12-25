import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { closeDb, db, json, tx } from '../../src/db/index.ts';
import { appendEvent, exportLedger } from '../../src/lib/ledger.ts';
import { verifyLedger, type LedgerEntry } from '../../src/lib/ledger-hash.ts';
import { getMailRegistry } from '../../src/lib/registry.ts';
import { resolveRecipients } from '../../src/lib/mail-safety.ts';
import { getSettings, setSetting } from '../../src/lib/settings.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
let caseId = '';
before(async () => {
  const [c] = await db.query<{ id: string }>("insert into cases (public_id, water_body, title, trigger) values ('CUY-2026-0001','cuyahoga','t','citizen_report') returning id");
  caseId = c.id;
});
after(closeDb);

test('drivers return ISO timestamps, numbers and parsed jsonb', async () => {
  const [r] = await db.query("select '2026-12-25 05:00:00+00'::timestamptz as t, 12345678901::bigint as b, 1.5::numeric as n, $1::jsonb as j, $2::text[] as a", [json({ x: [1, 'two'] }), ['p', 'q']]);
  assert.deepEqual(r, { t: '2026-12-25T05:00:00.000Z', b: 12345678901, n: 1.5, j: { x: [1, 'two'] }, a: ['p', 'q'] });
});
test('a failed transaction leaves nothing behind', async () => {
  await assert.rejects(tx(async (t) => { await t.query("insert into rate_limits (key, window_start) values ('k', now())"); throw new Error('stop'); }));
  assert.equal((await db.query('select 1 from rate_limits')).length, 0);
});
test('settings round-trip', async () => {
  await setSetting('demo_clock_offset_seconds', 3 * 86400);
  assert.equal((await getSettings()).demo_clock_offset_seconds, 259200);
  await setSetting('demo_clock_offset_seconds', 0);
});

test('concurrent appends form one valid chain, redacted, with private entries sealed', async () => {
  await Promise.all([
    appendEvent({ caseId, kind: 'opened', actor: 'agent', summary: 'Written by jane.doe@gmail.com', data: { b: 1, a: { z: 1.5, y: null } } }),
    appendEvent({ caseId, kind: 'note', actor: 'guardian', summary: 'private thought', public: false }),
    appendEvent({ caseId, kind: 'evidence_added', actor: 'agent', summary: 'Turbidity 143 FNU — été' }),
  ]);
  const l = await exportLedger('CUY-2026-0001');
  assert.equal(l.length, 3);
  assert.ok(!JSON.stringify(l).includes('jane.doe'));
  assert.ok(!JSON.stringify(l).includes('private thought'));
  const ok = await verifyLedger(l, 'CUY-2026-0001');
  assert.deepEqual({ ...ok, head: '' }, { ok: true, checked: 3, opened: 2, sealed: 1, head: '' });
});
test('any edit, removal or reordering breaks the chain', async () => {
  const good = await exportLedger('CUY-2026-0001');
  const tamper: Record<string, (l: LedgerEntry[]) => LedgerEntry[]> = {
    text: (l) => { const e = l.find((x) => x.payload)!; e.payload!.summary += '.'; return l; },
    time: (l) => { const e = l.find((x) => x.payload)!; e.payload!.at = '2020-01-01T00:00:00.000Z'; return l; },
    remove: (l) => l.filter((x) => x.seq !== 2),
    swap: (l) => [l[1], l[0], l[2]],
    hash: (l) => { l[2].hash = l[0].hash; return l; },
  };
  for (const [name, fn] of Object.entries(tamper)) {
    assert.equal((await verifyLedger(fn(structuredClone(good)), 'CUY-2026-0001')).ok, false, name);
  }
  assert.equal((await verifyLedger(good, 'CUY-2026-0002')).ok, false, 'another case');
});

test('every regulator-bound intent resolves to the sandbox, and rivers reach only the lake', async () => {
  const reg = await getMailRegistry();
  for (const river of ['cuyahoga', 'maumee']) {
    assert.deepEqual(resolveRecipients({ kind: 'complaint', river }, reg), [reg.sandboxRegulator!.email]);
    assert.deepEqual(resolveRecipients({ kind: 'escalation', river, level: 1 }, reg), [reg.sandboxRegulator!.email]);
    assert.deepEqual(resolveRecipients({ kind: 'a2a_downstream', river }, reg), ['lake-erie@inbox.invalid']);
  }
});
