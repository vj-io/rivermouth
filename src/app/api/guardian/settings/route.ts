import { changeSettings, settingsInput } from '../../../../guardian/desk.ts';
import { guarded } from '../../../../guardian/guard.ts';

/** { outboundEnabled?, dailyAutoReplyBudget?, dailyLlmBudgetUsd?, sandboxScript? } */
export const PATCH = (request: Request) => guarded(request, 'settings', settingsInput, changeSettings);
