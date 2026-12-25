'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { DeskAlert, DeskCase, DeskDraft } from '@/server/read';
import type { deskStatus, SiteStatus } from '@/server/status';
import { CASE_STATUS, count, day, when } from './format';
import { useGuardian, type Said } from './guardian-call';
import { Sandbox, Time, wroteIt } from './marks';

type Status = Awaited<ReturnType<typeof deskStatus>>;
interface Props { drafts: DeskDraft[]; alerts: DeskAlert[]; cases: DeskCase[]; names: Record<string, string>; site: SiteStatus; status: Status }
const INTENT: Record<string, string> = { complaint: 'Complaint', nudge: 'Reminder', escalation: 'Letter to the next office up', a2a_downstream: 'Letter to another water', reply_to_reporter: 'Reply' };
const KIND: Record<string, string> = { emergency: 'Possible emergency', injection: 'A letter tried to give orders', source_down: 'Data source down', held: 'Letter held back', agent_rejected: 'Letter from another agent refused', failed: 'A letter could not be read', send_failed: 'A letter was not sent' };
/** Every letter on a case goes into its public ledger whole, except a reply to the person who wrote. */
const publishes = (d: DeskDraft) => d.caseId !== null && d.intent !== 'reply_to_reporter';
const Say = ({ said }: { said: Said | null }) => <p role="status" className={`min-h-6 text-15 font-semibold ${said?.ok ? 'text-kelp' : 'text-magenta'}`}>{said?.text ?? ''}</p>;

export function Desk({ drafts, alerts, cases, names, site, status }: Props) {
  const { busy, said, call } = useGuardian();
  const waiting = drafts.filter((d) => d.status === 'awaiting_approval').length;
  return (
    <div className="page pt-10">
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <h1 className="text-40 sm:text-64">{waiting ? `${count(waiting, 'letter')} to read.` : 'Nothing waiting.'}</h1>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => call('POST', 'logout', {}, 'Signed out.')}>Sign out</button>
      </div>
      <div className={`mt-6 flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-2 p-4 sm:px-6 ${site.paused ? 'border-magenta' : 'border-ink'}`}>
        <p>{site.paused ? <><b className="text-magenta">All outgoing mail is stopped.</b> Letters still arrive and are kept.</> : <><b>Outgoing mail is on.</b> Stopping it halts every send, replies included, until you start it again.</>}</p>
        <button type="button" disabled={busy} className={`btn ${site.paused ? '' : 'border-magenta bg-magenta'}`} onClick={() => call('PATCH', 'settings', { outboundEnabled: site.paused }, site.paused ? 'Outgoing mail is on again.' : 'All outgoing mail is stopped.')}>{site.paused ? 'Start mail again' : 'Stop all mail'}</button>
      </div>
      <Say said={said} />

      <section aria-labelledby="drafts" className="mt-10">
        <h2 id="drafts" className="text-40">Letters to approve</h2>
        {drafts.length === 0 && <p className="mt-3 measure">No drafts. When a report holds up, the agent&rsquo;s complaint appears here, and goes nowhere until you approve it.</p>}
        <div className="mt-6 space-y-12">{drafts.map((d) => <Draft key={d.id} d={d} river={names[d.slug] ?? d.slug} />)}</div>
      </section>

      <section aria-labelledby="alerts" className="mt-16">
        <h2 id="alerts" className="text-40">For your attention</h2>
        {alerts.length === 0 ? <p className="mt-3">Nothing needs you.</p> : <ul className="mt-5 border-t border-ink">{alerts.map((a) => <AlertRow key={a.id} a={a} river={a.slug ? names[a.slug] : null} />)}</ul>}
      </section>

      <section aria-labelledby="cases" className="mt-16">
        <h2 id="cases" className="text-40">Cases</h2>
        {cases.length === 0 ? <p className="mt-3">No cases yet.</p> : <ul className="mt-5 border-t border-ink">{cases.map((c) => <CaseRow key={c.id} c={c} />)}</ul>}
      </section>

      <div className="mt-16 grid gap-x-16 gap-y-14 lg:grid-cols-2">
        <Budgets status={status} />
        {status.demo && <DemoControls status={status} site={site} names={names} />}
      </div>
    </div>
  );
}

function Draft({ d, river }: { d: DeskDraft; river: string }) {
  const { busy, said, call } = useGuardian();
  const [mode, setMode] = useState<'read' | 'edit' | 'discard'>('read');
  const [subject, setSubject] = useState(''), [body, setBody] = useState(''), [reason, setReason] = useState('');
  const open = d.status === 'awaiting_approval' || d.status === 'failed';
  return (
    <article aria-label={`${INTENT[d.intent]}: ${d.subject}`} className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="bg-shoal p-5 sm:p-8">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-b border-ink pb-4 text-15">
          <dt>From</dt><dd className="font-semibold">{river}</dd>
          <dt>To</dt><dd className="font-semibold wrap-anywhere">{d.to.join(', ')}</dd>
          {mode !== 'edit' && <><dt>Subject</dt><dd className="font-semibold wrap-anywhere">{d.subject}</dd></>}
        </dl>
        {mode === 'edit' ? (
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void call('PATCH', `outbound/${d.id}`, { subject, body }, 'Saved. Read it once more, then approve.', () => setMode('read')); }}>
            <label className="block font-semibold">Subject<input className="field mt-1 font-normal" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} required /></label>
            <label className="block font-semibold">Letter<textarea className="field mt-1 font-normal" rows={18} value={body} onChange={(e) => setBody(e.target.value)} required /></label>
            <p className="flex flex-wrap gap-3"><button type="submit" className="btn" disabled={busy}>Save the changes</button><button type="button" className="btn btn-quiet" onClick={() => setMode('read')}>Leave it as it was</button></p>
          </form>
        ) : <div className="mt-5 max-w-[66ch] whitespace-pre-line wrap-anywhere">{d.body}</div>}
      </div>
      <div className="h-fit space-y-4 lg:sticky lg:top-6">
        <h3 className="text-28">{INTENT[d.intent]}{d.nudgeNumber ? ` ${d.nudgeNumber}` : ''}</h3>
        <p className="text-15">{d.caseId && <>For case <Link href={`/cases/${d.caseId}`}>{d.caseId}</Link>. </>}{wroteIt(d.engine)}, {when(d.createdAt)}.</p>
        <p><Sandbox /></p>
        <p className="text-15">The address above comes from the register of rivers, which only people can change. The agent cannot choose it, and you cannot change it here.</p>
        {d.letter && <Reporter letter={d.letter} id={d.id} caseId={d.caseId!} />}
        {d.error && <p className="font-semibold text-magenta">The last try to send it failed: {d.error}</p>}
        {!open && <p className="font-semibold">{d.status === 'approved' ? `Approved by ${d.approvedBy}. It goes out on the next pass.` : 'Being sent now.'}</p>}
        {open && mode === 'read' && (
          <>
            {publishes(d) && <p className="font-semibold">Approving publishes this text on the case&rsquo;s public ledger.</p>}
            <button type="button" className="btn w-full" disabled={busy} onClick={() => call('POST', `outbound/${d.id}/approve`, { contentHash: d.contentHash }, 'Approved and on its way.')}>{busy ? 'Working…' : 'Approve and send to the sandbox'}</button>
            <p className="flex flex-wrap gap-3"><button type="button" className="btn btn-quiet" onClick={() => { setSubject(d.subject); setBody(d.body); setMode('edit'); }}>Change it</button><button type="button" className="btn btn-quiet" onClick={() => setMode('discard')}>Throw it away</button></p>
            <p className="text-15 text-ink-soft">Your approval covers exactly these words. Your name goes on the letter and in the public ledger.</p>
          </>
        )}
        {mode === 'discard' && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void call('POST', `outbound/${d.id}/discard`, { reason }, 'Thrown away.'); }}>
            <label className="block font-semibold">Why not send it?<textarea className="field mt-1 font-normal" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={300} /></label>
            <p className="text-15">Your reason stays on this desk. The public ledger says only that a guardian decided not to send it.</p>
            <p className="flex flex-wrap gap-3"><button type="submit" className="btn" disabled={busy}>Throw it away</button><button type="button" className="btn btn-quiet" onClick={() => setMode('read')}>Keep it</button></p>
          </form>
        )}
        <Say said={said} />
        {d.findings && (
          <div className="text-15">
            <h4 className="font-semibold">What nobody knows yet</h4>
            <ul className="mt-1 list-disc pl-5">{d.findings.what_we_do_not_know.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        )}
      </div>
    </article>
  );
}

/** The letter behind a case, for the guardian to hold against the draft. On land, because a person wrote it. */
function Reporter({ letter, id, caseId }: { letter: NonNullable<DeskDraft['letter']>; id: string; caseId: string }) {
  return (
    <section aria-labelledby={`from-${id}`} className="bg-land p-4 sm:p-5">
      <h4 id={`from-${id}`} className="text-21">What the person wrote<span className="sr-only"> on case {caseId}</span></h4>
      <p className="text-15 font-semibold">Private. Only guardians see this letter.</p>
      <p className="mt-1 text-15 wrap-anywhere">{letter.channel === 'web' ? 'Written on this site' : 'Sent by email'}, {when(letter.receivedAt)}.{letter.place && ` Where: ${letter.place}`}</p>
      {/* On a wide screen a long letter scrolls in its own frame, so that the button stays in view. */}
      <div tabIndex={0} className="mt-3 border-t border-ink pt-3 whitespace-pre-line wrap-anywhere lg:max-h-[max(9rem,calc(100dvh-38rem))] lg:overflow-y-auto">{letter.subject && !letter.body.startsWith(letter.subject) && <b className="block">{letter.subject}</b>}{letter.body}</div>
    </section>
  );
}

function AlertRow({ a, river }: { a: DeskAlert; river: string | null }) {
  const { busy, said, call } = useGuardian();
  return (
    <li className="grid items-start gap-x-8 gap-y-2 border-b border-shoal-2 py-4 md:grid-cols-[14rem_minmax(0,1fr)_auto]">
      <div><p className={`font-semibold ${a.kind === 'emergency' ? 'text-magenta' : ''}`}>{a.kind === 'emergency' && <span aria-hidden="true">◆ </span>}{KIND[a.kind] ?? a.kind.replaceAll('_', ' ')}</p><p className="text-15">{river && `${river}, `}<Time t={a.at} /></p></div>
      <p>{a.summary}</p>
      <div><button type="button" className="btn btn-quiet" disabled={busy} onClick={() => call('POST', `alerts/${a.id}/clear`, {}, 'Cleared.')}>Seen it<span className="sr-only"> {a.summary}</span></button>{said && !said.ok && <Say said={said} />}</div>
    </li>
  );
}

function CaseRow({ c }: { c: DeskCase }) {
  const { busy, said, call } = useGuardian();
  const [reason, setReason] = useState(''), [note, setNote] = useState('');
  const over = c.status === 'resolved' || c.status === 'closed';
  const finish = (status: 'resolved' | 'closed') => call('PATCH', `cases/${c.id}`, { status, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) }, status === 'resolved' ? 'Marked as resolved.' : 'Closed.');
  return (
    <li className="border-b border-shoal-2 py-5">
      <div className="grid gap-x-8 gap-y-1 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div><Link href={`/cases/${c.publicId}`} className="font-semibold">{c.title}</Link><p className="narrow text-15 text-ink-soft">{c.publicId}, opened {day(c.openedAt)}</p></div>
        <p>{CASE_STATUS[c.status]}{c.days !== null && !c.answered && !over && <span className="block text-15">{count(c.days, 'day')} without an answer, asked again {count(c.nudges, 'time')}</span>}</p>
      </div>
      {!over && (
        <>
          <label className="mt-3 flex w-fit cursor-pointer items-center gap-2 text-15"><input type="checkbox" className="size-5 accent-river" checked={c.autoNudge} disabled={busy} onChange={(e) => call('PATCH', `cases/${c.id}`, { autoNudge: e.target.checked }, e.target.checked ? 'Reminders on this case may go without asking you.' : 'Reminders on this case will wait for you.')} /> Send reminders on this case without asking me each time</label>
          <details className="mt-2">
            <summary className="w-fit text-river underline underline-offset-2">Finish this case, or add a note</summary>
            <div className="mt-3 grid max-w-4xl gap-x-8 gap-y-3 md:grid-cols-2">
              <label className="block font-semibold">Reason, shown in public<textarea className="field mt-1 font-normal" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              <label className="block font-semibold">Note, kept private<textarea className="field mt-1 font-normal" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
            </div>
            <p className="mt-3 flex flex-wrap gap-3">
              <button type="button" className="btn" disabled={busy} onClick={() => finish('resolved')}>Mark as resolved</button>
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => finish('closed')}>Close without an answer</button>
              <button type="button" className="btn btn-quiet" disabled={busy || !note.trim()} onClick={async () => { if (await call('PATCH', `cases/${c.id}`, { note: note.trim() }, 'Note kept.')) setNote(''); }}>Only keep the note</button>
            </p>
          </details>
        </>
      )}
      <Say said={said} />
    </li>
  );
}

function Budgets({ status }: { status: Status }) {
  const { busy, said, call } = useGuardian(), b = status.budget;
  const [mail, setMail] = useState(String(b?.autoReplyLimit ?? '')), [usd, setUsd] = useState(String(b?.llmUsdLimit ?? ''));
  return (
    <section aria-labelledby="budgets">
      <h2 id="budgets" className="text-40">Today&rsquo;s limits</h2>
      {!b ? <p className="mt-3">The counters could not be read. The limits still apply.</p> : (
        <form className="mt-5 space-y-5" onSubmit={(e) => { e.preventDefault(); void call('PATCH', 'settings', { dailyAutoReplyBudget: Number(mail), dailyLlmBudgetUsd: Number(usd) }, 'Limits saved.'); }}>
          <Meter name="Automatic replies" used={b.autoRepliesToday} of={b.autoReplyLimit} text={`${b.autoRepliesToday} of ${b.autoReplyLimit} sent`} />
          <Meter name="Model spending" used={b.llmUsdToday} of={b.llmUsdLimit} text={`$${b.llmUsdToday.toFixed(2)} of $${b.llmUsdLimit.toFixed(2)}`} />
          <div className="grid max-w-md grid-cols-2 gap-4">
            <label className="block text-15 font-semibold">Replies a day<input type="number" min={0} max={500} step={1} required className="field mt-1 font-normal" value={mail} onChange={(e) => setMail(e.target.value)} /></label>
            <label className="block text-15 font-semibold">Dollars a day<input type="number" min={0} max={100} step="any" required className="field mt-1 font-normal" value={usd} onChange={(e) => setUsd(e.target.value)} /></label>
          </div>
          <button type="submit" className="btn btn-quiet" disabled={busy}>Save the limits</button>
          <Say said={said} />
        </form>
      )}
    </section>
  );
}
const Meter = ({ name, used, of, text }: { name: string; used: number; of: number; text: string }) => (
  <div className="max-w-md"><p className="flex justify-between"><span className="font-semibold">{name}</span><span>{text}</span></p><div aria-hidden="true" className="mt-1 h-2.5 bg-shoal"><div className="h-full bg-river" style={{ width: `${of > 0 ? Math.min(100, (used / of) * 100) : 100}%` }} /></div></div>
);

function DemoControls({ status, site, names }: { status: Status; site: SiteStatus; names: Record<string, string> }) {
  const { busy, said, call } = useGuardian(), r = site.replay;
  const days = Math.round(site.clockDays * 10) / 10;
  return (
    <section aria-labelledby="demo">
      <h2 id="demo" className="text-40">For the demonstration</h2>
      <h3 className="mt-5 text-21">Case clock</h3>
      <p className="mt-1 text-15">{days ? `${count(days, 'day')} ahead of the real date.` : 'At the real date.'} Moving it ahead makes the next follow-up due; it goes out within a minute. Sensor times are never changed.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {[0, 3, 7, 14, 30].map((d) => <button key={d} type="button" className={`btn ${days === d ? '' : 'btn-quiet'}`} aria-pressed={days === d} disabled={busy} onClick={() => call('POST', 'clock', { days: d }, d ? `The case clock is ${d} days ahead.` : 'The case clock is back at the real date.')}>{d ? `${d} days ahead` : 'Real date'}</button>)}
      </div>
      <h3 className="mt-8 text-21">Replay of archived readings</h3>
      {r ? <div className="mt-1 space-y-3"><p className="text-15">Playing {day(r.from)} to {day(r.to)} on the <Link href={`/rivers/${r.slug}`}>{names[r.slug] ?? r.slug}</Link>, now at {when(r.cursor)}{r.done && ', finished'}.</p><button type="button" className="btn" disabled={busy} onClick={() => call('POST', 'replay', { action: 'clear' }, 'Back to live readings.')}>Stop, and go back to live readings</button></div>
        : status.replays.length === 0 ? <p className="mt-1 text-15">No replays are stored on this copy.</p>
          : <ul className="mt-2 space-y-4">{status.replays.map((x) => <li key={x.id}><p className="font-semibold">{x.title}</p><p className="text-15">{names[x.slug]}, {day(x.from)} to {day(x.to)}. {x.what}</p><button type="button" className="btn btn-quiet mt-2" disabled={busy} onClick={() => call('POST', 'replay', { action: 'load', id: x.id }, 'The replay is running.')}>Play it<span className="sr-only"> {x.title}</span></button></li>)}</ul>}
      <h3 className="mt-8 text-21">How the sandbox regulator answers</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        {([['short', 'Answers the first reminder'], ['full', 'Takes its time, answers the second']] as const).map(([k, label]) => <button key={k} type="button" className={`btn ${status.script === k ? '' : 'btn-quiet'}`} aria-pressed={status.script === k} disabled={busy} onClick={() => call('PATCH', 'settings', { sandboxScript: k }, 'Saved. It applies to the next letter the sandbox receives.')}>{label}</button>)}
      </div>
      <Say said={said} />
    </section>
  );
}
