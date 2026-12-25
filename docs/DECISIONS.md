# Decisions

What changed from the planning documents in `docs/product` and `docs/engineering`, and why. Where they disagree, this file wins.

## 2026-12-25

1. **The Maumee gauge is USGS-04193500 (Waterville), not USGS-04193490.** The planned gauge's newest reading is from November 2021. 04193500 reports flow, turbidity, dissolved oxygen, pH and conductance every 15 minutes.
2. **The Cuyahoga gauge has lost its water-chemistry sensors.** USGS-04208000 still reports flow, stage and temperature. The newest values the API returns are from October 2024 for dissolved oxygen, pH and conductance, and 5 September 2025 for turbidity. The registry lists these as `darkSensors`, the river page says so, and the Maumee became the live-sensor river. On the Cuyahoga, people are the sensors.
3. **An upstream sentinel.** USGS-04183500 (Antwerp), 129 km upstream of Waterville on the same river, is read as an early warning.
4. **Reading age is checked, not only parameter codes.** `latest-continuous` returns a last value for sensors that stopped reporting years ago. Every consumer must compare the timestamp with the clock.
5. **USGS qualifiers do not mean "suspect" by themselves.** The planned rule would have blanked live data: `URBAN` appears on every plausible turbidity and conductance row at Waterville. Null values are dropped, known fault codes mark a reading suspect, unknown codes are kept and shown.
6. **The flat-line check needs a limit per parameter.** Twelve identical pH readings are normal at 0.1 resolution, and the default marked both live pH sensors as faulty.
7. **No ORM.** Two drivers (Postgres in production, embedded PGlite otherwise) sit behind one `query()` function. A clean clone runs with no accounts and no Docker.
8. **Structured outputs instead of forced tool calls.** Claude Sonnet 5.6 rejects a forced `tool_choice`. Single steps use `output_config.format`; the investigator loop uses `tool_choice: auto` with strict tools.
9. **A rules engine stands in when there is no model key or the day's budget is spent.** Its output is labelled as written by fixed rules.
10. **Letters can be written on the site** as well as by email, through the same pipeline. The writer gets a private link instead of giving an address.
11. **The ledger is hash-chained.** Every entry seals the one before it, and the visitor's own browser can check the chain.
12. **The design was replaced.** See `design/DESIGN.md`.
13. **`LIVE_REGULATOR_SENDS=true` stops the app from starting.** Nothing in this build may write to a real agency.
14. **River distances come from the network.** `scripts/build-river-lines.mjs` joins the USGS main-stem flowlines into one line per river and measures along it: 33 km from Waterville to the mouth, 129 km from Antwerp to Waterville, 20.5 km from Independence to the mouth (USGS says about 13 miles).
15. **Only code writes the public case page before a guardian approves something.** An outside review by a model from another company showed that a model's words could reach the public page from a letter. The page now holds sentences that code makes from the data, and the approved letter.
16. **The newest process runs the scheduler.** After a deploy the old container lives on for some minutes and kept the lease, so old code answered a letter. The process that started last now takes the lease at once, and an older one takes it back 45 seconds after the newer one stops.
17. **Our own demonstration letters say so.** The first cases on the live site were opened by letters that we wrote. Their first ledger entry and their summary say that, and the guardian on them is called "Demo Guardian".
18. **A letter that gives orders tells its writer what happened.** It gets no reply by email, but its private page says that orders were found and that none were followed. Silence looked like a fault.
19. **Lake Erie answers with a river's gauge.** The lake has no gauge in the registry, so its agent used to say that its sources were unavailable. It now reads the river that feeds it, the nearest one when the letter gives a place, and says whose gauge that is.
