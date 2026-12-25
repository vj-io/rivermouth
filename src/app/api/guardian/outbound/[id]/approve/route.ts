import { approve, approveInput } from '../../../../../../guardian/desk.ts';
import { guarded } from '../../../../../../guardian/guard.ts';

/** { contentHash }: the hash of the text the guardian was looking at */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return guarded(request, 'approve', approveInput, ({ contentHash }, who) => approve(id, contentHash, who));
}
