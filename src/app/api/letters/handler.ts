/** What the two letter routes do. Kept apart from the route files so tests can hand in a rate limiter. */
import { z } from 'zod';
import { submitLetter, tokenHash } from '../../../agent/pipeline.ts';
import { db } from '../../../db/index.ts';
import { checkSource, Refused } from '../../../guardian/guard.ts';
import { bodyConfig } from '../../../lib/registry-file.ts';
import { validSession } from '../../../lib/session.ts';
import type { LetterView } from '../../../lib/types.ts';
import { logStep, safeError } from '../../../outbound/desk.ts';
import { readBody } from './read-body.ts';

const letterSchema = z.object({
  to: z.string().refine((s) => !!bodyConfig(s), 'no such water body'),
  subject: z.string().trim().max(120).default(''),
  body: z.string().trim().min(10).max(4000),
  waterColour: z.number().int().min(1).max(21).nullish(),
  place: z.string().trim().max(160).nullish(),
  lat: z.number().min(-90).max(90).nullish(), lon: z.number().min(-180).max(180).nullish(),
});
export type Limiter = (request: Request, name: string, max: number, windowSeconds: number) => Promise<Response | null>;
const refuse = (status: number, error: string, message: string) => Response.json({ error, message }, { status });

export async function postLetter(request: Request, limit: Limiter, submit = submitLetter): Promise<Response> {
  // The same check as on the guardian desk: only our own pages may post, and only JSON.
  try { checkSource(request); } catch (e) {
    if (e instanceof Refused) return refuse(e.status, e.code, e.message);
    throw e;
  }
  const raw = await readBody(request, 16 * 1024);
  if (raw === null) return refuse(413, 'too_large', 'The letter is too large.');
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return refuse(400, 'not_json', 'Send the letter as JSON.'); }
  const letter = letterSchema.safeParse(input);
  if (!letter.success) return refuse(400, 'invalid', `Check: ${[...new Set(letter.error.issues.map((i) => i.path.join('.') || 'letter'))].join(', ')}.`);
  // Counted only once the letter is good, so a typing mistake does not use up someone's six.
  const over = await limit(request, 'letters', 6, 3600);
  if (over) return over;
  try {
    // A letter from a signed-in guardian is ours, not the public's, and its case has to say so.
    const demo = await validSession(request.headers.get('cookie'));
    return Response.json(await submit({ ...letter.data, demo }), { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    logStep('letter_not_stored', { error: safeError(e) });
    return refuse(500, 'failed', 'The letter was not saved. Try again in a minute.');
  }
}

export async function getLetter(token: string): Promise<Response> {
  const view = /^[A-Za-z0-9_-]{43}$/.test(token) ? await readLetter(token) : null;
  return Response.json(view ?? { error: 'not_found' }, { status: view ? 200 : 404, headers: { 'Cache-Control': 'no-store' } });
}

async function readLetter(token: string): Promise<LetterView | null> {
  const [r] = await db.query<Omit<LetterView, 'to'> & { slug: string }>(
    `select i.water_body as slug, coalesce(i.subject, '') as subject, coalesce(i.body_text, '') as body, i.received_at as "receivedAt", i.status, i.engine, i.progress,
       (select c.public_id from cases c where c.id = i.case_id) as "caseId",
       (select jsonb_build_object('subject', o.subject, 'body', o.body_text, 'sentAt', o.sent_at, 'engine', o.engine) from outbound_messages o
         where o.inbound_id = i.id and o.intent = 'reply_to_reporter' and o.status = 'sent' limit 1) as reply
     from inbound_messages i where i.letter_token_hash = $1`, [tokenHash(token)]);
  if (!r) return null;
  const { slug, ...view } = r;
  return { to: { slug, name: bodyConfig(slug)!.name }, ...view };
}
