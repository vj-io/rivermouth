import { edit, editInput } from '../../../../../guardian/desk.ts';
import { guarded } from '../../../../../guardian/guard.ts';

/** { subject?, body? }. Answers { contentHash }, and withdraws any earlier approval. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return guarded(request, 'edit', editInput, (change) => edit(id, change));
}
