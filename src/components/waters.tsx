import Link from 'next/link';
import lines from '../../config/river-lines.json';
import type { VitalsPayload } from '@/lib/types';
import type { Alert, CaseHead, PublicBody } from '@/server/read';
import { BasinGlyph } from './basin';
import { count, num, placeOf, plainName, when } from './format';
import { State, worst } from './marks';
import { layLine, toPath, type Course } from './river-geo';

const FRAME = { w: 150, h: 104, top: 8, right: 8, bottom: 8, left: 8 };
/** The river's own shape, small, with its gauges. */
export function Glyph({ slug, className = '' }: { slug: string; className?: string }) {
  const course = (lines as Record<string, Course>)[slug];
  if (!course) return null;
  const line = layLine(course, FRAME);
  return (
    <svg viewBox="0 0 150 104" className={className} aria-hidden="true">
      <path d={toPath(line.slice(0, line.lengthKm))} fill="none" stroke="var(--color-shoal)" strokeWidth="12" strokeLinejoin="round" strokeLinecap="round" />
      <path d={toPath(line.slice(0, line.lengthKm))} fill="none" stroke="var(--color-river)" strokeWidth="2.4" strokeLinejoin="round" />
      {course.gauges.map((g) => { const [x, y] = line.at(g.km); return <circle key={g.site} cx={x} cy={y} r="4" fill="#fff" stroke="var(--color-ink)" strokeWidth="1.8" />; })}
    </svg>
  );
}

export function Waters({ bodies, vitals, cases, alert }: { bodies: PublicBody[]; vitals: Record<string, VitalsPayload | null>; cases: CaseHead[]; alert: Alert | null }) {
  return (
    <section aria-labelledby="waters">
      <h2 id="waters" className="text-40">Three waters, three inboxes</h2>
      <ul className="mt-6 border-t border-ink">
        {bodies.map((b) => {
          const gauge = vitals[b.slug]?.gauges.find((g) => g.role === 'main');
          const flow = gauge?.vitals.find((v) => v.code === '00060'), turbidity = gauge?.vitals.find((v) => v.code === '63680');
          const reading = turbidity?.latest && turbidity.state !== 'unavailable' ? turbidity : flow;
          const dark = gauge?.vitals.filter((v) => v.state === 'dark').length ?? 0;
          const open = cases.filter((c) => c.slug === b.slug && c.status !== 'resolved' && c.status !== 'closed').length;
          return (
            <li key={b.slug} className="grid items-center gap-x-8 gap-y-3 border-b border-ink py-6 md:grid-cols-[9rem_minmax(0,1.2fr)_minmax(0,1fr)]">
              {b.site ? <Glyph slug={b.slug} className="w-36" /> : <BasinGlyph className="w-36" />}
              <div>
                <h3 className="text-40"><Link href={`/rivers/${b.slug}`} className="water font-normal no-underline hover:underline">{b.name}</Link></h3>
                <p className="mt-1 text-15">{b.blurb}</p>
              </div>
              <div>
                {gauge && reading?.latest ? (
                  <>
                    <p className="text-28 leading-tight">{num(reading.latest.v, reading.code)} <span className="text-17">{reading.unit}</span></p>
                    <p className="text-15">{plainName(reading.code)} at {placeOf(gauge.name)}, {when(reading.latest.t)}, provisional</p>
                    <p className="mt-1"><State state={worst(gauge.vitals.filter((v) => v.state !== 'dark').map((v) => v.state))} />{dark > 0 && <span className="text-15"> and <State state="dark" word={`${count(dark, 'sensor')} gone dark`} /></span>}</p>
                  </>
                ) : b.site ? <p><State state="unavailable" /> <span className="text-15">USGS has not sent a reading in the last six hours.</span></p> : (
                  <p className="text-15">{alert
                    ? <>No gauge of its own. Its rivers write to it: <Link href="/network">the last alert came from the {bodies.find((x) => x.slug === alert.from)?.name}</Link>, {when(alert.at)}.</>
                    : <>No gauge of its own. Its rivers write to it when something is coming.</>}</p>
                )}
                {open > 0 && <p className="mt-1 text-15"><Link href={`/rivers/${b.slug}#cases`}>{count(open, 'open case')}</Link></p>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
