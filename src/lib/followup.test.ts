import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POLICY, nextAction, type CaseTimeline } from './followup.ts';

const SENT = '2026-12-01T12:00:00Z';
const day = (n: number) => new Date(Date.parse(SENT) + n * 86_400_000);
const at = (n: number) => day(n).toISOString();

const base: CaseTimeline = {
  status: 'sent', sentAt: SENT, lastOutboundAt: SENT,
  nudgesSent: 0, escalationLevel: 0, autoNudge: false, staleFlagged: false,
};

test('nothing happens before a case is sent, or after it is finished', () => {
  for (const status of ['draft', 'awaiting_approval', 'resolved', 'closed', 'responded'] as const) {
    assert.equal(nextAction({ ...base, status }, day(40)).kind, 'none');
  }
});

test('quiet until day 3, with the next check time reported', () => {
  const a = nextAction(base, day(2));
  assert.equal(a.kind, 'none');
  assert.equal(a.kind === 'none' && a.nextCheckAt, at(3));
});

test('first nudge on day 3 needs approval unless pre-approved', () => {
  const needs = nextAction(base, day(3));
  assert.deepEqual(needs.kind === 'nudge' && [needs.number, needs.requiresApproval], [1, true]);
  const pre = nextAction({ ...base, autoNudge: true }, day(3));
  assert.deepEqual(pre.kind === 'nudge' && [pre.number, pre.requiresApproval], [1, false]);
});

test('second nudge on day 7, not before', () => {
  const afterFirst = { ...base, nudgesSent: 1, lastOutboundAt: at(3) };
  assert.equal(nextAction(afterFirst, day(6)).kind, 'none');
  const a = nextAction(afterFirst, day(7));
  assert.equal(a.kind === 'nudge' && a.number, 2);
});

test('never writes twice within a day', () => {
  const afterFirst = { ...base, nudgesSent: 1, lastOutboundAt: at(7.5) };
  assert.equal(nextAction(afterFirst, day(8)).kind, 'none');
});

test('escalation is proposed on day 14 and always needs approval, even with autoNudge', () => {
  const c = { ...base, nudgesSent: 2, lastOutboundAt: at(7), autoNudge: true };
  assert.equal(nextAction(c, day(13)).kind, 'none');
  const a = nextAction(c, day(14));
  assert.deepEqual(a.kind === 'escalate' && [a.toLevel, a.requiresApproval], [1, true]);
});

test('second escalation rung waits a further period', () => {
  const c = { ...base, nudgesSent: 2, escalationLevel: 1, lastOutboundAt: at(14) };
  assert.equal(nextAction(c, day(20)).kind, 'none');
  const a = nextAction(c, day(28));
  assert.equal(a.kind === 'escalate' && a.toLevel, 2);
});

test('an automatic acknowledgment does not buy quiet time', () => {
  const c = { ...base, lastInboundAt: at(0.1), lastInboundKind: 'auto_ack' as const };
  assert.equal(nextAction(c, day(3)).kind, 'nudge');
});

test('a human acknowledgment holds the ladder for the grace period, then it resumes', () => {
  const c = { ...base, status: 'acknowledged' as const, lastInboundAt: at(2), lastInboundKind: 'acknowledgment' as const };
  const held = nextAction(c, day(5));
  assert.equal(held.kind, 'none');
  assert.equal(held.kind === 'none' && held.nextCheckAt, at(2 + DEFAULT_POLICY.ackGraceDays));
  assert.equal(nextAction(c, day(9.5)).kind, 'nudge');
});

test('a referral is treated like an acknowledgment', () => {
  const c = { ...base, lastInboundAt: at(1), lastInboundKind: 'referral' as const };
  assert.equal(nextAction(c, day(4)).kind, 'none');
});

test('a substantive or closing reply always goes to the guardian', () => {
  for (const kind of ['substantive', 'closure'] as const) {
    const c = { ...base, lastInboundAt: at(2), lastInboundKind: kind };
    assert.equal(nextAction(c, day(2.1)).kind, 'guardian_review');
  }
});

test('an old reply that predates our latest message does not stop the ladder', () => {
  const c = { ...base, nudgesSent: 1, lastOutboundAt: at(3), lastInboundAt: at(1), lastInboundKind: 'substantive' as const };
  assert.equal(nextAction(c, day(7)).kind, 'nudge');
});

test('day 30 without an answer flags the public ledger exactly once', () => {
  const c = { ...base, nudgesSent: 2, escalationLevel: 2, lastOutboundAt: at(28) };
  assert.equal(nextAction(c, day(29.5)).kind, 'none');
  assert.equal(nextAction(c, day(30)).kind, 'flag_stale');
  assert.equal(nextAction({ ...c, staleFlagged: true }, day(31)).kind, 'none');
});

test('a late acknowledgment holds the letters back, but not the day-30 mark on the ledger', () => {
  const c = { ...base, status: 'acknowledged' as const, nudgesSent: 2, lastOutboundAt: at(7), lastInboundAt: at(28), lastInboundKind: 'acknowledgment' as const };
  assert.equal(nextAction(c, day(29.5)).kind, 'none');
  assert.equal(nextAction(c, day(30)).kind, 'flag_stale');
  assert.equal(nextAction({ ...c, staleFlagged: true }, day(31)).kind, 'none', 'still held');
  assert.equal(nextAction({ ...c, lastInboundKind: 'substantive' }, day(30)).kind, 'guardian_review', 'an answer is an answer');
});

test('full unanswered timeline: nudge, nudge, escalate, escalate, flag', () => {
  let c: CaseTimeline = { ...base, autoNudge: true };
  const log: string[] = [];
  for (let d = 0; d <= 35; d += 0.5) {
    const a = nextAction(c, day(d));
    if (a.kind === 'nudge') { log.push(`d${d}:nudge${a.number}`); c = { ...c, nudgesSent: a.number, lastOutboundAt: at(d) }; }
    else if (a.kind === 'escalate') { log.push(`d${d}:escalate${a.toLevel}`); c = { ...c, escalationLevel: a.toLevel, lastOutboundAt: at(d) }; }
    else if (a.kind === 'flag_stale') { log.push(`d${d}:stale`); c = { ...c, staleFlagged: true }; }
  }
  assert.deepEqual(log, ['d3:nudge1', 'd7:nudge2', 'd14:escalate1', 'd28:escalate2', 'd30:stale']);
});
