# System design

The detail a builder needs: data model, pipelines, algorithms, routes, module contracts. The schema of record is `06_starter_kit/db/schema.sql`; the tested logic is in `06_starter_kit/src/lib/`.

## 1. Data model

```mermaid
erDiagram
    WATER_BODIES ||--o{ READINGS : "has (by usgs_site)"
    WATER_BODIES ||--o{ ANOMALIES : detects
    WATER_BODIES ||--o{ FACILITIES : "has upstream"
    WATER_BODIES ||--o{ INBOUND_MESSAGES : receives
    WATER_BODIES ||--o{ CASES : owns
    WATER_BODIES ||--o{ MEMORIES : remembers
    CASES ||--o{ OUTBOUND_MESSAGES : sends
    CASES ||--o{ CASE_EVENTS : "is told by"
    INBOUND_MESSAGES }o--o| CASES : "may open or update"
    ANOMALIES }o--o| CASES : "may open"
    WATER_BODIES ||--o{ A2A_EVENTS : "sends and receives"

    WATER_BODIES {
        text slug PK
        text kind
        text inbox_address
        text usgs_site
        timestamptz watch_until
    }
    READINGS {
        text site PK
        text param PK
        timestamptz t PK
        float v
        text source
    }
    ANOMALIES {
        uuid id PK
        text param
        timestamptz started_at
        float peak_value
        text context_label
        text source
    }
    INBOUND_MESSAGES {
        uuid id PK
        text provider_message_id UK
        text channel
        jsonb triage
        text status
    }
    CASES {
        uuid id PK
        text public_id UK
        text status
        jsonb findings
        int nudges_sent
        int escalation_level
        bool auto_nudge
        bool is_demo
    }
    OUTBOUND_MESSAGES {
        uuid id PK
        text intent
        text_array to_addresses
        text status
        text content_sha256
        text idempotency_key UK
    }
    CASE_EVENTS {
        bigint id PK
        timestamptz at
        text kind
        text actor
        bool public
    }
```

Rules the schema enforces:

- `inbound_messages.provider_message_id` is unique: a webhook delivered twice is stored once.
- `outbound_messages.idempotency_key` is unique and is also sent to Agentboxd as the `Idempotency-Key`, so a retry after a crash cannot send twice.
- `readings` and `anomalies` carry `source` (`live` or `replay`) in their keys. Replayed data can never overwrite or be mistaken for live data.
- `cases.reporter_hash` is a salted hash. The address itself lives only on the inbound row.

## 2. Inbound mail pipeline

Entry points: `POST /api/webhooks/agentboxd` (production) and a long-poll loop on `messages.wait` (local). Both call `ingest(providerMessageId, inboxId)`.

```
webhook handler
  raw = await request.text()
  if !verifyMailroomSignature(headers, raw, secret): return 401
  event = JSON.parse(raw)
  if event.type != "message.received": return 204
  void ingest(event.data.message_id, event.data.inbox_id)     // do not await
  return 204                                                   // within 2 s

ingest(messageId, inboxId)
  insert inbound_messages(provider_message_id=messageId, status='received') on conflict do nothing
  if no row inserted: return                                   // duplicate
  mail = agentboxd.fetchMessage(messageId)                     // content always from the API
  store from, subject, extracted_text, headers, attachments, channel, agent.verified
  if mail.withheld: status='held'; return                      // provider screening has not released it

  if channel == 'agent': return handleAgentMessage(mail)       // section 7
  if inbox is the sandbox regulator: return                    // handled by the sandbox responder

  triage = llm.triage(mail)                                    // MODEL_FAST, schema-validated
  status='triaged'

  switch triage.category
    abusive_or_spam, out_of_scope  -> status='ignored'; if injection_suspected: flag on guardian desk
    appreciation                   -> reply(short thanks) if shouldAutoReply
    recipient_reply                -> classifyReply(mail, case)  // section 5
    pollution_report, question     -> findings = investigate(mail, triage)   // MODEL_REASONING, tools
                                      status='investigated'
                                      if recommended_action == 'open_case': case = openCase(findings)
                                                                             draftComplaint(case)
                                      if recommended_action == 'emergency_referral': alertGuardianNow()
                                      reply = composeReply(findings, case, triage)
                                      if shouldAutoReply: queue(reply, intent='reply_to_reporter', requires_approval=false)
                                      status='answered'
```

Every model step is wrapped: validate output, retry once, else `status='failed'` with the error, visible on the guardian desk. The sweeper in the scheduler retries `received` and `triaged` rows older than 60 seconds, up to three attempts.

What the models see: the sender's domain only (never the address), the subject, the text with quoted history removed, an attachment summary, and for the investigator up to two images.

## 3. The investigator's tool loop

```
messages = [system(prompts/investigate.md), user(report text, triage summary, images)]
repeat up to 8 tool calls:
    resp = anthropic.messages.create(model=MODEL_REASONING, tools=TOOLS, messages)
    for each tool_use in resp:
        if name == 'submit_findings': return validate(findings, allowedUrls)
        result = runTool(name, input)            // adapters; each result carries source_url
        allowedUrls.add(result.source_url)
        messages.push(tool_result)
force tool_choice = submit_findings on the last turn
```

`validate` drops any cited statement whose `source_url` is not in `allowedUrls`, forces `emergency_referral` when triage said emergency, and refuses to open a case if no tool call succeeded.

Tool results are kept small: summaries and at most 24 points per series, never raw arrays.

## 4. Outbound: the only path to a send

```
dispatch(outboundId)
  row = load; require status == 'approved'
        (rows with requires_approval=false are approved by actor 'system' at creation)
  require settings.outbound_enabled
  require budget ok (automatic replies only)
  intent     = intentFrom(row)                      // reply_to_reporter | complaint | nudge | escalation | a2a_downstream
  recipients = resolveRecipients(intent, registry)  // src/lib/mail-safety.ts
  assertRecipientsAllowed(row.to_addresses, intent, registry)
  require sha256(canonical(row.to_addresses, row.subject, row.body_text)) == row.content_sha256
  status = 'sending'
  agentboxd.send or reply (idempotencyKey = row.idempotency_key, type/data for agent messages)
  status = 'sent'; provider_message_id; sent_at
  append case_event
```

`canonical` is `JSON.stringify({ to: sorted lower-cased addresses, subject, body })`.

Approval (`POST /api/guardian/outbound/:id/approve`) sets `approved_by`, `approved_at` and recomputes `content_sha256` from the text as shown to the guardian. Any later edit resets the row to `awaiting_approval`.

No other function calls the mail adapter's send or reply, with one isolated exception: the sandbox regulator responder (section 9), which sends only from the sandbox inbox to our own river inboxes and refuses anything else. A grep-based test asserts both facts.

## 5. Replies from recipients and the follow-up ladder

`classifyReply` (MODEL_FAST, `prompts/classify-reply.md`) returns one of `auto_ack`, `acknowledgment`, `referral`, `substantive`, `closure`, and the case row is updated. Each scheduler tick then asks the tested function:

```ts
nextAction(timeline, now(), policy)  // src/lib/followup.ts
// -> none | nudge (requiresApproval?) | escalate (always approval) | flag_stale | guardian_review
```

| Result | Scheduler does |
|---|---|
| `nudge` | Compose with `write_nudge`; create an outbound row with the previous recipients; send at once if `requiresApproval` is false, else queue for the guardian. Increment `nudges_sent` on send |
| `escalate` | Compose a short cover note plus the original complaint; recipients from the next registry rung; always queued for approval. Increment `escalation_level` on send |
| `flag_stale` | Set `stale_flagged`; add a public ledger event |
| `guardian_review` | Set status `responded`; surface on the desk |
| `none` | Nothing; `nextCheckAt` is stored for display |

**Two clocks, used consistently.**

- `now()` from `src/lib/clock.ts` is real time plus `settings.demo_clock_offset_seconds`. It is used for follow-up decisions and for stamping the case timeline (`sent_at`, `last_outbound_at`, `last_inbound_at`) and ledger events, so the ladder's arithmetic always compares like with like.
- `realNow()` is used for sensor polling, staleness checks and anything compared with a data provider's timestamps. Sensor readings always keep the timestamps USGS gave them.

When the offset is non-zero every page shows the DEMO CLOCK banner, and every ledger event written under an offset records it (`data.demo_clock_offset_seconds`) and is displayed with a small "demo clock" mark. Nothing simulated is ever shown without that mark.

## 6. Sensing and detection

Scheduler tick every 30 seconds; the sensor step runs when 15 minutes have passed since the last poll.

```
for each river with a gauge:
    latest = usgs.getLatest(site)                      // one call, all parameters
    upsert readings (source='live')
    for each of DO, pH, turbidity, conductance:
        series = readings for the last 8 days
        if sensorFault(series, rule, realNow).suspect: mark; continue
        events = scan(series, rule)                    // src/lib/anomaly.ts
        upsert anomalies by (water_body, param, started_at, source)
        for each newly opened event:
            precip = weather.total(lat, lon, 24 h before event start)
            ctx = classifyContext(event, dischargeSeries, precip)
            store context
            if ctx.action == 'log': nothing more
            if ctx.action in ('review', 'investigate'): sendDownstreamAlert(event, ctx)      // section 7
            if ctx.action == 'investigate': findings = investigate(anomaly); maybe open case + draft
        for each event that just closed: optional all_clear downstream
```

On first boot the scheduler backfills 8 days per parameter so the baseline exists.

Detection defaults (all in `DEFAULT_RULES` and `DetectOptions`):

| Setting | Value | Why |
|---|---|---|
| Baseline | Median and scaled MAD of the trailing 7 days | Robust to spikes and to earlier events |
| Guard | Exclude the 6 hours before each reading | An event cannot raise its own baseline |
| Threshold | Robust z of 4 or more, in the parameter's worrying direction | Rare under normal variation, including the daily oxygen cycle |
| Persistence | 3 consecutive readings (45 minutes) to open, 4 normal readings to close | One bad reading is not an event |
| Frozen baseline | While an event is open | A long event cannot become "the new normal" |
| Extra guards | Turbidity must also be 3 times the median and 15 FNU above it; conductance 150 µS/cm; oxygen 1 mg/L; pH 0.4 | Large z on a very quiet baseline is not a real event |
| Screening thresholds | Dissolved oxygen below 4.0 mg/L; pH outside 6.5 to 9.0 | Commonly used aquatic-life screening values. Defaults for triage, not regulatory determinations; confirm the applicable state criteria before any real use |
| Plausibility | Values outside physical ranges ignored (covers sentinel values such as -999999) | Sensor errors |

Context labels (`classifyContext`):

| Label | When | Action |
|---|---|---|
| `storm_explained` | Turbidity up, or conductance down, with discharge at 1.5 times its 7-day median or more, or risen 25% in 6 hours, or 5 mm of rain in 24 hours | Log only |
| `possible_road_salt` | Conductance up in November to March with some melt or rain | Review |
| `storm_associated` | Oxygen or pH excursion in wet conditions (oxygen sags after rain can accompany sewer overflows) | Review |
| `unexplained` | Flow steady and no significant rain | Investigate |

## 7. Agent-to-agent alerts

Sender (`src/agent/a2a.ts`): build the payload below, resolve recipients with intent `a2a_downstream` (registry only), send through `dispatch` with `type: 'event'` and `data: payload`. No approval is needed because recipients are our own registered inboxes and the payload cannot trigger outbound mail.

```json
{
  "schema": "rivermouth.a2a/v1",
  "type": "upstream_anomaly",
  "from_body": "cuyahoga",
  "parameter": { "code": "63680", "name": "Turbidity", "unit": "FNU" },
  "direction": "high",
  "peak_value": 143.0,
  "baseline_median": 14.2,
  "started_at": "2026-12-25T08:30:00Z",
  "context_label": "unexplained",
  "data_status": "provisional",
  "data_source": "live",
  "gauge": { "usgs": "USGS-04208000", "km_to_mouth": 21 },
  "eta_hours": { "low": 6, "high": 19, "method": "distance / assumed mean velocity of 0.3 to 1.0 m/s; a rough guide only" },
  "case_url": "https://<app>/cases/CUY-2026-0002"
}
```

Arrival window: `km_to_mouth * 1000 / velocity / 3600` for 1.0 and 0.3 m/s. For 21 km that is about 6 to 19 hours. It is deliberately labelled a rough guide; when `km_to_mouth` is unknown the field is null.

Receiver (`handleAgentMessage`): accept only if all three hold.

1. `mail.channel == 'agent'` and `mail.agent.verified == true`.
2. The sender address is the `inbox_address` of a registered water body that lists this body as downstream.
3. `mail.data` parses against the Zod schema for `rivermouth.a2a/v1`.

On acceptance: insert `a2a_events`, set `water_bodies.watch_until` to the end of the arrival window (or 24 hours), add a memory, and show it on the body's page and the network page. The receiver sends nothing back: the sender already gets a per-recipient delivery status from Agentboxd's send response, and a receiving agent that cannot send is one less thing to secure. On rejection: log and show on the guardian desk. Mail that merely claims to be from a river arrives on the `email` channel and goes through normal triage as public mail.

`data_source: "replay"` alerts are displayed with the REPLAY label and do not change `watch_until`.

## 8. Replay

Purpose: demonstrate detection on real events when the live river is quiet.

1. `scripts/find-events.ts` pulls up to 12 months of archived 15-minute data per parameter (month-sized requests, cached to disk), plus discharge and historical precipitation, runs `scan` and `classifyContext`, and prints a ranked list of events with their labels.
2. Pick two: one `storm_explained` (to show restraint) and the most interesting `unexplained` or `storm_associated` one. If the archive has no unexplained event, say so in the demo and show the storm and review cases. Do not manufacture one.
3. `scripts/replay.ts --save` writes each as `fixtures/replay/<slug>-<date>.json`: all parameters, discharge and precipitation from 8 days before the event to one day after.
4. The guardian's **Replay** control loads a fixture into `readings` with `source='replay'` and steps a replay cursor through it at about one day per ten seconds, running the same detection code. Everything it produces carries `source='replay'` or `is_demo=true`.
5. While a replay is loaded for a river, that river's page shows the replay series under a full-width banner: **REPLAY of archived USGS data from <dates>**.

## 9. The sandbox regulator

A fourth Agentboxd inbox, display name "SANDBOX regulator (demo inbox, not a real agency)". With `SANDBOX_REGULATOR_AUTOREPLY=true` the scheduler answers mail that arrives there using `fixtures/emails/sandbox-regulator-script.json`. The `short` script (for the video) sends a machine receipt to the complaint and a substantive reply to the first nudge. The `full` script (for testing) sends a receipt, a human-style acknowledgment to the first nudge, a substantive reply to the second, and a referral to an escalation. The responder lives in one file, sends only from the sandbox inbox to our own river inboxes, and is the single send path outside `dispatch()`. Every scripted reply starts with the label line `[SANDBOX REPLY: simulated for demonstration, not from a real agency]`. These replies arrive in the river's inbox as ordinary email and go through the real classification path.

## 10. HTTP routes

| Route | Method | Auth | Purpose |
|---|---|---|---|
| `/api/webhooks/agentboxd` | POST | HMAC signature | Receive mail events |
| `/api/cron/tick` | POST | `CRON_SECRET` header | Run one scheduler pass |
| `/api/health` | GET | none | `{ db, lastTickAt, lastSensorPollAt, outboundEnabled }` with no secrets |
| `/api/rivers/[slug]/vitals` | GET | none | Latest readings and sparkline series |
| `/api/rivers/[slug]/map` | GET | none | GeoJSON: flowlines, gauge, dischargers |
| `/api/guardian/login` | POST | passcode | Issues an httpOnly, secure, same-site session cookie |
| `/api/guardian/outbound/[id]` | PATCH | session | Edit a draft (resets approval) |
| `/api/guardian/outbound/[id]/approve` | POST | session | Approve and queue for dispatch |
| `/api/guardian/outbound/[id]/discard` | POST | session | Cancel with a reason |
| `/api/guardian/cases/[id]` | PATCH | session | Resolve, close, toggle `auto_nudge` |
| `/api/guardian/settings` | PATCH | session | Kill switch, budgets |
| `/api/guardian/replay` | POST | session, `DEMO_CONTROLS` | Load or clear a replay fixture |
| `/api/guardian/clock` | POST | session, `DEMO_CONTROLS` | Set the demo clock offset |

Public pages are server-rendered from the database; they never call a model or an external API on request.

## 11. Module contracts

```ts
// src/adapters/usgs.ts
getSite(site: string): Promise<{ name: string; lat: number; lon: number; huc8: string | null }>;
getLatest(site: string): Promise<{ param: string; t: string; v: number; unit: string; approval: string | null }[]>;
getSeries(site: string, param: string, start: Date, end: Date): Promise<Reading[]>;   // pages until done
sourceUrl(site: string): string;   // public monitoring-location page, used as the citation

// src/adapters/nldi.ts
upstreamDischargers(site: string, km: number): Promise<{ npdesId: string; name: string; lat: number; lon: number; comid: string | null; uri: string | null }[]>;
flowlines(site: string, mode: 'UM' | 'UT' | 'DM', km: number): Promise<GeoJSON.FeatureCollection>;

// src/adapters/echo.ts
compliance(npdesIds: string[]): Promise<Record<string, { status: string | null; quartersInNonCompliance: number | null; significant: boolean | null; reportUrl: string }>>;
effluentSummary(npdesId: string): Promise<{ exceedances: { parameter: string; period: string; pctOver: number | null }[]; reportUrl: string }>;

// src/adapters/weather.ts
precipitation(lat: number, lon: number, start: Date, end: Date): Promise<{ t: string; mm: number }[]>;

// src/adapters/agentboxd.ts   (the ONLY file that imports the 'agentboxd' package)
ensureInbox(clientId: string, username: string, displayName: string): Promise<{ id: string; address: string }>;
ensureWebhook(url: string): Promise<{ id: string; secret?: string }>;
fetchMessage(id: string): Promise<InboundMail>;
waitForMail(inboxId: string, timeoutSec: number): Promise<InboundMail | null>;
listRecent(inboxId: string, since: Date): Promise<{ id: string }[]>;
fetchAttachment(id: string): Promise<{ bytes: Uint8Array; contentType: string }>;
send(inboxId: string, msg: OutboundMail, idempotencyKey: string): Promise<{ id: string }>;   // called only from dispatch()
reply(inboxId: string, inReplyTo: string, msg: OutboundMail, idempotencyKey: string): Promise<{ id: string }>;

// src/lib/llm.ts   (the ONLY file that imports '@anthropic-ai/sdk')
structured<T>(opts: { purpose: string; model: 'fast' | 'reasoning'; system: string; user: ContentBlock[]; tool: ToolDef; schema: ZodType<T> }): Promise<T>;
toolLoop<T>(opts: { purpose: string; system: string; user: ContentBlock[]; tools: ToolDef[]; run: ToolRunner; final: string; schema: ZodType<T>; maxCalls: number }): Promise<T>;
```

## 12. Budgets and limits

| Resource | Limit | Enforcement |
|---|---|---|
| Automatic replies | 60 a day by default; 5 per sender per day | `shouldAutoReply`, `settings.daily_auto_reply_budget`. Sits under Agentboxd's free cap of 100 sends a day with room for approved case mail |
| Agentboxd burst | 20 sends per 5 minutes on the free plan | Dispatcher sends at most one message every 20 seconds |
| Model spend | `settings.daily_llm_budget_usd` | Every call logged to `llm_usage` with an estimate from per-token prices kept in config. Take the prices from Anthropic's current price list; do not hard-code a guess |
| Model work per report | About 30,000 input and 3,500 output tokens (one triage, up to eight investigator turns, one or two compositions) | Tool results kept compact; investigator capped at 8 calls |
| USGS calls | One `latest-continuous` call per gauge per 15 minutes, plus small incremental series reads | A free API key raises the rate limit; responses cached in `readings` |
| ECHO and NLDI | Fetched at seed time and refreshed daily | Served from the `facilities` cache |

## 13. Observability

- Structured log line per pipeline step with the inbound id, purpose, duration and outcome. No email bodies or addresses in logs.
- `/api/health` for uptime checks.
- The guardian desk shows failed messages, held messages, rejected agent messages and today's budgets. For a two-week unattended run that page is the monitoring.

## 14. Configuration

Everything environment-specific is in `.env` (see `.env.example`), everything river-specific is in `config/rivers.json`, everything the model is told is in `prompts/*.md`. Adding a river is: one registry entry, run `provision`, run `seed`.
