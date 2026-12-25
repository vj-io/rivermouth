import { nothing } from '../../../../guardian/desk.ts';
import { guarded } from '../../../../guardian/guard.ts';
import { clearCookie, endSessions } from '../../../../lib/session.ts';

/** Ends every session, not only this one: a copied cookie stops working too. */
export async function POST(request: Request): Promise<Response> {
  const response = await guarded(request, 'logout', nothing, () => endSessions());
  if (response.ok) response.headers.set('Set-Cookie', clearCookie());
  return response;
}
