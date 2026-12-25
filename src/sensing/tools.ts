/** The investigator's read-only tools. Each result carries the public page it came from. Owner: senses. */
import type { DataSource } from '../lib/types.ts';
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
export function sensorTools(ctx: ToolContext): SensorTools { throw new Error('not built yet'); }
