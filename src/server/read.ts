/**
 * What the pages show, read from our own database and registry only.
 *
 * Everything above the "guardian" line is public. Those queries name their columns, and never name
 * from_address, headers, a private ledger entry or a letter that has not been sent.
 */
import { createHash } from 'node:crypto';
import { reporterLetterFor } from '../agent/cases.ts';
import { db } from '../db/index.ts';
import { now } from '../lib/clock.ts';
import { redactPublic } from '../lib/mail-safety.ts';
import { getBodies, type WaterBody } from '../lib/registry.ts';
import type { A2aPayload, Findings } from '../lib/schemas.ts';
import type { AnomalyRow, CaseStatus, Engine, InboundStatus, LetterView, OutboundIntent, OutboundStatus, ProgressStep } from '../lib/types.ts';

const DAY = 86_400_000;

/* ---- water bodies ---------------------------------------------------------------------------- */

export interface PublicBody extends Pick<WaterBody, 'slug' | 'name' | 'kind' | 'blurb' | 'site' | 'sentinels' | 'darkSensors' | 'downstream' | 'watchUntil'> {
  /** null until the river has a real inbox: a placeholder must never be shown as somewhere to write */
  address: string | null;
}
const toPublic = (b: WaterBody): PublicBody => ({
  slug: b.slug, name: b.name, kind: b.kind, blurb: b.blurb, site: b.site, sentinels: b.sentinels,
  darkSensors: b.darkSensors, downstream: b.downstream, watchUntil: b.watchUntil,
  address: b.inboxAddress && !b.inboxAddress.endsWith('.invalid') ? b.inboxAddress : null,
});
export const readBodies = async (): Promise<PublicBody[]> => (await getBodies()).map(toPublic);

export type PublicAnomaly = Pick<AnomalyRow, 'id' | 'site' | 'param' | 'direction' | 'started_at' | 'ended_at' | 'peak_at' | 'peak_value' | 'baseline_median' | 'context_label' | 'sensor_suspect' | 'source'> & { rationale: string[]; healthy: boolean };
export async function readAnomalies(slug: string, limit = 8): Promise<PublicAnomaly[]> {
  return db.query<PublicAnomaly>(
    `select id, site, param, direction, started_at, ended_at, peak_at, peak_value, baseline_median, context_label, sensor_suspect, source,
            coalesce(context->'rationale', '[]'::jsonb) as rationale, coalesce(context->>'healthy' = 'true', false) as healthy
       from anomalies where water_body = $1 order by started_at desc limit $2`, [slug, limit]);
}

export interface Alert { id: string; from: string; to: string; type: string; received: boolean; verified: boolean; at: string; data: A2aPayload }
/** One line per alert: the receiver's record when it arrived, otherwise the sender's. */
export async function readAlerts(slug: string | null, limit = 20): Promise<Alert[]> {
  const rows = await db.query<Alert>(
    `select id, from_body as "from", to_body as "to", type, received, verified, at, data from (
       select distinct on (from_body, to_body, type, data->'parameter'->>'code', data->>'started_at')
              id, from_body, to_body, type, direction = 'received' as received, coalesce(verified, false) as verified, at, data
         from a2a_events where $1::text is null or from_body = $1 or to_body = $1
        order by from_body, to_body, type, data->'parameter'->>'code', data->>'started_at', direction = 'received' desc
     ) x order by at desc limit $2`, [slug, limit]);
  return rows;
}

/* ---- cases ----------------------------------------------------------------------------------- */

export interface CaseHead {
  publicId: string; slug: string; title: string; status: CaseStatus; trigger: 'citizen_report' | 'sensor_anomaly' | 'agent_alert';
  openedAt: string; sentAt: string | null; answered: boolean;
  /** whole days between sending the complaint and a real answer, or until now while there is none */
  days: number | null;
  nudges: number; escalation: number; stale: boolean; demo: boolean; engine: Engine | null;
}
interface HeadRow { public_id: string; water_body: string; title: string; status: CaseStatus; trigger: CaseHead['trigger']; opened_at: string; sent_at: string | null; last_inbound_at: string | null; last_inbound_kind: string | null; nudges_sent: number; escalation_level: number; stale_flagged: boolean; is_demo: boolean; engine: Engine | null }
const HEAD = 'public_id, water_body, title, status, trigger, opened_at, sent_at, last_inbound_at, last_inbound_kind, nudges_sent, escalation_level, stale_flagged, is_demo, engine';
function toHead(r: HeadRow, at: Date): CaseHead {
  const answered = r.last_inbound_kind === 'substantive' || r.last_inbound_kind === 'closure';
  const until = answered && r.last_inbound_at ? Date.parse(r.last_inbound_at) : at.getTime();
  return {
    publicId: r.public_id, slug: r.water_body, title: redactPublic(r.title), status: r.status, trigger: r.trigger, openedAt: r.opened_at, sentAt: r.sent_at,
    answered, days: r.sent_at ? Math.max(0, Math.floor((until - Date.parse(r.sent_at)) / DAY)) : null,
    nudges: r.nudges_sent, escalation: r.escalation_level, stale: r.stale_flagged, demo: r.is_demo, engine: r.engine,
  };
}
export async function readCases(slug: string | null, limit = 12): Promise<CaseHead[]> {
  const at = await now();
  const rows = await db.query<HeadRow>(`select ${HEAD} from cases where $1::text is null or water_body = $1 order by opened_at desc limit $2`, [slug, limit]);
  return rows.map((r) => toHead(r, at));
}

export interface LedgerLine {
  seq: number; at: string; kind: string; actor: string; hash: string;
  /** null for a private entry: only its place in the chain is public */
  entry: { summary: string; data: Record<string, unknown> } | null;
}
export interface CasePage extends CaseHead { summary: string | null; findings: Findings | null; place: string | null; ledger: LedgerLine[] }

/** Masks addresses and phone numbers in every string of a structure, leaving links whole. */
function redactDeep<T>(v: T): T {
  if (typeof v === 'string') return (/^https?:\/\//.test(v) ? v : redactPublic(v)) as T;
  if (Array.isArray(v)) return v.map(redactDeep) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x)])) as T;
  return v;
}
export async function readCase(publicId: string): Promise<CasePage | null> {
  const [r] = await db.query<HeadRow & { id: string; summary: string | null; findings: Findings | null; place: string | null }>(
    `select id, ${HEAD}, summary, findings, location->>'description' as place from cases where public_id = $1`, [publicId]);
  if (!r) return null;
  // The words of a private entry are blanked in SQL, so they never reach this process.
  const rows = await db.query<{ seq: number; at: string; kind: string; actor: string; public: boolean; summary: string | null; data: Record<string, unknown> | null; hash: string }>(
    `select seq, at, hash, public, case when public then kind end as kind, case when public then actor end as actor,
            case when public then summary end as summary, case when public then data end as data
       from case_events where case_id = $1 order by seq`, [r.id]);
  return {
    ...toHead(r, await now()), summary: redactDeep(r.summary), findings: redactDeep(r.findings), place: redactDeep(r.place),
    ledger: rows.map((e) => ({ seq: e.seq, at: e.at, hash: e.hash, kind: e.kind ?? 'private', actor: e.actor ?? 'private', entry: e.public ? { summary: e.summary ?? '', data: e.data ?? {} } : null })),
  };
}

export interface NewsLine { caseId: string; slug: string; at: string; kind: string; actor: string; summary: string; demoClock: boolean }
export async function readNews(limit = 6): Promise<NewsLine[]> {
  return db.query<NewsLine>(
    `select c.public_id as "caseId", c.water_body as slug, e.at, e.kind, e.actor, e.summary, coalesce(e.data ? 'demo_clock_offset_seconds', false) as "demoClock"
       from case_events e join cases c on c.id = e.case_id where e.public order by e.at desc, e.id desc limit $1`, [limit]);
}

/* ---- the private letter page ------------------------------------------------------------------ */

/** Same shape as GET /api/letters/[token]. The token is the writer's; only its hash is stored. */
export async function readLetter(token: string): Promise<LetterView | null> {
  const hash = createHash('sha256').update(token).digest('hex');
  const [r] = await db.query<{ slug: string; subject: string | null; body: string | null; received_at: string; status: InboundStatus; engine: Engine | null; progress: ProgressStep[]; case_id: string | null; r_subject: string | null; r_body: string; r_sent: string; r_engine: Engine | null }>(
    `select i.water_body as slug, i.subject, i.body_text as body, i.received_at, i.status, i.engine, i.progress, c.public_id as case_id,
            o.subject as r_subject, o.body_text as r_body, o.sent_at as r_sent, o.engine as r_engine
       from inbound_messages i left join cases c on c.id = i.case_id
       left join lateral (select subject, body_text, sent_at, engine from outbound_messages
                           where inbound_id = i.id and intent = 'reply_to_reporter' and status = 'sent' order by sent_at desc limit 1) o on true
      where i.letter_token_hash = $1`, [hash]);
  if (!r) return null;
  const body = (await getBodies()).find((b) => b.slug === r.slug)!;
  return {
    to: { slug: body.slug, name: body.name }, subject: r.subject ?? '', body: r.body ?? '', receivedAt: r.received_at, status: r.status, engine: r.engine,
    progress: r.progress, caseId: r.case_id,
    reply: r.r_subject === null ? null : { subject: r.r_subject, body: r.r_body, sentAt: r.r_sent, engine: r.r_engine },
  };
}

/* ==== guardian only: call these after isGuardian() ============================================ */

export interface DeskDraft {
  id: string; caseId: string | null; slug: string; intent: OutboundIntent; to: string[]; subject: string; body: string;
  status: OutboundStatus; contentHash: string; engine: Engine | null; approvedBy: string | null; error: string | null; createdAt: string;
  findings: Findings | null; nudgeNumber: number | null; escalationLevel: number | null;
  /** What the person wrote who started the case, to compare the draft with. Never leaves the desk. */
  letter: Awaited<ReturnType<typeof reporterLetterFor>>;
}
export interface DeskAlert { id: string; kind: string; slug: string | null; summary: string; at: string }
export interface DeskCase extends CaseHead { id: string; autoNudge: boolean }
export async function readDesk(): Promise<{ drafts: DeskDraft[]; alerts: DeskAlert[]; cases: DeskCase[] }> {
  const at = await now();
  const [drafts, alerts, cases] = [
    await db.query<Omit<DeskDraft, 'letter'>>(
      `select o.id, c.public_id as "caseId", o.water_body as slug, o.intent, o.to_addresses as "to", o.subject, o.body_text as body, o.status,
              o.content_sha256 as "contentHash", o.engine, o.approved_by as "approvedBy", o.error, o.created_at as "createdAt", c.findings,
              o.nudge_number as "nudgeNumber", o.escalation_level as "escalationLevel"
         from outbound_messages o left join cases c on c.id = o.case_id
        where o.status in ('awaiting_approval', 'approved', 'sending', 'failed') and o.requires_approval
        order by o.status = 'awaiting_approval' desc, o.created_at`),
    await db.query<DeskAlert>(
      `select id, kind, water_body as slug, summary, created_at as at from desk_alerts where cleared_at is null
        order by kind = 'emergency' desc, created_at desc limit 40`),
    await db.query<HeadRow & { id: string; auto_nudge: boolean }>(
      `select id, auto_nudge, ${HEAD} from cases order by status in ('resolved', 'closed'), opened_at desc limit 40`),
  ];
  const letters = await Promise.all(drafts.map((d) => (d.caseId ? reporterLetterFor(d.caseId) : null)));
  return { drafts: drafts.map((d, i) => ({ ...d, letter: letters[i] })), alerts, cases: cases.map((r) => ({ ...toHead(r, at), id: r.id, autoNudge: r.auto_nudge })) };
}
