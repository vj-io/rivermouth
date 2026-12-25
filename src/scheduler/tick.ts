/** One pass of everything the project does on its own. Owner: persistence. */
import { randomUUID } from 'node:crypto';
import { getMail, provisionInboxes } from '../adapters/mail.ts';
import { recordSentAlerts, sendDownstreamAlert } from '../agent/a2a.ts';
import { ingest, investigateAnomaly, sweep } from '../agent/pipeline.ts';
import { db, json, usingEmbeddedDb } from '../db/index.ts';
import { realNow } from '../lib/clock.ts';
import { redactPublic } from '../lib/mail-safety.ts';
import { getBodies, getSandboxInbox } from '../lib/registry.ts';
import { getSettings, setSetting } from '../lib/settings.ts';
import { dispatchNext } from '../outbound/dispatch.ts';
import { detect, type Detected } from '../sensing/detect.ts';
import { refreshNetwork } from '../sensing/network.ts';
import { pollSensors } from '../sensing/poll.ts';
import { stepReplay } from '../sensing/replay.ts';
import { renewVitals } from '../sensing/vitals.ts';
import { runFollowups } from './followups.ts';
import { runSandboxRegulator } from './sandbox.ts';

export interface TickReport { ranAt: string; skipped: boolean; steps: { step: string; ms: number; ok: boolean; detail?: string }[] }

const MINUTE = 60_000;
const EVERY_MS = 5_000;
const LEASE_SECONDS = 45;
const real = {
  provisionInboxes, getMail, ingest, sweep, pollSensors, detect, stepReplay, sendDownstreamAlert, recordSentAlerts, investigateAnomaly,
  runFollowups, runSandboxRegulator, dispatchNext, refreshNetwork, renewVitals,
  log: (line: string): void => console.error(line),
  /** How long a pass waits for one part before it goes on. The part itself keeps running. */
  patienceMs: 8_000,
};
type Deps = typeof real;

/**
 * Says whether this process may run the scheduler. During a deploy two containers overlap for a
 * while, and only one should poll and send: the one that started last, because it has the newest code.
 * The embedded database has a single process anyway.
 */
export async function holdLease(owner: string, seconds: number, startedAt = 0): Promise<boolean> {
  const rows = await db.query(
    `insert into settings (key, value) values ('scheduler_lease', jsonb_build_object('owner', $1::text, 'started', $3::float8, 'until', extract(epoch from clock_timestamp()) + $2::float8))
     on conflict (key) do update set value = excluded.value
       where settings.value->>'owner' = $1 or (settings.value->>'until')::float8 < extract(epoch from clock_timestamp())
         or coalesce((settings.value->>'started')::float8, 0) < $3::float8 returning key`, [owner, seconds, startedAt]);
  return rows.length > 0;
}

export function makeTicker(deps: Deps): () => Promise<TickReport> {
  const owner = randomUUID(), startedAt = Date.now();
  /** parts still running, some perhaps from an earlier pass */
  const running = new Set<string>();
  const lastRun = new Map<string, number>();
  let shown = '';
  let busy = false;

  /** For parts that call outside services: at most once a minute, so an outage is not hammered. */
  const sparingly = (name: string, run: () => Promise<unknown>) => async () => {
    if (Date.now() - (lastRun.get(name) ?? 0) < MINUTE) return;
    lastRun.set(name, Date.now());
    await run();
  };

  const parts: [string, () => Promise<unknown>][] = [
    ['provision', sparingly('provision', async () => {
      if ((await getBodies()).some((b) => !b.inboxId) || !(await getSandboxInbox())) await deps.provisionInboxes();
    })],
    ['mail', () => collectMail(deps)],
    ['sweep', deps.sweep],
    ['sensors', sparingly('sensors', async () => {
      const last = (await getSettings()).last_sensor_poll_at;
      if (last && realNow().getTime() - Date.parse(last) < 15 * MINUTE) return;
      await deps.pollSensors();
      await remember(await deps.detect('live'));
    })],
    // What pages show of the gauges is worked out when readings arrive, or a replay ends, and not when somebody visits.
    ['pages', async () => {
      const { last_sensor_poll_at, replay } = await getSettings(), now = `${last_sensor_poll_at} ${replay?.slug}`;
      if (now === shown) return;
      await deps.renewVitals();
      shown = now;
    }],
    ['replay', async () => {
      const { replay } = await getSettings();
      if (replay && !replay.done) await remember(await deps.stepReplay());
    }],
    ['events', () => actOnEvents(deps)],
    ['followups', () => deps.runFollowups()],
    ['sandbox', () => deps.runSandboxRegulator()],
    ['dispatch', deps.dispatchNext],
    ['network', sparingly('network', deps.refreshNetwork)],
  ];

  async function runPart(step: string, run: () => Promise<unknown>): Promise<TickReport['steps'][number]> {
    if (running.has(step)) return { step, ms: 0, ok: true, detail: 'still running' };
    const start = performance.now();
    const ms = () => Math.round(performance.now() - start);
    running.add(step);
    const work = run().then(
      () => ({ step, ms: ms(), ok: true }),
      (e) => {
        const detail = redactPublic(e instanceof Error ? e.message : String(e)).slice(0, 300);
        deps.log(JSON.stringify({ step, ms: ms(), error: detail }));
        return { step, ms: ms(), ok: false, detail };
      }).finally(() => running.delete(step));
    let timer: NodeJS.Timeout | undefined;
    const patience = new Promise<TickReport['steps'][number]>((r) => { timer = setTimeout(() => r({ step, ms: ms(), ok: true, detail: 'still running' }), deps.patienceMs); });
    return Promise.race([work, patience]).finally(() => clearTimeout(timer));
  }

  return async () => {
    const report: TickReport = { ranAt: realNow().toISOString(), skipped: true, steps: [] };
    if (busy) return report;
    busy = true;
    try {
      for (const [step, run] of parts) {
        if (!usingEmbeddedDb() && !(await holdLease(owner, LEASE_SECONDS, startedAt))) return report;
        report.skipped = false;
        report.steps.push(await runPart(step, run));
      }
      await setSetting('last_tick_at', realNow().toISOString());
      return report;
    } finally { busy = false; }
  };
}

async function collectMail(deps: Deps): Promise<void> {
  const mail = await deps.getMail();
  if (mail.kind !== 'local' && process.env.MAIL_INGEST !== 'wait') return;
  const since = new Date(realNow().getTime() - 24 * 60 * MINUTE);
  for (const body of await getBodies()) {
    if (!body.inboxId) continue;
    const ids = await mail.listRecent(body.inboxId, since);
    const known = await db.query<{ id: string }>('select provider_message_id as id from inbound_messages where provider_message_id = any($1::text[])', [ids]);
    for (const id of ids.filter((x) => !known.some((k) => k.id === x))) await deps.ingest(id, body.inboxId);
  }
}

/** detect() reports a change once, so what it calls for is written down before any of it is tried. */
async function remember(found: Detected[]): Promise<void> {
  const tasks = found.flatMap(({ anomaly, action, change }) =>
    // An event that stayed in the healthy range raised no warning, so it has nothing to clear.
    (change === 'closed' ? ((anomaly.context as { healthy?: boolean } | null)?.healthy ? [] : ['all_clear']) : action === 'investigate' ? ['alert', 'investigate'] : action === 'review' ? ['alert'] : [])
      .map((task) => ({ anomaly_id: anomaly.id, task })));
  if (!tasks.length) return;
  await db.query('insert into event_tasks (anomaly_id, task) select anomaly_id, task from jsonb_to_recordset($1::jsonb) as t(anomaly_id uuid, task text) on conflict do nothing', [json(tasks)]);
}

const TRIES = 3;
async function actOnEvents(deps: Deps): Promise<void> {
  const tasks = await db.query<{ anomaly_id: string; task: string; tries: number; tried_at: string | null; case_id: string | null; found: boolean; water_body: string }>(
    `select t.*, a.case_id, a.id is not null as found, a.water_body from event_tasks t left join anomalies a on a.id = t.anomaly_id
     where t.done_at is null and t.tries < ${TRIES} order by t.created_at, t.task`);
  const errors: string[] = [];
  const held = new Set<string>(); // events with an earlier task still to do: an all-clear must not overtake its warning
  for (const t of tasks) {
    if (held.has(t.anomaly_id)) continue;
    if (t.tried_at && realNow().getTime() - Date.parse(t.tried_at) < MINUTE) { held.add(t.anomaly_id); continue; }
    const mine = [t.anomaly_id, t.task];
    await db.query('update event_tasks set tries = tries + 1, tried_at = now() where anomaly_id = $1 and task = $2', mine);
    try {
      if (!t.found) { /* the replay it came from was cleared */ }
      else if (t.task === 'investigate') { if (!t.case_id) await deps.investigateAnomaly(t.anomaly_id); }
      else await deps.sendDownstreamAlert(t.anomaly_id, t.task === 'alert' ? 'upstream_anomaly' : 'all_clear');
      await db.query('update event_tasks set done_at = now() where anomaly_id = $1 and task = $2', mine);
    } catch (e) {
      held.add(t.anomaly_id);
      errors.push(`${t.task}: ${e instanceof Error ? e.message : e}`);
      if (t.tries + 1 === TRIES) {
        await db.query("insert into desk_alerts (kind, water_body, summary, ref_table, ref_id) values ('failed', $1, $2, 'anomalies', $3) on conflict do nothing",
          [t.water_body, t.task === 'investigate' ? 'A sensor event could not be looked into after three tries.' : 'A warning to a water body downstream could not be prepared after three tries.', `${t.anomaly_id}:${t.task}`]);
      }
    }
  }
  await deps.recordSentAlerts();
  if (errors.length) throw new Error(errors.join('; '));
}

// On globalThis because Next bundles instrumentation and routes separately, and dev reloads both:
// the cron route and the loop must share one ticker, and there must be one loop.
const g = globalThis as { __rivermouthTick?: () => Promise<TickReport>; __rivermouthLoop?: boolean };

/** Overlapping calls return skipped: true. One failing step never stops the others. */
export async function runTick(): Promise<TickReport> { return (g.__rivermouthTick ??= makeTicker(real))(); }

/** Starts the in-process loop once per process. */
export function startScheduler(): void {
  if (process.env.RUN_SCHEDULER === 'false' || process.env.NEXT_PHASE === 'phase-production-build' || g.__rivermouthLoop) return;
  g.__rivermouthLoop = true;
  const loop = async () => {
    await runTick().catch((e) => console.error(JSON.stringify({ step: 'tick', error: redactPublic(e instanceof Error ? e.message : String(e)).slice(0, 300) })));
    setTimeout(loop, EVERY_MS).unref();
  };
  void loop();
}
