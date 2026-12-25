import { nothing } from '../../../../guardian/desk.ts';
import { guarded } from '../../../../guardian/guard.ts';
import { clearCookie } from '../../../../lib/session.ts';

export async function POST(request: Request): Promise<Response> {
  const response = await guarded(request, 'logout', nothing, async () => {});
  if (response.ok) response.headers.set('Set-Cookie', clearCookie());
  return response;
}
