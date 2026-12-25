import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
const { closeDb, db } = await import('../../src/db/index.ts');
const { setSetting } = await import('../../src/lib/settings.ts');
const { exportLedger } = await import('../../src/lib/ledger.ts');
const { runFollowups } = await import('../../src/scheduler/followups.ts');
const fake = await import('./persistence-fakes.ts');

const deps = { draftNudge: fake.draftNudge, draftEscalation: fake.draftEscalation };
const setDay = (d: number) => setSetting('demo_clock_offset_seconds', Math.round(d * 86400));
const approveAll = () => db.query("update outbound_messages set status = 'approved' where status = 'awaiting_approval'");
/** One pass of the scheduler's follow-up part, with a guardian who approves at once. */
async function pass(d = deps) { await runFollowups(d); await approveAll(); await fake.dispatchNext(); }
const story = async (publicId: string) => (await exportLedger(publicId)).map((e) => e.payload!.kind);
const letters = () => db.query<{ intent: string; nudge_number: number | null; escalation_level: number | null; status: string }>('select intent, nudge_number, escalation_level, status from outbound_messages order by created_at');

beforeEach(async () => { await db.query('truncate cases, outbound_messages, case_events cascade'); await setDay(0); });
after(closeDb);

/** Runs two passes a day and notes the day on which the ledger or the queue gained something. */
async function daily(publicId: string, days: number): Promise<string[]> {
  const seen: string[] = [];
  for (let d = 0; d <= days; d++) {
    await setDay(d);
    const before = await story(publicId);
    for (let i = 0; i < 2; i++) await pass();
    for (const k of (await story(publicId)).slice(before.length)) seen.push(`${k}@${d}`);
  }
  return seen;
}

test('day by day: two reminders, two escalations, the unanswered flag, each once', async () => {
  const c = await fake.sentCase('cuyahoga', { auto_nudge: true });
  assert.deepEqual(await daily(c.public_id, 32), ['nudge_sent@3', 'nudge_sent@7', 'escalated@14', 'escalated@28', 'flagged_stale@30']);
  assert.deepEqual((await letters()).map((l) => l.nudge_number ?? l.escalation_level), [1, 2, 1, 2]);
});

test('a river with one contact above the first gets one escalation, not an error', async () => {
  const c = await fake.sentCase('maumee', { auto_nudge: true });
  assert.deepEqual(await daily(c.public_id, 32), ['nudge_sent@3', 'nudge_sent@7', 'escalated@14', 'flagged_stale@30']);
});

test('one jump of thirty days walks the ladder a step at a time, never two letters in a day', async () => {
  const c = await fake.sentCase('cuyahoga', { auto_nudge: true });
  await setDay(30);
  await pass();
  assert.deepEqual(await story(c.public_id), ['flagged_stale']);
  await pass();
  assert.deepEqual(await story(c.public_id), ['flagged_stale', 'nudge_sent']);
  for (let i = 0; i < 6; i++) await pass();
  assert.deepEqual(await story(c.public_id), ['flagged_stale', 'nudge_sent'], 'the next letter waits a day');
  for (const [day, last] of [[31, 'nudge_sent'], [32, 'escalated'], [33, 'escalated']] as const) {
    await setDay(day + 0.01);
    for (let i = 0; i < 4; i++) await pass();
    assert.equal((await story(c.public_id)).at(-1), last);
  }
  await setDay(60);
  for (let i = 0; i < 4; i++) await pass();
  assert.deepEqual(await story(c.public_id), ['flagged_stale', 'nudge_sent', 'nudge_sent', 'escalated', 'escalated']);
});

test('a crash before or after any draft is written repeats nothing and loses nothing', async () => {
  const c = await fake.sentCase('cuyahoga', { auto_nudge: true });
  let crashes = 0;
  const flaky = (f: (...a: never[]) => Promise<{ outboundId: string }>) => {
    const met = new Map<string, number>();
    return (async (...a: never[]) => {
      const times = (met.get(String(a[1])) ?? 0) + 1;
      met.set(String(a[1]), times);
      if (times === 1) { crashes++; throw new Error('crash before the row'); }
      await f(...a);
      crashes++;
      throw new Error('crash after the row');
    }) as never;
  };
  const crashing = { ...deps, draftNudge: flaky(fake.draftNudge), draftEscalation: flaky(fake.draftEscalation) };
  for (let d = 0; d <= 32; d++) {
    await setDay(d);
    for (let i = 0; i < 4; i++) { await runFollowups(crashing).catch(() => {}); await approveAll(); await fake.dispatchNext(); }
  }
  assert.equal(crashes, 8, 'two crashes for each of four letters');
  assert.deepEqual(await story(c.public_id), ['nudge_sent', 'nudge_sent', 'escalated', 'escalated', 'flagged_stale']);
  assert.equal((await letters()).length, 4);
});

test('a reminder that needs approval is drafted once and waits; when it is discarded the ladder moves on', async () => {
  await fake.sentCase('cuyahoga');
  await setDay(3);
  for (let i = 0; i < 5; i++) await runFollowups(deps);
  assert.deepEqual((await letters()).map((l) => [l.nudge_number, l.status]), [[1, 'awaiting_approval']]);
  await setDay(20);
  await runFollowups(deps);
  assert.equal((await letters()).length, 1, 'nothing else while the first is undecided');
  await db.query("update outbound_messages set status = 'cancelled'");
  for (let i = 0; i < 3; i++) await runFollowups(deps);
  assert.deepEqual((await letters()).map((l) => [l.nudge_number, l.status]), [[1, 'cancelled'], [2, 'awaiting_approval']]);
});

test('an escalation always waits for approval, whatever was approved in advance', async () => {
  await fake.sentCase('cuyahoga', { auto_nudge: true, nudges_sent: 2 });
  await setDay(14);
  assert.equal(await runFollowups(deps), 1);
  assert.equal(await runFollowups(deps), 0, 'while it waits, the model is not asked to write it again');
  assert.deepEqual((await letters()).map((l) => [l.intent, l.status]), [['escalation', 'awaiting_approval']]);
});

test('a real answer goes to the guardian and withdraws a waiting reminder', async () => {
  const c = await fake.sentCase('cuyahoga');
  await setDay(3);
  await runFollowups(deps);
  await db.query("update cases set last_inbound_at = last_outbound_at + interval '1 day', last_inbound_kind = 'substantive' where id = $1", [c.id]);
  await runFollowups(deps);
  assert.equal((await db.query<{ status: string }>('select status from cases'))[0].status, 'responded');
  assert.deepEqual((await letters()).map((l) => l.status), ['cancelled']);
  // The guardian did not decide this, so the ledger must not say so.
  const l = await exportLedger(c.public_id);
  assert.deepEqual(l.map((e) => [e.payload!.kind, e.payload!.actor]), [['discarded', 'system']]);
  assert.match(l[0].payload!.summary, /an answer arrived/);
});

test('resolved and closed cases stay quiet, and letters waiting on them are withdrawn', async () => {
  for (const status of ['resolved', 'closed']) {
    await fake.draftNudge((await fake.sentCase('cuyahoga', { auto_nudge: true, status })).id, 1, 2, false);
  }
  await setDay(40);
  for (let i = 0; i < 3; i++) await pass();
  assert.deepEqual((await letters()).map((l) => l.status), ['cancelled', 'cancelled']);
  assert.deepEqual((await db.query<{ kind: string }>('select kind from case_events')).map((e) => e.kind), ['discarded', 'discarded']);
});

test('one broken case does not hold up the others, and the failure names the case', async () => {
  const bad = await fake.sentCase('cuyahoga', { auto_nudge: true });
  const good = await fake.sentCase('maumee', { auto_nudge: true });
  await setDay(3);
  const d = { ...deps, draftNudge: async (...a: Parameters<typeof fake.draftNudge>) => { if (a[0] === bad.id) throw new Error('not permitted: jane.doe@example.com'); return fake.draftNudge(...a); } };
  await assert.rejects(runFollowups(d), (e: Error) => e.message.includes(bad.public_id) && /not permitted/.test(e.message));
  await fake.dispatchNext();
  assert.deepEqual(await story(good.public_id), ['nudge_sent']);
});
