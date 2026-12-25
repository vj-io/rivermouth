'use client';
/** A letter on its way: what the agent is doing, step by step, then its reply. */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { LetterView } from '@/lib/types';
import { LetterSheet } from './letter-sheet';
import { Time, wroteIt } from './marks';

const WORKING = new Set(['received', 'triaged', 'investigated']);
const water = (v: LetterView) => (v.to.slug === 'lake-erie' ? 'lake' : 'river');

function headline(v: LetterView): [title: string, text: string | null] {
  const w = water(v);
  if (v.reply) return [`The ${w} wrote back.`, null];
  switch (v.status) {
    case 'answered': return [`The ${w} has answered.`, 'The reply is on its way to this page.'];
    case 'held': return ['Your letter is waiting for a person.', 'The agent has stopped here and a guardian will look at it. You do not need to send it again.'];
    case 'ignored': return ['This letter was not answered.', v.progress.some((p) => p.step === 'Found orders in the letter')
      ? 'It tells the agent what to do. Letters are read here, never obeyed, so nothing happened. If you have a question about the water, write again with just that.'
      : 'It did not look like a question or a report about the water. If it was, write again and say what you saw, where and when.'];
    case 'failed': return ['Something went wrong while reading your letter.', 'The letter is kept, and a guardian can see that it failed. If it was urgent, use the phone numbers below.'];
    default: return [`The ${w} is reading your letter.`, 'This page updates by itself. It usually takes a minute or two.'];
  }
}

export function LetterThread({ token, first, now }: { token: string; first: LetterView; now: number }) {
  const [v, setV] = useState(first), [lost, setLost] = useState(false), [opened] = useState(now);
  const working = !v.reply && (WORKING.has(v.status) || v.status === 'answered');
  useEffect(() => {
    if (!working) return;
    const began = Date.now();
    let timer: ReturnType<typeof setTimeout>, stopped = false;
    const ask = async () => {
      if (document.visibilityState === 'visible') {
        try {
          const r = await fetch(`/api/letters/${encodeURIComponent(token)}`, { cache: 'no-store' });
          if (!r.ok) throw new Error(String(r.status));
          const next = (await r.json()) as LetterView;
          if (!stopped) { setV(next); setLost(false); }
        } catch { if (!stopped) setLost(true); }
      }
      if (!stopped) timer = setTimeout(ask, Date.now() - began < 90_000 ? 2000 : 8000);
    };
    timer = setTimeout(ask, 1200);
    return () => { stopped = true; clearTimeout(timer); };
  }, [working, token]);

  // A letter that has only just gone in arrives here already read, so its steps appear in turn.
  const fresh = v.progress.length > 0 && Date.parse(first.receivedAt) > opened - 60_000;
  const turn = (i: number, came: boolean) => (fresh && came ? { className: 'river-late', style: { animationDelay: `${0.25 + i * 0.22}s` } } : {});
  const [title, text] = headline(v);
  return (
    <>
      <div aria-live="polite">
        <h1 className="text-40 sm:text-64">{title}</h1>
        {text && <p className="mt-4 measure text-21 leading-normal">{text}</p>}
        {lost && <p className="mt-3 font-semibold text-magenta">The connection dropped. Still trying; nothing is lost.</p>}
      </div>
      <div className="mt-10 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <div className="space-y-10">
          <section aria-labelledby="yours">
            <h2 id="yours" className="mb-3 text-21">Your letter, <Time t={v.receivedAt} /></h2>
            <LetterSheet river={false} letter={{ from: 'You', to: v.to.name, subject: v.subject || 'No subject', body: v.body }} />
          </section>
          <section aria-labelledby="steps">
            <h2 id="steps" className="mb-4 text-21">What the agent did</h2>
            <ol className="border-l-3 border-river" aria-live="polite">
              {v.progress.map((p, i) => (
                <li key={`${p.at}${i}`} className="relative pb-5 pl-6"><div {...turn(i, i < first.progress.length)}>
                  <span aria-hidden="true" className="absolute -left-[0.6rem] top-1 size-4 rounded-full border-3 border-river bg-white" />
                  <p className="font-semibold">{p.step}</p>
                  {p.detail && <p className="text-15">{p.detail}</p>}
                  <p className="text-13 text-ink-soft"><Time t={p.at} /></p>
                </div></li>
              ))}
              {working && <li className="relative pl-6"><span aria-hidden="true" className="absolute -left-[0.6rem] top-1 size-4 animate-pulse rounded-full bg-river" /><p className="text-ink-soft">{v.progress.length ? 'Working on the next step…' : 'Opening your letter…'}</p></li>}
            </ol>
          </section>
        </div>
        {v.reply ? (
          <section aria-labelledby="reply" {...turn(first.progress.length, first.reply !== null)}>
            <h2 id="reply" className="mb-3 text-21">The answer, <Time t={v.reply.sentAt} /></h2>
            <LetterSheet river letter={{ from: `${v.to.name}, by its AI agent`, to: 'You', subject: v.reply.subject, body: v.reply.body }} note={`${wroteIt(v.reply.engine)}. Readings are provisional USGS data.`} />
            {v.caseId && <p className="mt-6 text-21 leading-snug">Your letter opened a case. <Link href={`/cases/${v.caseId}`}>Follow {v.caseId}</Link> to see whether anyone answers.</p>}
          </section>
        ) : (
          <p className="h-fit border-l-4 border-magenta pl-4">If something is happening right now, such as a spill or dying fish, do not wait for this page. Call 911 or the National Response Center on <a href="tel:18004248802" className="whitespace-nowrap">1-800-424-8802</a>.</p>
        )}
      </div>
    </>
  );
}
