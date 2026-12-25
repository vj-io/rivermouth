/** Shapes shared between the server modules and the pages. */
import type { FeatureCollection } from 'geojson';
import type { ContextLabel } from './anomaly.ts';

export type Engine = 'model' | 'rules';
export type DataSource = 'live' | 'replay';

/* ---- sensors ------------------------------------------------------------------------------- */

/** normal | watch (weather-linked, for review) | unexplained | suspect (sensor fault) | dark (gauge stopped reporting it) | unavailable (source down) */
export type VitalState = 'normal' | 'watch' | 'unexplained' | 'suspect' | 'dark' | 'unavailable';

export interface Vital {
  code: string; name: string; unit: string;
  latest: { t: string; v: number; approval: string | null; qualifier: string | null } | null;
  state: VitalState;
  /** one plain sentence saying why it is in this state */
  reason: string;
  baseline: { median: number; low: number; high: number } | null;
  /** last 7 days, oldest first, thinned to at most 168 points: [ISO time, value] */
  series: [string, number][];
  /** for state 'dark': newest reading the public API still returns */
  lastSeen: string | null;
}
export interface GaugeVitals {
  site: string; name: string; lat: number; lon: number; sourceUrl: string;
  role: 'main' | 'sentinel';
  kmUpstream: number | null;
  newestReadingAt: string | null;
  vitals: Vital[];
}
export interface VitalsPayload {
  slug: string;
  mode: DataSource;
  replay: { from: string; to: string; cursor: string } | null;
  lastPollAt: string | null;
  gauges: GaugeVitals[];
}
export interface MapPayload {
  slug: string;
  /** null until the network has been fetched once */
  riverline: FeatureCollection | null;
  downstreamLine: FeatureCollection | null;
  gauges: { site: string; name: string; lat: number; lon: number; role: 'main' | 'sentinel' }[];
  dischargers: { npdesId: string; name: string; lat: number; lon: number; recentNonCompliance: boolean | null; reportUrl: string }[];
  sources: { label: string; url: string; fetchedAt: string }[];
}

/* ---- rows ------------------------------------------------------------------------------------ */

export interface AnomalyRow {
  id: string; water_body: string; site: string; param: string; direction: 'low' | 'high';
  started_at: string; ended_at: string | null; peak_at: string; peak_value: number; peak_z: number;
  baseline_median: number; baseline_scale: number; reasons: string[];
  context_label: ContextLabel | null; context: unknown; sensor_suspect: boolean; source: DataSource;
  case_id: string | null; created_at: string;
}
export type CaseStatus = 'draft' | 'awaiting_approval' | 'sent' | 'acknowledged' | 'responded' | 'resolved' | 'closed';
export type OutboundIntent = 'reply_to_reporter' | 'complaint' | 'nudge' | 'escalation' | 'a2a_downstream';
export type OutboundStatus = 'draft' | 'awaiting_approval' | 'approved' | 'sending' | 'sent' | 'failed' | 'cancelled';
export type InboundStatus = 'received' | 'triaged' | 'investigated' | 'answered' | 'ignored' | 'held' | 'failed';
export interface ProgressStep { at: string; step: string; detail: string }

/* ---- web letters ----------------------------------------------------------------------------- */

/** POST /api/letters */
export interface LetterInput {
  to: string;                    // water body slug
  subject: string;               // up to 120 characters
  body: string;                  // 10 to 4000 characters
  /** what the writer picked on the Forel-Ule water colour scale, 1 to 21 */
  waterColour?: number | null;
  /** place picked on the map or typed */
  place?: string | null;
  lat?: number | null; lon?: number | null;
  /** written by a signed-in guardian to show how a case runs; set by the server, never by the sender */
  demo?: boolean;
}
/** 201 response. The url holds a private token: only the writer has it. */
export interface LetterCreated { url: string }
/** GET /api/letters/[token] */
export interface LetterView {
  to: { slug: string; name: string };
  subject: string; body: string; receivedAt: string;
  status: InboundStatus;
  engine: Engine | null;
  progress: ProgressStep[];
  reply: { subject: string; body: string; sentAt: string; engine: Engine | null } | null;
  caseId: string | null;         // public case id, when one was opened
}

/* ---- your river ------------------------------------------------------------------------------ */

/** GET /api/your-river?lat=&lon= : could a river near here have a voice? */
export interface NearbyGauge {
  site: string; name: string; lat: number; lon: number; distanceKm: number; sourceUrl: string;
  /** parameters with a reading in the last 48 hours */
  live: { code: string; name: string; unit: string; v: number; t: string }[];
}
