/** Daily limits. Owner: voice. "Today" is the last 24 hours on the real clock, whatever the demo clock says. */
import { db, tx } from '../db/index.ts';
import { realNow } from '../lib/clock.ts';
import { bareAddress, shouldAutoReply, type AutoReplyDecision } from '../lib/mail-safety.ts';
import { getMailRegistry } from '../lib/registry.ts';
import { getSettings } from '../lib/settings.ts';

export interface BudgetState { autoRepliesToday: number; autoReplyLimit: number; llmUsdToday: number; llmUsdLimit: number }

const dayAgo = () => new Date(realNow().getTime() - 86_400_000).toISOString();
/** Automatic answers that used up mail allowance. Letters answered on the site do not. */
const AUTO = "intent = 'reply_to_reporter' and not requires_approval and status = 'sent' and delivery <> 'web' and sent_at > $1";

/** Letters answered for one writer in 24 hours. */
const PER_WRITER = 5;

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
  const d = shouldAutoReply({ ...base, repliesToSenderToday: s.n, repliesToday: b.autoRepliesToday, dailyBudget: b.autoReplyLimit, maxPerSenderPerDay: PER_WRITER });
  return { ...d, overLimit: !d.reply };
}

/**
 * Takes one of the day's places for a letter, before anything is spent on reading it. Sent answers are
 * counted too late for this: a burst arrives long before the first answer leaves. Returns why there is
 * no place, or null. A letter that is tried again keeps the place it has.
 */
export async function takePlace(inboundId: string, from: string): Promise<string | null> {
  const { daily_auto_reply_budget: limit } = await getSettings();
  return tx(async (t) => {
    // One at a time, or two letters could both see the last place free.
    await t.query("select pg_advisory_xact_lock(hashtext('rivermouth letters'))");
    const [c] = await t.query<{ mine: number; everyone: number; has: boolean }>(
      `select count(*) filter (where from_address = $2 and accepted_at > $3) as mine, count(*) filter (where accepted_at > $3) as everyone,
         coalesce(bool_or(id = $1), false) as has from inbound_messages where accepted_at is not null`, [inboundId, from, dayAgo()]);
    if (c.has) return null;
    if (c.mine >= PER_WRITER) return `this writer has sent ${PER_WRITER} letters today`;
    if (c.everyone >= limit) return "today's limit for letters is reached";
    await t.query('update inbound_messages set accepted_at = $2 where id = $1', [inboundId, realNow().toISOString()]);
    return null;
  });
}
