import { createHash, timingSafeEqual } from 'node:crypto';
import { runTick } from '../../../../scheduler/tick.ts';

const digest = (s: string) => createHash('sha256').update(s).digest();

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response(null, { status: 404 });
  if (!timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${secret}`))) return new Response(null, { status: 401 });
  return Response.json(await runTick(), { headers: { 'Cache-Control': 'no-store' } });
}
