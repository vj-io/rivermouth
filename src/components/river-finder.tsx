'use client';
import dynamic from 'next/dynamic';
import { useId, useRef, useState } from 'react';
import type { NearbyGauge } from '@/lib/types';
import { num, plainName, when } from './format';

const PlaceMap = dynamic(() => import('./place-map').then((m) => m.PlaceMap), { ssr: false, loading: () => <div className="grid h-80 place-items-center bg-shoal md:h-[26rem]">Loading the map…</div> });
const SENSES = ['63680', '00300', '00400', '00095'];
type Found = { gauges: NearbyGauge[]; note?: string };

/** What this gauge would let a river notice by itself. */
function verdict(g: NearbyGauge): string {
  const can = g.live.filter((v) => SENSES.includes(v.code)).map((v) => plainName(v.code, v.name).toLowerCase());
  if (can.length >= 3) return `Yes. It reports ${can.slice(0, -1).join(', ')} and ${can.at(-1)}, enough to notice trouble by itself.`;
  if (can.length) return `Partly. It reports ${can.join(' and ')}, so some kinds of trouble would show and others would need a letter from someone.`;
  return g.live.length ? 'With help. It reports the amount of water but not what is in it, so people would be its sensors.' : 'Not yet. It has sent no reading in the last 48 hours.';
}
const entry = (g: NearbyGauge) => JSON.stringify({
  slug: g.name.toLowerCase().replace(/ (at|near|above|below|nr) .*$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
  name: g.name.replace(/ (at|near|above|below|nr) .*$/i, ''), kind: 'river',
  site: { usgs: g.site, name: g.name, lat: g.lat, lon: g.lon, source: g.sourceUrl }, parameters: g.live.map((v) => v.code),
}, null, 2);

export function RiverFinder() {
  const id = useId(), results = useRef<HTMLHeadingElement>(null);
  const [point, setPoint] = useState<[number, number] | null>(null), [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'asking' | 'looking' | 'done'>('idle'), [found, setFound] = useState<Found | null>(null), [error, setError] = useState('');

  async function look([lon, lat]: [number, number]) {
    setPoint([lon, lat]); setText(`${lat.toFixed(3)}, ${lon.toFixed(3)}`); setState('looking'); setError(''); setFound(null);
    try {
      // Two decimals, about a kilometre, is all the search needs to know about where someone is.
      const r = await fetch(`/api/your-river?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}`);
      if (r.ok) { setFound((await r.json()) as Found); setTimeout(() => results.current?.focus(), 0); }
      else setError(r.status === 503 ? 'USGS is not answering right now, so gauges cannot be looked up. Try again in a few minutes.' : r.status === 429 ? 'That was a lot of searches. Wait a minute and try again.' : 'Those coordinates do not look right. Latitude comes first, as in 41.395, -81.630.');
    } catch { setError('There is no connection. Try again when you are back online.'); }
    setState('done');
  }
  function here() {
    setState('asking'); setError('');
    if (!navigator.geolocation) { setState('idle'); setError('This browser cannot share a location. Use the map or type coordinates.'); return; }
    navigator.geolocation.getCurrentPosition((p) => look([p.coords.longitude, p.coords.latitude]), () => { setState('idle'); setError('Your browser did not share a location. Use the map or type coordinates.'); }, { timeout: 10_000, maximumAge: 600_000 });
  }
  function typed(e: React.FormEvent) {
    e.preventDefault();
    const m = text.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (!m || Math.abs(+m[1]) > 90 || Math.abs(+m[2]) > 180) { setError('Type latitude, then longitude, as in 41.395, -81.630.'); return; }
    void look([+m[2], +m[1]]);
  }
  const busy = state === 'asking' || state === 'looking';
  return (
    <>
      <div className="mt-8 grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.9fr)]">
        <div className="space-y-6">
          <div><button type="button" className="btn" onClick={here} disabled={busy}>Use where I am</button><p className="mt-1 text-15 text-ink-soft">Rounded to about a kilometre before it is sent. Nothing about you is kept.</p></div>
          <form onSubmit={typed}>
            <label htmlFor={`${id}-c`} className="font-semibold">Or type coordinates</label>
            <div className="mt-1 flex gap-2"><input id={`${id}-c`} value={text} onChange={(e) => setText(e.target.value)} placeholder="41.395, -81.630" inputMode="text" autoComplete="off" className="field min-w-0 placeholder:text-ink-soft" /><button type="submit" className="btn btn-quiet" disabled={busy}>Look</button></div>
          </form>
          <p role="status" className="min-h-7 font-semibold">{state === 'asking' ? 'Waiting for your browser…' : state === 'looking' ? 'Looking for gauges…' : ''}</p>
          {error && <p role="alert" className="font-semibold text-magenta">{error}</p>}
        </div>
        <PlaceMap centre={[-96, 38.5]} zoom={3} point={point} onPick={look} className="h-80 md:h-[26rem]" />
      </div>
      {found && (
        <section aria-labelledby="found" className="mt-14">
          <h2 id="found" ref={results} tabIndex={-1} className="text-40 outline-none">{found.gauges.length ? 'The nearest working gauges' : 'No working gauge near there'}</h2>
          {found.note && <p className="mt-3 measure">{found.note}</p>}
          <ul className="mt-5 border-t border-ink">
            {found.gauges.map((g) => (
              <li key={g.site} className="grid gap-x-10 gap-y-3 border-b border-shoal-2 py-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
                <div><h3 className="text-21">{g.name}</h3><p className="text-15"><a href={g.sourceUrl}>{g.site}</a>, {g.distanceKm.toFixed(g.distanceKm < 10 ? 1 : 0)} km away</p></div>
                <div>
                  <p className="font-semibold">{verdict(g)}</p>
                  <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-6 text-15">{g.live.map((v) => <div key={v.code} className="contents"><dt>{plainName(v.code, v.name)}</dt><dd>{num(v.v, v.code)} {v.unit}, {when(v.t)}</dd></div>)}</dl>
                  {g.live.length > 0 && <details className="mt-3 text-15"><summary className="text-river underline underline-offset-2">Its entry for the register of rivers</summary><p className="mt-2">Rivermouth looks after whatever is listed in <code>config/rivers.json</code>. This is the part a gauge can fill in; an inbox, a guardian and the regulator&rsquo;s address still have to be added by a person.</p><pre tabIndex={0} className="mt-2 overflow-x-auto bg-shoal p-3 text-13">{entry(g)}</pre></details>}
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-15 text-ink-soft">Provisional USGS readings from the last 48 hours.</p>
        </section>
      )}
    </>
  );
}
