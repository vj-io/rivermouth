/**
 * Moves each open case along the follow-up ladder, at most one step per pass.
 *
 * What has already been done is read from the database every time, so a crash anywhere and any
 * number of passes give each step once. nudges_sent and escalation_level are raised by dispatch.
 */
import { draftEscalation, draftNudge } from '../agent/compose.ts';
import { db } from '../db/index.ts';
import { now } from '../lib/clock.ts';
import { nextAction, type CaseStatus, type InboundKind } from '../lib/followup.ts';
import { appendEvent } from '../lib/ledger.ts';
import { loadRegistryFile } from '../lib/registry-file.ts';
import { discardOutbound } from '../outbound/dispatch.ts';

interface CaseRow {
  id: string; public_id: string; water_body: string; status: CaseStatus; sent_at: string | null; last_out: string | null;
  last_inbound_at: string | null; last_inbound_kind: InboundKind | null; auto_nudge: boolean; stale_flagged: boolean;
  nudges_done: number; level_done: number;
}
const real = { draftNudge, draftEscalation, discardOutbound };

/** Returns how many cases moved. */
export async function runFollowups(deps = real): Promise<number> {
  const at = await now();
  const errors: string[] = [];
  let moved = 0;
  // A step the guardian discarded counts as done: the ladder goes on to the next one when it is due.
  const cases = await db.query<CaseRow>(
    `select c.*,
       greatest(c.last_outbound_at, (select max(o.sent_at) from outbound_messages o where o.case_id = c.id and o.intent in ('nudge', 'escalation') and o.status = 'sent')) as last_out,
       greatest(c.nudges_sent, (select max(o.nudge_number) from outbound_messages o where o.case_id = c.id and o.intent = 'nudge' and o.status in ('sent', 'cancelled'))) as nudges_done,
       greatest(c.escalation_level, (select max(o.escalation_level) from outbound_messages o where o.case_id = c.id and o.intent = 'escalation' and o.status in ('sent', 'cancelled'))) as level_done
     from cases c where c.status in ('sent', 'acknowledged') order by c.opened_at`);
  for (const c of cases) {
    try { if (await step(c, at, deps)) moved++; } catch (e) { errors.push(`${c.public_id}: ${e instanceof Error ? e.message : e}`); }
  }

  // Asking again after an answer, or on a finished case, would be wrong: take those letters back.
  const pointless = await db.query<{ id: string; status: string }>(
    `select o.id, c.status from outbound_messages o join cases c on c.id = o.case_id
     where o.status in ('draft', 'awaiting_approval', 'approved')
       and ((o.intent in ('nudge', 'escalation') and c.status in ('responded', 'resolved', 'closed')) or (o.intent = 'complaint' and c.status in ('resolved', 'closed')))`);
  for (const o of pointless) {
    try { await deps.discardOutbound(o.id, 'system', o.status === 'responded' ? 'an answer arrived' : `the case is ${o.status}`); } catch (e) { errors.push(`withdrawing ${o.id}: ${e instanceof Error ? e.message : e}`); }
  }
  if (errors.length) throw new Error(errors.join('; '));
  return moved;
}

async function step(c: CaseRow, at: Date, deps: typeof real): Promise<boolean> {
  const registry = loadRegistryFile();
  const rungs = registry.rivers.find((r) => r.slug === c.water_body)?.escalation.length ?? 1;
  const policy = { ...registry.followupPolicy, maxEscalationLevel: Math.min(registry.followupPolicy.maxEscalationLevel, rungs - 1) };
  const next = nextAction({
    status: c.status, sentAt: c.sent_at ?? undefined, lastOutboundAt: c.last_out ?? undefined,
    lastInboundAt: c.last_inbound_at ?? undefined, lastInboundKind: c.last_inbound_kind ?? undefined,
    nudgesSent: c.nudges_done, escalationLevel: c.level_done, autoNudge: c.auto_nudge, staleFlagged: c.stale_flagged,
  }, at, policy);

  switch (next.kind) {
    case 'none': return false;
    case 'nudge': {
      const drafted = await db.query("select 1 from outbound_messages where case_id = $1 and intent = 'nudge' and nudge_number = $2", [c.id, next.number]);
      if (drafted.length) return false;
      await deps.draftNudge(c.id, next.number, policy.nudgeDays.length, next.requiresApproval);
      return true;
    }
    case 'escalate': {
      const drafted = await db.query("select 1 from outbound_messages where case_id = $1 and intent = 'escalation' and escalation_level = $2", [c.id, next.toLevel]);
      if (drafted.length) return false;
      await deps.draftEscalation(c.id, next.toLevel);
      return true;
    }
    case 'flag_stale':
      await appendEvent({
        caseId: c.id, kind: 'flagged_stale', actor: 'system', data: { days: policy.staleFlagDays },
        summary: `Unanswered: ${policy.staleFlagDays} days after the complaint was sent, no substantive answer has been received.`,
      }, async (t) => {
        if (!(await t.query('update cases set stale_flagged = true where id = $1 and not stale_flagged returning id', [c.id])).length) throw new Error('already flagged');
      });
      return true;
    case 'guardian_review':
      return (await db.query("update cases set status = 'responded' where id = $1 and status in ('sent', 'acknowledged') returning id", [c.id])).length > 0;
  }
}
