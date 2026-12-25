import { getMap } from '../../../../../sensing/network.ts';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const payload = await getMap((await params).slug);
  if (!payload) return Response.json({ error: 'no such river' }, { status: 404 });
  return Response.json(payload, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
