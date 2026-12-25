/** The only file that imports the Anthropic SDK. Owner: voice. */
export type LlmStatus = 'ready' | 'no_key' | 'budget_spent';
export async function llmStatus(): Promise<LlmStatus> { throw new Error('not built yet'); }
