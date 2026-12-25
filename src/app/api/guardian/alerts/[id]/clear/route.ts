import { clearAlert, nothing } from '../../../../../../guardian/desk.ts';
import { guarded } from '../../../../../../guardian/guard.ts';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return guarded(request, 'clear_alert', nothing, () => clearAlert(id));
}
