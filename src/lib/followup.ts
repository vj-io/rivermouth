/**
 * Rivermouth — follow-up ladder (pure function, no I/O).
 *
 * The single most valuable thing the agent does is the thing volunteers run out of
 * energy for: it keeps asking, politely, on a schedule, until someone answers.
 *
 * Given where a case stands and what time it is, nextAction() says what should
 * happen next and whether a human must approve it first.
 *
 * Safety rules encoded here (see 02_product/safety-ethics-guardrails.md):
 *  - A nudge goes ONLY to the recipients of an already-approved message, in the same
 *    thread. It may be pre-approved per case (autoNudge) — bounded autonomy.
 *  - An escalation reaches a NEW recipient, so it ALWAYS requires approval.
 *  - Any real reply from the other side stops the clock and hands the case to a human.
 *
 * Run the tests: node --test src/lib/followup.test.ts
 */

export type CaseStatus =
  | 'draft' | 'awaiting_approval' | 'sent' | 'acknowledged' | 'responded' | 'resolved' | 'closed';

/** How the triage model classified the latest message from the other side. */
export type InboundKind = 'auto_ack' | 'acknowledgment' | 'referral' | 'substantive' | 'closure';

export interface CaseTimeline {
  status: CaseStatus;
  /** when the approved complaint was first sent */
  sentAt?: string;
  /** when we last sent anything on this case (complaint, nudge or escalation) */
  lastOutboundAt?: string;
  lastInboundAt?: string;
  lastInboundKind?: InboundKind;
  nudgesSent: number;
  /** 0 = primary contact only; 1+ = escalation rungs already used */
  escalationLevel: number;
  /** guardian pre-approved same-thread nudges for this case */
  autoNudge: boolean;
  /** the public ledger already shows the "unanswered" badge */
  staleFlagged: boolean;
}

export interface FollowupPolicy {
  /** days after sentAt for nudge #1, #2, ... */
  nudgeDays: number[];
  /** days after sentAt before proposing escalation to the next rung */
  escalateDays: number;
  /** days after sentAt before the public ledger marks the case unanswered */
  staleFlagDays: number;
  /** an acknowledgment or referral buys the recipient this many quiet days */
  ackGraceDays: number;
  /** how many escalation rungs exist for this river's registry */
  maxEscalationLevel: number;
}

export const DEFAULT_POLICY: FollowupPolicy = {
  nudgeDays: [3, 7],
  escalateDays: 14,
  staleFlagDays: 30,
  ackGraceDays: 7,
  maxEscalationLevel: 2,
};

export type FollowupAction =
  | { kind: 'none'; reason: string; nextCheckAt?: string }
  | { kind: 'nudge'; number: number; requiresApproval: boolean; reason: string }
  | { kind: 'escalate'; toLevel: number; requiresApproval: true; reason: string }
  | { kind: 'flag_stale'; reason: string }
  | { kind: 'guardian_review'; reason: string };

const DAY = 86_400_000;

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * DAY).toISOString();
}

export function nextAction(c: CaseTimeline, now: Date, policy: FollowupPolicy = DEFAULT_POLICY): FollowupAction {
  if (c.status === 'draft' || c.status === 'awaiting_approval') {
    return { kind: 'none', reason: 'not sent yet' };
  }
  if (c.status === 'resolved' || c.status === 'closed') {
    return { kind: 'none', reason: 'case is finished' };
  }
  if (c.status === 'responded') {
    return { kind: 'none', reason: 'waiting for the guardian to review the reply' };
  }
  if (!c.sentAt) return { kind: 'none', reason: 'no send time recorded' };

  const nowMs = now.getTime();
  const sentMs = Date.parse(c.sentAt);
  const lastOutMs = Date.parse(c.lastOutboundAt ?? c.sentAt);
  const lastInMs = c.lastInboundAt ? Date.parse(c.lastInboundAt) : null;
  const heardSinceLastOutbound = lastInMs !== null && lastInMs > lastOutMs;

  // A real answer always goes to a human, immediately.
  if (heardSinceLastOutbound && (c.lastInboundKind === 'substantive' || c.lastInboundKind === 'closure')) {
    return { kind: 'guardian_review', reason: `the recipient sent a ${c.lastInboundKind} reply` };
  }

  // A human acknowledgment or referral buys quiet time. A machine auto-ack does not.
  if (heardSinceLastOutbound && (c.lastInboundKind === 'acknowledgment' || c.lastInboundKind === 'referral')) {
    const quietUntil = (lastInMs as number) + policy.ackGraceDays * DAY;
    if (nowMs < quietUntil) {
      return {
        kind: 'none',
        reason: `recipient sent a ${c.lastInboundKind}; holding ${policy.ackGraceDays} days`,
        nextCheckAt: new Date(quietUntil).toISOString(),
      };
    }
  }

  const daysSinceSent = (nowMs - sentMs) / DAY;

  // The ledger badge is a fact about elapsed time; it does not wait on anything else.
  if (!c.staleFlagged && daysSinceSent >= policy.staleFlagDays) {
    return { kind: 'flag_stale', reason: `no substantive answer in ${policy.staleFlagDays} days` };
  }

  // Never send two outbound messages on the same case within a day.
  if (nowMs - lastOutMs < DAY) {
    return { kind: 'none', reason: 'already wrote within the last day', nextCheckAt: new Date(lastOutMs + DAY).toISOString() };
  }

  if (c.nudgesSent < policy.nudgeDays.length) {
    const due = policy.nudgeDays[c.nudgesSent];
    if (daysSinceSent >= due) {
      return {
        kind: 'nudge',
        number: c.nudgesSent + 1,
        requiresApproval: !c.autoNudge,
        reason: `${Math.floor(daysSinceSent)} days since the complaint with no substantive answer`,
      };
    }
    return { kind: 'none', reason: `nudge #${c.nudgesSent + 1} due on day ${due}`, nextCheckAt: addDays(c.sentAt, due) };
  }

  if (c.escalationLevel < policy.maxEscalationLevel) {
    // Each rung waits one further escalateDays period after the previous one.
    const due = policy.escalateDays * (c.escalationLevel + 1);
    if (daysSinceSent >= due) {
      return {
        kind: 'escalate',
        toLevel: c.escalationLevel + 1,
        requiresApproval: true,
        reason: `${Math.floor(daysSinceSent)} days and ${c.nudgesSent} nudges without a substantive answer`,
      };
    }
    return { kind: 'none', reason: `escalation to level ${c.escalationLevel + 1} due on day ${due}`, nextCheckAt: addDays(c.sentAt, due) };
  }

  if (!c.staleFlagged) {
    return { kind: 'none', reason: 'ladder exhausted; waiting for the stale flag', nextCheckAt: addDays(c.sentAt, policy.staleFlagDays) };
  }
  return { kind: 'none', reason: 'ladder exhausted; case stays on the public ledger as unanswered' };
}
