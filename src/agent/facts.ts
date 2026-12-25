/** The investigator's tools with a memory: what was asked, what came back, and which links may be cited. */
import { z } from 'zod';
import { logStep, safeError } from '../outbound/desk.ts';
import type { SensorTools, ToolResult } from '../sensing/tools.ts';
import { gaugePlace, rainAmount, writtenTimes } from './words.ts';

export type ToolName = keyof SensorTools;
/** Told to the writer as it happens. */
export type OnStep = (step: string, detail: string) => Promise<void>;

/** What the rules read out of a tool's answer. Anything that does not fit counts as unavailable. */
const reading = z.object({ t: z.string(), v: z.number() });
export const conditionsShape = z.array(z.object({
  gauge: z.string(), site: z.string(), role: z.string(), source_url: z.string(),
  km_upstream: z.number().nullish(),
  measures: z.array(z.object({
    param: z.string(), name: z.string(), unit: z.string(), state: z.string(), reason: z.string(),
    latest: reading.nullable(), usual: z.number().nullish(),
  })),
})).min(1);
export type GaugeFacts = z.infer<typeof conditionsShape>[number];
export type Measure = GaugeFacts['measures'][number];
export const seriesShape = z.object({ min: z.number(), max: z.number(), median: z.number(), last: z.tuple([z.string(), z.number()]) });
export const rainShape = z.object({ at: z.string(), total_mm: z.number(), points_mm: z.array(z.tuple([z.string(), z.number()])) });
export const dischargersShape = z.object({
  total: z.number(), search_km: z.number(),
  listed: z.array(z.object({ permit_id: z.string(), name: z.string(), recent_non_compliance: z.boolean().nullable() })),
});

const STEP: Record<ToolName, string> = {
  get_current_conditions: 'Checked the river gauge',
  get_series_summary: 'Looked back over the readings',
  get_weather: 'Looked at the rain record',
  get_upstream_dischargers: 'Read the public list of permits upstream',
  get_facility_record: 'Read a public permit record',
};

export class Toolbox {
  /** link -> everything the tools returned under it, as text */
  readonly sources = new Map<string, string>();
  readonly facilityNames = new Set<string>();
  private readonly tools: SensorTools;
  private readonly onStep: OnStep;
  constructor(tools: SensorTools, onStep: OnStep) { this.tools = tools; this.onStep = onStep; }

  /** Never throws: a source that is down is an answer too. */
  async call(name: ToolName, input: Record<string, unknown> = {}): Promise<{ ok: true; result: ToolResult } | { ok: false; error: string }> {
    try {
      const result = await (this.tools[name] as (a: unknown) => Promise<ToolResult>).call(this.tools, input);
      const text = writtenTimes(JSON.stringify(result.data));
      const add = (url: string, t: string) => this.sources.set(url, `${this.sources.get(url) ?? ''}\n${t}`);
      add(result.source_url, text);
      // The conditions cover several gauges, each with its own public page.
      const gauges = name === 'get_current_conditions' ? conditionsShape.safeParse(result.data) : null;
      if (gauges?.success) for (const g of gauges.data) add(g.source_url, writtenTimes(JSON.stringify(g)));
      const listed = dischargersShape.safeParse(result.data);
      if (listed.success) for (const f of listed.data.listed) this.facilityNames.add(f.name);
      const one = z.object({ permit_id: z.string(), name: z.string() }).safeParse(result.data);
      if (one.success) this.facilityNames.add(one.data.name);
      const { step, detail } = describe(name, result.data);
      await this.onStep(step, detail);
      return { ok: true, result };
    } catch (e) {
      logStep('tool_unavailable', { tool: name, error: safeError(e) });
      await this.onStep(STEP[name], 'This source did not answer, so it is left out.');
      return { ok: false, error: 'this source is unavailable' };
    }
  }

  /** For the rules: the answer in the expected shape, or null. */
  async read<T>(shape: z.ZodType<T>, name: ToolName, input: Record<string, unknown> = {}): Promise<{ data: T; url: string } | null> {
    const r = await this.call(name, input);
    if (!r.ok) return null;
    const parsed = shape.safeParse(r.result.data);
    if (!parsed.success) { logStep('tool_shape', { tool: name, issues: parsed.error.issues.length }); return null; }
    return { data: parsed.data, url: r.result.source_url };
  }
}

function describe(name: ToolName, data: unknown): { step: string; detail: string } {
  const said = (detail: string, step = STEP[name]) => ({ step, detail });
  if (name === 'get_current_conditions') {
    const g = conditionsShape.safeParse(data);
    if (g.success) {
      const main = g.data[0], live = main.measures.filter((m) => m.latest && !['unavailable', 'dark'].includes(m.state)).length;
      return said(`${live} ${live === 1 ? 'measure is' : 'measures are'} reporting.`, `Checked the gauge at ${gaugePlace(main.gauge)}`);
    }
  }
  if (name === 'get_weather') {
    const r = rainShape.safeParse(data);
    if (r.success) return said(r.data.total_mm < 0.05 ? `No rain near ${gaugePlace(r.data.at)}.` : `${rainAmount(r.data.total_mm)} near ${gaugePlace(r.data.at)}.`);
  }
  if (name === 'get_upstream_dischargers') {
    const d = dischargersShape.safeParse(data);
    if (d.success) return said(`${d.data.total} permits within ${d.data.search_km} km. Being on the list says nothing about this letter.`);
  }
  if (name === 'get_series_summary') {
    const s = z.object({ name: z.string(), readings: z.number() }).safeParse(data);
    if (s.success) return said(`${s.data.name}: ${s.data.readings} readings.`);
  }
  return said('');
}
