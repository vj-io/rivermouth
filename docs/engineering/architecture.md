# Architecture

One deployable service, one database, four public data sources, one mail provider, one model provider. Built to be finished in two days and to survive two weeks of judging unattended.

## 1. System context

```mermaid
flowchart TB
    subgraph People
        R["Reporter<br/>(any email client)"]
        G["Guardian<br/>(browser)"]
        V["Public / judges<br/>(browser)"]
        X["Regulator<br/>(sandbox inbox in demo)"]
    end

    subgraph Rivermouth["Rivermouth (one Next.js service on Deployxa)"]
        WEB["Web pages + API routes"]
        PIPE["Mail pipeline<br/>triage, investigate, compose"]
        SCHED["Scheduler<br/>sensors, detection, follow-ups"]
        SAFE["Safety core<br/>recipients, approval, budgets"]
    end

    DB[("PostgreSQL")]
    AB["Agentboxd<br/>inboxes, webhooks,<br/>agent-to-agent"]
    LLM["Anthropic API<br/>Claude"]
    USGS["USGS Water Data API<br/>15-min sensor readings"]
    NLDI["USGS NLDI<br/>river network trace"]
    ECHO["EPA ECHO<br/>permits and compliance"]
    WX["Open-Meteo<br/>precipitation"]

    R -- email --> AB
    X -- email --> AB
    AB -- "webhook (signed)" --> WEB
    WEB --> PIPE
    PIPE --> SAFE
    SCHED --> SAFE
    SAFE -- "send / reply" --> AB
    AB -- email --> R
    AB -- email --> X
    G -- HTTPS --> WEB
    V -- HTTPS --> WEB
    PIPE --> LLM
    PIPE --> USGS
    PIPE --> NLDI
    PIPE --> ECHO
    PIPE --> WX
    SCHED --> USGS
    SCHED --> WX
    WEB --> DB
    PIPE --> DB
    SCHED --> DB
```

## 2. Inside the service

```mermaid
flowchart LR
    subgraph app["src/app (routes)"]
        PUB["Public pages<br/>/, /rivers, /cases, /network, /about"]
        GD["/guardian + /api/guardian/*"]
        WH["/api/webhooks/agentboxd"]
        CR["/api/cron/tick"]
        HL["/api/health"]
    end

    subgraph agent["src/agent"]
        TRI["triage"]
        INV["investigate<br/>(tool loop)"]
        COM["compose"]
        CLS["classify-reply"]
        A2A["a2a"]
        PL["pipeline<br/>(orchestrates)"]
    end

    subgraph lib["src/lib (pure, tested)"]
        AN["anomaly"]
        FU["followup"]
        MS["mail-safety"]
        CK["clock, budget, llm"]
    end

    subgraph adapters["src/adapters"]
        AU["usgs"]
        ANL["nldi"]
        AE["echo"]
        AW["weather"]
        AM["agentboxd"]
    end

    SCH["src/scheduler/tick"]
    DBL["src/db"]

    WH --> PL
    CR --> SCH
    PL --> TRI --> INV --> COM
    PL --> CLS
    SCH --> AN
    SCH --> FU
    SCH --> A2A
    INV --> AU
    INV --> ANL
    INV --> AE
    INV --> AW
    COM --> MS
    A2A --> MS
    GD --> MS
    MS --> AM
    PL --> DBL
    SCH --> DBL
    PUB --> DBL
    GD --> DBL
```

The dependency rule: `lib` depends on nothing; `adapters` depend only on `lib`; `agent` and `scheduler` depend on `adapters`, `lib` and `db`; routes depend on everything. Only `mail-safety` may hand a recipient list to the mail adapter.

## 3. Deployment

```mermaid
flowchart LR
    DEV["Laptop<br/>Claude Code"] -- "git push" --> GH["GitHub<br/>public repo"]
    DEV -- "MCP: create_deployment,<br/>set_environment, logs, readiness" --> DX
    GH -- "build from repo" --> DX["Deployxa<br/>1 container, 512 MB<br/>HTTPS *.deployxa.online"]
    DX --> PG[("Postgres<br/>Neon free tier,<br/>or Deployxa managed on Pro")]
    AB["Agentboxd"] -- "webhook POST" --> DX
    DX -- "REST" --> AB
    DX -- "REST" --> ANT["Anthropic API"]
    DX -- "REST" --> GOV["USGS / NLDI / ECHO / Open-Meteo"]
    UP["Uptime pinger<br/>(optional)"] -- "GET /api/health<br/>POST /api/cron/tick" --> DX
```

One container runs the web server, the webhook receiver and an in-process scheduler (started once from Next.js `instrumentation.ts` when `RUN_SCHEDULER=true`). The same tick is also exposed at `POST /api/cron/tick` behind `CRON_SECRET`, so any external scheduler can drive it if the in-process one is ever in doubt.

## 4. Technology choices and why

| Choice | Why | Rejected alternative |
|---|---|---|
| **One Next.js app** (App Router, TypeScript) | One repo, one deploy, pages and API together. Claude Code is very reliable with it. Deployxa detects it | Separate Python backend: two services to deploy and keep alive, for no gain at this scale |
| **Long-lived container, in-process scheduler** | Deployxa runs containers, so a timer and a webhook receiver can live in the same process. No queue service | Serverless functions plus a queue: more moving parts, cold starts on webhooks |
| **PostgreSQL + Drizzle** | Real constraints (unique ids give idempotency for free), JSON columns for findings, survives redeploys | SQLite file: a redeploy may wipe it. A document store: weaker guarantees |
| **Neon free Postgres by default** | Deployxa's managed databases are on its paid Pro plan | Paying for Pro is optional and makes the Deployxa story tidier |
| **Agentboxd webhooks (envelope mode) + fetch by id** | Fast acknowledgment, and message content always comes from an authenticated API call, not from a webhook body | Polling only: slower replies. Full-payload webhooks: larger trusted surface |
| **`messages.wait` long-poll for local dev** | Needs no public URL or tunnel | A tunnel: one more thing to break at 2 a.m. |
| **Anthropic API, two models** | A fast model for triage and classification, a stronger one for investigation and drafting. Tool use gives structured output | One model for everything: slower and more expensive. Free-text parsing: brittle |
| **Deterministic pipeline with model steps**, not a free-roaming agent | Every run takes the same path, so the demo is repeatable and failures are local. The only loop is the investigator's bounded tool loop (8 calls) | A single autonomous agent with a send-email tool: impossible to make safe in two days |
| **Pure, tested core in `src/lib`** | The parts that must be right (who gets mail, when to follow up, what counts as an anomaly) have no I/O and 46 tests | Trusting integration tests alone |
| **MapLibre GL with a key-less basemap** | No account, no key, no bill | Commercial map SDKs |
| **Passcode for the guardian desk** | One guardian in the demo. A session cookie from a long random passcode is enough | An auth vendor: an afternoon of work that no judge will see |
| **Replay of archived data** | December is quiet. Real events from the archive demonstrate detection without inventing anything | Fabricated spikes: dishonest, and judges can tell |

## 5. Key design decisions (ADR summary)

| # | Decision | Consequence |
|---|---|---|
| ADR-1 | **Recipients are resolved, never generated.** | Prompt injection cannot redirect mail. Adding a recipient class means editing the registry and `mail-safety.ts`, on purpose |
| ADR-2 | **Our database is the source of truth for drafts and approvals**; Agentboxd Drafts is an optional mirror. | The approval gate works on any Agentboxd plan. Costs us a table |
| ADR-3 | **Approval binds to a content hash.** | What was approved is exactly what is sent. Any edit needs re-approval |
| ADR-4 | **Sandbox regulator by default.** | The full loop is demonstrable without touching a real office. Going live is deliberate |
| ADR-5 | **Weather-first classification happens in code, not in the model.** | Cheap, deterministic, testable. The model explains; it does not decide whether it rained |
| ADR-6 | **An app clock with an explicit, always-labelled demo offset**, separate from the real clock used for sensor data. | Follow-ups can be shown in a three-minute video. Sensor timestamps are never altered, and anything stamped under an offset is marked |
| ADR-7 | **Probe external APIs first and code against saved fixtures.** | Adapters match reality on the day, not documentation from memory. Tests run offline |
| ADR-8 | **Agent-to-agent payloads are versioned data** (`rivermouth.a2a/v1`), validated, and can only raise attention. | Water bodies cannot command each other. Safe to extend |
| ADR-9 | **Fail to "unavailable", never to invented values.** | A dead data source makes a page duller, not wrong |

## 6. Failure modes

| Failure | Behaviour |
|---|---|
| USGS API down or slow | Pages show the last good reading with its time and "unavailable". Detection skips the tick. Investigator says the sensors could not be read and still replies |
| ECHO or NLDI down | Upstream-discharger list served from the `facilities` cache with its fetch date |
| Anthropic API error | One retry with backoff. Then the message is marked `failed` and listed on the guardian desk. A sweeper retries later |
| Model returns invalid structure | One retry. Then `failed`. Nothing is sent |
| Webhook delivered twice | Unique `provider_message_id` makes the second a no-op |
| Webhook missed entirely | The scheduler also lists recent messages each tick and ingests any it has not seen |
| Container restarts mid-pipeline | Rows left in `received` or `triaged` for over a minute are retried by the sweeper. Sends carry idempotency keys, so nothing is sent twice |
| Daily send cap reached | Replies queue; inbound mail is still stored; the site shows a notice |
| Model budget reached | Same, with a "resting" notice |
| Guardian away | Drafts wait. Nothing sends itself to a third party |

## 7. Security summary

- Webhook requests are verified with HMAC over the raw body and a 300-second window before anything is parsed.
- All secrets are environment variables set through Deployxa. The Agentboxd key is scoped to what is needed (send, read, manage inboxes, manage webhooks).
- `/guardian` and `/api/guardian/*` require a session cookie issued for the passcode; `/api/cron/tick` requires `CRON_SECRET`.
- Model inputs never include full email addresses. Model outputs never become recipients, URLs to fetch, or code.
- Public pages render only redacted text and never raw email bodies.
- Details and the threat table: `02_product/safety-ethics-guardrails.md`.

## 8. What scales and what does not

The design handles tens of water bodies and hundreds of emails a day on one small container. Beyond that: move the scheduler to a worker service, add a proper job queue, and shard polling by body. None of that is needed for the hackathon, and none of it changes the model above.
