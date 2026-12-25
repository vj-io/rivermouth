/** Opens cases and writes their first ledger entries. Every step can be repeated without doubling anything. */
import { createHash, randomBytes } from 'node:crypto';
import { db, json, tx } from '../db/index.ts';
import { now } from '../lib/clock.ts';
import { appendEvent, type AppendInput } from '../lib/ledger.ts';
import { redactPublic } from '../lib/mail-safety.ts';
import { bodyConfig } from '../lib/registry-file.ts';
import type { Findings } from '../lib/schemas.ts';
import type { Engine } from '../lib/types.ts';

const g = globalThis as { __rivermouthSalt?: string };
/** Tells two letters from one person apart from two people, without keeping who it was. */
function reporterHash(address: string): string {
  const salt = process.env.REPORTER_HASH_SALT || (g.__rivermouthSalt ??= randomBytes(32).toString('hex'));
  return createHash('sha256').update(address.toLowerCase() + salt).digest('hex');
}

/** Appends an entry unless this case already has exactly that one, so a retried step does not repeat itself. */
export async function appendOnce(e: AppendInput): Promise<void> {
  const [seen] = await db.query('select 1 from case_events where case_id = $1 and kind = $2 and summary = $3 and data @> $4::jsonb', [e.caseId, e.kind, redactPublic(e.summary), json(e.data ?? {})]);
  if (!seen) await appendEvent(e);
}

/** About a kilometre: enough to say which stretch of the river, not whose front door. */
const coarse = (v: number): number => Math.round(v * 100) / 100;

export interface NewCase {
  slug: string; engine: Engine;
  /** Public from the moment the case opens, so only ever what publicFindings() made. */
  findings: Findings;
  /** `point` is one the writer picked on the map. A place they typed stays in their letter. */
  from: { inboundId: string; address: string; point: { lat: number; lon: number } | null } | { anomalyId: string; replayed: boolean };
}
/** One case per letter or anomaly, whatever is retried. Numbers follow on without gaps or repeats. */
export async function openCase(c: NewCase): Promise<{ id: string; publicId: string }> {
  const at = await now();
  const citizen = 'inboundId' in c.from ? c.from : null;
  const [table, ref] = citizen ? ['inbound_messages', citizen.inboundId] : ['anomalies', (c.from as { anomalyId: string }).anomalyId];
  const [demo] = citizen ? await db.query('select 1 from inbound_messages where id = $1 and is_demo', [ref]) : [];
  const findings: Findings = demo ? { ...c.findings, what_was_reported: c.findings.what_was_reported.replace(/^A member of the public wrote about/, 'A demonstration letter, written by us, was about') } : c.findings;
  const made = await tx(async (t) => {
    // Holding the water body's row makes two new cases on the same river take turns.
    await t.query('select 1 from water_bodies where slug = $1 for update', [c.slug]);
    const [have] = await t.query<{ id: string; public_id: string }>(`select c.id, c.public_id from ${table} x join cases c on c.id = x.case_id where x.id = $1`, [ref]);
    if (have) return { id: have.id, publicId: have.public_id };
    const prefix = `${bodyConfig(c.slug)!.caseprefix}-${at.getUTCFullYear()}-`;
    const [last] = await t.query<{ n: number }>('select coalesce(max(substring(public_id from 10)::int), 0) as n from cases where public_id like $1', [`${prefix}%`]);
    const publicId = prefix + String(last.n + 1).padStart(4, '0');
    const lat = coarse(citizen?.point?.lat ?? 0), lon = coarse(citizen?.point?.lon ?? 0);
    const where = citizen?.point ? { description: `near ${lat.toFixed(2)}, ${lon.toFixed(2)}`, lat, lon } : null;
    const [row] = await t.query<{ id: string }>(
      `insert into cases (public_id, water_body, title, trigger, summary, findings, location, reporter_hash, opened_at, is_demo, anomaly_id, engine)
       values ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,true,$10,$11) returning id`,
      [publicId, c.slug, findings.headline, citizen ? 'citizen_report' : 'sensor_anomaly', findings.what_was_reported, json(findings), json(where),
        citizen && reporterHash(citizen.address), at.toISOString(), citizen ? null : ref, c.engine]);
    await t.query(`update ${table} set case_id = $2 where id = $1`, [ref, row.id]);
    return { id: row.id, publicId };
  });
  const trigger = citizen ? 'citizen_report' : 'sensor_anomaly', replayed = 'replayed' in c.from && c.from.replayed;
  await appendOnce({ caseId: made.id, kind: 'opened', actor: 'agent', data: { trigger },
    summary: demo ? 'Opened after a demonstration letter that we wrote ourselves.' : citizen ? 'Opened after a letter from a member of the public.' : `${replayed ? 'Replay of archived data. ' : ''}Opened after the gauge recorded something the rain and the flow do not account for.` });
  await appendOnce({ caseId: made.id, kind: 'evidence_added', actor: 'agent', data: { findings }, summary: findings.headline });
  return made;
}

/** The letter that opened a case, for the guardian's eyes only: never a page, a ledger entry or a log. Takes either id of the case. */
export async function reporterLetterFor(caseId: string): Promise<{ subject: string; body: string; place: string | null; receivedAt: string; channel: string } | null> {
  const [r] = await db.query<{ from_address: string; subject: string | null; body_text: string | null; place: string | null; received_at: string; channel: string }>(
    // An office's answer is filed under the case as well, so only a case that a letter opened has one, and it is the first.
    `select i.from_address, i.subject, i.body_text, i.received_at, i.channel, case when i.channel = 'web' then i.headers->>'place' end as place
     from cases c join inbound_messages i on i.case_id = c.id
     where (c.id::text = $1 or c.public_id = $1) and c.trigger = 'citizen_report' order by i.created_at limit 1`, [caseId]);
  if (!r) return null;
  // People sign with their address. The guardian has no use for it: the reply goes out without anyone typing it.
  const own = new RegExp(r.from_address.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`), 'gi');
  const words = (s: string | null) => (s ?? '').replace(own, '[address removed]');
  return { subject: words(r.subject), body: words(r.body_text), place: r.place, receivedAt: r.received_at, channel: r.channel };
}
