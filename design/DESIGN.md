# Rivermouth — DESIGN.md

The design brief for OpenDesign (and for anyone styling a page by hand). Drop this file into the OpenDesign workspace as the project's design system, then generate screens from the prompts in section 7.

## 1. The idea in one line

A field notebook that turned into a control room. It should feel like something a river-keeper would trust: measured, legible, a little weathered, never like a generic AI dashboard.

## 2. What to avoid

- Purple or blue-violet gradients, glowing orbs, sparkles, robot or brain icons.
- Glassmorphism, neon on black, stock "AI assistant" chat bubbles.
- Cute river mascots. The river is not a cartoon.
- Red everywhere. Alarm colour is rare here, which is why it means something.

## 3. Colour

| Token | Hex | Use |
|---|---|---|
| `ink` | `#0B1F2A` | Text, dark surfaces (deep river at night) |
| `paper` | `#F6F3EA` | Page background (unbleached field-notebook paper) |
| `paper-2` | `#ECE7D8` | Cards, table stripes |
| `rule` | `#CFC8B4` | Hairlines, borders |
| `water` | `#1C7C8C` | Primary accent, links, healthy readings |
| `water-deep` | `#0F4C5C` | Headers, map water, primary buttons |
| `sediment` | `#C7862B` | Watch state, storm-explained, provisional labels |
| `signal` | `#C2402A` | Unexplained anomaly, overdue, kill switch. Use sparingly |
| `moss` | `#55793F` | Resolved, answered, all-clear |
| `slate` | `#5E6B73` | Secondary text |

Contrast: `ink` on `paper` and `paper` on `water-deep` both exceed WCAG AA for body text. Never put `sediment` text on `paper` below 18 px; use it for fills and borders with `ink` text.

Status is never colour alone: pair every state with a word and a shape (● normal, ▲ watch, ◆ unexplained, ✓ answered, ⏳ waiting N days).

## 4. Type

- **Display:** Fraunces (variable serif), weight 500–600, optical size on. Page titles, the river's name, pull-quotes from letters.
- **Text and UI:** IBM Plex Sans 400/500.
- **Data:** IBM Plex Mono for readings, timestamps, case ids, station ids. Tabular numerals on.
- Scale (px): 12, 14, 16, 20, 28, 40, 64. Body 16/26. Max line length 68 characters.

All three are open-licensed and on Google Fonts; self-host via `next/font`.

## 5. Layout and components

- 12-column grid, 1200 px max, 24 px gutters; single column under 720 px. Generous top margins: this is a document as much as an app.
- **Hairline rules** instead of shadows. Corners 4 px. One elevation level only (modals).
- **Vital card:** parameter name (sans), big value (mono 28), unit, a 7-day sparkline with the baseline band shaded in `paper-2`, state chip, "provisional" in small caps, "source" link.
- **Ledger entry:** timestamp (mono) in a left gutter, actor glyph, one-sentence summary, expandable detail. The ledger is the product's spine; it should read like a ship's log.
- **Letter:** emails are shown as letters on `paper` with a thin `rule` border and a typed header (From, To, Subject), never as chat bubbles. Outbound drafts carry a diagonal `DRAFT · awaiting guardian` stamp in `sediment`; sandbox mail carries a `SANDBOX` stamp.
- **Banners (full width, always visible when active):** `REPLAY of archived USGS data from <date>` (sediment), `DEMO CLOCK +N days` (sediment), `OUTBOUND MAIL PAUSED` (signal).
- **Map:** muted basemap, river line in `water-deep` at 3 px, gauge as a ringed dot, permitted dischargers as small squares (outline only; filled `sediment` when the public record shows recent non-compliance). Legend always on. No heatmaps.
- **Buttons:** primary `water-deep` on `paper`; destructive outline `signal`. The approve button says what it does: "Approve and send to SANDBOX regulator".

## 6. Voice (microcopy)

- The agent speaks **for** the river, in first person as the river's agent: "I checked the gauge at Independence." Never "I am the river."
- Specific over grand: "Turbidity 143 FNU at 14:30 UTC, about ten times this week's median" beats "pollution detected".
- Honest about limits: "The nearest sensor is 9 km downstream of where you were, so it may not see this."
- Buttons are verbs with objects. Empty states explain what will appear and why it is empty.
- The email CTA is the hero of the home page: **"Write to the Cuyahoga"** with the address in mono underneath, and a one-line promise: "It will check its sensors and write back, usually within a few minutes."

## 7. Prompts for OpenDesign

Paste one at a time after loading this file as the design system.

1. **Home.** "Design the landing page for Rivermouth. Hero: the line 'Every river has a mouth. Now it has a voice.' in Fraunces, one sentence of explanation, and a 'Write to the Cuyahoga' call to action showing an email address in mono. Below: three water-body cards (Cuyahoga River, Maumee River, Lake Erie) each with one live reading and a state chip; a 'How it works' strip in five steps (Sense, Corroborate, Advocate, Persist, Remember); a ledger preview of the three most recent case events; a plain footer listing data sources."
2. **River page.** "Design the page for one river. Left: a map with the river line, the gauge and upstream permitted dischargers. Right: four vital cards (dissolved oxygen, pH, turbidity, specific conductance) plus discharge. Below: recent anomalies as a table with a context label column (storm-explained, possible road salt, unexplained), then open cases, then a 'Write to this river' panel."
3. **Case ledger.** "Design a public case page titled with a case id like CUY-2026-0001. Header: status chip, days waiting, the river's name. Body: a ship's-log timeline of events, each expandable to show the evidence (sparkline, source links) or the letter sent or received. Side column: 'What we know', 'What we do not know', 'Sources'. Include a SANDBOX stamp variant."
4. **Guardian desk.** "Design an approvals page for a human guardian. A queue of drafted letters, each shown as a letter with its recipients listed above it and a note 'recipients come from the registry, not from the model'. Actions: edit, approve and send, discard. A right rail with a kill switch, today's send and spend meters, and demo controls (replay an archived event, advance the demo clock)."
5. **Network.** "Design a page showing three nodes (Cuyahoga River, Maumee River, Lake Erie) with directed edges into the lake, and beneath it a feed of agent-to-agent alerts, each with a 'verified sender' mark and a rough arrival window."

Export each as HTML, commit the exports under `design/opendesign/`, and port the markup into the Next.js pages. Keep the exports in the repo: they are part of the evidence for the Best Use of OpenDesign entry.
