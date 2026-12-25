'use client';
/**
 * The case ledger with the river running down the middle: the agent and the sensors on the water
 * bank, people on the land bank. "Check this ledger" runs the same sealing code as the server, here.
 */
import { useRef, useState } from 'react';
import { verifyLedger, type LedgerEntry } from '@/lib/ledger-hash';
import type { LedgerLine } from '@/server/read';
import { LetterSheet, type Sheet } from './letter-sheet';
import { DemoClock, Time } from './marks';
import { onLand } from './news';

const WHO: Record<string, string> = { agent: 'The agent', guardian: 'The guardian', reporter: 'The person who wrote', recipient: 'The regulator’s side', system: 'Rivermouth', water_body_agent: 'The river’s agent, to another water' };
const REPLY: Record<string, string> = { auto_ack: 'An automatic receipt, not an answer', acknowledgment: 'An acknowledgment, not yet an answer', referral: 'Sent on to another office', substantive: 'An answer, not only a receipt', closure: 'They closed it' };

type Run = { done: number; bad: { seq: number; reason: string } | null; message: string; copy: boolean } | null;

export function CaseLedger({ caseId, lines, reaches }: { caseId: string; lines: LedgerLine[]; reaches: string[] }) {
  const [run, setRun] = useState<Run>(null), [busy, setBusy] = useState(false);
  const entries = useRef<LedgerEntry[] | null>(null);
  const firstOpen = lines.find((l) => l.entry && l.seq > 1) ?? lines.find((l) => l.entry);
  const [seq, setSeq] = useState(firstOpen?.seq ?? 1);
  const [words, setWords] = useState(firstOpen?.entry?.summary ?? '');

  async function walk(list: LedgerEntry[], copy: boolean) {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (let i = 1; i <= list.length; i++) {
      const r = await verifyLedger(list.slice(0, i), caseId);
      if (!r.ok) {
        setRun({ done: i - 1, bad: { seq: i, reason: r.reason }, copy, message: `Entry ${i} does not hold: ${r.reason}. ${copy ? 'That was your changed copy; the real ledger is untouched.' : 'This ledger has been altered.'}` });
        return;
      }
      if (i === list.length) {
        const sealed = r.checked - r.opened;
        setRun({ done: i, bad: null, copy, message: `All ${r.checked} entries hold${sealed ? `, ${sealed} of them private and checked by seal only` : ''}. The newest seal is ${r.head.slice(0, 16)}.${copy ? ' You have not changed anything yet.' : ' Your browser worked this out itself.'}` });
      } else setRun({ done: i, bad: null, copy, message: `Checking entry ${i + 1} of ${list.length}` });
      if (!still) await new Promise((ok) => setTimeout(ok, 110));
    }
  }
  async function check(change: boolean) {
    setBusy(true);
    try {
      if (!entries.current) {
        const r = await fetch(`/api/cases/${encodeURIComponent(caseId)}/ledger`);
        if (!r.ok) throw new Error(String(r.status));
        entries.current = ((await r.json()) as { entries: LedgerEntry[] }).entries;
      }
      // What is checked must be what is on screen.
      const same = entries.current.length === lines.length && lines.every((l, i) => entries.current![i].hash === l.hash && (entries.current![i].payload?.summary ?? null) === (l.entry?.summary ?? null));
      if (!same) { entries.current = null; setRun({ done: 0, bad: null, copy: false, message: 'This ledger has grown since the page was loaded. Reload the page, then check again.' }); return; }
      const list = structuredClone(entries.current);
      if (change) { const e = list.find((x) => x.seq === seq); if (e?.payload) e.payload.summary = words; }
      await walk(list, change);
    } catch {
      setRun({ done: 0, bad: null, copy: false, message: 'The ledger could not be fetched, so nothing was checked. Try again in a minute.' });
    } finally { setBusy(false); }
  }

  return (
    <>
      <div className="print:hidden">
        <button type="button" className="btn" disabled={busy} onClick={() => check(false)}>{busy ? 'Checking…' : 'Check this ledger'}</button>
        <p role="status" className={`mt-3 min-h-14 max-w-2xl font-semibold sm:min-h-7 ${run?.bad ? 'text-magenta' : run && run.done === lines.length ? 'text-kelp' : ''}`}>{run?.message ?? ''}</p>
      </div>
      <ol className="ledger mt-6">
        {lines.map((l, i) => {
          const land = l.entry ? onLand(l.actor) : true;
          const d = l.entry?.data ?? {}, letter = d.letter as Sheet | undefined;
          const mark = run?.bad?.seq === l.seq ? 'bad' : run && l.seq <= run.done ? 'ok' : 'none';
          return (
            <li key={l.seq} data-bank={land ? 'land' : 'water'} data-seal={mark}>
              <div className="ledger-line" aria-hidden="true">
                <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                  {(['var(--color-shoal)', 'var(--color-shoal-2)', 'var(--color-river)'] as const).map((c, k) => (
                    <path key={c} d={reaches[i]} fill="none" stroke={c} strokeWidth={[34, 15, 3 + (5 * i) / lines.length][k]} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap={k ? 'round' : 'butt'} />
                  ))}
                </svg>
                <span className="ledger-node">{mark === 'ok' ? '✓' : mark === 'bad' ? '◆' : ''}</span>
              </div>
              <p className="ledger-time text-15 text-ink-soft"><Time t={l.at} />{d.demo_clock_offset_seconds ? <><br /><DemoClock /></> : null}</p>
              <div className="ledger-entry wrap-anywhere">
                {l.entry ? (
                  <>
                    <p className="text-15">{WHO[l.actor] ?? l.actor}</p>
                    <p className={land ? 'text-17 font-semibold' : 'text-21 leading-snug water'}>{l.entry.summary}</p>
                    {typeof d.kind === 'string' && REPLY[d.kind] && <p className="mt-1 text-15">{REPLY[d.kind]}.{typeof d.reference_number === 'string' && <> Reference {d.reference_number}.</>}</p>}
                    {letter && (
                      <details className="mt-3">
                        <summary className="font-semibold text-river underline underline-offset-2">Read the letter</summary>
                        <div className="mt-3 -mx-5 border-t border-ink sm:-mx-6"><LetterSheet letter={letter} river={!land} /></div>
                      </details>
                    )}
                  </>
                ) : <p className="text-15">A private entry. Its words are not public, but its seal is part of the chain, so it cannot be slipped in, changed or taken out unnoticed.</p>}
                <p className="mt-2 text-13 text-ink-soft"><span className="sr-only">Entry {l.seq}, </span>seal {l.hash.slice(0, 16)}</p>
              </div>
            </li>
          );
        })}
      </ol>
      <section aria-labelledby="tamper" className="mt-14 grid gap-x-12 gap-y-4 border-t border-ink pt-6 print:hidden lg:grid-cols-[1fr_1.4fr]">
        <div>
          <h3 id="tamper" className="text-28">Try to change it</h3>
          <p className="mt-2 measure">Each entry seals the one before it. Pick an entry, alter its words in your own copy, and check that copy: the seal will not match. A copy of the newest seal also goes out in every complaint, so the ledger cannot be quietly rewritten later.</p>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); void check(true); }} className="space-y-3">
          <label className="block font-semibold">Entry
            <select className="field mt-1 font-normal" value={seq} onChange={(e) => { const n = Number(e.target.value); setSeq(n); setWords(lines.find((l) => l.seq === n)?.entry?.summary ?? ''); }}>
              {lines.filter((l) => l.entry).map((l) => <option key={l.seq} value={l.seq}>{l.seq}. {l.entry!.summary}</option>)}
            </select>
          </label>
          <label className="block font-semibold">Its words, in your copy
            <textarea className="field mt-1 font-normal" rows={2} value={words} onChange={(e) => setWords(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-quiet" disabled={busy}>Check the changed copy</button>
          {run?.copy && <p className={`font-semibold ${run.bad ? 'text-magenta' : 'text-kelp'}`} aria-hidden="true">{run.message}</p>}
        </form>
      </section>
    </>
  );
}
