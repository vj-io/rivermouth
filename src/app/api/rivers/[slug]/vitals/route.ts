import { getVitals } from '../../../../../sensing/vitals.ts';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const payload = await getVitals((await params).slug);
  if (!payload) return Response.json({ error: 'no such river' }, { status: 404 });
  // Short, and none at all while a replay is moving.
  return Response.json(payload, { headers: { 'Cache-Control': payload.mode === 'replay' ? 'no-store' : 'public, max-age=30' } });
}
