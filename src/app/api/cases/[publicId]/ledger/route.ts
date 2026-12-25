import { db } from '../../../../../db/index.ts';
import { exportLedger } from '../../../../../lib/ledger.ts';

/** { caseId, entries, count, head }: everything a visitor's browser needs to check the chain itself. */
export async function GET(_request: Request, { params }: { params: Promise<{ publicId: string }> }): Promise<Response> {
  const { publicId } = await params;
  const known = /^[A-Z]{3}-\d{4}-\d{4,}$/.test(publicId) && (await db.query('select 1 from cases where public_id = $1', [publicId])).length > 0;
  if (!known) return Response.json({ error: 'not_found' }, { status: 404 });
  const entries = await exportLedger(publicId);
  return Response.json({ caseId: publicId, entries, count: entries.length, head: entries.at(-1)?.hash ?? '' }, { headers: { 'Cache-Control': 'no-store' } });
}
