/**
 * The sealed chain of the case ledger. No I/O and no Node imports, so the browser runs exactly this
 * code when a visitor presses "Check this ledger".
 *
 * payloadHash = sha256(canonical(entry))          entry includes a random nonce
 * hash        = sha256(prevHash + payloadHash)    prevHash is '' for the first entry
 *
 * A private entry is published as its payloadHash only: the chain still verifies, and the nonce
 * keeps the text from being guessed.
 *
 * What a passed check proves: the entries follow from each other, and every text shown is the text
 * that was sealed. With a count and head it also shows that this copy has as many entries as it was
 * said to have, and the same newest seal, which is worth as much as the place those came from.
 * What it cannot prove: that the operator did not write the whole chain again. Only a seal kept
 * somewhere else shows that, such as the one printed in a letter that was sent. Nor can it tell a
 * private entry from a public one whose text was held back: `sealed` says how many show no text.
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
export type LedgerCheck = { ok: true; checked: number; opened: number; sealed: number; head: string } | { ok: false; seq: number; reason: string };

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
/** `expected` is what the ledger's publisher says it holds. Without it, entries missing from the end go unnoticed. */
export async function verifyLedger(entries: LedgerEntry[], caseId: string, expected?: { count: number; head: string }): Promise<LedgerCheck> {
  if (!entries.length) return { ok: false, seq: 0, reason: 'there are no entries to check' };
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
  const n = entries.length;
  if (expected && n !== expected.count) return { ok: false, seq: Math.min(n, expected.count) + 1, reason: `the ledger was published with ${expected.count} entries and this copy has ${n}` };
  if (expected && prev !== expected.head) return { ok: false, seq: n, reason: 'its seal is not the newest seal that was published' };
  return { ok: true, checked: n, opened, sealed: n - opened, head: prev };
}
