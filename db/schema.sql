-- Rivermouth — PostgreSQL schema (PostgreSQL 14+). Idempotent.
-- src/db/index.ts applies this file at boot, to Postgres when DATABASE_URL is set and to an
-- embedded PGlite database otherwise.

-- ---------------------------------------------------------------------------
-- Water bodies: one row per river / lake agent. Rows are created from config/rivers.json at boot.
-- ---------------------------------------------------------------------------
create table if not exists water_bodies (
  slug            text primary key,          -- static facts live in config/rivers.json
  inbox_id        text,                      -- mail provider inbox id
  inbox_address   text unique,               -- what the mail provider actually returned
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
  qualifier   text,                          -- USGS qualifier codes as published, comma separated
  source      text not null default 'live' check (source in ('live', 'replay')),
  primary key (site, param, t, source)
);
create index if not exists readings_recent on readings (site, param, t desc);

create table if not exists anomalies (
  id               uuid primary key default gen_random_uuid(),
  water_body       text not null references water_bodies(slug),
  site             text not null,            -- the gauge; may be an upstream sentinel of the water body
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
  unique (water_body, site, param, started_at, source)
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
  channel               text not null check (channel in ('email', 'agent', 'web')),  -- web = letter form on the site
  from_address          text not null,               -- never shown publicly
  subject               text,
  body_text             text,
  attachments           jsonb not null default '[]', -- [{id, filename, content_type, size}]
  headers               jsonb not null default '{}',
  received_at           timestamptz not null,
  agent_verified        boolean,                     -- agent channel only
  triage                jsonb,                       -- structured output of the triage step
  findings              jsonb,                       -- structured output of the investigation
  engine                text check (engine in ('model', 'rules')),  -- who did the thinking; shown to the reader
  progress              jsonb not null default '[]', -- [{at, step, detail}] public-safe steps, shown live on the letter page
  letter_token_hash     text unique,                 -- web letters: sha256 of the private link token
  is_demo               boolean not null default false,
  attempts              integer not null default 0,
  status                text not null default 'received'
                        check (status in ('received', 'triaged', 'investigated', 'answered', 'ignored', 'held', 'failed')),
  case_id               uuid,
  error                 text,
  created_at            timestamptz not null default now()
);
-- Added as separate statements, so that a database made before them gets them too.
alter table inbound_messages add column if not exists accepted_at timestamptz;  -- took one of the day's places, before anything was spent on it
alter table inbound_messages add column if not exists sender_proven boolean;    -- email only: the provider proved the From address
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
  is_demo             boolean not null default false, -- replayed / sandbox cases are labelled everywhere
  anomaly_id          uuid references anomalies(id),
  engine              text check (engine in ('model', 'rules'))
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
  inbound_id             uuid references inbound_messages(id),
  engine                 text check (engine in ('model', 'rules')),  -- who drafted it
  nudge_number           integer,
  escalation_level       integer,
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
  delivery               text check (delivery in ('agentboxd', 'local', 'web')),  -- how it went out
  sent_at                timestamptz,
  error                  text,
  created_at             timestamptz not null default now()
);
alter table outbound_messages add column if not exists thread_id  text;                            -- the provider's thread it went out in
alter table outbound_messages add column if not exists maybe_sent boolean not null default false;  -- a try ended without an answer: this text may have arrived
alter table outbound_messages add column if not exists revision   integer not null default 0;      -- raised by an edit after such a try; part of the key the provider sees
create index if not exists outbound_queue on outbound_messages (status, created_at);

-- The public ledger: every step on a case, in order. `public = false` rows are guardian-only.
create table if not exists case_events (
  id            bigserial primary key,
  case_id       uuid not null references cases(id) on delete cascade,
  seq           integer not null,          -- 1, 2, 3 ... within the case
  at            timestamptz not null default now(),
  kind          text not null,             -- opened | evidence_added | draft_created | edited | approved | discarded | sent | reply_received | nudge_sent | escalated | flagged_stale | resolved | closed | note
  actor         text not null check (actor in ('agent', 'guardian', 'reporter', 'recipient', 'system', 'water_body_agent')),
  public        boolean not null default true,
  summary       text not null,             -- already redacted with redactPublic()
  data          jsonb,
  nonce         text not null,             -- random, so a private entry cannot be guessed from its hash
  payload_hash  text not null,             -- sha256 of the canonical entry
  prev_hash     text not null,             -- hash of the entry before it ('' for the first)
  hash          text not null,             -- sha256(prev_hash + payload_hash): see src/lib/ledger-hash.ts
  unique (case_id, seq)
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

-- River lines and other slow-moving geography, cached so public pages never wait on an external API.
create table if not exists geo_cache (
  key         text primary key,              -- e.g. flowlines:USGS-04193500:UM:60
  value       jsonb not null,
  source_url  text,
  fetched_at  timestamptz not null default now()
);

-- Things a guardian should look at that are not drafts: failed or held mail, rejected agent
-- messages, emergencies, suspected prompt injection.
create table if not exists desk_alerts (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('emergency', 'injection', 'agent_rejected', 'failed', 'held', 'source_down', 'send_failed')),
  water_body  text references water_bodies(slug),
  summary     text not null,                 -- no addresses
  ref_table   text,
  ref_id      text,
  created_at  timestamptz not null default now(),
  cleared_at  timestamptz,
  unique (kind, ref_table, ref_id)
);

-- Fixed-window counters for public endpoints. Keys are salted hashes, never raw addresses.
create table if not exists rate_limits (
  key           text not null,
  window_start  timestamptz not null,
  hits          integer not null default 0,
  primary key (key, window_start)
);

-- Development mail: used only when no Agentboxd key is configured. Nothing here leaves the machine.
create table if not exists local_mail (
  id            text primary key,
  inbox_id      text not null,
  direction     text not null check (direction in ('in', 'out')),
  from_address  text not null,
  to_addresses  text[] not null,
  subject       text not null default '',
  body_text     text not null default '',
  thread_id     text not null,
  in_reply_to   text,
  channel       text not null default 'email' check (channel in ('email', 'agent')),
  data          jsonb,
  headers       jsonb not null default '{}',
  idempotency_key text unique,
  at            timestamptz not null default now()
);
create index if not exists local_mail_inbox on local_mail (inbox_id, direction, at);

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
  ('sandbox_script', '"short"'),
  ('last_tick_at', 'null'),
  ('last_sensor_poll_at', 'null'),
  ('replay', 'null')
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

-- What still has to be done about a detected event. detect() reports each change once, so the work
-- is kept here until it has succeeded or been given up on.
create table if not exists event_tasks (
  anomaly_id  uuid not null,
  task        text not null check (task in ('alert', 'all_clear', 'investigate')),
  tries       integer not null default 0,
  tried_at    timestamptz,
  done_at     timestamptz,
  created_at  timestamptz not null default now(),
  primary key (anomaly_id, task)
);

-- Mail the sandbox regulator has dealt with. One row per message in its inbox.
create table if not exists sandbox_replies (
  message_id   text primary key,
  outbound_id  uuid unique references outbound_messages(id),  -- what it answers; null when refused
  reference    integer,                    -- the number in SBX-2026-0001, the same for a whole case
  done_at      timestamptz                 -- null while the answer is still on its way out
);

-- Who did what on the guardian desk. Never public.
create table if not exists guardian_actions (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  who     text not null,
  action  text not null,
  detail  jsonb,
  done    boolean not null default false   -- false: it was asked for and refused, or it failed
);
