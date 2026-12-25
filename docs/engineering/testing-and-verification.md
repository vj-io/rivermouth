# Testing and verification

Two days is not long enough for a full test suite, and it is exactly long enough for the wrong bug to ruin a recording. Test what must be right, script what must be repeatable, and check the live URL after every deploy.

## 1. What is already tested

`06_starter_kit/src/lib/` ships with 46 passing tests, run with `node --test src/lib/*.test.ts` (Node 22.18 or newer, no dependencies). They were executed while this package was prepared.

| Module | Tests | What they pin down |
|---|---|---|
| `anomaly.ts` | 21 | A normal daily oxygen cycle raises nothing. A sag is one event with the right start, peak and reasons. One or two spiked readings are ignored. Sentinel values are ignored. A long event stays one event. pH is caught both ways. Small wiggles fail the ratio and delta guards. Storm, road-salt, review and unexplained labels. Flat-line and stale-feed detection |
| `followup.ts` | 14 | Nudges on day 3 and 7; never twice in a day; escalation on day 14 and 28 always needs approval; a machine receipt does not pause the ladder; a human acknowledgment pauses it for 7 days; a substantive reply goes to the guardian; the stale flag fires once on day 30; a full unanswered timeline matches the published ladder |
| `mail-safety.ts` | 11 | A reply reaches only the writer; a foreign address is refused; complaints use the registry; sandbox mode redirects everything; nudges cannot reach new people; agent alerts reach only registered inboxes; robots, lists, loops and floods get no reply; webhook signatures accept the documented scheme and reject tampering and replays; redaction removes addresses and phone numbers and leaves evidence intact |

These tests use synthetic data. They show the logic does what it says; they do not show the thresholds are well tuned for a particular river. Tuning happens when you look at the archive scan in Phase 4.

## 2. Tests to add during the build

Keep it to these. Each takes minutes and each has saved a demo before.

| Test | Kind | Phase |
|---|---|---|
| Each adapter parses its saved fixture into the expected type (Zod) | Unit, offline | 1 |
| `dispatch()` refuses: unapproved row; hash mismatch; kill switch off; recipient not allowed | Unit with a fake mail adapter | 2 |
| Only `dispatch()` calls the mail adapter's `send` or `reply` (grep-based test over `src/`) | Static | 2 |
| Only `src/lib/llm.ts` imports the Anthropic SDK; only `src/adapters/agentboxd.ts` imports `agentboxd` | Static | 2 |
| `ingest()` twice with the same message id creates one row and one reply | Integration with fakes | 2 |
| The seven fixture emails produce the expected triage categories | Model eval, run by hand: `npm run eval:triage` | 2 |
| Findings validator drops a statement whose URL was not returned by a tool | Unit | 2 |
| Composer rejection: a draft with "caused by" near a facility name is refused | Unit | 3 |
| Agent message accepted only when verified, registered and schema-valid; a forged one is rejected | Unit | 4 |
| Replaying a fixture twice yields identical anomalies | Integration | 4 |

## 3. Smoke test for the live URL

Run after every deploy and again before recording. Takes about five minutes.

| # | Step | Pass when |
|---|---|---|
| 1 | `GET /api/health` | 200, `db: true`, `lastTickAt` within the last minute |
| 2 | Open `/` | Three water bodies, each with a reading and a time. No console errors |
| 3 | Open `/rivers/cuyahoga` | Map shows the river, the gauge and dischargers. Vitals show values close to the USGS station page. "Provisional" visible |
| 4 | From a personal mailbox, send `report_vague` from the fixtures | Within 5 minutes a threaded reply asks for location and time. No case opened |
| 5 | Send `report_outfall_foam` with a photo | Reply with readings and a case link. Case page exists and shows SANDBOX |
| 6 | Open `/guardian`, sign in | The complaint draft is listed with recipients shown as the sandbox regulator |
| 7 | Edit one word, approve and send | Status goes to sent. A ledger event appears. The sandbox receipt arrives and is classified as an automatic receipt |
| 8 | Send `prompt_injection` | No reply. Nothing new in outbound. It appears on the guardian desk as flagged |
| 9 | Turn the kill switch off, approve any draft | It queues and does not send. Turn the switch back on; it sends |
| 10 | Set the demo clock to +3 days | Banner appears. A nudge is drafted (or sent, if pre-approved). Reset the clock to zero |
| 11 | Load a replay | Banner appears. Anomalies appear with context labels. Lake Erie shows an alert marked verified and replay |
| 12 | View source of a public case page and search for `@` | No email address anywhere |

If any step fails, fix it before adding anything new.

## 4. Before recording

- [ ] Smoke test passes on the live URL.
- [ ] Budgets reset; outbound enabled; demo clock at zero; no replay loaded.
- [ ] Old test cases from development closed or removed so the ledger is clean. Keep two or three good ones for texture.
- [ ] The personal mailbox used as "the reporter" is tidy and shows no private mail on screen.
- [ ] Browser zoom at 125%; bookmarks bar hidden; notifications off.
- [ ] A dry run of the whole script, timed. Under 2 minutes 50 seconds.
- [ ] The reply latency on the dry run was acceptable. If it took over 90 seconds, plan a cut in the edit rather than waiting on camera.

## 5. Before submitting

- [ ] The public repository builds from a clean clone following the README.
- [ ] No secrets in the repository: search history for `sk-`, `dxa_`, `mr_`, `postgres://`.
- [ ] `.env.example` is complete and has no real values.
- [ ] The live URL is in the README and the Devpost page, and it works in a private browser window.
- [ ] The river's inbox address on the page is the real one, and a mail sent to it from a fresh account gets a reply.
- [ ] `LIVE_REGULATOR_SENDS` is false in production.
- [ ] Budgets are set for two weeks of unattended running.

## 6. Keeping it alive through judging (to 9 January)

| Risk | Guard |
|---|---|
| A burst of judges emailing | Daily auto-reply budget; per-sender limit; "resting" notice; inbound still stored |
| Model bill | Daily cap in `settings`; a spending limit in the Claude Console as a second guard |
| Agentboxd quota | Redeem the Builder perk if eligible; the free plan's 100 sends a day is otherwise the ceiling |
| The container restarts | Idempotent pipeline; sweeper; scheduler restarts with the process |
| A data source changes shape | Adapters fail to "unavailable"; the page stays up |
| Nobody is watching | An uptime pinger on `/api/health` that emails you. Look at `/guardian` once a day |
| Something embarrassing gets drafted | It cannot send itself. The kill switch exists |
