/** The only file that imports the Anthropic SDK. Owner: voice. */
import { budgetState } from '../outbound/budget.ts';

export type LlmStatus = 'ready' | 'no_key' | 'budget_spent';
export async function llmStatus(): Promise<LlmStatus> {
  if (!process.env.ANTHROPIC_API_KEY) return 'no_key';
  const b = await budgetState();
  return b.llmUsdToday >= b.llmUsdLimit ? 'budget_spent' : 'ready';
}
