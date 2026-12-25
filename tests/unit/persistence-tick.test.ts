import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { MailAdapter } from '../../src/adapters/mail.ts';
import type { Detected } from '../../src/sensing/detect.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
process.env.SANDBOX_REGULATOR_AUTOREPLY = 'true';
const { closeDb, db, usingEmbeddedDb } = await import('../../src/db/index.ts');
const { getSettings, setSetting } = await import('../../src/lib/settings.ts');
const { setSandboxInbox } = await import('../../src/lib/registry.ts');
const { holdLease, makeTicker: newTicker } = await import('../../src/scheduler/tick.ts');

const freeLease = () => db.query("delete from settings where key = 'scheduler_lease'");
/** On real Postgres each ticker is a process of its own and waits for the lease of the one before. Here that one has gone. */
const makeTicker: typeof newTicker = (d) => {
  const tick = newTicker(d);
  let started = false;
  return async () => { if (!started) { started = true; await freeLease(); } return tick(); };
};

let calls: string[] = [];
let errors: string[] = [];
const say = <T>(name: string, value: T) => async () => { calls.push(name); return value; };
const mail = { kind: 'local', listRecent: async (inbox: string) => (inbox === 'maumee' ? ['m1', 'm2'] : []) } as unknown as MailAdapter;
type Deps = Parameters<typeof makeTicker>[0];
const deps = (o: Partial<Deps> = {}): Deps => ({
  provisionInboxes: say('provision', []), getMail: async () => mail,
  ingest: async (id) => { calls.push(`ingest ${id}`); await db.query("insert into inbound_messages (provider_message_id, water_body, channel, from_address, received_at) values ($1,'maumee','email','a@b.invalid',now()) on conflict do nothing", [id]); },
  sweep: say('sweep', 0),
  pollSensors: async () => { calls.push('poll'); await setSetting('last_sensor_poll_at', new Date().toISOString()); return { polled: [], errors: [] }; },
  detect: say('detect', []), stepReplay: say('replay', []),
  sendDownstreamAlert: async (id, type) => { calls.push(`${type} ${id.slice(0, 4)}`); }, recordSentAlerts: say('record', undefined),
  investigateAnomaly: async (id) => { calls.push(`investigate ${id.slice(0, 4)}`); return { caseId: null }; },
  runFollowups: say('followups', 0), runSandboxRegulator: say('sandbox', 0), dispatchNext: say('dispatch', { sent: null }), refreshNetwork: say('network', undefined), renewVitals: say('pages', undefined),
  log: (line) => { errors.push(line); }, patienceMs: 2000, ...o,
});
const found = (id: string, action: Detected['action'], change: Detected['change'] = 'opened', source = 'live') => ({ anomaly: { id, source } as Detected['anomaly'], action, change });
async function anomaly(id: string) {
  await db.query("insert into anomalies (id, water_body, site, param, direction, started_at, peak_at, peak_value, peak_z, baseline_median, baseline_scale, source) values ($1,'maumee','USGS-04193500','63680','high',$2,now(),1,1,1,1,'live')", [id, new Date(Date.now() - Math.random() * 1e7).toISOString()]);
  return id;
}

beforeEach(async () => {
  calls = []; errors = [];
  await db.query('truncate inbound_messages, event_tasks, anomalies, desk_alerts cascade');
  await db.query("update water_bodies set inbox_id = slug, inbox_address = slug || '@inbox.invalid'");
  await setSandboxInbox({ id: 'sbx', address: 'regulator-sandbox@inbox.invalid' });
  await setSetting('last_sensor_poll_at', null);
  await setSetting('replay', null);
});
after(closeDb);

test('one pass runs every part in order and notes when it ran', async () => {
  await db.query('update water_bodies set inbox_id = null');
  const before = Date.now();
  const r = await makeTicker(deps({ provisionInboxes: async () => { calls.push('provision'); await db.query('update water_bodies set inbox_id = slug'); return []; } }))();
  assert.equal(r.skipped, false);
  assert.deepEqual(r.steps.filter((s) => !s.ok), []);
  assert.deepEqual(calls, ['provision', 'ingest m1', 'ingest m2', 'sweep', 'poll', 'detect', 'pages', 'record', 'followups', 'sandbox', 'dispatch', 'network']);
  const at = Date.parse((await getSettings()).last_tick_at!);
  assert.ok(at >= before && at <= Date.now());
});

test('nothing is done twice: known mail, provisioned inboxes, sensors read a minute ago', async () => {
  const tick = makeTicker(deps());
  await tick();
  calls = [];
  await tick();
  assert.deepEqual(calls.filter((c) => /^(provision|ingest|poll|detect)/.test(c)), []);
  await makeTicker(deps())();
  assert.ok(!calls.includes('poll'), 'nor after a restart, when only the database remembers');
  await setSetting('last_sensor_poll_at', new Date(Date.now() - 16 * 60_000).toISOString());
  await makeTicker(deps())();
  assert.ok(calls.includes('poll'));
});

test('what pages show is worked out when readings arrive or a replay ends, and at no other time', async () => {
  const tick = makeTicker(deps()), pages = () => calls.filter((c) => c === 'pages').length;
  await tick(); await tick();
  assert.equal(pages(), 1);
  await setSetting('last_sensor_poll_at', new Date(Date.now() - 60_000).toISOString());
  await tick(); await tick();
  assert.equal(pages(), 2);
  await setSetting('replay', { slug: 'maumee', done: true } as never);
  await tick();
  await setSetting('replay', null);
  await tick(); await tick();
  assert.equal(pages(), 4);
  let down = true;
  const again = makeTicker(deps({ renewVitals: async () => { calls.push('pages'); if (down) throw new Error('database away'); } }));
  await again(); down = false; await again(); await again();
  assert.equal(pages(), 6, 'a failure is tried again, a success is not');
});

test('mail is left to the webhook when a real provider is set to use it', async () => {
  const provider = { ...mail, kind: 'agentboxd' } as MailAdapter;
  process.env.MAIL_INGEST = 'webhook';
  await makeTicker(deps({ getMail: async () => provider }))();
  assert.ok(!calls.some((c) => c.startsWith('ingest')));
  process.env.MAIL_INGEST = 'wait';
  await makeTicker(deps({ getMail: async () => provider }))();
  assert.ok(calls.includes('ingest m1'));
  delete process.env.MAIL_INGEST;
});

test('the replay moves only while one is running', async () => {
  const state = { id: 'r', slug: 'maumee', site: 's', from: '', to: '', cursor: '', startedAt: '', done: false };
  await setSetting('replay', state);
  await makeTicker(deps())();
  assert.ok(calls.includes('replay'));
  calls = [];
  await setSetting('replay', { ...state, done: true });
  await makeTicker(deps())();
  assert.ok(!calls.includes('replay'));
});

test('two passes at once: the second is skipped and does nothing', async () => {
  let open!: () => void;
  const gate = new Promise<void>((r) => { open = r; });
  const tick = makeTicker(deps({ sweep: async () => { calls.push('sweep'); await gate; return 0; } }));
  const first = tick();
  while (!calls.includes('sweep')) await new Promise((r) => setTimeout(r, 5));
  const second = await tick();
  assert.deepEqual([second.skipped, second.steps], [true, []]);
  open();
  assert.equal((await first).skipped, false);
  assert.equal(calls.filter((c) => c === 'sweep').length, 1);
  assert.equal((await tick()).skipped, false, 'and the next one runs');
});

test('a part that fails is reported in one line without addresses, and the rest still run', async () => {
  const tick = makeTicker(deps({ sweep: async () => { throw new Error('could not reach jane.doe@example.com'); }, runFollowups: async () => { throw new Error('x'); } }));
  const r = await tick();
  assert.deepEqual(r.steps.filter((s) => !s.ok).map((s) => s.step), ['sweep', 'followups']);
  assert.ok(calls.includes('dispatch') && calls.includes('network'));
  assert.equal(errors.length, 2);
  assert.equal(JSON.parse(errors[0]).step, 'sweep');
  assert.ok(!JSON.stringify(r).includes('jane.doe') && !errors.join().includes('jane.doe'));
});

test('a part that hangs is left behind, is not started again, and does not hold up the mail', async () => {
  let open!: () => void;
  const gate = new Promise<void>((r) => { open = r; });
  const tick = makeTicker(deps({ patienceMs: 30, sweep: async () => { calls.push('sweep'); await gate; return 0; } }));
  const r = await tick();
  assert.equal(r.steps.find((s) => s.step === 'sweep')!.detail, 'still running');
  await tick();
  assert.equal(calls.filter((c) => c === 'sweep').length, 1);
  assert.equal(calls.filter((c) => c === 'dispatch').length, 2);
  open();
  await new Promise((done) => setTimeout(done, 10));
  await tick();
  assert.equal(calls.filter((c) => c === 'sweep').length, 2);
});

test('events: log does nothing, review warns, investigate warns then looks into it, a close clears', async () => {
  const [log, review, look, closed] = [await anomaly(randomUUID()), await anomaly(randomUUID()), await anomaly(randomUUID()), await anomaly(randomUUID())];
  let given = [found(log, 'log'), found(review, 'review'), found(look, 'investigate'), found(closed, 'investigate', 'closed')];
  const tick = makeTicker(deps({ detect: async () => { const g = given; given = []; return g; } }));
  await tick();
  const did = calls.filter((c) => /^(upstream|all_clear|investigate)/.test(c)).sort();
  assert.deepEqual(did, [`upstream_anomaly ${review.slice(0, 4)}`, `upstream_anomaly ${look.slice(0, 4)}`, `investigate ${look.slice(0, 4)}`, `all_clear ${closed.slice(0, 4)}`].sort());
  assert.ok(calls.indexOf(`upstream_anomaly ${look.slice(0, 4)}`) < calls.indexOf(`investigate ${look.slice(0, 4)}`));
  calls = [];
  await tick();
  assert.ok(!calls.some((c) => /^(upstream|all_clear|investigate)/.test(c)), 'once');
});

test('an investigation that fails is tried three times, a minute apart, then handed to the guardian', async () => {
  const id = await anomaly(randomUUID());
  let given = [found(id, 'investigate')];
  let tries = 0;
  const d = deps({ detect: async () => { const g = given; given = []; return g; }, investigateAnomaly: async () => { tries++; throw new Error('model is down'); } });
  const tick = makeTicker(d);
  await tick(); await tick();
  assert.equal(tries, 1, 'not again within the minute');
  assert.equal(calls.filter((c) => c.startsWith('upstream')).length, 1, 'the warning is not repeated');
  for (let i = 0; i < 4; i++) { await db.query("update event_tasks set tried_at = tried_at - interval '2 minutes'"); await makeTicker(d)(); }
  assert.equal(tries, 3);
  assert.equal((await db.query("select 1 from desk_alerts where kind = 'failed'")).length, 1);
});

test('an all-clear never overtakes a warning that is still to be sent', async () => {
  const id = await anomaly(randomUUID());
  let given = [found(id, 'review'), found(id, 'review', 'closed')];
  let down = true;
  const tick = makeTicker(deps({
    detect: async () => { const g = given; given = []; return g; },
    sendDownstreamAlert: async (_id, type) => { calls.push(`try ${type}`); if (down) throw new Error('down'); },
  }));
  await tick(); await tick();
  assert.deepEqual(calls.filter((c) => c.startsWith('try')), ['try upstream_anomaly']);
  down = false;
  await db.query("update event_tasks set tried_at = tried_at - interval '2 minutes'");
  await tick();
  assert.deepEqual(calls.filter((c) => c.startsWith('try')), ['try upstream_anomaly', 'try upstream_anomaly', 'try all_clear']);
});

test('an event found just before a crash is still acted on after the restart', async () => {
  const id = await anomaly(randomUUID());
  let given = [found(id, 'review')];
  const detect = async () => { const g = given; given = []; return g; };
  await makeTicker(deps({ detect, sendDownstreamAlert: async () => { throw new Error('crash'); } }))();
  await db.query("update event_tasks set tried_at = tried_at - interval '2 minutes'");
  await makeTicker(deps({ detect }))();
  assert.ok(calls.includes(`upstream_anomaly ${id.slice(0, 4)}`));
});

test('an event that already has a case is not investigated again', async () => {
  const id = await anomaly(randomUUID());
  await db.query('update anomalies set case_id = gen_random_uuid() where id = $1', [id]);
  await makeTicker(deps({ detect: async () => [found(id, 'investigate')] }))();
  assert.ok(!calls.some((c) => c.startsWith('investigate')));
});

test('on Postgres a second process is kept out while the first one runs; the embedded database has only one', async () => {
  await freeLease();
  const [a, b] = [newTicker(deps()), newTicker(deps())];
  assert.deepEqual([(await a()).skipped, (await b()).skipped, (await a()).skipped], [false, !usingEmbeddedDb(), false]);
});

test('a newer process takes the scheduler over at once, and an older one cannot take it back', async () => {
  await freeLease();
  assert.equal(await holdLease('old', 30, 1000), true);
  assert.equal(await holdLease('new', 30, 2000), true, 'a deploy does not wait for the container before it');
  assert.equal(await holdLease('old', 30, 1000), false);
  assert.equal(await holdLease('new', 30, 2000), true);
  await db.query(`update settings set value = value - 'started' where key = 'scheduler_lease'`);
  assert.equal(await holdLease('newest', 30, 3000), true, 'a lease from before starts were written down');
  await freeLease();
});

test('only one process holds the scheduler, until its lease runs out', async () => {
  await freeLease();
  assert.equal(await holdLease('a', 30), true);
  assert.equal(await holdLease('b', 30), false);
  assert.equal(await holdLease('a', 30), true, 'the holder renews');
  assert.equal(await holdLease('a', 0), true);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(await holdLease('b', 30), true, 'an expired lease can be taken');
  assert.equal(await holdLease('a', 30), false);
  const both = await Promise.all([holdLease('c', 30), holdLease('b', 0)]);
  assert.equal(both[0], false);
});
