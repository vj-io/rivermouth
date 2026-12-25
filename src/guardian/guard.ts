/** What every guardian request goes through before anything happens. */
import type { z } from 'zod';
import { db, json } from '../db/index.ts';
import { redactPublic } from '../lib/mail-safety.ts';
import { validSession } from '../lib/session.ts';

/** A request we understood and will not carry out. `message` is shown to the guardian. */
export class Refused extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
export const notFound = (what: string) => new Refused(404, 'not_found', `No such ${what}.`);

export const guardianName = () => process.env.GUARDIAN_NAME?.trim() || 'Guardian';

/** Browsers always send Origin with POST and PATCH, and a page cannot change it. */
function sameOrigin(request: Request): boolean {
  try {
    const origin = new URL(request.headers.get('origin') ?? '');
    return origin.host === request.headers.get('host') || origin.origin === new URL(process.env.PUBLIC_BASE_URL ?? '').origin;
  } catch { return false; }
}
export function checkSource(request: Request): void {
  if (!sameOrigin(request)) throw new Refused(403, 'wrong_origin', 'This request did not come from this site.');
  // A form on another site cannot send this type without asking the browser first.
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new Refused(415, 'not_json', 'Send JSON.');
}

const MAX_BYTES = 64 * 1024;
export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Refused(413, 'too_long', 'That is too long.');
    chunks.push(chunk);
  }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Refused(400, 'bad_json', 'That is not valid JSON.'); }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new Refused(400, 'bad_input', parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return parsed.data;
}

const headers = { 'Cache-Control': 'no-store' };
export function refusal(e: unknown, action: string): Response {
  if (e instanceof Refused) return Response.json({ error: e.code, message: e.message }, { status: e.status, headers });
  console.error(JSON.stringify({ step: `guardian_${action}`, error: redactPublic(e instanceof Error ? e.message : String(e)).slice(0, 200) }));
  return Response.json({ error: 'failed', message: 'Something went wrong. Please try again.' }, { status: 500, headers });
}

/** Checks the session, where the request came from and its body, writes down who asked, then runs it. */
export async function guarded<T>(request: Request, action: string, schema: z.ZodType<T>, run: (input: T, who: string) => Promise<object | void>): Promise<Response> {
  try {
    if (!await validSession(request.headers.get('cookie'))) throw new Refused(401, 'signed_out', 'Please sign in again.');
    checkSource(request);
    const input = await readJson(request, schema);
    const who = guardianName();
    // Letters and notes are kept where they belong; this record only says how long they were.
    const detail = JSON.stringify({ path: new URL(request.url).pathname, ...input as object }, (_, v) => (typeof v === 'string' && v.length > 100 ? `[${v.length} characters]` : v));
    const [row] = await db.query<{ id: number }>('insert into guardian_actions (who, action, detail) values ($1, $2, $3::jsonb) returning id', [who, action, detail]);
    const result = await run(input, who);
    await db.query('update guardian_actions set done = true where id = $1', [row.id]);
    return Response.json({ ok: true, ...result }, { headers });
  } catch (e) { return refusal(e, action); }
}
