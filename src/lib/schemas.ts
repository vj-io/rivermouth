/** Zod schemas for every structured model output and every agent-to-agent message. */
import { z } from 'zod';

const cited = z.object({ statement: z.string().max(300), source_url: z.string() });
export type Cited = z.infer<typeof cited>;

export const triageSchema = z.object({
  category: z.enum(['pollution_report', 'question', 'appreciation', 'recipient_reply', 'out_of_scope', 'abusive_or_spam']),
  emergency: z.boolean(),
  observations: z.array(z.object({ what: z.string().max(200), when: z.string().nullable() })).max(6),
  location: z.object({ description: z.string().nullable(), lat: z.number().nullable(), lon: z.number().nullable() }),
  question: z.string().max(300).nullable(),
  missing: z.array(z.enum(['location', 'time'])),
  case_id: z.string().nullable(),
  injection_suspected: z.boolean(),
  /** BCP-47 */
  language: z.string(),
});
export type Triage = z.infer<typeof triageSchema>;

export const findingsSchema = z.object({
  headline: z.string().max(140),
  what_was_reported: z.string().max(400),
  photo_description: z.string().max(400).nullable(),
  what_the_sensors_show: z.array(cited).max(6),
  weather_context: cited.nullable(),
  public_record: z.array(cited).max(5),
  plausible_explanations: z.array(z.object({
    explanation: z.string().max(200),
    kind: z.enum(['natural', 'weather', 'human_activity', 'sensor']),
    support: z.string().max(200),
  })).min(1).max(4),
  confidence: z.enum(['low', 'medium', 'high']),
  recommended_action: z.enum(['reply_only', 'open_case', 'emergency_referral']),
  what_we_do_not_know: z.array(z.string().max(200)).min(1).max(5),
});
export type Findings = z.infer<typeof findingsSchema>;

export const replySchema = z.object({ subject: z.string().max(120), body: z.string().max(1600) });
export const complaintSchema = z.object({ headline: z.string().max(90), body: z.string().max(2600) });
export const nudgeSchema = z.object({ body: z.string().max(800) });

export const recipientReplySchema = z.object({
  kind: z.enum(['auto_ack', 'acknowledgment', 'referral', 'substantive', 'closure']),
  summary: z.string().max(240),
  reference_number: z.string().max(60).nullable(),
  promised_by: z.string().nullable(),
  referred_to: z.string().max(120).nullable(),
  requests: z.array(z.string().max(160)).max(3),
});
export type RecipientReply = z.infer<typeof recipientReplySchema>;

export const A2A_SCHEMA = 'rivermouth.a2a/v1';
export const a2aSchema = z.strictObject({
  schema: z.literal(A2A_SCHEMA),
  type: z.enum(['upstream_anomaly', 'all_clear']),
  from_body: z.string().max(40),
  parameter: z.strictObject({ code: z.string().regex(/^\d{5}$/), name: z.string().max(60), unit: z.string().max(20) }),
  direction: z.enum(['low', 'high']),
  peak_value: z.number(),
  baseline_median: z.number(),
  started_at: z.iso.datetime(),
  context_label: z.enum(['storm_explained', 'storm_associated', 'possible_road_salt', 'unexplained']),
  data_status: z.literal('provisional'),
  data_source: z.enum(['live', 'replay']),
  gauge: z.strictObject({ usgs: z.string().regex(/^USGS-\d{8,15}$/), km_to_mouth: z.number().nullable() }),
  eta_hours: z.strictObject({ low: z.number(), high: z.number(), method: z.string().max(200) }).nullable(),
  case_url: z.string().max(300).nullable(),
});
export type A2aPayload = z.infer<typeof a2aSchema>;
