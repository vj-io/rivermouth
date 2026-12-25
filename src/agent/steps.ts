/** The thinking steps. Each asks the model when there is one, and falls back to fixed rules when there is not or it fails. */
import type { MailAdapter } from '../adapters/mail.ts';
import { db } from '../db/index.ts';
import { ask, askWithTools, LlmError, llmStatus, MODELS, type Content, type Purpose, type Tool } from '../lib/llm.ts';
import { redactPublic } from '../lib/mail-safety.ts';
import { gaugedBody, loadRegistryFile, type WaterBodyConfig } from '../lib/registry-file.ts';
import { findingsSchema, recipientReplySchema, triageSchema, type Findings, type RecipientReply, type Triage } from '../lib/schemas.ts';
import type { AnomalyRow, Engine } from '../lib/types.ts';
import { logStep, safeError } from '../outbound/desk.ts';
import { checkFindings } from './checks.ts';
import type { Toolbox, ToolName } from './facts.ts';
import type { InboundRow } from './pipeline.ts';
import { prompt } from './prompts.ts';
import { answerByRules, anomalyFindingsByRules, borrowedGauge, colourLine, findingsByRules, triageByRules, type LetterText } from './rules.ts';
import { called, clip, saidTime, tidy, writtenTimes } from './words.ts';

export interface Thought<T> { value: T; engine: Engine }
export async function think<T>(purpose: Purpose, model: () => Promise<T>, rules: () => T | Promise<T>): Promise<Thought<T>> {
  if (await llmStatus() === 'ready') {
    try { return { value: await model(), engine: 'model' }; } catch (e) { logStep('model_gave_way_to_rules', { purpose, error: safeError(e) }); }
  }
  return { value: await rules(), engine: 'rules' };
}

/** Outside text for a prompt. Without angle brackets it cannot close the tag that marks it as untrusted. */
const quoted = (s: string, max = 8000): string => s.replaceAll('<', '‹').replaceAll('>', '›').slice(0, max);
/** A writer's words. Their address and phone number are not the model provider's business. */
const masked = (s: string, max?: number): string => quoted(redactPublic(s), max);
export const text = (t: string): Content => ({ type: 'text', text: t });
/** What a writer is given to write from. It quotes a letter, so it is marked as the letter itself is. */
export const material = (json: string): Content => text(`<findings untrusted="true">\n${masked(json, 40_000)}\n</findings>`);

/** The letter with what its writer picked on the form. */
export function letterText(r: InboundRow): LetterText {
  const picked = r.channel === 'web' ? r.headers : {};
  const at = (k: string) => (picked[k] == null || !Number.isFinite(Number(picked[k])) ? null : Number(picked[k]));
  return { subject: r.subject ?? '', body: r.body_text ?? '', place: picked.place ?? null, lat: at('lat'), lon: at('lon'), waterColour: at('water_colour') };
}
function letterForModel(r: InboundRow, l: LetterText, notes?: Triage): string {
  return `<email untrusted="true">
From-domain: ${r.channel === 'web' ? 'written on the Rivermouth site' : quoted(r.from_address.split('@').at(-1) ?? '', 100)}
Subject: ${masked(l.subject, 200)}
Received: ${saidTime(r.received_at)}
Attachments: ${quoted(r.attachments.map((a) => a.content_type).join(', '), 200) || 'none'}${l.place ? `\nPlace the writer picked: ${masked(l.place, 160)}` : ''}${l.lat != null && l.lon != null ? `\nPoint the writer picked on the map: ${l.lat}, ${l.lon}` : ''}${l.waterColour ? `\n${colourLine(l.waterColour)}` : ''}

${masked(l.body)}${notes ? `\n\nNotes made from this email by the first reading: ${masked(JSON.stringify(notes))}` : ''}
</email>`;
}

/* ---- triage ---------------------------------------------------------------------------------- */

export async function triageLetter(r: InboundRow, body: WaterBodyConfig): Promise<Thought<Triage>> {
  const l = letterText(r), rules = triageByRules(l);
  return think('triage', () => ask({
    purpose: 'triage', model: MODELS.fast(), effort: 'low', schema: triageSchema,
    system: prompt('triage', 'System', { WATER_BODY_NAME: called(body) }), content: [text(letterForModel(r, l))],
    check: (t) => checkTriage(t, rules, l),
  }), () => rules);
}

/** What the model said, minus anything unsafe to store, and never less careful than the fixed rules. */
export function checkTriage(t: Triage, rules: Triage, l: LetterText): Triage {
  const emergency = t.emergency || rules.emergency, injection = t.injection_suspected || rules.injection_suspected;
  const lat = l.lat ?? t.location.lat, lon = l.lon ?? t.location.lon;
  const onMap = lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const place = l.place?.trim() || t.location.description;
  const described = place ? clip(tidy(place), 160) || null : null;
  let category = t.category;
  // Orders with no report in them get no answer. Danger is never filed away unanswered. Only the subject line makes a letter an office's answer.
  if (injection && rules.category === 'abusive_or_spam') category = 'abusive_or_spam';
  else if (emergency && !injection && !['pollution_report', 'question'].includes(category)) category = rules.category === 'pollution_report' ? 'pollution_report' : 'question';
  else if (category === 'recipient_reply' || rules.category === 'recipient_reply') category = rules.category;
  return {
    category, emergency, injection_suspected: injection,
    language: /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(t.language) ? t.language.split('-')[0] : 'en',
    observations: t.observations.map((o) => ({ what: tidy(o.what), when: o.when && clip(tidy(o.when), 80) })).filter((o) => o.what),
    location: { description: described, lat: onMap ? lat : null, lon: onMap ? lon : null },
    question: t.question && tidy(t.question),
    missing: category === 'pollution_report' ? [...new Set(t.missing)].filter((m) => !(m === 'location' && (l.place?.trim() || onMap))) : [],
    case_id: t.case_id?.match(/^[A-Z]{3}-\d{4}-\d{4}$/)?.[0] ?? null,
  };
}

/* ---- the investigation ------------------------------------------------------------------------ */

const MAX_LOOKUPS = 8;
const takes = (what: Record<string, string>): Tool['input_schema'] => ({
  type: 'object', additionalProperties: false, required: Object.keys(what), properties: Object.fromEntries(Object.entries(what).map(([k, description]) => [k, { type: 'string', description }])),
});
const PERIOD = { start: 'ISO 8601 time, UTC', end: 'ISO 8601 time, UTC, not in the future' };
const TOOLS: (Tool & { name: ToolName })[] = [
  { name: 'get_current_conditions', description: 'The latest reading of every measure at this river\'s public gauges, its usual level, and whether it stands out. Start here.', input_schema: takes({}) },
  { name: 'get_series_summary', description: 'Lowest, highest and middle value of one measure over a period, with up to 24 points.', input_schema: takes({ param: 'five-digit USGS parameter code, as returned by get_current_conditions', ...PERIOD }) },
  { name: 'get_weather', description: 'Rain near the gauge over a period, from Open-Meteo.', input_schema: takes(PERIOD) },
  { name: 'get_upstream_dischargers', description: 'Facilities with a discharge permit upstream of the gauge. Being listed says nothing about any observation.', input_schema: takes({}) },
  { name: 'get_facility_record', description: 'The public compliance record of one listed facility.', input_schema: takes({ permit_id: 'permit id, as returned by get_upstream_dischargers' }) },
];
/** The tools as the model may use them: known names, text inputs, and failures it can read. */
const lookups = (box: Toolbox) => ({
  tools: TOOLS.map((t) => ({ ...t, strict: true })), maxCalls: MAX_LOOKUPS,
  async run(name: string, input: unknown) {
    const tool = TOOLS.find((t) => t.name === name), given = (input ?? {}) as Record<string, unknown>;
    if (!tool || (tool.input_schema.required ?? []).some((k) => typeof given[k] !== 'string')) return { ok: false, text: 'There is no such lookup.' };
    const r = await box.call(tool.name, Object.fromEntries((tool.input_schema.required ?? []).map((k) => [k, given[k]])));
    return r.ok ? { ok: true, text: writtenTimes(JSON.stringify(r.result)) } : { ok: false, text: r.error };
  },
});
const WRITE_IT_DOWN = 'Now write down your findings. Cite only links the lookups returned.';

function aboutTheGauge(body: WaterBodyConfig, asOf: Date, at?: Triage['location']): string {
  const from = gaugedBody(body, at);
  return [
    `Time now: ${saidTime(asOf)}.`,
    `Lookups take a period in UTC: now is ${asOf.toISOString()}.`,
    body.site ? `Main gauge: ${body.site.name}.` : `${borrowedGauge(body, from)}${from ? ` The lookups read ${from.site!.name}. Say whose gauge it is with every reading.` : ''}`,
    body.darkSensors.length ? `This gauge no longer reports: ${body.darkSensors.map((d) => d.name).join(', ')}.` : '',
  ].filter(Boolean).join('\n');
}
function checked(f: Findings, box: Toolbox, listed: string[], emergency: boolean, photos: number, given: string): Findings {
  let out: ReturnType<typeof checkFindings>;
  try { out = checkFindings(f, box.sources, [...box.facilityNames, ...listed], emergency, given); } catch (e) { throw new LlmError(safeError(e)); }
  if (out.dropped.length) logStep('statements_dropped', { reasons: out.dropped });
  return photos ? out.findings : { ...out.findings, photo_description: null };
}

/** Every facility on the permit list here or on a river that feeds this water, whether or not a lookup returned it. */
export const facilitiesOf = async (slug: string): Promise<string[]> =>
  (await db.query<{ name: string }>('select name from facilities where water_body = any($1)', [[slug, ...loadRegistryFile().rivers.filter((r) => r.downstream.includes(slug)).map((r) => r.slug)]])).map((f) => f.name);

export interface LetterCase { row: InboundRow; body: WaterBodyConfig; triage: Triage; asOf: Date; box: Toolbox; mail?: Pick<MailAdapter, 'fetchAttachment'> }
export async function investigateLetter(i: LetterCase): Promise<Thought<Findings>> {
  const letter = letterText(i.row);
  const pictures = i.row.attachments.filter((a) => a.content_type.startsWith('image/'));
  return think('investigate', async () => {
    const photos = await photosOf(i.row, pictures.map((p) => p.id), i.mail), listed = await facilitiesOf(i.body.slug);
    return askWithTools({
      purpose: 'investigate', model: MODELS.reasoning(), effort: 'medium', schema: findingsSchema, ...lookups(i.box),
      system: prompt('investigate', 'System', { WATER_BODY_NAME: called(i.body) }),
      content: [text(`${aboutTheGauge(i.body, i.asOf, i.triage.location)}\n\n${letterForModel(i.row, letter, i.triage)}`), ...photos],
      check: (f) => checked(f, i.box, listed, i.triage.emergency, photos.length, `${letter.subject}\n${letter.body}\n${letter.place ?? ''}`),
    }, WRITE_IT_DOWN);
  }, () => findingsByRules({ body: i.body, triage: i.triage, letter, asOf: i.asOf, photos: pictures.length }, i.box));
}

export interface EventCase { anomaly: AnomalyRow; body: WaterBodyConfig; asOf: Date; box: Toolbox }
export async function investigateEvent(i: EventCase): Promise<Thought<Findings>> {
  const a = i.anomaly;
  // The tested detector decides whether an event deserves a case. The model may only be more careful.
  const mayOpen = a.context_label === 'unexplained' && !a.sensor_suspect;
  const event = writtenTimes(JSON.stringify({
    gauge: a.site, parameter: a.param, direction: a.direction, started_at: a.started_at, ended_at: a.ended_at, peak_at: a.peak_at, peak_value: a.peak_value,
    usual_value: a.baseline_median, weather_and_flow_check: a.context_label, sensor_fault_suspected: a.sensor_suspect, archived_data_replay: a.source === 'replay',
  }));
  const listed = await facilitiesOf(i.body.slug);
  return think('investigate', () => askWithTools({
    purpose: 'investigate', model: MODELS.reasoning(), effort: 'medium', schema: findingsSchema, ...lookups(i.box),
    system: prompt('investigate', 'System', { WATER_BODY_NAME: called(i.body) }),
    content: [text(`${aboutTheGauge(i.body, i.asOf)}\n\nNobody wrote in. The detector found this sensor event: ${event}\nIn what_was_reported, say that the gauge recorded it and nobody reported it.`)],
    check: (f) => {
      const out = checked(f, i.box, listed, false, 0, event);
      return mayOpen ? out : { ...out, recommended_action: 'reply_only' };
    },
  }, WRITE_IT_DOWN), () => anomalyFindingsByRules(a, i.body, i.asOf, i.box));
}

const MAX_PHOTOS = 2, MAX_PHOTO_BYTES = 3.5 * 1024 * 1024;
type PhotoType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
/** What the bytes are, whatever the sender called them. */
export function photoType(b: Uint8Array): PhotoType | null {
  const head = Buffer.from(b.subarray(0, 12)).toString('latin1');
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (/^GIF8[79]a/.test(head)) return 'image/gif';
  return head.startsWith('RIFF') && head.endsWith('WEBP') ? 'image/webp' : null;
}
async function photosOf(r: InboundRow, ids: string[], mail: LetterCase['mail']): Promise<Content[]> {
  const out: Content[] = [];
  for (const id of ids.slice(0, MAX_PHOTOS)) {
    try {
      const file = await mail?.fetchAttachment(r.provider_message_id, id);
      const media_type = file && file.bytes.length <= MAX_PHOTO_BYTES ? photoType(file.bytes) : null;
      if (file && media_type) out.push({ type: 'image', source: { type: 'base64', media_type, data: Buffer.from(file.bytes).toString('base64') } });
    } catch (e) { logStep('photo_unavailable', { inbound: r.id, error: safeError(e) }); }
  }
  return out;
}

/* ---- an office's answer ------------------------------------------------------------------------ */

export async function readAnswer(r: InboundRow): Promise<Thought<RecipientReply>> {
  const words = r.body_text ?? '', rules = answerByRules(words, r.headers);
  return think('classify_reply', () => ask({
    purpose: 'classify_reply', model: MODELS.fast(), effort: 'low', schema: recipientReplySchema,
    system: prompt('classify-reply', 'System'), content: [text(`<email untrusted="true">\nSubject: ${quoted(r.subject ?? '', 200)}\n\n${quoted(words)}\n</email>`)],
    check: (a) => checkAnswer(a, rules, words),
  }), () => rules);
}
export function checkAnswer(a: RecipientReply, rules: RecipientReply, words: string): RecipientReply {
  const day = a.promised_by?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return {
    // A machine says so in the headers or in plain words, and a machine's receipt must not stop the follow-ups.
    kind: rules.kind === 'auto_ack' ? 'auto_ack' : a.kind,
    summary: tidy(a.summary) || rules.summary,
    reference_number: a.reference_number && words.includes(a.reference_number) ? tidy(a.reference_number) : rules.reference_number,
    promised_by: day && Number.isFinite(Date.parse(day)) ? day : null,
    referred_to: a.referred_to && tidy(a.referred_to), requests: a.requests.map(tidy),
  };
}
