import { replay, replayInput } from '../../../../guardian/desk.ts';
import { guarded } from '../../../../guardian/guard.ts';

/** { action: 'load', id } or { action: 'clear' } */
export const POST = (request: Request) => guarded(request, 'replay', replayInput, (input) => replay(input));
