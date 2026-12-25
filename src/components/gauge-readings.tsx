import type { GaugeVitals, Vital } from '@/lib/types';
import type { PublicAnomaly } from '@/server/read';
import { lastSeen, num, PLAIN, placeOf, plainName, when } from './format';
import { Listen } from './listen';
import { CONTEXT, Standing, State } from './marks';
import { DayTable, VitalChart } from './vital-chart';

const listed = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** Why a measure is in its state. A normal reading that sits outside its band is said to be so. */
function reason(v: Vital): string {
  if (v.state === 'normal' && v.latest && v.baseline) {
    if (v.latest.v > v.baseline.high) return 'Above its usual range, but below the level that counts as an event.';
    if (v.latest.v < v.baseline.low) return 'Below its usual range, but not far enough to count as an event.';
  }
  return v.reason.replace(/^Reporting\. /, '');
}

export function GaugeReadings({ gauge: g, anomalies, from, to }: { gauge: GaugeVitals; anomalies: PublicAnomaly[]; from: number; to: number }) {
  const live = g.vitals.filter((v) => v.state !== 'dark' && v.state !== 'unavailable' && v.latest);
  const silent = g.vitals.filter((v) => v.state === 'unavailable' || (v.state !== 'dark' && !v.latest));
  const dark = g.vitals.filter((v) => v.state === 'dark');
  const flow = live.find((v) => v.code === '00060');
  return (
    <section aria-labelledby={g.site} className="mt-10">
      <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1 border-b-2 border-ink pb-2">
        <h3 id={g.site} className="text-28">{placeOf(g.name)}{g.role === 'sentinel' && <span className="ml-3 text-17 font-normal">the lookout{g.kmUpstream ? `, about ${Math.round(g.kmUpstream)} km upstream` : ' upstream'}</span>}</h3>
        <p className="text-15"><a href={g.sourceUrl}>{g.name}</a>{g.newestReadingAt && <>, newest reading {when(g.newestReadingAt)}</>}</p>
      </div>
      {g.role === 'main' && flow && flow.series.length > 24 && <Listen flow={flow.series} turbidity={live.find((v) => v.code === '63680')?.series ?? []} from={from} to={to} place={placeOf(g.name)} />}
      <ul className="xl:grid xl:grid-cols-2 xl:gap-x-14">
        {live.map((v) => {
          const name = plainName(v.code, v.name);
          const marks = anomalies.filter((a) => a.site === g.site && a.param === v.code && Date.parse(a.ended_at ?? a.peak_at) > from).map((a) => ({ from: a.started_at, to: a.ended_at ?? new Date(to).toISOString(), state: a.context_label === 'unexplained' ? 'unexplained' as const : 'watch' as const }));
          return (
            <li key={v.code} className="grid gap-x-10 gap-y-4 border-b border-shoal-2 py-6 md:grid-cols-[14rem_minmax(0,1fr)]">
              <div>
                <h4 className="font-semibold">{name}</h4>
                <p className="text-15 text-ink-soft">{PLAIN[v.code]?.gloss}</p>
                <p className="mt-2 text-40 leading-none">{num(v.latest!.v, v.code)} <span className="text-17">{v.unit}</span></p>
                <p className="mt-2"><Standing vitals={[v]} /></p>
                <p className="text-15">{reason(v)}</p>
                {v.baseline && <p className="mt-1 text-15 text-ink-soft">Usual range {num(v.baseline.low, v.code)} to {num(v.baseline.high, v.code)}.</p>}
              </div>
              <div className="space-y-1">{v.series.length > 1 ? <><VitalChart vital={v} name={`${name} at ${placeOf(g.name)}`} from={from} to={to} marks={marks} /><DayTable vital={v} name={name} /></> : <p className="text-15">Only one reading this week, so there is no chart.</p>}</div>
            </li>
          );
        })}
      </ul>
      {silent.length > 0 && <p className="border-b border-shoal-2 py-4"><State state="unavailable" /> {listed(silent.map((v) => plainName(v.code, v.name)))}: USGS has sent no reading in the last week.</p>}
      {dark.length > 0 && (
        <div className="mt-6 bg-ink p-6 text-white sm:p-8">
          <h4 className="text-28">{dark.length === 1 ? 'One sensor here has gone dark' : `${dark.length} sensors here have gone dark`}</h4>
          <p className="mt-2 measure">USGS lists them for this gauge but returns nothing newer than these dates. Until they come back, the people who write letters are the sensors.</p>
          <dl className="mt-5 grid gap-x-10 sm:grid-cols-2 xl:grid-cols-4">
            {dark.map((v) => (
              <div key={v.code} className="border-t border-white/50 py-3">
                <dt className="font-semibold"><span aria-hidden="true">○</span> {plainName(v.code, v.name)}</dt>
                <dd className="text-15">{PLAIN[v.code]?.gloss}<br />Last heard {v.lastSeen ? lastSeen(v.lastSeen) : 'at an unknown date'}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}

export function Anomalies({ items, place }: { items: PublicAnomaly[]; place: (site: string) => string }) {
  if (!items.length) return <p className="mt-4 measure">No unusual readings on record. The agent looks every ten minutes.</p>;
  return (
    <ul className="mt-5 border-t border-ink">
      {items.map((a) => {
        const c = a.context_label ? CONTEXT[a.context_label] : null;
        return (
          <li key={a.id} className="grid gap-x-10 gap-y-2 border-b border-shoal-2 py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
            <div>
              <p className="font-semibold">{plainName(a.param)} {a.direction === 'high' ? 'unusually high' : 'unusually low'} at {place(a.site)}</p>
              <p className="text-15">{when(a.started_at)}{a.ended_at ? <> to {when(a.ended_at)}</> : ', still going on'}{a.source === 'replay' && ', from the replay'}</p>
            </div>
            <div>
              <p>{num(a.peak_value, a.param)} at its {a.direction === 'high' ? 'highest' : 'lowest'}, against a usual {num(a.baseline_median, a.param)}. {a.sensor_suspect ? <State state="suspect" /> : c ? <State state={c.state} word={c.word} /> : <span>Not yet compared with the weather.</span>}</p>
              {a.sensor_suspect ? <p className="text-15">The sensor itself may be at fault, so nothing is concluded from it.</p> : c && <p className="text-15">{c.meaning}</p>}
              {a.rationale.length > 0 && <ul className="mt-1 list-disc pl-5 text-15 text-ink-soft">{a.rationale.map((r) => <li key={r}>{r}</li>)}</ul>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
