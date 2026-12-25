'use client';
import dynamic from 'next/dynamic';
import type { MapPayload } from '@/lib/types';
import type { PublicBody } from '@/server/read';
import { count, shortDay } from './format';

const RiverMap = dynamic(() => import('./river-map'), { ssr: false, loading: () => <div className="grid h-[18rem] place-items-center bg-shoal md:h-[34rem]">Loading the map…</div> });

export function RiverMapSection({ body, course, map }: { body: PublicBody; course: number[][] | null; map: MapPayload | null }) {
  const known = map?.dischargers ?? [], flagged = known.filter((d) => d.recentNonCompliance).length;
  return (
    <section aria-labelledby="map">
      <h2 id="map" className="text-40">Where it is, and who may discharge into it</h2>
      <p className="mt-2 measure">A discharge permit is legal permission to release treated water. Being on this map does not mean a facility caused anything.</p>
      <div className="mt-6 grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        {map ? <RiverMap name={body.name} course={course} map={map} /> : <p className="bg-shoal p-6">The map data could not be loaded. Reload the page in a minute.</p>}
        <div>
          <h3 className="text-21">On the map</h3>
          <ul className="mt-2 space-y-1 text-15 md:space-y-1.5 md:text-17">
            <li className="flex items-center gap-3"><svg width="28" height="10" aria-hidden="true"><path d="M0 5h28" stroke="var(--color-shoal-2)" strokeWidth="9" /><path d="M0 5h28" stroke="var(--color-river)" strokeWidth="3" /></svg>{body.slug === 'maumee' ? 'The river, with the St. Marys above Fort Wayne' : 'The river'}</li>
            <li className="flex items-center gap-3"><svg width="28" height="20" aria-hidden="true"><circle cx="14" cy="10" r="7" fill="#fff" stroke="var(--color-ink)" strokeWidth="3" /></svg><span>USGS gauge</span></li>
            <li className="flex items-center gap-3"><svg width="28" height="16" aria-hidden="true"><circle cx="14" cy="8" r="5" fill="#fff" stroke="var(--color-silt)" strokeWidth="2" /></svg>Permitted discharger</li>
            <li className="flex items-center gap-3"><svg width="28" height="16" aria-hidden="true"><circle cx="14" cy="8" r="6" fill="var(--color-silt)" /></svg>The same, and EPA lists recent non-compliance</li>
          </ul>
          <h3 className="mt-6 text-21">The same as a list</h3>
          <ul className="mt-2">{map?.gauges.map((g) => <li key={g.site}>{g.name}{g.role === 'sentinel' && ', the lookout upstream'}</li>)}</ul>
          {known.length > 0 ? (
            <details className="mt-2">
              <summary className="text-river underline underline-offset-2">{count(known.length, 'permitted discharger')} upstream{flagged > 0 && `, ${flagged} with recent non-compliance`}</summary>
              <ul tabIndex={0} aria-label="Permitted dischargers" className="mt-2 max-h-72 space-y-1 overflow-y-auto border-y border-shoal-2 py-2 text-15">
                {known.map((d) => <li key={d.npdesId}><a href={d.reportUrl} rel="noreferrer">{d.name}</a> <span className="narrow text-ink-soft">{d.npdesId}</span>{d.recentNonCompliance === true && <span className="font-semibold text-silt">, recent non-compliance</span>}{d.recentNonCompliance === null && <span className="text-ink-soft">, no compliance record at hand</span>}</li>)}
              </ul>
            </details>
          ) : <p className="mt-2">The list of dischargers has not been fetched yet.</p>}
          {map && map.sources.length > 0 && <p className="mt-4 text-15 text-ink-soft">{map.sources.map((s, i) => <span key={s.label}>{i > 0 && '. '}<a href={s.url}>{s.label}</a>, {shortDay(s.fetchedAt)}</span>)}. Map by <a href="https://openfreemap.org">OpenFreeMap</a>.</p>}
        </div>
      </div>
    </section>
  );
}
