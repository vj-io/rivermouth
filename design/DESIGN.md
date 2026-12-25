# Rivermouth design

This replaces the starter brief's cream paper, serif headlines and terracotta. That look is what most generated pages reach for, and it says nothing about water. The rules about honesty, letters and status words are kept.

## The idea

A **nautical chart that is alive**. Charts already have a language for exactly this product: white for deep water, blue for shoals, buff for land, magenta for what a mariner must notice, slanted lettering for anything that is water. We use that language as it is meant, and add the one thing a paper chart cannot do: the river on it is drawn from this hour's readings.

One element is memorable: **the river line**. It is the real course of the river, from the USGS network, drawn once and never lifted. It fills the hero. On a case page the same line runs down the middle and becomes the ledger. Everything else stays quiet.

The demo film uses the same idea through the Opuscar `one-line` style: one unbroken line is the river, then the gauge trace, then the letter, then the signature.

## Two banks

Structure carries meaning everywhere:

- **Water side** (shoal blue): what the river, its sensors or its agent says.
- **Land side** (buff): what people say and do. Reporters, the guardian, the regulator.

On the ledger, agent and sensor entries sit on the water bank, human entries on the land bank, and the river runs between them. On the home page the river is on one side and the letter you write is on the other. Under 720 px the line moves to the left edge and entries keep their bank colour.

## Colour

| Token | Hex | Job |
|---|---|---|
| `ink` | `#10262B` | Text |
| `ink-soft` | `#4A5F64` | Secondary text (6.6:1 on deep) |
| `deep` | `#FFFFFF` | Page. Deep water is white on a chart |
| `shoal` | `#D9ECEE` | Water-side fields |
| `shoal-2` | `#A9D2D7` | Water line casing, chart fills, borders on shoal |
| `river` | `#0B5563` | The river line, links, primary buttons (8.3:1 on deep) |
| `land` | `#F3E2B3` | Land-side fields: letters from people, the guardian desk |
| `land-2` | `#D9BE7C` | Borders on land |
| `magenta` | `#A3195B` | What a person must notice: unexplained readings, overdue answers, the pause switch, approval. Rare |
| `silt` | `#8A5A12` | Weather-linked, provisional, replay, demo clock (5.9:1 on deep) |
| `kelp` | `#2C6E49` | Answered, normal, verified |

No gradients except the river line itself, which takes its tint from the latest turbidity. No shadows. Fields are flat colour with square corners; only things you press or type in are rounded (6 px).

## Type

- **Newsreader Italic** for water. Charts letter water in italic and land upright, so the river's name, its readings on the line and every sentence the agent writes as the river's voice are italic. Nothing else is.
- **Archivo** (variable width) for everything on land: headings, interface, tables, people's letters. Headings at width 110, weight 600; dense labels at width 88. `tabular-nums` for numbers. No monospace face, including for ids and times.
- Sizes: 13, 15, 17 (body), 21, 28, 40, 64, 104. Body line height 1.55, at most 68 characters.

Sentence case everywhere. No all-caps labels, no small label above every heading, no middle dots between facts, no arrows after link text.

## Soundings

Small italic numerals placed along the river line, as depths are on a chart. Each one is a real reading from the past week at that hour, and hovering or focusing it gives the parameter, value, unit and time. If the source is down there are no soundings and the page says so. They are the hero's texture and they are data.

## States

Always a word, a shape and a colour: ● normal (kelp), ▲ watch, weather-linked (silt), ◆ unexplained (magenta), ◌ sensor suspect (ink-soft), ○ gone dark (ink-soft), – unavailable (ink-soft).

## Honest labels

Full-width bands under the header whenever they apply, never dismissible: **Replay of archived USGS data from <dates>** (silt), **Demo clock: <n> days ahead** (silt), **Outgoing mail is paused** (magenta), **Running without a model key: replies are written by fixed rules** (ink-soft), **Local mailbox: no email leaves this machine** (ink-soft). Sandbox mail carries a "Sandbox, not a real agency" stamp. USGS readings say "provisional". Anything the agent wrote says so.

## Letters

Mail is shown as letters: a plain sheet with From, To and Subject, upright type on land for people, italic on shoal for the river. Never chat bubbles. A draft carries a diagonal "Draft, not sent" stamp.

## Motion

One moment on load: the river line draws itself from source to mouth in about 1.6 s, then its flow keeps moving at a speed set by the live discharge. Otherwise motion only answers an action. With reduced motion the line is simply there.

## Voice

- The agent speaks for the river, as its agent: "I checked the gauge at Waterville." Never "I am the river."
- Specific: "Turbidity 143 FNU at 14:30 UTC, about ten times this week's median."
- Honest about limits: "The nearest sensor is 9 km downstream of where you were, so it may not see this."
- Buttons say what happens: "Approve and send to the sandbox".
- Empty states say what will appear and what to do.

## Water colour

The letter form offers the Forel-Ule scale, the 21-step water colour scale used by oceanographers since the 1890s, so a passer-by can say what colour the water is in a way that can be compared later. Screen colours are approximate and the form says so.

## What changed once it was on screen

Each of these departs from the text above because a screenshot or a check showed it was wrong.

- **The river above the first gauge is a bare line.** Upstream of Antwerp nothing measures the water, so the line there has no shoal, no tint and no flow. Above Fort Wayne it is lettered St. Marys River, which is its name.
- **Soundings are turbidity only.** Mixing units along one line read as noise. Each is placed downstream of its gauge by how far the water would have drifted since the reading, at an assumed 0.6 m/s. The page says that the position is an estimate.
- **No chart grid under the hero heading.** Grid lines through large type looked like a fault.
- **Readings are ruled rows, as in an almanac, not cards.** Eleven boxes in a grid hid the charts they held.
- **Each river is its own mark.** Its real course, drawn small, stands for it in lists and at the head of its page.
- **The lake is suggested by its shore,** not filled, on the network chart. We hold river courses, not a surveyed shoreline.
- **On the ledger the time sits on the opposite bank** from its entry, which keeps both banks in use down the page.
- **Gauges that went dark are shown on ink,** the only dark field on the site.
- **The two quiet notices share one band** (no model key, local mailbox). Stacked with the others they pushed the river off a phone's first screen. Replay, demo clock and paused mail still have a band each.
- **A case finished under the demo clock says so beside its headline,** not only in the ledger.
- **Sound.** "Listen to the week" plays seven days of a gauge in 28 seconds: rushing water follows the flow, a low note sinks as the water clouds, a bell marks midnight. It starts only when pressed, and every value in it is also in the charts.
- **On paper** a case prints with its letters opened and its source addresses written out.
- **"Normal" is kept for a reading inside its usual range.** One outside it that is not yet an event says ▲ above usual or below usual, and a measure with no usual range says only that it is reporting. A phone screenshot showed 331 FNU marked normal.
- **On a phone, writing is always one tap away.** The river page was 10,600 px long there and the letter form was at its end. A button now stays at the foot of the screen until the form slides over it. The menu takes two rows, the notices smaller type, and the upstream gauge and the older unusual readings open when asked. On a wide screen the upstream gauge is open.
- **Every chart has a value axis** with two or three round levels, lettered outside the plot like the marks on a staff gauge. Before, only the table said how far the line had moved.
- **Words in a case are never links.** Letters, ledger entries and findings show an address as plain text. The only links beside a finding lead to the four hosts we read from.
- **The public page of a case has no quote.** It opens with our own headline and says in one line where the writer's words are: private, or in the letter a guardian approved further down.
- **On the desk the writer's letter lies on land beside the draft on shoal,** the same two colours as the two banks of the ledger. A long one scrolls in its own frame, so the button to approve stays on screen.
