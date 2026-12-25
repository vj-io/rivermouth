-- Rivermouth — PostgreSQL schema (PostgreSQL 14+).
-- Apply with:  psql "$DATABASE_URL" -f db/schema.sql
-- (or let Drizzle own it: mirror these tables in src/db/schema.ts and run drizzle-kit push)

create extension if not exists pgcrypto;  -- gen_random_uuid()

-- ---------------------------------------------------------------------------
-- Water bodies: one row per river / lake agent. Seeded from config/rivers.json.
-- ---------------------------------------------------------------------------
create table if not exists water_bodies (
  slug            text primary key,
  name            text not null,
  kind            text not null check (kind in ('river', 'lake')),
  case_prefix     text not null,
  inbox_id        text,                      -- Agentboxd inbox id
  inbox_address   text unique,               -- what Agentboxd actually returned
  usgs_site       text,                      -- e.g. USGS-04208000
  lat             double precision,
  lon             double precision,
  huc8            text,
  blurb           text,
  watch_until     timestamptz,               -- raised by an upstream agent-to-agent alert
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Sensor readings cache (15-minute USGS data). Provisional data: never treat as final.
-- ---------------------------------------------------------------------------
create table if not exists readings (
  site        text not null,
  param       text not null,                 -- USGS parameter code, e.g. 63680
  t           timestamptz not null,
  v           double precision not null,
  approval    text,                          -- Provisional | Approved
  source      text not null default 'live' check (source in ('live', 'replay')),
  primary key (site, param, t, source)
);
create index if not exists readings_recent on readings (site, param, t desc);

create table if not exists anomalies (
  id               uuid primary key default gen_random_uuid(),
  water_body       text not null references water_bodies(slug),
  param            text not null,
  direction        text not null check (direction in ('low', 'high')),
  started_at       timestamptz not null,
  ended_at         timestamptz,
  peak_at          timestamptz not null,
  peak_value       double precision not null,
  peak_z           double precision not null,
  baseline_median  double precision not null,
  baseline_scale   double precision not null,
  reasons          text[] not null default '{}',
  context_label    text,                     -- storm_explained | storm_associated | possible_road_salt | unexplained
  context          jsonb,                    -- full ContextResult
  sensor_suspect   boolean not null default false,
  source           text not null default 'live' check (source in ('live', 'replay')),
  case_id          uuid,
  created_at       timestamptz not null default now(),
  unique (water_body, param, started_at, source)
);

-- Permitted dischargers upstream of each gauge (USGS NLDI network trace + EPA ECHO compliance).
create table if not exists facilities (
  npdes_id      text not null,
  water_body    text not null references water_bodies(slug),
  name          text not null,
  lat           double precision,
  lon           double precision,
  comid         text,                        -- NHDPlus reach the facility is indexed to
  compliance    jsonb,                       -- raw ECHO fields we show (quarters in non-compliance, SNC flag, ...)
  echo_url      text,                        -- public Detailed Facility Report link
  fetched_at    timestamptz not null default now(),
  primary key (npdes_id, water_body)
);

-- ---------------------------------------------------------------------------
-- Mail
-- ---------------------------------------------------------------------------
create table if not exists inbound_messages (
  id                    uuid primary key default gen_random_uuid(),
  provider_message_id   text not null unique,        -- idempotency: webhooks can fire more than once
  water_body            text not null references water_bodies(slug),
  thread_id             text,
  channel               text not null check (channel in ('email', 'agent')),
  from_address          text not null,               -- never shown publicly
  subject               text,
  body_text             text,
  attachments           jsonb not null default '[]', -- [{id, filename, content_type, size}]
  headers               jsonb not null default '{}',
  received_at           timestamptz not null,
  agent_verified        boolean,                     -- agent channel only
  triage                jsonb,                       -- structured output of the triage step
  status                text not null default 'received'
                        check (status in ('received', 'triaged', 'investigated', 'answered', 'ignored', 'held', 'failed')),
  case_id               uuid,
  error                 text,
  created_at            timestamptz not null default now()
);
create index if not exists inbound_pending on inbound_messages (status, created_at) where status in ('received', 'triaged');

create table if not exists cases (
  id                  uuid primary key default gen_random_uuid(),
  public_id           text not null unique,          -- CUY-2026-0001
  water_body          text not null references water_bodies(slug),
  title               text not null,
  trigger             text not null check (trigger in ('citizen_report', 'sensor_anomaly', 'agent_alert')),
  status              text not null default 'draft'
                      check (status in ('draft', 'awaiting_approval', 'sent', 'acknowledged', 'responded', 'resolved', 'closed')),
  summary             text,                          -- plain-language, public
  findings            jsonb,                         -- structured Findings from the investigator
  location            jsonb,                         -- {description, lat?, lon?}
  reporter_hash       text,                          -- sha256(lowercased reporter email + salt); never the address
  opened_at           timestamptz not null default now(),
  sent_at             timestamptz,
  last_outbound_at    timestamptz,
  last_inbound_at     timestamptz,
  last_inbound_kind   text check (last_inbound_kind in ('auto_ack', 'acknowledgment', 'referral', 'substantive', 'closure')),
  nudges_sent         integer not null default 0,
  escalation_level    integer not null default 0,
  auto_nudge          boolean not null default false,
  stale_flagged       boolean not null default false,
  is_demo             boolean not null default false -- replayed / sandbox cases are labelled everywhere
);

create table if not exists outbound_messages (
  id                     uuid primary key default gen_random_uuid(),
  case_id                uuid references cases(id),
  water_body             text not null references water_bodies(slug),
  intent                 text not null check (intent in ('reply_to_reporter', 'complaint', 'nudge', 'escalation', 'a2a_downstream')),
  to_addresses           text[] not null,            -- produced by resolveRecipients(), never by the model
  subject                text not null,
  body_text              text not null,
  body_html              text,
  in_reply_to            text,                       -- provider message id being answered
  a2a_type               text check (a2a_type in ('message', 'task', 'event')),
  a2a_data               jsonb,
  status                 text not null default 'draft'
                         check (status in ('draft', 'awaiting_approval', 'approved', 'sending', 'sent', 'failed', 'cancelled')),
  content_sha256         text not null,              -- hash of to+subject+body at review time; re-checked at send
  requires_approval      boolean not null default true,
  approved_by            text,
  approved_at            timestamptz,
  idempotency_key        text not null unique,
  provider_message_id    text,
  provider_draft_id      text,
  sent_at                timestamptz,
  error                  text,
  created_at             timestamptz not null default now()
);
create index if not exists outbound_queue on outbound_messages (status, created_at);

-- The public ledger: every step on a case, in order. `public = false` rows are guardian-only.
create table if not exists case_events (
  id        bigserial primary key,
  case_id   uuid not null references cases(id) on delete cascade,
  at        timestamptz not null default now(),
  kind      text not null,     -- opened | evidence_added | draft_created | approved | sent | reply_received | nudge_sent | escalated | flagged_stale | resolved | note
  actor     text not null check (actor in ('agent', 'guardian', 'reporter', 'recipient', 'system', 'water_body_agent')),
  public    boolean not null default true,
  summary   text not null,     -- already redacted with redactPublic()
  data      jsonb
);
create index if not exists case_events_by_case on case_events (case_id, at);

-- Agent-to-agent traffic between water bodies.
create table if not exists a2a_events (
  id                    uuid primary key default gen_random_uuid(),
  direction             text not null check (direction in ('sent', 'received')),
  from_body             text not null,
  to_body               text not null,
  type                  text not null,       -- upstream_anomaly | all_clear
  data                  jsonb not null,
  verified              boolean,
  provider_message_id   text unique,
  at                    timestamptz not null default now()
);

-- What each water body remembers (mirrored to Agentboxd memory when enabled).
create table if not exists memories (
  id          uuid primary key default gen_random_uuid(),
  water_body  text not null references water_bodies(slug),
  kind        text not null,                 -- event | case_outcome | recurring_pattern | contact_note
  text        text not null,
  data        jsonb,
  created_at  timestamptz not null default now()
);

-- Runtime switches: outbound kill switch, demo clock offset, sandbox mode.
create table if not exists settings (
  key    text primary key,
  value  jsonb not null
);
insert into settings (key, value) values
  ('outbound_enabled', 'true'),
  ('demo_clock_offset_seconds', '0'),
  ('daily_auto_reply_budget', '60'),
  ('daily_llm_budget_usd', '5'),
  ('sandbox_script', '"short"')
on conflict (key) do nothing;

-- Spend guard: the live demo must survive two weeks of judging on a fixed budget.
create table if not exists llm_usage (
  id             bigserial primary key,
  at             timestamptz not null default now(),
  purpose        text not null,              -- triage | investigate | compose | classify_reply
  model          text not null,
  input_tokens   integer not null,
  output_tokens  integer not null,
  est_cost_usd   numeric(10, 5) not null default 0
);
create index if not exists llm_usage_day on llm_usage (at);
