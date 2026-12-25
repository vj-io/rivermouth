/** The only path to a send. Owner: voice. */
import type { SendIntent } from '../lib/mail-safety.ts';
import type { Engine } from '../lib/types.ts';
export interface CreateOutbound {
  waterBody: string; intent: SendIntent; subject: string; body: string;
  caseId?: string; inboundId?: string; inReplyTo?: string; engine?: Engine;
  a2a?: { type: 'message' | 'task' | 'event'; data: unknown };
  nudgeNumber?: number; escalationLevel?: number;
  /** ignored, and treated as true, for complaints and escalations */
  requiresApproval: boolean;
  idempotencyKey: string;
}
/** Resolves recipients, hashes the content and stores the row. The caller never supplies an address. */
export async function createOutbound(o: CreateOutbound): Promise<{ id: string }> { throw new Error('not built yet'); }
export function contentHash(to: string[], subject: string, body: string): string { throw new Error('not built yet'); }
/** Records a named human's approval of exactly this text. */
export async function approveOutbound(id: string, expectedHash: string, approvedBy: string): Promise<void> { throw new Error('not built yet'); }
/** Any edit withdraws an earlier approval. */
export async function editOutbound(id: string, change: { subject?: string; body?: string }): Promise<{ contentHash: string }> { throw new Error('not built yet'); }
export async function discardOutbound(id: string, by: string, reason: string): Promise<void> { throw new Error('not built yet'); }
/** Sends the oldest approved message if every check passes and the last send was at least 20 s ago. */
export async function dispatchNext(): Promise<{ sent: string | null; reason?: string }> { throw new Error('not built yet'); }
