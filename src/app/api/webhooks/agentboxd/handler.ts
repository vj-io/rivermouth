/** Takes Agentboxd's word only for which message arrived. Its content is always fetched from the API. */
import { z } from 'zod';
import { ingest, noteArrival } from '../../../../agent/pipeline.ts';
import { verifyMailroomSignature } from '../../../../lib/mail-safety.ts';
import { logStep, safeError } from '../../../../outbound/desk.ts';
import { readBody } from '../../letters/read-body.ts';

// Each message can be announced up to three times. `released` is the one that follows a hold.
const ARRIVALS = ['message.received', 'message.enriched', 'message.released'];
const id = z.string().min(1).max(200);
const eventSchema = z.object({ type: z.string(), data: z.unknown() });
// The two payload styles a webhook can be registered with: ids only, or the whole message.
const dataSchema = z.union([
  z.object({ message_id: id, inbox_id: id }).transform((d) => ({ message: d.message_id, inbox: d.inbox_id, withheld: false })),
  z.object({ message: z.object({ id, withheld: z.unknown().optional() }), inbox: z.object({ id }) }).transform((d) => ({ message: d.message.id, inbox: d.inbox.id, withheld: !!d.message.withheld })),
]);

/** `later` runs work after the response has gone out: the provider gives up on a slow answer and sends again. */
export async function receive(request: Request, later: (work: () => Promise<void>) => void, run = ingest): Promise<Response> {
  const rawBody = await readBody(request, 2 * 1024 * 1024);
  if (rawBody === null) return new Response(null, { status: 413 });
  const signed = verifyMailroomSignature({
    timestamp: request.headers.get('x-mailroom-timestamp'), signature: request.headers.get('x-mailroom-signature'), rawBody, secret: process.env.AGENTBOXD_WEBHOOK_SECRET ?? '',
  });
  if (!signed) return new Response(null, { status: 401 });

  let json: unknown;
  try { json = JSON.parse(rawBody); } catch { return new Response(null, { status: 400 }); }
  const event = eventSchema.safeParse(json);
  if (!event.success || !ARRIVALS.includes(event.data.type)) return new Response(null, { status: 204 });
  const data = dataSchema.safeParse(event.data.data);
  if (!data.success) {
    logStep('webhook_unreadable', { type: event.data.type });
    return new Response(null, { status: 204 });
  }
  const { message, inbox, withheld } = data.data;
  if (withheld) return new Response(null, { status: 204 });
  // Stored before the answer: once the provider hears 204 it will not send this again.
  if (await noteArrival(message, inbox)) later(() => run(message, inbox).catch((e) => logStep('ingest_failed', { error: safeError(e) })));
  return new Response(null, { status: 204 });
}
