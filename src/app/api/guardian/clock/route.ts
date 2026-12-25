import { clockInput, setClock } from '../../../../guardian/desk.ts';
import { guarded } from '../../../../guardian/guard.ts';

/** { days }: 0 to 60 */
export const POST = (request: Request) => guarded(request, 'clock', clockInput, ({ days }) => setClock(days));
