import { getMail } from '../../../adapters/mail.ts';
import { llmStatus } from '../../../lib/llm.ts';
import { getSettings, type Settings } from '../../../lib/settings.ts';

export const dynamic = 'force-dynamic';

/** The value, or null when it fails or takes longer than an uptime check should wait. */
const soon = <T>(run: () => Promise<T>): Promise<T | null> =>
  Promise.race([run().catch(() => null), new Promise<null>((r) => { setTimeout(() => r(null), 3000).unref(); })]);

export async function GET(): Promise<Response> {
  const [s, mail, model] = await Promise.all([soon<Settings>(getSettings), soon(getMail), soon(llmStatus)]);
  return Response.json({
    ok: s !== null, db: s !== null,
    lastTickAt: s?.last_tick_at ?? null, lastSensorPollAt: s?.last_sensor_poll_at ?? null, outboundEnabled: s?.outbound_enabled ?? null,
    mail: mail?.kind ?? 'unavailable', model: model ?? 'unavailable',
  }, { status: s ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
