/** Daily limits. Owner: voice. */
export interface BudgetState { autoRepliesToday: number; autoReplyLimit: number; llmUsdToday: number; llmUsdLimit: number }
export async function budgetState(): Promise<BudgetState> { throw new Error('not built yet'); }
