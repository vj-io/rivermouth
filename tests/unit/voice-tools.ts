/**
 * Sensor tools built from the probed API responses in fixtures/api, in the shapes src/sensing/tools.ts
 * returns. The Cuyahoga only: its gauge reports flow, stage and temperature, and its chemistry is dark.
 */
import { readFileSync } from 'node:fs';
import type { SensorTools } from '../../src/sensing/tools.ts';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../fixtures/api/${name}.json`, import.meta.url), 'utf8'));
const latest = read('usgs.latest-continuous').features.map((f: { properties: Record<string, string> }) => f.properties);
const flow: [string, number][] = read('usgs.continuous.discharge.7d').features.map((f: { properties: { time: string; value: string } }) => [f.properties.time, Number(f.properties.value)]);
const rain = read('open-meteo.precipitation');
const permits: { properties: { identifier: string } }[] = read('nldi.upstream-npdes').features;

export const PROBED_AT = new Date('2026-12-25T05:28:00Z');
export const GAUGE = 'https://waterdata.usgs.gov/monitoring-location/USGS-04208000/';
export const RAIN = 'https://open-meteo.com/';
export const PERMITS = 'https://api.water.usgs.gov/nldi/linked-data/nwissite/USGS-04208000/navigation/UT/npdes?distance=60';
export const FACILITY = 'Example Point WWTP';

const NAMES: Record<string, [string, string]> = { '00060': ['Discharge', 'ft³/s'], '00065': ['Gage height', 'ft'], '00010': ['Water temperature', '°C'], '00300': ['Dissolved oxygen', 'mg/L'], '63680': ['Turbidity', 'FNU'] };
function measure(code: string, state = 'normal', reason = 'Reporting. No alert rule applies to this measure on its own.') {
  const p = latest.find((x: { parameter_code: string; time: string }) => x.parameter_code === code && x.time > '2026-12-24');
  return { param: code, name: NAMES[code][0], unit: NAMES[code][1], state, reason, latest: p ? { t: p.time, v: Number(p.value) } : null, usual: null };
}

export function fixtureTools(over: Partial<SensorTools> = {}): () => SensorTools {
  return () => ({
    async get_current_conditions() {
      return {
        source_url: GAUGE,
        data: [{
          gauge: 'Cuyahoga River at Independence OH', site: 'USGS-04208000', role: 'main', km_upstream: null, source_url: GAUGE, note: 'USGS data, provisional',
          measures: [measure('00060'), measure('00065'), measure('00010'), measure('63680', 'dark', 'This gauge has stopped reporting it.')],
        }],
      };
    },
    async get_series_summary({ param }) {
      const three = flow.filter(([t]) => Date.parse(t) > PROBED_AT.getTime() - 3 * 86_400_000), v = three.map((x) => x[1]).sort((a, b) => a - b);
      return { source_url: GAUGE, data: { gauge: 'Cuyahoga River at Independence OH', param, name: 'Discharge', unit: 'ft³/s', readings: v.length, min: v[0], max: v.at(-1), median: v[v.length >> 1], first: three[0], last: three.at(-1), points: three.slice(0, 24), note: 'USGS data, provisional' } };
    },
    async get_weather() {
      const h: [string, number][] = rain.hourly.time.map((t: string, i: number) => [`${t}:00Z`, rain.hourly.precipitation[i]] as [string, number]).filter(([t]: [string, number]) => Date.parse(t) <= PROBED_AT.getTime());
      return { source_url: RAIN, data: { at: 'Cuyahoga River at Independence OH', total_mm: Math.round(h.reduce((s, [, mm]) => s + mm, 0) * 10) / 10, wettest_hour_mm: Math.max(...h.map(([, mm]) => mm)), hours_per_point: 1, points_mm: h } };
    },
    async get_upstream_dischargers() {
      return { source_url: PERMITS, data: { total: permits.length, search_km: 60, listed: [{ permit_id: 'OH0000000', name: FACILITY, recent_non_compliance: true, report_url: 'https://echo.epa.gov/detailed-facility-report?fid=OH0000000' }], note: '' } };
    },
    async get_facility_record() { throw new Error('unavailable'); },
    ...over,
  });
}
export const noTools = () => {
  const down = async () => { throw new Error('down'); };
  return { get_current_conditions: down, get_series_summary: down, get_weather: down, get_upstream_dischargers: down, get_facility_record: down } as SensorTools;
};
