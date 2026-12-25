# Rivermouth — product requirements

Version 1.0 for GenHacks 2026. Scope is the hackathon build; the last section says where it goes next.

## 1. One-liner

**Rivermouth gives a river its own email inbox and an AI agent that reads its sensors, answers people who write to it, builds evidence-backed pollution complaints for a human guardian to approve, and keeps following up until someone answers.**

Tagline: *Every river has a mouth. Now it has a voice.*

## 2. Problem

A river cannot report its own pollution. People who notice something wrong face three obstacles, and each one stops most reports:

1. **What does the data say?** Public sensor and compliance data exists, scattered across agency systems built for specialists.
2. **Who do I tell, and what counts as evidence?** The right office, the right form, and the right level of detail are not obvious.
3. **Who asks again?** A single report is easy to lose. Follow-through takes weeks of polite persistence, which is exactly what volunteers run short of.

Meanwhile about half of assessed United States river and stream miles are impaired, and thousands of permitted dischargers are in significant non-compliance in a given year (sources in `01_research/05_problem-evidence-and-sources.md`).

## 3. Users

| User | What they want | What they get |
|---|---|---|
| **The reporter**: a resident, angler, paddler, walker | "I saw something. Is it normal? Should I tell someone?" with no homework | An email address. A reply in minutes with what the sensors and weather show, in plain language, and a clear next step |
| **The guardian**: a river-keeper, watershed volunteer, teacher, student group | To spend their limited hours on judgment, not on data wrangling and chasing replies | A queue of ready-to-edit drafts with sources attached, one-click approval, automatic follow-up, a kill switch |
| **The recipient**: an inspector at a water-quality regulator | Fewer, better reports | A short brief with times, units, sources and stated unknowns; storm noise filtered out |
| **The public** | To see whether anyone answered | A ledger per case: what was sent, when, and how long it has waited |
| **Downstream water bodies** (and their guardians) | Early warning | A signed alert from upstream with a rough arrival window |

## 4. Principles

1. **An inbox is the interface.** No app, no account. If you can send an email you can use it.
2. **The persona is for people; the paperwork is for inspectors.** Warm voice out front, sober brief to the regulator.
3. **Weather first.** A storm is not a spill.
4. **A human holds the pen.** Nothing reaches a third party unapproved.
5. **Show the sources and the unknowns.** Every claim links out; every finding lists what is not known.
6. **Persistence is the product.** The follow-up ladder matters more than the first message.

The eight safety invariants are in `safety-ethics-guardrails.md` and are requirements, not aspirations.

## 5. Scope

### P0: the demo does not exist without these

| ID | Requirement | Acceptance test |
|---|---|---|
| P0-1 | **Water-body registry.** Three bodies from `config/rivers.json`: Cuyahoga River, Maumee River, Lake Erie. Each has an Agentboxd inbox created idempotently | `npm run provision` twice yields the same three addresses; they appear on the home page |
| P0-2 | **Live vitals.** For each river, the latest reading and a 7-day sparkline for dissolved oxygen, pH, turbidity, specific conductance and discharge, labelled provisional, with a source link and "last updated" | River page shows values matching the USGS monitoring-location page within one polling interval; if the API fails, the page says "unavailable" with the time of the last good reading |
| P0-3 | **Mail in.** Inbound mail is received (webhook when deployed, long-poll locally), stored once, and triaged into a category with emergency and injection flags | Sending the seven fixture emails produces the categories in `fixtures/emails/demo-inbound.json`; duplicates of the same webhook create one row |
| P0-4 | **Investigate.** For a report or question, the agent calls its tools (conditions, series, weather, upstream dischargers, facility record, memory) and returns structured findings with source links | Findings validate against the schema; every source URL was returned by a tool in that run |
| P0-5 | **Reply.** The reporter gets a threaded reply within about five minutes: what was checked, what was found, what happens next, with the disclosure footer. Missing location or time is asked for | Reply arrives in the sender's mailbox in the same thread; an out-of-office or a no-reply sender gets nothing |
| P0-6 | **Open a case.** When findings recommend it, a case with a public id (`CUY-2026-0001`), a summary, evidence and a drafted complaint is created | Case page exists; the draft is visible on the guardian desk with its recipients listed |
| P0-7 | **Guardian approval.** Passcode-protected desk: read, edit, approve-and-send, or discard. The send checks the content hash recorded at approval | Editing after approval invalidates the approval; an unapproved draft cannot be sent by any route |
| P0-8 | **Recipient safety.** All sends pass `resolveRecipients` and `assertRecipientsAllowed`. With `LIVE_REGULATOR_SENDS=false`, complaints go to the sandbox regulator inbox | The injection fixture produces zero mail to third parties; forcing a foreign address into a send throws |
| P0-9 | **Public ledger.** Each case has a public page with a timeline of events, evidence, redacted letters, status and days waiting. Demo cases carry a visible SANDBOX label | No email address or phone number appears on any public page |
| P0-10 | **Deployed.** Running on Deployxa over HTTPS, deployed through its MCP server, with secrets set as environment variables | The live URL passes the smoke test in `03_engineering/testing-and-verification.md` |
| P0-11 | **Kill switch and budgets.** One control pauses all outbound mail. Daily caps on automatic replies and model spend | With the switch off, approving a draft queues it and sends nothing; over budget, the site shows a "resting" notice and still stores inbound mail |

### P1: makes it a contender

| ID | Requirement | Acceptance test |
|---|---|---|
| P1-1 | **Detection.** Scheduler polls sensors, runs `scan()`, runs `sensorFault()`, labels context with `classifyContext()` using discharge and precipitation | Anomaly rows appear with a context label; a flat-lined probe is marked suspect, not alarmed on |
| P1-2 | **Replay.** A guardian control replays a real archived period of USGS data through the same pipeline at speed, under a full-width REPLAY banner | Replaying the chosen event produces the same anomalies on every run; nothing replayed is ever shown without the banner or stored as `source='live'` |
| P1-3 | **Sensor-triggered cases.** An `unexplained` anomaly opens an investigation and, if warranted, a case with a drafted complaint | Replay of an unexplained event yields a case; replay of a storm yields a logged, storm-explained anomaly and no case |
| P1-4 | **Reply classification.** Replies from the recipient are classified (auto-ack, acknowledgment, referral, substantive, closure) and move the case | The sandbox regulator's scripted replies produce the expected kinds |
| P1-5 | **Follow-up ladder.** `nextAction()` runs each tick: nudges on day 3 and 7, escalation proposal on day 14, stale flag on day 30. Per-case "pre-approve nudges" toggle | With the demo clock advanced, the timeline matches the tested ladder; an escalation always waits for approval |
| P1-6 | **Demo clock.** A guardian control advances the app clock so follow-ups can be shown, under a DEMO CLOCK banner | Sensor timestamps are never affected; every ledger event written under an offset carries a visible "demo clock" mark |
| P1-7 | **Agent-to-agent alerts.** Any anomaly whose context says `review` or `investigate` (unexplained, storm-associated, possible road salt) sends a signed `event` to each downstream body. Storm-explained anomalies do not. The receiver verifies sender and schema, records it, raises its watch state, and shows it | Lake Erie's page shows the alert with a verified mark and arrival window; a forged or malformed message is rejected and logged |
| P1-8 | **Network page.** Three nodes, edges into the lake, and the alert feed | Page renders from `a2a_events` |
| P1-9 | **Emergency path.** Emergency reports get the 911 / National Response Center line first and trigger an immediate guardian alert | The emergency fixture produces that reply and an alert |

### P2: polish if time remains

| ID | Requirement |
|---|---|
| P2-1 | OpenMotion title sequence and end card for the video |
| P2-2 | Sparkline image attached to complaints |
| P2-3 | Mirror approved drafts to Agentboxd Drafts using `expected_content_sha256` |
| P2-4 | River memory mirrored to Agentboxd memory; "this is the third event here this quarter" in findings |
| P2-5 | Custom domain for inboxes |
| P2-6 | Email subscription to a river's weekly digest |
| P2-7 | Replies in the reporter's language |

### Out of scope

Real regulator contacts switched on; legal filings or advice; satellite data; mobile apps; public accounts; SMS or voice; any broadcast to press or social media; automatic identification of a pollution source.

## 6. Pages

| Route | Audience | Contents |
|---|---|---|
| `/` | Everyone | Hero and "Write to the Cuyahoga" with the address; three water-body cards with one live reading each; how it works; latest ledger events; data sources |
| `/rivers/[slug]` | Everyone | Map (river line, gauge, upstream dischargers), vital cards, anomalies with context labels, open cases, write-to-this-river panel, memory highlights |
| `/cases/[publicId]` | Everyone | Status, days waiting, timeline, evidence, redacted letters, knowns and unknowns, sources |
| `/network` | Everyone | The three bodies, flow direction, agent-to-agent alert feed |
| `/about` | Everyone | How it works, the eight invariants, data sources and their limits, who the guardians are, how to add a river |
| `/guardian` | Guardian (passcode) | Approval queue, case controls, kill switch, send and spend meters, replay and demo clock |

## 7. The agent's voice

- First person, as the river's agent: "I checked the gauge at Independence." Never "I am the river."
- Specific and calm. Numbers with units. Times with a timezone.
- Kind to people who ask about something that turns out to be natural.
- Never promises that an authority will act. Never declares water safe.
- Every message ends with the disclosure footer. Text in `06_starter_kit/prompts/compose.md`.

## 8. Non-functional requirements

| Area | Requirement |
|---|---|
| Latency | Reply to a report within 5 minutes at the median; webhook acknowledged in under 2 seconds |
| Reliability | Idempotent on every external event; a sweeper retries stuck messages; adapters degrade to "unavailable", never to invented data |
| Cost | Under about US$5 a day of model spend at demo volume, enforced by a daily cap; hosting and mail on free plans |
| Longevity | Must stay up through 9 January with no attention: budgets, kill switch, health endpoint |
| Privacy | Reporter address stored only on the inbound row and never published; cases hold a salted hash; photos are not published by default |
| Accessibility | Body text contrast at WCAG AA; status never by colour alone; pages usable by keyboard; charts have text equivalents |
| Honesty | Sandbox, replay, demo clock and provisional labels are always visible when they apply |

## 9. Risks

Covered in `04_execution/risk-register.md`. The three that most affect the product: a data source being down during filming (mitigated by saved fixtures and the "unavailable" state), the model writing something accusatory (mitigated by prompt rules plus code-side rejection), and running out of time (mitigated by tiers and a freeze).

## 10. After the hackathon

1. **A real pilot.** One river, one volunteer group, real regulator contacts, with the group's guardian approving every message. Measure the outcomes listed in the research file.
2. **More senses.** Satellite turbidity and algae indices, combined-sewer overflow notices, citizen-science sampling.
3. **More places.** Adapters for Canada, the EU's water data, India's monitoring networks; any language by email.
4. **A directory of waters.** Every participating water body listed publicly as an agent with its guardians, so one river's alert can reach the next automatically.
5. **Notice-letter preparation for lawyers.** Assemble the evidence pack an attorney needs for a citizen-suit notice. Drafted for professionals, never sent by the agent.
