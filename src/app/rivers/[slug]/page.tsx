import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import lines from '../../../../config/river-lines.json';
import { AlertList, CaseList } from '@/components/case-list';
import { count, day, placeOf, when } from '@/components/format';
import { Anomalies, GaugeReadings } from '@/components/gauge-readings';
import { LetterForm } from '@/components/letter-form';
import { Standing, State } from '@/components/marks';
import type { Course } from '@/components/river-geo';
import { RiverMapSection } from '@/components/river-map-section';
import { Reach } from '@/components/site';
import { Glyph } from '@/components/waters';
import { BasinGlyph } from '@/components/basin';
import { bodyConfig, loadRegistryFile } from '@/lib/registry-file';
import { formBodies } from '@/server/form';
import { readAlerts, readAnomalies, readBodies, readCases } from '@/server/read';
import { mapOf, vitalsOf } from '@/server/status';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const b = bodyConfig((await params).slug);
  return b ? { title: b.name, description: b.blurb } : { title: 'No such river' };
}

export default async function RiverPage({ params }: Props) {
  const { slug } = await params;
  if (!bodyConfig(slug)) notFound();
  const [bodies, vitals, map, events, cases, alerts] = await Promise.all([readBodies(), vitalsOf(slug), mapOf(slug), readAnomalies(slug), readCases(slug), readAlerts(slug)]);
  const body = bodies.find((b) => b.slug === slug)!;
  // While a replay runs its events come first: they are what the charts are showing.
  const anomalies = events.sort((a, b) => Number(b.source === vitals?.mode) - Number(a.source === vitals?.mode));
  const names = Object.fromEntries(bodies.map((b) => [b.slug, b.name]));
  const to = vitals?.replay ? Date.parse(vitals.replay.cursor) : Date.now(), from = to - 7 * 86_400_000;
  const all = vitals?.gauges.flatMap((g) => g.vitals) ?? [], dark = all.filter((v) => v.state === 'dark').length;
  const course = (lines as Record<string, Course>)[slug];
  const upstream = bodies.filter((b) => b.downstream.includes(slug)), downstream = bodies.find((b) => body.downstream.includes(b.slug));
  const watching = body.watchUntil && Date.parse(body.watchUntil) > Date.now() ? body.watchUntil : null;

  return (
    <>
      <div>
        <div className="page grid items-end gap-x-12 gap-y-6 pt-7 md:pt-10 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div>
            <h1 className="water text-64 font-normal leading-none text-river sm:text-104">{body.name}</h1>
            <p className="mt-5 max-w-2xl md:text-21 md:leading-normal">{body.blurb}</p>
            <p className="mt-3">
              {body.site ? <Standing vitals={all.filter((v) => v.state !== 'dark')} /> : watching ? <State state="watch" word={`On watch until ${when(watching)}`} /> : <State state="normal" word="No warnings from its rivers" />}
              {dark > 0 && <> and <State state="dark" word={`${count(dark, 'sensor')} gone dark`} /></>}
              {cases.some((c) => c.status !== 'resolved' && c.status !== 'closed') && <>. <a href="#cases">See its open cases</a></>}
            </p>
            <a href="#write" className="reach-top btn mt-5">Write to the {body.kind}</a>
          </div>
          {course ? <Glyph slug={slug} className="hidden w-full max-w-sm justify-self-end md:block" /> : <BasinGlyph className="hidden w-full max-w-sm justify-self-end md:block" />}
        </div>

        <div className="page mt-10 space-y-14 pb-14 md:mt-16 md:space-y-20 md:pb-20">
          {body.site && (
            <section aria-labelledby="now">
              <h2 id="now" className="text-40">What the river is doing</h2>
              <p className="mt-2 measure">Provisional USGS readings from the last seven days, times in UTC. The shaded band is where each measure usually sits this week.{vitals?.lastPollAt && ` Last asked USGS ${when(vitals.lastPollAt)}.`}</p>
              {vitals ? vitals.gauges.map((g) => <GaugeReadings key={g.site} gauge={g} anomalies={anomalies} from={from} to={to} />) : <p className="mt-4"><State state="unavailable" /> The readings could not be loaded. Reload the page in a minute.</p>}
            </section>
          )}
          {body.site && (
            <section aria-labelledby="unusual">
              <h2 id="unusual" className="text-40">Unusual readings</h2>
              <p className="mt-2 measure">A reading counts as unusual only against this river&rsquo;s own week. Then the weather is checked, before anyone is asked anything.</p>
              <Anomalies items={anomalies} place={(site) => placeOf(vitals?.gauges.find((g) => g.site === site)?.name ?? site)} />
            </section>
          )}
          {body.site && <RiverMapSection body={body} course={course?.line ?? null} map={map} />}
          <section aria-labelledby="cases" className="scroll-mt-6">
            <h2 id="cases" className="text-40">Cases</h2>
            <CaseList cases={cases} empty="No cases yet. One opens when a letter, an unusual reading or an alert from another water needs looking into." />
          </section>
          <section aria-labelledby="alerts">
            <h2 id="alerts" className="text-40">Letters between waters</h2>
            <p className="mt-2 measure">
              {upstream.length > 0 && <>{upstream.map((b, i) => <span key={b.slug}>{i > 0 ? ' and the ' : 'The '}<Link href={`/rivers/${b.slug}`} className="water text-[1.1em]">{b.name}</Link></span>)} {upstream.length === 1 ? 'flows' : 'flow'} here and {upstream.length === 1 ? 'writes' : 'write'} ahead when something is coming down. </>}
              {downstream && <>This river flows into <Link href={`/rivers/${downstream.slug}`} className="water text-[1.1em]">{downstream.name}</Link>, and its agent writes ahead when something is coming down.</>}
            </p>
            {alerts.length > 0 ? <AlertList alerts={alerts} names={names} slug={slug} /> : <p className="mt-4">None sent or received yet.</p>}
            {body.watchUntil && !watching && <p className="mt-3 text-15">Its last watch ended on {day(body.watchUntil)}.</p>}
          </section>
        </div>
        <Reach kind={body.kind} />
      </div>

      <section id="write" aria-label={`Write to the ${body.name}`} className="reach-end bg-land py-8 md:py-14">
        <div className="page grid gap-x-16 gap-y-8 lg:grid-cols-2">
          <LetterForm bodies={formBodies([body])} to={slug} emergency={loadRegistryFile().emergency} />
          <div className="measure space-y-4 lg:order-first">
            <p className="text-28 font-semibold leading-tight">What happens to your letter</p>
            <p>You will watch the agent read your letter, check the gauges and the weather, and write back. If it looks like something a regulator should see, it drafts a complaint for a guardian to approve.</p>
            <p>If a case is opened, its public page says in our own words what kind of thing was reported, and never who reported it. Your own words become public only if a guardian approves a complaint that quotes them.</p>
          </div>
        </div>
      </section>
    </>
  );
}
