import type { Findings as F } from '@/lib/schemas';

const HOSTS: [RegExp, string][] = [[/usgs\.gov/, 'USGS'], [/echo.*epa\.gov/, 'EPA ECHO'], [/epa\.gov/, 'EPA'], [/open-meteo\.com/, 'Open-Meteo'], [/geoconnex/, 'geoconnex.us']];
export const sourceName = (url: string) => HOSTS.find(([re]) => re.test(url))?.[1] ?? (URL.canParse(url) ? new URL(url).hostname : 'source');
const Source = ({ url }: { url: string }) => (URL.canParse(url) && /^https?:/.test(url) ? <a href={url} rel="noreferrer" className="whitespace-nowrap text-15">{sourceName(url)}</a> : null);
const KIND = { natural: 'Natural', weather: 'Weather', human_activity: 'Human activity', sensor: 'Sensor fault' } as const;
const SURE = { low: 'Low', medium: 'Medium', high: 'High' } as const;

/** What the agent found, every statement with its source, and what it could not find out. */
export function Findings({ f }: { f: F }) {
  const list = (items: { statement: string; source_url: string }[]) => <ul className="mt-2 space-y-2">{items.map((s) => <li key={s.statement}>{s.statement} <Source url={s.source_url} /></li>)}</ul>;
  return (
    <div className="mt-6 grid gap-x-16 gap-y-10 lg:grid-cols-[1.4fr_1fr]">
      <div className="space-y-7">
        <div><h3 className="text-21">What was reported</h3><p className="mt-2 measure">{f.what_was_reported}</p>{f.photo_description && <p className="mt-2 measure">Photo, not published: {f.photo_description}</p>}</div>
        {f.what_the_sensors_show.length > 0 && <div><h3 className="text-21">What the sensors show</h3>{list(f.what_the_sensors_show)}</div>}
        {f.weather_context && <div><h3 className="text-21">The weather</h3>{list([f.weather_context])}</div>}
        {f.public_record.length > 0 && <div><h3 className="text-21">The public record</h3><p className="mt-2 font-semibold">For context only. We are not asserting a source.</p>{list(f.public_record)}</div>}
      </div>
      <div className="space-y-7">
        <div className="border-2 border-ink p-5">
          <h3 className="text-21">What nobody knows yet</h3>
          <ul className="mt-2 list-disc space-y-2 pl-5">{f.what_we_do_not_know.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
        <div>
          <h3 className="text-21">What could explain it</h3>
          <ul className="mt-2 space-y-3">{f.plausible_explanations.map((x) => <li key={x.explanation}><span className="font-semibold">{x.explanation}.</span> <span className="text-15 text-ink-soft">{KIND[x.kind]}.</span> {x.support}</li>)}</ul>
          <p className="mt-3">{SURE[f.confidence]} confidence.</p>
        </div>
      </div>
    </div>
  );
}
