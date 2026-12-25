/** Appends to and exports a case ledger. The only writer of case_events. */
import { randomBytes } from 'node:crypto';
import { db, json, tx, type Db } from '../db/index.ts';
import { clockOffsetSeconds, now } from './clock.ts';
import { seal, type LedgerEntry } from './ledger-hash.ts';
import { redactPublic } from './mail-safety.ts';

export type LedgerKind =
  | 'opened' | 'evidence_added' | 'draft_created' | 'edited' | 'approved' | 'discarded' | 'sent' | 'reply_received'
  | 'nudge_sent' | 'escalated' | 'flagged_stale' | 'resolved' | 'closed' | 'note';
export type LedgerActor = 'agent' | 'guardian' | 'reporter' | 'recipient' | 'system' | 'water_body_agent';

export interface AppendInput {
  caseId: string; kind: LedgerKind; actor: LedgerActor; summary: string;
  /** public-safe details only when `public` is true */
  data?: Record<string, unknown>;
  public?: boolean;
}

/**
 * `alongside` runs in the same transaction, with the case row locked, so a change and its entry land together.
 * If it throws, nothing is written. If it returns false, the change was made before and needs no second
 * entry: what it did itself is kept, and the answer is null.
 */
export async function appendEvent(e: AppendInput, alongside?: (t: Db) => Promise<unknown>): Promise<LedgerEntry | null> {
  // Read the clock before the transaction: PGlite has one connection and would deadlock.
  const [at, offset] = [await now(), await clockOffsetSeconds()];
  const isPublic = e.public ?? true;
  return tx(async (t) => {
    // Locking the case row makes concurrent appends to the same case take turns.
    const [c] = await t.query<{ public_id: string }>('select public_id from cases where id = $1 for update', [e.caseId]);
    if (!c) throw new Error(`no such case: ${e.caseId}`);
    if (await alongside?.(t) === false) return null;
    const [last] = await t.query<{ seq: number; hash: string }>('select seq, hash from case_events where case_id = $1 order by seq desc limit 1', [e.caseId]);
    // Round-trip through JSON so what is hashed is exactly what jsonb will give back.
    const data = JSON.parse(json({ ...e.data, ...(offset ? { demo_clock_offset_seconds: offset } : {}) }));
    const entry = await seal({
      case: c.public_id, seq: (last?.seq ?? 0) + 1, at: at.toISOString(), kind: e.kind, actor: e.actor, public: isPublic,
      summary: redactPublic(e.summary), data, nonce: randomBytes(16).toString('hex'),
    }, last?.hash ?? '');
    const p = entry.payload!;
    await t.query(
      `insert into case_events (case_id, seq, at, kind, actor, public, summary, data, nonce, payload_hash, prev_hash, hash)
       values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12)`,
      [e.caseId, p.seq, p.at, p.kind, p.actor, p.public, p.summary, json(p.data), p.nonce, entry.payloadHash, entry.prevHash, entry.hash]);
    return entry;
  });
}

/** The ledger as published: private entries carry their hash and nothing else. */
export async function exportLedger(publicId: string): Promise<LedgerEntry[]> {
  const rows = await db.query<{ seq: number; at: string; kind: string; actor: string; public: boolean; summary: string; data: unknown; nonce: string; payload_hash: string; prev_hash: string; hash: string }>(
    `select e.* from case_events e join cases c on c.id = e.case_id where c.public_id = $1 order by e.seq`, [publicId]);
  return rows.map((r) => ({
    seq: r.seq, payloadHash: r.payload_hash, prevHash: r.prev_hash, hash: r.hash,
    payload: r.public ? { case: publicId, seq: r.seq, at: r.at, kind: r.kind, actor: r.actor, public: true, summary: r.summary, data: r.data, nonce: r.nonce } : null,
  }));
}
