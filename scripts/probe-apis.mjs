#!/usr/bin/env node
/**
 * Rivermouth — API probe.  RUN THIS FIRST (Phase 0), before writing any adapter.
 *
 *   node scripts/probe-apis.mjs              # probe every source, save fixtures
 *   node scripts/probe-apis.mjs --dry-run    # just print the URLs it would call
 *   node scripts/probe-apis.mjs --site USGS-04193490
 *
 * Why this exists: the planning package was written without live access to the USGS
 * and EPA data endpoints (their robots rules block automated fetchers that are not
 * yours). Endpoint paths and field names below come from the official documentation
 * and are marked EXPECTED. This script calls the real thing from YOUR machine, saves
 * the real responses to fixtures/api/, and tells you which expectation held. Adapters
 * are then written against the saved fixtures, not against anyone's memory.
 *
 * Exit code 0 = every P0 source answered with the expected shape.
 * No dependencies. Node >= 20.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const SITE = args.includes('--site') ? args[args.indexOf('--site') + 1] : 'USGS-04208000';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'api');
const USGS_KEY = process.env.USGS_API_KEY || '';

// Cuyahoga River at Independence OH (coordinates from the USGS monitoring-location page)
const LAT = 41.3953;
const LON = -81.6298;
const HUC8 = '04110002';

const OGC = 'https://api.waterdata.usgs.gov/ogcapi/v1/collections';
const NLDI = 'https://api.water.usgs.gov/nldi/linked-data';
const ECHO = 'https://echodata.epa.gov/echo';
const key = USGS_KEY ? `&api_key=${USGS_KEY}` : '';

/** Each probe: name, priority, candidate URLs (first that passes `check` wins), and a shape check. */
const probes = [
  {
    name: 'usgs.monitoring-location',
    priority: 'P0',
    urls: [`${OGC}/monitoring-locations/items?f=json&id=${SITE}${key}`, `${OGC}/monitoring-locations/items/${SITE}?f=json${key}`],
    check: (j) => (j.features?.length || j.properties ? null : 'no feature returned'),
    note: (j) => {
      const p = j.features?.[0]?.properties ?? j.properties ?? {};
      return `name=${p.monitoring_location_name ?? '?'} huc=${p.hydrologic_unit_code ?? '?'}`;
    },
  },
  {
    name: 'usgs.latest-continuous',
    priority: 'P0',
    urls: [`${OGC}/latest-continuous/items?f=json&monitoring_location_id=${SITE}&limit=100${key}`],
    check: (j) => {
      const f = j.features?.[0]?.properties;
      if (!f) return 'no features';
      for (const k of ['parameter_code', 'value', 'time', 'unit_of_measure']) if (!(k in f)) return `missing field: ${k}`;
      return null;
    },
    note: (j) => 'parameters: ' + [...new Set(j.features.map((f) => f.properties.parameter_code))].sort().join(' '),
  },
  {
    name: 'usgs.time-series-metadata',
    priority: 'P1',
    urls: [`${OGC}/time-series-metadata/items?f=json&monitoring_location_id=${SITE}&limit=200${key}`],
    check: (j) => (j.features?.length ? null : 'no features'),
    note: (j) => `${j.features.length} series`,
  },
  {
    name: 'usgs.continuous.turbidity.7d',
    priority: 'P0',
    urls: [
      `${OGC}/continuous/items?f=json&monitoring_location_id=${SITE}&parameter_code=63680&time=P7D&limit=10000${key}`,
      `${OGC}/continuous/items?f=json&monitoring_location_id=${SITE}&parameter_code=63680&datetime=P7D&limit=10000${key}`,
    ],
    check: (j) => (j.features?.length > 10 ? null : `only ${j.features?.length ?? 0} readings`),
    note: (j) => `${j.features.length} readings; next page link: ${j.links?.some((l) => l.rel === 'next') ? 'yes' : 'no'}`,
  },
  {
    name: 'usgs.continuous.discharge.7d',
    priority: 'P0',
    urls: [`${OGC}/continuous/items?f=json&monitoring_location_id=${SITE}&parameter_code=00060&time=P7D&limit=10000${key}`],
    check: (j) => (j.features?.length > 10 ? null : `only ${j.features?.length ?? 0} readings`),
    note: (j) => `${j.features.length} readings`,
  },
  {
    name: 'nldi.upstream-npdes',
    priority: 'P0',
    urls: [`${NLDI}/nwissite/${SITE}/navigation/UT/npdes?distance=60`],
    check: (j) => (Array.isArray(j.features) ? null : 'not a FeatureCollection'),
    note: (j) => `${j.features.length} permitted dischargers upstream; sample props: ${Object.keys(j.features[0]?.properties ?? {}).join(',')}`,
  },
  {
    name: 'nldi.upstream-mainstem-flowlines',
    priority: 'P1',
    urls: [`${NLDI}/nwissite/${SITE}/navigation/UM/flowlines?distance=60`],
    check: (j) => (j.features?.length ? null : 'no flowlines'),
    note: (j) => `${j.features.length} flowlines`,
  },
  {
    name: 'nldi.downstream-mainstem-flowlines',
    priority: 'P2',
    urls: [`${NLDI}/nwissite/${SITE}/navigation/DM/flowlines?distance=40`],
    check: (j) => (j.features?.length ? null : 'no flowlines'),
    note: (j) => `${j.features.length} flowlines`,
  },
  {
    name: 'echo.cwa-facilities',
    priority: 'P0',
    urls: [
      // The Cuyahoga flows north at this gauge, so "upstream" is the box to the SOUTH of it.
      `${ECHO}/cwa_rest_services.get_facility_info?output=JSON&p_c1lon=${(LON - 0.35).toFixed(4)}&p_c1lat=${(LAT - 0.45).toFixed(4)}&p_c2lon=${(LON + 0.35).toFixed(4)}&p_c2lat=${(LAT + 0.05).toFixed(4)}&p_act=Y`,
      `${ECHO}/cwa_rest_services.get_facilities?output=JSON&p_huc=${HUC8}&p_act=Y`,
    ],
    check: (j) => (j.Results ? (j.Results.Error ? `ECHO error: ${JSON.stringify(j.Results.Error)}` : null) : 'no Results object'),
    note: (j) => {
      const r = j.Results;
      const rows = r.Facilities?.length ?? r.QueryRows ?? '?';
      const fields = r.Facilities?.[0] ? Object.keys(r.Facilities[0]).slice(0, 12).join(',') : `QueryID=${r.QueryID} (fetch rows with cwa_rest_services.get_qid?qid=…)`;
      return `rows=${rows}; ${fields}`;
    },
  },
  {
    name: 'open-meteo.precipitation',
    priority: 'P1',
    urls: [`https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&hourly=precipitation&past_days=3&forecast_days=1&timezone=UTC`],
    check: (j) => (Array.isArray(j.hourly?.precipitation) ? null : 'no hourly.precipitation'),
    note: (j) => `${j.hourly.precipitation.length} hourly values, unit=${j.hourly_units?.precipitation}`,
  },
];

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json, application/geo+json' }, signal: AbortSignal.timeout(45_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${text.slice(0, 160).replace(/\s+/g, ' ')}`);
  try { return JSON.parse(text); } catch { throw new Error(`not JSON: ${text.slice(0, 120).replace(/\s+/g, ' ')}`); }
}

const redact = (u) => u.replace(/api_key=[^&]+/, 'api_key=***');

async function run() {
  if (DRY) {
    for (const p of probes) { console.log(`\n[${p.priority}] ${p.name}`); p.urls.forEach((u) => console.log('   ' + redact(u))); }
    return 0;
  }
  await mkdir(OUT, { recursive: true });
  const rows = [];
  let p0Failures = 0;

  for (const p of probes) {
    let ok = false, detail = '';
    for (const [i, url] of p.urls.entries()) {
      try {
        const json = await getJson(url);
        const problem = p.check(json);
        if (problem) { detail = `candidate ${i + 1}: ${problem}`; continue; }
        await writeFile(join(OUT, `${p.name}.json`), JSON.stringify({ _probedAt: new Date().toISOString(), _url: redact(url), ...json }, null, 2));
        ok = true;
        detail = `candidate ${i + 1} ok — ${p.note(json)}`;
        break;
      } catch (e) {
        detail = `candidate ${i + 1}: ${e.message}`;
      }
    }
    if (!ok && p.priority === 'P0') p0Failures++;
    rows.push({ source: p.name, priority: p.priority, result: ok ? 'PASS' : 'FAIL', detail: detail.slice(0, 150) });
  }

  console.table(rows);
  console.log(`\nFixtures saved to ${OUT}`);
  if (!USGS_KEY) console.log('Tip: set USGS_API_KEY (free, https://api.waterdata.usgs.gov/signup/) for higher rate limits.');
  if (p0Failures) {
    console.log(`\n${p0Failures} P0 source(s) failed. Read the detail column, fix the URL in this script until it passes,`);
    console.log('then write the adapter against the saved fixture. Fallbacks are listed in 03_engineering/data-sources-and-api-contracts.md.');
  } else {
    console.log('\nAll P0 sources answered with the expected shape. Write adapters against fixtures/api/*.json.');
  }
  return p0Failures ? 1 : 0;
}

process.exitCode = await run();
