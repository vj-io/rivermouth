import { caseInput, changeCase } from '../../../../../guardian/desk.ts';
import { guarded } from '../../../../../guardian/guard.ts';

/** { status?: 'resolved' | 'closed', reason?, autoNudge?, note? } */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return guarded(request, 'case', caseInput, (change, who) => changeCase(id, change, who));
}
