# Rivermouth

**Every river has a mouth. Now it has a voice.**

Rivermouth gives a river its own email address and an AI agent that works for it. The agent reads the river's public sensors, answers people who write to it, assembles evidence-backed pollution complaints for a human guardian to approve, and keeps following up until someone answers. Every step is on a public ledger.

> Replace the bracketed items before you publish this README.

- **Try it:** write to `[river inbox address]`. It checks its sensors and writes back.
- **Live:** `[https://your-app.deployxa.online]`
- **Video (3 min):** `[YouTube link]`
- **Devpost:** `[link]` · GenHacks 2026, Healthcare & Environmental track

![Architecture](docs/architecture.png)

## Why

In 1969 the Cuyahoga River caught fire, and the outrage helped produce the Clean Water Act. More than fifty years later about half of the assessed river and stream miles in the United States are still classed as impaired. Reporting a problem is hard: you need to know who to tell, what evidence counts, and you need the stamina to ask again when nobody answers. Volunteers run out of stamina. Software does not.

Courts and communities from New Zealand to Quebec have started treating rivers as legal persons with human guardians who speak for them. Rivermouth is a small, practical tool in that spirit: an inbox, a memory, and persistence, with a human guardian holding the pen.

## What it does

1. **Sense.** Polls 15-minute USGS readings (dissolved oxygen, pH, turbidity, conductance, flow) and takes reports by email, with photos.
2. **Corroborate.** Checks flow and rain first, so a storm is not mistaken for a spill. Traces the river network upstream to list permitted dischargers and their public compliance record.
3. **Advocate.** Replies to the reporter with what it found. For anything worth pursuing it opens a case and drafts a factual complaint. A human guardian edits and approves it.
4. **Persist.** Follows up on day 3 and day 7, proposes escalation on day 14, and marks the public ledger on day 30 if nobody has answered.
5. **Remember and warn.** Each river keeps a memory of past events, and warns the water bodies downstream by signed agent-to-agent mail.

## Safety by design

1. The model never chooses who receives an email. Recipients come from the registry or from the message being answered.
2. Nothing reaches a regulator or any third party without a named human's approval.
3. Evidence, not accusation: every claim links to a public source; no facility is blamed.
4. Inbound mail is untrusted data. Prompt-injection attempts are classified and ignored.
5. Reporter identity is never forwarded or published.
6. AI authorship, sandbox mail, replayed data and provisional readings are always labelled.
7. One switch pauses all outbound mail; budgets cap sends and model spend.
8. Emergencies are pointed to 911 and the National Response Center first.

In this demo deployment every complaint goes to a **sandbox regulator inbox** that we own. It is labelled as such everywhere. Pointing a river at a real office is a configuration change that a guardian must make deliberately.

## Run it locally

```bash
git clone [repo] && cd rivermouth
npm install
cp .env.example .env.local        # fill in the keys listed there
node scripts/probe-apis.mjs       # checks the public data sources and saves fixtures
psql "$DATABASE_URL" -f db/schema.sql
npm run seed                      # water bodies, gauges, upstream dischargers
npm run provision                 # creates the inboxes (idempotent)
npm run dev                       # MAIL_INGEST=wait needs no public URL
node --test src/lib/*.test.ts     # 46 tests on the core logic
```

## Built with

Next.js, TypeScript, PostgreSQL, Drizzle, Tailwind, MapLibre GL · Claude (Anthropic API) · **Agentboxd** (inboxes, webhooks, agent-to-agent mail) · **Deployxa** (hosting, deployed through its MCP server) · **OpenDesign** and **OpenMotion** (interface design and the video's title sequence) · USGS Water Data API and NLDI, EPA ECHO, Open-Meteo.

## AI tools and third-party resources used

GenHacks asks entrants to list these. `[Edit to match what you actually used.]`

- Claude (Anthropic) for idea research, planning and documentation, and Claude Code for most of the implementation.
- Claude models through the Anthropic API at runtime (triage, investigation, drafting).
- OpenDesign and OpenMotion with Claude Code as the engine, for interface design and motion graphics.
- Open-source libraries listed in `package.json`.
- Public data: U.S. Geological Survey (provisional data, subject to revision), U.S. EPA ECHO, Open-Meteo.

## Limits, stated plainly

- A gauge measures one point. It can miss a local discharge, and its data is provisional.
- A compliance record upstream is context. It is not proof of a source, and the agent never says it is.
- The demo runs on three water bodies in Ohio because their public data is unusually good. Adding a river needs a gauge with water-quality sensors; many rivers have none.
- This is not legal advice and not an emergency service.

## Licence

MIT. Data remains under its publishers' terms.
