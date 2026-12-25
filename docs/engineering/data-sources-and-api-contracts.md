# Data sources and API contracts

Each external dependency: what it is for, how to call it, what comes back, how it fails, and what to do then.

**Read this first.** Two kinds of statement appear below.

- **VERIFIED**: read from the provider's own documentation or product page on 24–25 December 2026.
- **EXPECTED**: taken from documentation of the service's design or from prior knowledge of the API, **not** confirmed against a live response. The USGS and EPA data endpoints refuse automated readers that are not the caller's own, so they could not be exercised while this package was written.

`06_starter_kit/scripts/probe-apis.mjs` calls every EXPECTED endpoint from your machine, saves the real responses to `fixtures/api/`, and reports which expectations held. Run it before writing an adapter. Write each adapter against its fixture.

---

## 1. USGS Water Data API: sensor readings

**Purpose.** Latest and recent 15-minute readings for each gauge.

**Status.** The old WaterServices API (`waterservices.usgs.gov`) is being switched off on 22 February 2027 and has had degraded service since November 2026 (VERIFIED: [USGS bulletin](https://content.govdelivery.com/accounts/USDOIGS/bulletins/42b03d7)). Use only the new API.

| | |
|---|---|
| Base | `https://api.waterdata.usgs.gov/ogcapi/v1` (VERIFIED: [landing page](https://api.waterdata.usgs.gov/ogcapi/v1/)) |
| Style | OGC API Features: `/collections/{id}/items`, GeoJSON responses |
| Collections used | `latest-continuous`, `continuous`, `monitoring-locations`, `time-series-metadata` (VERIFIED: collection ids) |
| Auth | Works without a key at a low rate limit; a free key from `https://api.waterdata.usgs.gov/signup/` raises it. Pass as `api_key=` query parameter or `X-Api-Key` header (EXPECTED) |
| Site id format | `USGS-04208000` (EXPECTED; matches the public monitoring-location pages) |

**Calls (EXPECTED)**

```
GET /collections/latest-continuous/items?f=json&monitoring_location_id=USGS-04208000&limit=100
GET /collections/continuous/items?f=json&monitoring_location_id=USGS-04208000&parameter_code=63680&time=P7D&limit=10000
GET /collections/continuous/items?f=json&monitoring_location_id=USGS-04208000&parameter_code=00300&time=2026-06-01T00:00:00Z/2026-06-30T23:59:59Z&limit=10000
GET /collections/monitoring-locations/items?f=json&id=USGS-04208000
```

`time` accepts an ISO 8601 duration (`P7D`, `PT36H`), an instant, or an interval `start/end` (EXPECTED). If more rows exist than `limit`, the response carries a `links` entry with `rel: "next"`; follow it until absent.

**Fields used from each feature's `properties` (EXPECTED)**

| Field | Meaning |
|---|---|
| `monitoring_location_id` | `USGS-04208000` |
| `parameter_code` | See table below |
| `time` | ISO timestamp (UTC) |
| `value` | String or number; parse to float; may be null |
| `unit_of_measure` | For display |
| `approval_status` | `Provisional` or `Approved` |
| `qualifier` | Flags such as ice-affected or equipment malfunction; if present, treat the reading as suspect |

**Parameter codes** (standard USGS codes)

| Code | Parameter | Unit |
|---|---|---|
| `00060` | Discharge | ft³/s |
| `00065` | Gage height | ft |
| `00010` | Water temperature | °C |
| `00095` | Specific conductance | µS/cm at 25 °C |
| `00300` | Dissolved oxygen | mg/L |
| `00400` | pH | standard units |
| `63680` | Turbidity | FNU |

**Demo gauges**

| Gauge | What it measures (VERIFIED from USGS station pages) |
|---|---|
| `USGS-04208000` Cuyahoga River at Independence OH. 41.3953, -81.6298. HUC 04110002. 707 mi² | Stage, discharge, temperature, conductance, pH, dissolved oxygen, turbidity at 15-minute intervals |
| `USGS-04193490` Maumee River near Waterville OH | The same, plus orthophosphate; chlorophyll and phycocyanin seasonally |

**Failure and fallback**

| Problem | Do |
|---|---|
| A parameter is missing from `latest-continuous` for a gauge | The probe lists what is there. Drop that vital card for that river; do not substitute |
| `time=P7D` rejected | Try an explicit interval. The probe tries both `time` and `datetime` |
| Rate limited (HTTP 429) | Add the API key; back off; serve from the `readings` cache |
| The whole new API is unreachable on the day | Last resort only: the legacy `https://waterservices.usgs.gov/nwis/iv/?format=json&sites=04208000&parameterCd=00300,00400,63680,00095,00060&period=P7D`, which may be degraded. Record the switch in `docs/DECISIONS.md` |
| A gauge's water-quality sonde is offline for the season | Swap the river's `site.usgs` in the registry for another gauge with a sonde. The architecture does not care which |

**Attribution.** Show "Data: U.S. Geological Survey. Provisional data, subject to revision" wherever readings appear, with a link to the gauge's public page: `https://waterdata.usgs.gov/monitoring-location/USGS-04208000/`. That page is also the `source_url` cited in findings.

---

## 2. USGS NLDI: what is actually upstream

**Purpose.** Walk the river network from the gauge to find permitted dischargers that are hydrologically upstream (not merely nearby), and to draw the river on the map.

| | |
|---|---|
| Base | `https://api.water.usgs.gov/nldi/linked-data` (VERIFIED) |
| Feature sources | Include `nwissite` (USGS surface-water sites) and **`npdes` ("NPDES Facilities that Discharge to Water")** (VERIFIED: [source list](https://api.water.usgs.gov/nldi/linked-data)) |
| Navigation pattern | `/{featureSource}/{featureID}/navigation/{mode}/{dataSource}?distance={km}` with modes `UM` upstream main stem, `UT` upstream with tributaries, `DM` downstream main stem (VERIFIED: [docs](https://api.water.usgs.gov/docs/nldi/navigation/)) |
| Auth | None |

**Calls**

```
GET /nwissite/USGS-04208000/navigation/UT/npdes?distance=60        # dischargers upstream, with tributaries
GET /nwissite/USGS-04208000/navigation/UM/flowlines?distance=60    # main-stem line for the map
GET /nwissite/USGS-04208000/navigation/DM/flowlines?distance=40    # downstream to the lake
```

**Response.** GeoJSON `FeatureCollection`. For linked-data sources each feature has point geometry and properties including `identifier`, `name`, `uri`, `comid`, `source`, `sourceName` (EXPECTED field names). For `npdes`, `identifier` is expected to be the NPDES permit id and `uri` a link to EPA's public facility page. Confirm in the fixture.

**Failure and fallback.** If the `npdes` navigation returns nothing or errors: fall back to ECHO's search by bounding box or by 8-digit HUC (section 3) and label the list "permitted dischargers in the watershed" rather than "upstream". Say which method was used on the page; the distinction is real.

---

## 3. EPA ECHO: permits and compliance

**Purpose.** For each upstream discharger: is it in non-compliance, how often, and where is the public report.

| | |
|---|---|
| Docs | [ECHO web services](https://echo.epa.gov/tools/web-services) (VERIFIED: REST-like GET services, output XML/JSON/JSONP; a facility search for Clean Water Act dischargers, a Detailed Facility Report service, and Effluent Charts services with endpoints `get_summary_chart`, `get_effluent_chart`, `download_effluent_chart`) |
| Base | `https://echodata.epa.gov/echo` (EXPECTED) |
| Auth | None (EXPECTED) |

**Calls (EXPECTED; the probe tries the first two)**

```
# Facilities in a bounding box (returns facilities, or clusters when there are many)
GET /cwa_rest_services.get_facility_info?output=JSON&p_c1lon=-81.98&p_c1lat=40.95&p_c2lon=-81.28&p_c2lat=41.45&p_act=Y

# Facilities by 8-digit watershed: returns a QueryID, then page through rows
GET /cwa_rest_services.get_facilities?output=JSON&p_huc=04110002&p_act=Y
GET /cwa_rest_services.get_qid?output=JSON&qid={QueryID}&pageno=1

# Facilities by permit id (comma-separated), to enrich the NLDI list
GET /cwa_rest_services.get_facility_info?output=JSON&p_pid=OH0000000,OH0000001

# Effluent limit exceedances for one permit
GET /eff_rest_services.get_summary_chart?output=JSON&p_id={NPDES_ID}
```

**Fields to look for in facility rows (EXPECTED names; map from the fixture)**

| Likely field | Use |
|---|---|
| `CWPName` | Facility name |
| `SourceID` | NPDES permit id |
| `FacLat`, `FacLong` | Map position |
| `CWPPermitStatusDesc` | Permit status |
| `CWPSNCStatus` | Significant non-compliance flag or description |
| `CWPQtrsWithNC` | Quarters with non-compliance in the last three years |
| `CWPCurrentViol` or similar | Current violation flag |

Public report link for citations: `https://echo.epa.gov/detailed-facility-report?fid={id}` (EXPECTED; prefer the `uri` NLDI returns if present).

**Wording rule.** Whatever these fields say, the interface and every letter present them as "the public record shows…". ECHO itself warns that data can be incomplete or contain errors, and federal auditors have said the same ([GAO-21-290](https://www.gao.gov/products/gao-21-290)). Never translate a flag into "this facility is polluting".

**Failure and fallback.** If ECHO is unreachable or its shape differs beyond a quick fix: show the NLDI list without compliance detail, each with its public report link, and say "compliance detail unavailable". The investigator can still cite the facility's presence upstream. This degrades the demo slightly and breaks nothing.

---

## 4. Open-Meteo: precipitation

**Purpose.** "Was it raining?" for the 24 hours before an event, and historical rain for replay.

| | |
|---|---|
| Forecast and recent | `https://api.open-meteo.com/v1/forecast?latitude=41.3953&longitude=-81.6298&hourly=precipitation&past_days=3&forecast_days=1&timezone=UTC` |
| Historical | `https://archive-api.open-meteo.com/v1/archive?latitude=…&longitude=…&start_date=2026-06-01&end_date=2026-06-10&hourly=precipitation&timezone=UTC` |
| Response | `hourly.time[]` and `hourly.precipitation[]` (mm) |
| Auth | None for non-commercial use. Check their terms before any commercial use |

Status: EXPECTED (widely used and stable; the probe confirms it). If it fails, `classifyContext` runs on discharge alone and says so in its rationale.

---

## 5. Agentboxd: mail

All VERIFIED from Agentboxd's documentation unless marked.

| | |
|---|---|
| Base | `https://api.agentboxd.com`, `Authorization: Bearer <key>` |
| SDK | `npm install agentboxd`; `new Agentboxd()` reads `AGENTBOXD_API_KEY` |
| Key scope | Create one key with the permissions for sending, reading, managing inboxes and managing webhooks. Presets exist (`full`, `send_read`, `manage_inboxes`, …) |

**Calls the app makes**

| Need | Call |
|---|---|
| Create or find an inbox | `mr.inboxes.create({ username: 'cuyahoga', display_name: 'Cuyahoga River (Rivermouth agent)', client_id: 'rivermouth-cuyahoga' })` returns `{ id, address }`. Use the returned address; the username may not be available |
| Register the webhook | `mr.webhooks.create({ url, events: ['message.received'], payload: 'envelope' })`; store the signing secret |
| Verify a webhook | Headers `X-Mailroom-Timestamp`, `X-Mailroom-Signature`; HMAC-SHA256 hex of `"<timestamp>.<raw body>"`; 300 s window. `verifyWebhook()` from the SDK, or `verifyMailroomSignature()` in the starter kit |
| Read a message | `GET /v1/messages/:id` (SDK method name to confirm on first use) |
| Local development | `mr.messages.wait(inboxId, { timeout: 60 })` |
| Catch-up | `mr.messages.list(inboxId, { direction: 'inbound' })` |
| Reply in thread | `mr.messages.reply(inboxId, messageId, { text, html }, { idempotencyKey })` |
| New message | `mr.messages.send(inboxId, { to, subject, text, html, attachments }, { idempotencyKey })` |
| Agent-to-agent | `mr.messages.send(inboxId, { to: ['lake-erie@…'], subject, text, type: 'event', data: {...} })`; receiver checks `message.channel === 'agent' && message.agent.verified` |
| Attachment bytes | `GET /v1/attachments/:id` |

**Envelope webhook body.** Top level `id`, `type`, `created_at`, `data`; in envelope mode `data` carries `inbox_id`, `thread_id`, `message_id`, `from`, `to`, `subject`, `labels`, `received_at`. Log the first real one to `fixtures/agentboxd/` and code against it.

**Limits on the free plan.** 10 inboxes; 3,000 emails a month; 100 sends a day; 20 sends per 5 minutes; 10,000 agent messages a month. A webhook that does not answer 2xx within 10 seconds is retried with backoff. `message.received`, `message.enriched` and `message.released` can all fire for one mail, so handle each message id once.

**Not confirmed.** Exact SDK method for fetching one message by id; whether the Drafts API works on the free plan; the exact field carrying screening verdicts on a fetched message (`withheld` marks content not yet released). The first hour with a real key settles all three. None is on the critical path because the app keeps its own drafts.

**Failure and fallback.** If webhooks misbehave: set `MAIL_INGEST=wait` in production too. A long-poll loop in the scheduler is slower by seconds and needs no inbound connectivity.

---

## 6. Anthropic API: the model

| | |
|---|---|
| SDK | `@anthropic-ai/sdk`; `ANTHROPIC_API_KEY` |
| Models | `MODEL_REASONING=claude-sonnet-5-6`, `MODEL_FAST=claude-haiku-5-5`. Set by environment variable so they can be changed without a code change |
| Structured output | Define one tool per step with a JSON schema and set `tool_choice` to that tool; validate the tool input with Zod |
| Images | Image content blocks (base64 JPEG, PNG or WebP) in the investigator's first user message; at most two, each under 5 MB |
| Billing | API usage is billed through the Claude Console, separately from a Claude subscription ([Anthropic help article](https://support.claude.com/en/articles/9876003-why-is-claude-api-usage-billed-separately-from-my-paid-claude-plan)). That article also says Max plans include some monthly API credit; check your Console before adding funds |

Confirm current model names and prices in Anthropic's documentation (`https://docs.claude.com`) when you create the key. All model calls go through `src/lib/llm.ts`, so switching model or provider is a one-file change.

---

## 7. Deployxa: hosting

All VERIFIED from [deployxa.com/mcp](https://deployxa.com/mcp) and the product page, except the CLI.

| | |
|---|---|
| MCP endpoint | `https://mcp.deployxa.com/mcp` (Streamable HTTP) |
| Add to Claude Code | `claude mcp add --transport http deployxa https://mcp.deployxa.com/mcp` then authenticate in the browser when prompted. With an API key instead: add `--header "Authorization: Bearer dxa_…"` (key from Settings → API Keys). The `claude mcp add` form is Claude Code's standard syntax for an HTTP MCP server; Deployxa's page itself gives only the JSON config |
| Tools | `deployxa_list_projects`, `deployxa_get_project`, `deployxa_create_deployment`, `deployxa_deployment_progress`, `deployxa_get_deployment_logs`, `deployxa_diagnose_deployment`, `deployxa_get_readiness`, `deployxa_set_environment`, `deployxa_rollback_deployment` (asks for confirmation), `deployxa_create_database` (needs a plan with managed databases) |
| Flow | Connect the GitHub repository; Deployxa detects Next.js, builds a container, runs a health-checked rollout, serves HTTPS |
| Free plan | 3 projects, 512 MB RAM, shared CPU, $50 of compute a month |

**Checks for the app.** Bind to the port Deployxa provides (`PORT`). Keep memory modest: no large in-memory caches. Expose `/api/health` for the rollout health check. Their docs site could not be read by an automated fetcher, so if anything here disagrees with what the dashboard shows, the dashboard wins.

---

## 8. Map tiles and river geometry

- **Basemap:** a key-less vector style such as OpenFreeMap (`https://tiles.openfreemap.org/styles/positron`) with MapLibre GL JS. EXPECTED; if it fails, use a raster OpenStreetMap layer with attribution, or a plain background with only the river line and points.
- **River line and points:** from NLDI flowlines and the facilities table, served by `/api/rivers/[slug]/map` from the database so the page does not depend on NLDI being up.

---

## 9. Summary of what is unverified, in order of risk

| # | Unverified item | Effect if wrong | Where it gets settled |
|---|---|---|---|
| 1 | USGS OGC query parameter and field names | Adapter needs small edits | Probe, first 10 minutes |
| 2 | ECHO endpoint parameters and field names | Compliance detail needs remapping, or is dropped | Probe, first 10 minutes |
| 3 | NLDI `npdes` feature properties | Field mapping | Probe |
| 4 | Agentboxd fetch-by-id method name and screening fields | Small adapter edits | First call with a real key |
| 5 | Deployxa build specifics for Next.js on the free plan | May need an explicit start command or a Dockerfile | First deploy, on day one |
| 6 | Key-less basemap availability | Swap the style URL | First page render |

Each has a fallback above. None changes the product.
