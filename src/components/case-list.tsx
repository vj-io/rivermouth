import Link from 'next/link';
import type { Alert, CaseHead } from '@/server/read';
import { CASE_STATUS, count, num, plainName, shortDay, when } from './format';
import { CONTEXT, State } from './marks';

export function CaseList({ cases, empty }: { cases: CaseHead[]; empty: string }) {
  if (!cases.length) return <p className="mt-4 measure">{empty}</p>;
  return (
    <ul className="mt-5 border-t border-ink">
      {cases.map((c) => (
        <li key={c.publicId} className="grid gap-x-10 gap-y-1 border-b border-shoal-2 py-4 md:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <div><Link href={`/cases/${c.publicId}`} className="font-semibold">{c.title}</Link><p className="narrow text-15 text-ink-soft">{c.publicId}, opened {shortDay(c.openedAt)}</p></div>
          <div><p>{CASE_STATUS[c.status]}</p>{c.days !== null && <p className="text-15">{c.answered ? `Answered after ${count(c.days, 'day')}` : c.status === 'closed' ? 'Never answered' : `${count(c.days, 'day')} without an answer`}</p>}</div>
        </li>
      ))}
    </ul>
  );
}

/** What one water told another, in a sentence, with the travel time it carries. */
export function AlertList({ alerts, names, slug }: { alerts: Alert[]; names: Record<string, string>; slug?: string }) {
  return (
    <ul className="mt-5 border-t border-ink">
      {alerts.map((a) => {
        const d = a.data, c = CONTEXT[d.context_label];
        return (
          <li key={a.id} className="grid gap-x-10 gap-y-1 border-b border-shoal-2 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
            <div>
              <p className="font-semibold">{slug === a.from ? 'Sent to' : slug ? 'Received from' : <>{names[a.from] ?? a.from} to</>} {names[slug === a.to ? a.from : a.to] ?? a.to}</p>
              <p className="text-15">{when(a.at)}. {a.received ? (a.verified ? 'Delivered, sender checked.' : 'Delivered, but the sender could not be checked.') : 'Sent, not yet read at the other end.'}</p>
            </div>
            <div>
              {a.type === 'all_clear'
                ? <p>All clear: {plainName(d.parameter.code, d.parameter.name).toLowerCase()} is back to its usual range.</p>
                : <p>{plainName(d.parameter.code, d.parameter.name)} {d.direction === 'low' ? 'fell to' : 'reached'} {num(d.peak_value, d.parameter.code)} {d.parameter.unit}, against a usual {num(d.baseline_median, d.parameter.code)}. <State state={c.state} word={c.word} /></p>}
              {d.eta_hours && <p className="text-15">That water should arrive in {Math.round(d.eta_hours.low)} to {Math.round(d.eta_hours.high)} hours, as a rough guide.</p>}
              {d.data_source === 'replay' && <p className="text-15 font-semibold text-silt">From a replay of archived data.</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
