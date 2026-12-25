/** Mail between water bodies. Owner: persistence. */
import type { InboundMail } from '../adapters/mail.ts';
import { db, json, tx } from '../db/index.ts';
import { DEFAULT_RULES } from '../lib/anomaly.ts';
import { realNow } from '../lib/clock.ts';
import { appendEvent } from '../lib/ledger.ts';
import { bareAddress } from '../lib/mail-safety.ts';
import { bodyConfig, type WaterBodyConfig } from '../lib/registry-file.ts';
import { getBodies, type WaterBody } from '../lib/registry.ts';
import { A2A_SCHEMA, a2aSchema, type A2aPayload } from '../lib/schemas.ts';
import type { AnomalyRow } from '../lib/types.ts';
import { createOutbound } from '../outbound/dispatch.ts';
import { saidTime } from './words.ts';

const HOUR = 3_600_000;
const siteUrl = () => process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000';

/** One of the body's own gauges, with its distance to the mouth along the river (null when unknown). */
function gaugeOf(body: WaterBodyConfig, site: string): { name: string; source: string; km: number | null } | null {
  if (body.site?.usgs === site) return { name: body.site.name, source: body.site.source, km: body.site.kmToMouth };
  const s = body.sentinels.find((x) => x.usgs === site);
  if (!s) return null;
  const toMouth = body.site?.kmToMouth ?? null;
  return { name: s.name, source: s.source, km: s.kmUpstream === null || toMouth === null ? null : s.kmUpstream + toMouth };
}
/** Hours for water to cover the distance at 1.0 m/s and at 0.3 m/s. */
const travelHours = (km: number) => ({ low: (km * 1000) / 1.0 / 3600, high: (km * 1000) / 0.3 / 3600 });

const alertKey = (anomalyId: string, type: string) => `a2a:${anomalyId}:${type}`;

/** Queues a signed event to every downstream water body through createOutbound(). */
export async function sendDownstreamAlert(anomalyId: string, type: 'upstream_anomaly' | 'all_clear', create = createOutbound): Promise<void> {
  const [a] = await db.query<AnomalyRow & { public_id: string | null }>('select a.*, c.public_id from anomalies a left join cases c on c.id = a.case_id where a.id = $1', [anomalyId]);
  if (!a) return; // a replay that was cleared takes its events with it
  const body = bodyConfig(a.water_body);
  const gauge = body && gaugeOf(body, a.site);
  if (!body || !gauge || !body.downstream.length || a.sensor_suspect) return;
  const earlier = await db.query<{ idempotency_key: string; status: string }>('select idempotency_key, status from outbound_messages where idempotency_key = any($1::text[])', [[alertKey(a.id, type), alertKey(a.id, 'upstream_anomaly')]]);
  if (earlier.some((o) => o.idempotency_key === alertKey(a.id, type))) return;
  if (type === 'all_clear' && !earlier.some((o) => !['cancelled', 'failed'].includes(o.status))) return;
  const eta = gauge.km === null ? null : travelHours(gauge.km);
  // After a long stop the detector also reports old events. Their water has already gone by.
  const lastWater = (a.ended_at ? Date.parse(a.ended_at) : realNow().getTime()) + (eta?.high ?? 24) * HOUR;
  if (type === 'upstream_anomaly' && a.source === 'live' && lastWater < realNow().getTime()) return;
  if (!a.context_label) throw new Error(`anomaly ${a.id} has no weather context yet`);

  const rule = DEFAULT_RULES[a.param];
  const payload: A2aPayload = a2aSchema.parse({
    schema: A2A_SCHEMA, type, from_body: body.slug,
    parameter: { code: a.param, name: rule?.name ?? `USGS parameter ${a.param}`, unit: rule?.unit ?? '' },
    direction: a.direction, peak_value: a.peak_value, baseline_median: a.baseline_median, started_at: a.started_at,
    context_label: a.context_label, data_status: 'provisional', data_source: a.source,
    gauge: { usgs: a.site, km_to_mouth: gauge.km },
    eta_hours: eta && { low: Math.round(eta.low), high: Math.round(eta.high), method: 'distance / assumed mean velocity of 0.3 to 1.0 m/s; a rough guide only' },
    case_url: a.public_id && new URL(`/cases/${a.public_id}`, siteUrl()).href,
  } satisfies A2aPayload);

  const what = `${payload.parameter.name} at ${gauge.name}`;
  const replay = a.source === 'replay' ? 'REPLAY of archived USGS data. ' : '';
  const lines = type === 'all_clear'
    ? [`${replay}${what} is back within its usual range.`]
    : [
      `${replay}${what} has been unusually ${a.direction} since ${saidTime(a.started_at)}.`,
      `Furthest reading so far: ${a.peak_value} ${payload.parameter.unit}. Usual level: ${a.baseline_median} ${payload.parameter.unit}.`,
      ...(payload.eta_hours ? [`Water from there could reach the mouth about ${payload.eta_hours.low} to ${payload.eta_hours.high} hours after it began. This is a rough guide only.`] : []),
    ];
  await create({
    waterBody: body.slug, intent: { kind: 'a2a_downstream', river: body.slug },
    subject: `${replay ? '[REPLAY] ' : ''}${type === 'all_clear' ? 'All clear' : 'Upstream notice'}: ${what}`,
    body: [...lines, `Readings are provisional USGS data: ${gauge.source}`, `Sent by the AI agent for the ${body.name}, run by the Rivermouth project and its human guardians.`].join('\n\n'),
    a2a: { type: 'event', data: payload }, engine: 'rules', requiresApproval: false, idempotencyKey: alertKey(a.id, type),
  });
}

/**
 * Writes down alerts that have really gone out: one a2a_events row for each receiver, and a public
 * note on the case the event belongs to. The case often opens after the alert, so this looks again.
 */
export async function recordSentAlerts(): Promise<void> {
  const unrecorded = await db.query<{ id: string; water_body: string; sent_at: string; a2a_data: A2aPayload }>(
    `select o.id, o.water_body, o.sent_at, o.a2a_data from outbound_messages o
     where o.intent = 'a2a_downstream' and o.status = 'sent' and not exists (select 1 from a2a_events e where e.provider_message_id like 'sent:' || o.id || ':%')`);
  for (const o of unrecorded) {
    // Our own key, because the provider gives one id for all receivers and this column is unique.
    for (const to of bodyConfig(o.water_body)!.downstream) {
      await db.query("insert into a2a_events (direction, from_body, to_body, type, data, provider_message_id, at) values ('sent', $1, $2, $3, $4::jsonb, $5, $6) on conflict do nothing",
        [o.water_body, to, o.a2a_data.type, json(o.a2a_data), `sent:${o.id}:${to}`, o.sent_at]);
    }
  }

  const unnoted = await db.query<{ id: string; case_id: string; water_body: string; a2a_data: A2aPayload }>(
    `select o.id, a.case_id, o.water_body, o.a2a_data from outbound_messages o join anomalies a on o.idempotency_key = 'a2a:' || a.id || ':' || (o.a2a_data->>'type')
     where o.intent = 'a2a_downstream' and o.status = 'sent' and a.case_id is not null
       and not exists (select 1 from case_events e where e.case_id = a.case_id and e.kind = 'note' and e.data->>'outbound_id' = o.id::text)
     order by o.sent_at`);
  for (const o of unnoted) {
    const to = bodyConfig(o.water_body)!.downstream;
    const names = to.map((s) => bodyConfig(s)!.name).join(' and ');
    await appendEvent({
      caseId: o.case_id, kind: 'note', actor: 'water_body_agent', data: { outbound_id: o.id, to, type: o.a2a_data.type, data_source: o.a2a_data.data_source },
      summary: o.a2a_data.type === 'all_clear' ? `Told ${names} that the reading is back to normal.` : `Warned ${names} downstream about the ${o.a2a_data.parameter.name.toLowerCase()} reading.`,
    });
  }
}

/** Why a message is refused, in fixed words: nothing the sender wrote reaches the desk. */
function check(toSlug: string, mail: InboundMail, bodies: WaterBody[]): { sender: WaterBody; payload: A2aPayload; km: number | null } | string {
  if (mail.channel !== 'agent') return 'it came by ordinary email';
  if (mail.agentVerified !== true) return 'the sender is not verified';
  let from: string;
  try { from = bareAddress(mail.from); } catch { return 'it has no sender'; }
  const sender = bodies.find((b) => b.inboxAddress !== null && b.inboxAddress.toLowerCase() === from && b.downstream.includes(toSlug));
  if (!sender) return 'the sender is not a water body that flows into this one';
  const parsed = a2aSchema.safeParse(mail.data);
  if (!parsed.success || JSON.stringify(parsed.data).includes('\\u0000')) return 'its contents do not match the agreed format';
  const payload = parsed.data;
  if (payload.from_body !== sender.slug) return 'it speaks for another water body';
  const gauge = gaugeOf(sender, payload.gauge.usgs);
  if (!gauge) return 'the gauge it names is not one of the sender\'s';
  if (Date.parse(payload.started_at) > realNow().getTime() + HOUR) return 'it describes something in the future';
  if (payload.case_url !== null && !payload.case_url.startsWith(new URL('/cases/', siteUrl()).href)) return 'it links to another site';
  return { sender, payload, km: gauge.km };
}

/** Accepts only a verified, registered upstream sender with a valid payload. Never answers. */
export async function handleAgentMessage(toSlug: string, mail: InboundMail): Promise<'accepted' | 'rejected'> {
  const ok = check(toSlug, mail, await getBodies());
  if (typeof ok === 'string') {
    await db.query("insert into desk_alerts (kind, water_body, summary, ref_table, ref_id) values ('agent_rejected', $1, $2, 'provider_message', $3) on conflict do nothing",
      [bodyConfig(toSlug)?.slug ?? null, `A message on the agent channel was refused: ${ok}.`, mail.id]);
    return 'rejected';
  }
  const { sender, payload, km } = ok;
  // From our own registry, not from the message: a wrong number must not hold the watch open.
  const watchUntil = new Date(Date.parse(payload.started_at) + (km === null ? 24 : travelHours(km).high) * HOUR);
  await tx(async (t) => {
    const fresh = await t.query("insert into a2a_events (direction, from_body, to_body, type, data, verified, provider_message_id) values ('received', $1, $2, $3, $4::jsonb, true, $5) on conflict do nothing returning id",
      [sender.slug, toSlug, payload.type, json(payload), mail.id]);
    if (!fresh.length) return; // delivered before
    if (payload.type === 'upstream_anomaly' && payload.data_source === 'live' && watchUntil > realNow()) {
      await t.query('update water_bodies set watch_until = greatest(watch_until, $2) where slug = $1', [toSlug, watchUntil.toISOString()]);
    }
    const about = `${payload.parameter.name} at ${gaugeOf(sender, payload.gauge.usgs)!.name}`;
    await t.query("insert into memories (water_body, kind, text, data) values ($1, 'event', $2, $3::jsonb)", [toSlug,
      `${payload.data_source === 'replay' ? 'Replay of archived data: ' : ''}${payload.type === 'all_clear' ? `the ${sender.name} said ${about} is back to normal.` : `the ${sender.name} warned of unusually ${payload.direction} ${about}, from ${payload.started_at}.`}`, json(payload)]);
  });
  return 'accepted';
}
