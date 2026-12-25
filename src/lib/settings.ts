import { db, json } from '../db/index.ts';

export interface ReplayState {
  id: string; slug: string; site: string;
  /** the archive period being replayed */
  from: string; to: string;
  /** how far the replay has got, in archive time */
  cursor: string;
  startedAt: string;
  done: boolean;
}
export interface Settings {
  outbound_enabled: boolean;
  demo_clock_offset_seconds: number;
  daily_auto_reply_budget: number;
  daily_llm_budget_usd: number;
  sandbox_script: 'short' | 'full';
  last_tick_at: string | null;
  last_sensor_poll_at: string | null;
  replay: ReplayState | null;
}

export async function getSettings(): Promise<Settings> {
  const rows = await db.query<{ key: string; value: unknown }>('select key, value from settings');
  return Object.fromEntries(rows.map((r) => [r.key, r.value])) as unknown as Settings;
}
export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
  await db.query('insert into settings (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = excluded.value', [key, json(value)]);
}
