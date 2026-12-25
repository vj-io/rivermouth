# Third-party libraries, data, fonts and AI tools

This file lists what Rivermouth is built from. It covers code libraries, public data and services the app calls, fonts, and AI tools.

Versions and licences are read from each package's own `node_modules/<name>/package.json`. "Used for" comes from a search of `src`, `config`, `scripts` and `tests`.

## 1. Libraries

Direct dependencies and devDependencies from `package.json`.

| Name | Version installed | Licence | Used for |
|---|---|---|---|
| @anthropic-ai/sdk | 1.25.0 | Apache-2.0 | Calls Claude models (`src/lib/llm.ts`) |
| @electric-sql/pglite | 0.6.4 | Apache-2.0 | Embedded database when no `DATABASE_URL` (`src/db/index.ts`) |
| agentboxd | 0.4.0 | MIT | Mail inboxes and webhooks (`src/adapters/agentboxd.ts`) |
| maplibre-gl | 6.23.1 | BSD-3-Clause | Not imported yet. No code uses it |
| next | 16.5.3 | MIT | Web framework and server (`src/app`) |
| pg | 8.23.1 | MIT | Postgres client (`src/db/index.ts`) |
| react | 19.3.1 | MIT | Page rendering. Used through Next.js, not imported directly |
| react-dom | 19.3.1 | MIT | Page rendering. Used through Next.js, not imported directly |
| zod | 4.6.7 | MIT | Checks data shapes (`src/adapters/nldi.ts`, `src/agent/facts.ts`) |
| @axe-core/playwright | 4.14.1 | MPL-2.0 | Not used. No test imports it |
| @playwright/test | 1.64.1 | Apache-2.0 | Not used. No test imports it; `playwright.config` is missing |
| @tailwindcss/postcss | 4.3.5 | MIT | Styles build step (`postcss.config.mjs`) |
| @types/geojson | 7946.0.16 | MIT | Types for map data (`src/lib/types.ts`) |
| @types/node | 26.6.12 | MIT | Types for Node.js |
| @types/pg | 8.23.1 | MIT | Types for the Postgres client |
| @types/react | 19.3.4 | MIT | Types for React |
| @types/react-dom | 19.3.0 | MIT | Types for React DOM |
| tailwindcss | 4.3.5 | MIT | Styles (`src/app/globals.css`) |
| typescript | 7.1.2 | Apache-2.0 | Type check (`npm run typecheck`) |

The only licence that is not MIT, Apache-2.0, ISC or BSD is for `@axe-core/playwright`: its licence field reads `MPL-2.0`.

## 2. Public data and services

| Service | What we take | Service page | Terms or attribution |
|---|---|---|---|
| USGS Water Data OGC API (`api.waterdata.usgs.gov/ogcapi/v1`) | River gauge readings and station details (`src/adapters/usgs.ts`) | https://api.waterdata.usgs.gov/ogcapi/v1 | The page has no licence or attribution text. USGS copyright page: not checked (the page returned no content). API key is optional; signup at https://api.waterdata.usgs.gov/signup/ |
| USGS NLDI (`api.water.usgs.gov/nldi/linked-data`) | River flowlines and upstream or downstream discharge points (`src/adapters/nldi.ts`, `scripts/build-river-lines.mjs`) | https://api.water.usgs.gov/docs/nldi/navigation/ | Not checked. The docs page has no licence text |
| EPA ECHO (`echodata.epa.gov/echo`) | Clean Water Act permit and compliance records for facilities near a river (`src/adapters/echo.ts`) | https://echo.epa.gov/tools/web-services | Not checked. The page has no terms text we could find |
| Open-Meteo (`api.open-meteo.com`, `archive-api.open-meteo.com`) | Hourly rain: recent forecast and history (`src/adapters/weather.ts`) | https://open-meteo.com/en/terms | Free API is for non-commercial use only. Limits: 10,000 calls a day, 5,000 an hour, 600 a minute. Data licence is CC BY 4.0, so credit Open-Meteo. Commercial use needs an API key |
| OpenFreeMap tiles (`tiles.openfreemap.org`) | Basemap style `positron`. Named in the design doc; not yet called from code | https://openfreemap.org/ | Page credits "OpenFreeMap © OpenMapTiles, Data from OpenStreetMap". OpenStreetMap data is ODbL: https://www.openstreetmap.org/copyright |
| Agentboxd API (`api.agentboxd.com`) | Sends and reads mail for each river's inbox (`src/adapters/agentboxd.ts`, via the `agentboxd` package) | Not checked | Not checked |
| Anthropic API | Claude model calls, only when `ANTHROPIC_API_KEY` is set (`src/lib/llm.ts`) | Not checked | Not checked. Pricing page linked in code: https://platform.claude.com/docs/en/about-claude/pricing |
| Google Fonts, via `next/font/google` | Font files, fetched at build time (`src/app/layout.tsx`) | https://fonts.google.com/specimen/Archivo and https://fonts.google.com/specimen/Newsreader | Licence not confirmed on the specimen pages. See section 3 |

Each row describes what the code calls. Services we only link to, such as the EPA National Response Center, are not listed.

## 3. Fonts

The app loads two fonts in `src/app/layout.tsx` through `next/font/google`:

- **Archivo** (variable width axis)
- **Newsreader** (italic, optical size axis)

Both are licensed under the SIL Open Font License 1.1 (OFL 1.1), as stated in the project brief. We did not confirm this on the Google Fonts specimen pages.

## 4. AI tools

- **Claude Code (Anthropic)** wrote most of the code, under the direction of a person.
- **The app's AI features** call Claude models through the Anthropic API when `ANTHROPIC_API_KEY` is set. Without a key, rules do the same work and the app says so. Default model names are in `.env.example`: `claude-sonnet-5-6` for reasoning and `claude-haiku-5-5` for fast steps.
- **OpenMotion** made the title sequence of the demo video.
- **The narration** is synthetic. It was made with the Kokoro-82M text-to-speech model.
