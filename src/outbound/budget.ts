/** Daily limits. Owner: voice. "Today" is the last 24 hours on the real clock, whatever the demo clock says. */
import { db } from '../db/index.ts';
import { realNow } from '../lib/clock.ts';
import { bareAddress, shouldAutoReply, type AutoReplyDecision } from '../lib/mail-safety.ts';
import { getMailRegistry } from '../lib/registry.ts';
import { getSettings } from '../lib/settings.ts';

export interface BudgetState { autoRepliesToday: number; autoReplyLimit: number; llmUsdToday: number; llmUsdLimit: number }

const dayAgo = () => new Date(realNow().getTime() - 86_400_000).toISOString();
/** Automatic answers that used up mail allowance. Letters answered on the site do not. */
const AUTO = "intent = 'reply_to_reporter' and not requires_approval and status = 'sent' and delivery <> 'web' and sent_at > $1";

/** Starts the key of a reply that holds only the emergency numbers. The limits do not stop it: the key allows one a day for each writer. */
export const PHONE_LINE = 'phone:';

export async function budgetState(): Promise<BudgetState> {
  const s = await getSettings();
  const [m] = await db.query<{ n: number }>(`select count(*) as n from outbound_messages where ${AUTO}`, [dayAgo()]);
  const [l] = await db.query<{ usd: number }>('select coalesce(sum(est_cost_usd), 0) as usd from llm_usage where at > $1', [dayAgo()]);
  return { autoRepliesToday: m.n, autoReplyLimit: s.daily_auto_reply_budget, llmUsdToday: l.usd, llmUsdLimit: s.daily_llm_budget_usd };
}

/** Whether a message may be answered without a person looking first. `overLimit` marks one that is fine but has to wait. */
export async function autoReplyCheck(m: { from: string; headers: Record<string, string>; channel: string }): Promise<AutoReplyDecision & { overLimit: boolean }> {
  if (m.channel === 'web') return { reply: true, reason: 'ok', overLimit: false };
  const reg = await getMailRegistry();
  const base = { from: m.from, headers: m.headers, selfAddresses: [...reg.rivers.map((r) => r.inbox), reg.sandboxRegulator!.email] };
  const ignoringLimits = shouldAutoReply({ ...base, repliesToSenderToday: 0, repliesToday: 0, dailyBudget: 1 });
  if (!ignoringLimits.reply) return { ...ignoringLimits, overLimit: false };
  const [s] = await db.query<{ n: number }>(`select count(*) as n from outbound_messages where ${AUTO} and $2 = any(to_addresses)`, [dayAgo(), bareAddress(m.from)]);
  const b = await budgetState();
  const d = shouldAutoReply({ ...base, repliesToSenderToday: s.n, repliesToday: b.autoRepliesToday, dailyBudget: b.autoReplyLimit });
  return { ...d, overLimit: !d.reply };
}
