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
