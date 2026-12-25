/**
 * The only file that imports the Anthropic SDK. Every call first takes what it could cost at worst out
 * of the day's budget, and gives back what it did not use. An answer that is cut off, refused or fails
 * its checks is asked for once more; after that the caller falls back to fixed rules.
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import { db, tx } from '../db/index.ts';
import { budgetState } from '../outbound/budget.ts';
import { logStep } from '../outbound/desk.ts';
import { realNow } from './clock.ts';
import { getSettings } from './settings.ts';

export type LlmStatus = 'ready' | 'no_key' | 'budget_spent';
export async function llmStatus(): Promise<LlmStatus> {
  if (!process.env.ANTHROPIC_API_KEY) return 'no_key';
  const b = await budgetState();
  return b.llmUsdToday >= b.llmUsdLimit ? 'budget_spent' : 'ready';
}

/** What other modules need of the SDK's types, so that they need not import it. */
export type Content = Anthropic.ContentBlockParam;
export type Tool = Anthropic.Tool;

type Params = Anthropic.MessageCreateParamsNonStreaming;
export interface LlmClient { messages: { create(params: Params): Promise<Anthropic.Message> } }
let client: LlmClient | null = null;
/** For tests: a stand-in for the SDK's client. Null goes back to the real one. */
export function useLlmClient(c: LlmClient | null): void { client = c; }
const theClient = (): LlmClient => (client ??= new Anthropic({ timeout: 90_000, maxRetries: 0 }));

/** Its message is safe to log: it never quotes the letter or the answer. */
export class LlmError extends Error {
  /** false when asking again cannot help */
  again: boolean;
  constructor(message: string, again = true) { super(message); this.name = 'LlmError'; this.again = again; }
}

export const MODELS = {
  reasoning: () => process.env.MODEL_REASONING || 'claude-sonnet-5-6',
  fast: () => process.env.MODEL_FAST || 'claude-haiku-5-5',
};

interface Price { in: number; out: number; write: number; read: number }
// US dollars per million tokens, five-minute cache writes.
// Source: https://platform.claude.com/docs/en/about-claude/pricing, read 25 December 2026.
const PRICES: Record<string, Price> = {
  'claude-sonnet-5-6': { in: 2, out: 10, write: 2.5, read: 0.1 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, write: 0.125, read: 0.01 },
  'claude-opus-5-6': { in: 4, out: 20, write: 5, read: 0.2 },
};
const HAIKU_OVER_100K: Price = { in: 0.5, out: 2.5, write: 0.625, read: 0.05 };

type Usage = Pick<Anthropic.Usage, 'input_tokens' | 'output_tokens' | 'cache_creation_input_tokens' | 'cache_read_input_tokens'>;
export function costUsd(model: string, u: Usage): number {
  const write = u.cache_creation_input_tokens ?? 0, read = u.cache_read_input_tokens ?? 0;
  // A model we have no price for counts as the dearest one, so the budget errs on the safe side.
  let p = PRICES[model] ?? PRICES['claude-opus-5-6'];
  if (model === 'claude-haiku-5-5' && u.input_tokens + write + read > 100_000) p = HAIKU_OVER_100K;
  return (u.input_tokens * p.in + u.output_tokens * p.out + write * p.write + read * p.read) / 1e6;
}

export type Purpose = 'triage' | 'investigate' | 'compose' | 'classify_reply';
type Effort = 'low' | 'medium' | 'high';

/** More than any picture we send can count for. */
const TOKENS_PER_PHOTO = 5_000;
/** Puts the most a call can cost on the bill before it is made, so that calls under way count too. */
async function reserve(purpose: Purpose, params: Params): Promise<string> {
  let photos = 0;
  const words = JSON.stringify(params, (k, v) => (k === 'data' && typeof v === 'string' ? (photos++, '') : v));
  // Three bytes a token is on the high side in every script, and every token is priced as a cache write, the dearest way in.
  const input = Math.ceil(Buffer.byteLength(words) / 3) + photos * TOKENS_PER_PHOTO;
  const usd = costUsd(params.model, { input_tokens: 0, cache_creation_input_tokens: input, cache_read_input_tokens: 0, output_tokens: params.max_tokens });
  const { daily_llm_budget_usd: limit } = await getSettings();
  return tx(async (t) => {
    // One at a time, or two calls could both see the last of the budget.
    await t.query("select pg_advisory_xact_lock(hashtext('rivermouth model budget'))");
    const [row] = await t.query<{ id: string }>(
      `insert into llm_usage (purpose, model, input_tokens, output_tokens, est_cost_usd)
       select $1, $2, $3, $4, $5::numeric where $5::numeric + (select coalesce(sum(est_cost_usd), 0) from llm_usage where at > $6) <= $7::numeric returning id`,
      [purpose, params.model, input, params.max_tokens, usd.toFixed(5), new Date(realNow().getTime() - 86_400_000).toISOString(), limit]);
    if (!row) throw new LlmError('the model is not available: budget_spent', false);
    return row.id;
  });
}

/** Refusals that pass with time, as the SDK's own retry counts them. No status at all means no answer came. */
const passes = (status: number | undefined): boolean => !status || [408, 409, 429].includes(status) || status >= 500;

async function call(purpose: Purpose, params: Params, triesLeft = 1): Promise<Anthropic.Message> {
  if (!process.env.ANTHROPIC_API_KEY) throw new LlmError('the model is not available: no_key', false);
  const bill = await reserve(purpose, params);
  const began = Date.now();
  let res: Anthropic.Message;
  // What was reserved stays on the bill when this throws: a call that broke off may still have been paid for.
  try { res = await theClient().messages.create(params); } catch (e) {
    if (!(e instanceof Anthropic.APIError)) throw e;
    // Tried again here and not by the SDK, so that the second try has its own place in the budget.
    if (triesLeft && passes(e.status)) {
      await new Promise((ok) => setTimeout(ok, 500));
      return call(purpose, params, triesLeft - 1);
    }
    // The provider's message can quote the request, so only the status goes on.
    throw new LlmError(`model provider: ${e.status ?? 'no answer'} ${e.type ?? e.constructor.name}`, false);
  }
  const u = res.usage, usd = costUsd(params.model, u);
  await db.query('update llm_usage set input_tokens = $2, output_tokens = $3, est_cost_usd = $4 where id = $1',
    [bill, u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), u.output_tokens, usd.toFixed(5)]);
  logStep('model_call', { purpose, model: params.model, stop: res.stop_reason, in: u.input_tokens, out: u.output_tokens, cached: u.cache_read_input_tokens ?? 0, usd: Number(usd.toFixed(5)), ms: Date.now() - began });
  return res;
}

export interface Question<T> {
  purpose: Purpose; model: string; system: string; content: Content[]; effort: Effort; schema: z.ZodType<T>;
  /** Returns the answer as it may be used. Throws LlmError with the reason when it may not. */
  check(value: T): T;
}

/** Thinking counts towards this limit, so it is far above what any answer needs. */
const MAX_TOKENS = 16_000;

function read<T>(q: Question<T>, res: Anthropic.Message): T {
  if (res.stop_reason !== 'end_turn') throw new LlmError(`the model stopped early: ${res.stop_reason}`);
  const text = res.content.findLast((b) => b.type === 'text')?.text ?? '';
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new LlmError('the answer was not JSON'); }
  // The provider enforces the shape but not lengths and counts, so our own schema has the last word.
  const parsed = q.schema.safeParse(json);
  if (!parsed.success) throw new LlmError(`the answer does not fit: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.code}`).join('; ')}`);
  return q.check(parsed.data);
}

/** Asks for a structured answer, and once more with the reason if the first cannot be used. `base` ends with a user turn. */
async function answer<T>(q: Question<T>, base: Params): Promise<T> {
  const params: Params = { ...base, messages: [...base.messages], output_config: { effort: q.effort, format: zodOutputFormat(q.schema) } };
  for (let attempt = 1; ; attempt++) {
    const res = await call(q.purpose, params);
    try { return read(q, res); } catch (e) {
      if (attempt > 1 || !(e instanceof LlmError) || !e.again) throw e;
      logStep('model_answer_rejected', { purpose: q.purpose, reason: e.message });
      // A finished answer stays in the history and is corrected. One that broke off is dropped and asked for again.
      if (res.stop_reason === 'end_turn' && res.content.length) {
        params.messages.push({ role: 'assistant', content: res.content }, { role: 'user', content: `That cannot be used: ${e.message}. Write it again, whole, with that put right.` });
      }
    }
  }
}

/** One step: a question and a structured answer. */
export const ask = <T>(q: Question<T>): Promise<T> =>
  answer(q, { model: q.model, max_tokens: MAX_TOKENS, system: q.system, messages: [{ role: 'user', content: q.content }] });

export interface ToolSet {
  tools: Tool[];
  /** Never throws: a tool that fails says so in its answer. */
  run(name: string, input: unknown): Promise<{ ok: boolean; text: string }>;
  maxCalls: number;
}
/** Lets the model look things up as it sees fit, then asks for its structured answer. The history only ever grows. */
export async function askWithTools<T>(q: Question<T> & ToolSet, finalRequest: string): Promise<T> {
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: q.content }];
  const base: Params = { model: q.model, max_tokens: MAX_TOKENS, system: q.system, tools: q.tools, messages, cache_control: { type: 'ephemeral' } };
  let used = 0;
  while (used < q.maxCalls) {
    const res = await call(q.purpose, { ...base, tool_choice: { type: 'auto' }, output_config: { effort: q.effort } });
    if (res.stop_reason !== 'tool_use' && res.stop_reason !== 'end_turn') throw new LlmError(`the model stopped early: ${res.stop_reason}`);
    if (res.content.length) messages.push({ role: 'assistant', content: res.content });
    if (res.stop_reason === 'end_turn') break;
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const b of res.content) {
      if (b.type !== 'tool_use') continue;
      const r = ++used <= q.maxCalls ? await q.run(b.name, b.input) : { ok: false, text: 'No more lookups are allowed.' };
      results.push({ type: 'tool_result', tool_use_id: b.id, content: r.text, is_error: !r.ok });
    }
    if (!results.length) throw new LlmError('the model asked for a lookup without naming one');
    messages.push({ role: 'user', content: results });
  }
  const last = messages.at(-1)!, request: Anthropic.TextBlockParam = { type: 'text', text: finalRequest };
  if (last.role === 'user') last.content = [...last.content as Content[], request];
  else messages.push({ role: 'user', content: [request] });
  return answer(q, { ...base, tool_choice: { type: 'none' } });
}
