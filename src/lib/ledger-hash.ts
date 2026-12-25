/**
 * The tamper-evident part of the case ledger. No I/O and no Node imports, so the browser runs
 * exactly this code when a visitor presses "Check this ledger".
 *
 * payloadHash = sha256(canonical(entry))          entry includes a random nonce
 * hash        = sha256(prevHash + payloadHash)    prevHash is '' for the first entry
 *
 * A private entry is published as its payloadHash only: the chain still verifies, and the nonce
 * keeps the text from being guessed.
 */
export interface LedgerPayload {
  case: string; seq: number; at: string; kind: string; actor: string; public: boolean;
  summary: string; data: unknown; nonce: string;
}
export interface LedgerEntry {
  seq: number;
  /** null for a private entry */
  payload: LedgerPayload | null;
  payloadHash: string;
  prevHash: string;
  hash: string;
}
export type LedgerCheck = { ok: true; checked: number; opened: number; head: string } | { ok: false; seq: number; reason: string };

/** JSON with keys sorted at every level, so the same entry always gives the same text. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}
export async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function seal(payload: LedgerPayload, prevHash: string): Promise<LedgerEntry> {
  const payloadHash = await sha256(canonical(payload));
  return { seq: payload.seq, payload, payloadHash, prevHash, hash: await sha256(prevHash + payloadHash) };
}
export async function verifyLedger(entries: LedgerEntry[], caseId: string): Promise<LedgerCheck> {
  let prev = '';
  let opened = 0;
  for (const [i, e] of entries.entries()) {
    const fail = (reason: string): LedgerCheck => ({ ok: false, seq: e.seq, reason });
    if (e.seq !== i + 1) return fail('an entry is missing or out of order');
    if (e.prevHash !== prev) return fail('it does not follow from the entry before it');
    if (e.payload) {
      if (e.payload.case !== caseId || e.payload.seq !== e.seq) return fail('it belongs to a different place');
      if ((await sha256(canonical(e.payload))) !== e.payloadHash) return fail('its text was changed after it was written');
      opened++;
    }
    if ((await sha256(prev + e.payloadHash)) !== e.hash) return fail('its seal does not match');
    prev = e.hash;
  }
  return { ok: true, checked: entries.length, opened, head: prev };
}
