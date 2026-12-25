import { discard, discardInput } from '../../../../../../guardian/desk.ts';
import { guarded } from '../../../../../../guardian/guard.ts';

/** { reason } */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return guarded(request, 'discard', discardInput, ({ reason }, who) => discard(id, who, reason));
}
