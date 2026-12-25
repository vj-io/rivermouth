import { deskIsLocked, loginInput, passcodeMatches } from '../../../../guardian/desk.ts';
import { checkSource, readJson, Refused, refusal } from '../../../../guardian/guard.ts';
import { limit } from '../../../../lib/rate-limit.ts';
import { issueCookie } from '../../../../lib/session.ts';

/** { passcode } */
export async function POST(request: Request): Promise<Response> {
  try {
    if (deskIsLocked()) throw new Refused(503, 'locked', 'The guardian desk is locked. It needs a passcode of 16 characters or more and, where a session secret is set, one of 32 or more.');
    checkSource(request);
    // No cap on everyone together: a flood from many addresses would shut the guardian out. The passcode is long enough to stand on its own.
    const tooMany = await limit(request, 'guardian-login', 5, 15 * 60, Infinity);
    if (tooMany) return tooMany;
    const { passcode } = await readJson(request, loginInput);
    if (!passcodeMatches(passcode)) throw new Refused(401, 'wrong_passcode', 'That passcode is not right.');
    return Response.json({ ok: true }, { headers: { 'Set-Cookie': issueCookie(), 'Cache-Control': 'no-store' } });
  } catch (e) { return refusal(e, 'login'); }
}
