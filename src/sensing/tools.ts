/** The investigator's read-only tools. Each result carries the public page it came from. Owner: senses. */
import { navigationUrl } from '../adapters/nldi.ts';
import { reportUrl } from '../adapters/echo.ts';
import { sourceUrl } from '../adapters/usgs.ts';
import { precipitation, sourceUrl as weatherUrl, type Rain } from '../adapters/weather.ts';
import { median } from '../lib/anomaly.ts';
import { bodyConfig } from '../lib/registry-file.ts';
import { getSettings } from '../lib/settings.ts';
import type { DataSource } from '../lib/types.ts';
import { fixtureRain } from './fixture.ts';
import { gaugesOf, paramInfo, replayedGauges, type RiverGauge } from './gauges.ts';
import { facilitiesOf, recentNonCompliance } from './network.ts';
import { readSeries } from './readings.ts';
import { vitalsAt } from './vitals.ts';
import { firstData } from './warm.ts';

export interface ToolContext { slug: string; source: DataSource; asOf: Date }
/** data is small: summaries and at most 24 points a series. Throws when the source is unavailable. */
export interface ToolResult { data: unknown; source_url: string }
export interface SensorTools {
  get_current_conditions(): Promise<ToolResult>;
  get_series_summary(a: { param: string; start: string; end: string }): Promise<ToolResult>;
  get_weather(a: { start: string; end: string }): Promise<ToolResult>;
  get_upstream_dischargers(a: { limit?: number }): Promise<ToolResult>;
  get_facility_record(a: { permit_id: string }): Promise<ToolResult>;
}

export function sensorTools(ctx: ToolContext): SensorTools {
  const body = bodyConfig(ctx.slug);
  if (!body?.site) throw new Error(`${ctx.slug} has no gauge`);
  const gauges = gaugesOf(body);

  /** Model-supplied times, never later than what was known. */
  const period = (start: string, end: string): [Date, Date] => {
    const from = new Date(start), to = new Date(Math.min(Date.parse(end), ctx.asOf.getTime()));
    if (!(from.getTime() < to.getTime())) throw new Error('start and end must be ISO times, start before end and not in the future');
    return [from, to];
  };
  /** The main gauge, or in a replay the gauge the event is on. */
  const focus = async (): Promise<{ gauge: RiverGauge; replayId: string | null }> => {
    if (ctx.source === 'live') return { gauge: gauges[0], replayId: null };
    const state = (await getSettings()).replay;
    if (!state || state.slug !== ctx.slug) throw new Error('replay is not loaded for this river');
    const then = replayedGauges(ctx.slug, state.id);
    return { gauge: then.find((g) => g.usgs === state.site) ?? then[0], replayId: state.id };
  };
  /** Just after a start there may be nothing to read yet. */
  const ready = () => (ctx.source === 'live' ? firstData(ctx.slug) : Promise.resolve());
  const replayNote = 'Permit compliance records are only known as of today, so they are left out of a replay.';

  return {
    async get_current_conditions() {
      await ready();
      const seen = await vitalsAt(ctx.slug, ctx.source, ctx.asOf);
      if (!seen.some((g) => g.vitals.some((v) => v.state !== 'unavailable' && v.state !== 'dark'))) {
        throw new Error('sensor readings are unavailable');
      }
      const data = seen.map((g) => ({
        gauge: g.name, site: g.site, role: g.role, km_upstream: g.kmUpstream, source_url: g.sourceUrl,
        note: 'USGS data, provisional',
        measures: g.vitals.map((v) => ({
          param: v.code, name: v.name, unit: v.code === '00400' ? '' : v.unit, // pH has none
          state: v.state, reason: v.reason,
          latest: v.latest && { t: v.latest.t, v: v.latest.v }, usual: v.baseline?.median ?? null,
        })),
      }));
      return { data, source_url: sourceUrl((await focus()).gauge.usgs) };
    },

    async get_series_summary({ param, start, end }) {
      await ready();
      const [from, to] = period(start, end);
      const { gauge } = await focus();
      if (!gauge.parameters.includes(param)) throw new Error(`${gauge.name} does not report ${param}`);
      const rows = await readSeries(ctx.source, gauge.usgs, param, from, to);
      if (!rows.length) throw new Error('no stored readings in that period');
      const values = rows.map((r) => r.v);
      const step = Math.ceil(rows.length / 24);
      return {
        data: {
          gauge: gauge.name, param, ...paramInfo(param), readings: rows.length,
          min: Math.min(...values), max: Math.max(...values), median: median(values),
          first: [rows[0].t, rows[0].v], last: [rows.at(-1)!.t, rows.at(-1)!.v],
          points: rows.filter((_, i) => i % step === 0).map((r) => [r.t, r.v]),
          note: 'USGS data, provisional',
        },
        source_url: sourceUrl(gauge.usgs),
      };
    },

    async get_weather({ start, end }) {
      const [from, to] = period(start, end);
      const { gauge, replayId } = await focus();
      const hours: Rain[] = replayId ? fixtureRain(replayId, gauge.usgs, from, to) : await precipitation(gauge.lat, gauge.lon, from, to);
      if (!hours.length) throw new Error('no rain record for that period');
      const size = Math.ceil(hours.length / 24);
      const points: [string, number][] = [];
      for (let i = 0; i < hours.length; i += size) {
        const part = hours.slice(i, i + size);
        points.push([part.at(-1)!.t, round(part.reduce((s, h) => s + h.mm, 0))]);
      }
      return {
        data: {
          at: gauge.name, total_mm: round(hours.reduce((s, h) => s + h.mm, 0)),
          wettest_hour_mm: Math.max(...hours.map((h) => h.mm)), hours_per_point: size, points_mm: points,
        },
        source_url: weatherUrl,
      };
    },

    async get_upstream_dischargers({ limit = 10 }) {
      await ready();
      const all = await facilitiesOf(ctx.slug);
      if (!all.length) throw new Error('the list of upstream dischargers is unavailable');
      const replaying = ctx.source === 'replay';
      const rank = (b: boolean | null) => (b === true ? 0 : b === null ? 1 : 2);
      const listed = all
        .map((f) => ({
          permit_id: f.npdes_id, name: f.name,
          recent_non_compliance: replaying ? null : recentNonCompliance(f.compliance),
          report_url: reportUrl(f.npdes_id),
        }))
        .sort((a, b) => rank(a.recent_non_compliance) - rank(b.recent_non_compliance))
        .slice(0, Math.max(1, Math.min(25, Math.trunc(limit) || 10)));
      const km = body.upstreamSearchKm ?? 60;
      return {
        data: {
          total: all.length, search_km: km, listed,
          note: replaying ? replayNote : 'Permitted dischargers upstream on the river network. Being listed says nothing about any observation.',
        },
        source_url: navigationUrl(body.site!.usgs, 'UT', 'npdes', km),
      };
    },

    async get_facility_record({ permit_id }) {
      await ready();
      const f = (await facilitiesOf(ctx.slug)).find((x) => x.npdes_id === permit_id);
      if (!f) throw new Error(`${permit_id} is not in the list of upstream dischargers`);
      const url = reportUrl(f.npdes_id);
      if (ctx.source === 'replay') return { data: { permit_id, name: f.name, note: replayNote }, source_url: url };
      if (!f.compliance) throw new Error('compliance detail is unavailable for this permit');
      const { name, reportUrl: _, ...record } = f.compliance;
      return {
        data: { permit_id, name: f.name, ...record, fetched_at: f.fetched_at, note: 'What the public ECHO record shows. It may be incomplete or contain errors.' },
        source_url: url,
      };
    },
  };
}

const round = (n: number) => Math.round(n * 10) / 10;
