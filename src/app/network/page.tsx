import type { Metadata } from 'next';
import Link from 'next/link';
import { BasinChart } from '@/components/basin';
import { AlertList } from '@/components/case-list';
import { count, when } from '@/components/format';
import { State, worst } from '@/components/marks';
import { readAlerts, readBodies, readCases } from '@/server/read';
import { vitalsOf } from '@/server/status';

export const metadata: Metadata = { title: 'The network', description: 'Which water runs into which, and the letters their agents send each other.' };

export default async function Network() {
  const bodies = await readBodies(), alerts = await readAlerts(null, 20), cases = await readCases(null, 50);
  const vitals = new Map(await Promise.all(bodies.map(async (b) => [b.slug, await vitalsOf(b.slug)] as const)));
  const names = Object.fromEntries(bodies.map((b) => [b.slug, b.name]));
  const week = Date.now() - 7 * 86_400_000, writing = [...new Set(alerts.filter((a) => Date.parse(a.at) > week).map((a) => a.from))];
  return (
    <div className="page pt-10">
      <h1 className="text-40 sm:text-64">Rivers write to each other.</h1>
      <p className="mt-4 measure text-21 leading-normal">What goes past one town today reaches the next one tomorrow. When a river&rsquo;s agent sees something, it writes to the water downstream before it gets there.</p>
      <BasinChart w={1200} h={560} font={17} writing={writing} className="mt-8 hidden w-full md:block" />
      <BasinChart w={400} h={215} font={12} writing={writing} className="mt-8 w-full md:hidden" />
      <p className="mt-2 text-15 text-ink-soft">The rivers are drawn from the USGS network, in their true places. The lake&rsquo;s shore is only suggested. A mouth ringed in magenta belongs to a river that has written to the lake in the last week.</p>

      <section aria-labelledby="who" className="mt-16">
        <h2 id="who" className="text-40">Which runs into which</h2>
        <ul className="mt-5 border-t border-ink">
          {bodies.map((b) => {
            const states = vitals.get(b.slug)?.gauges.flatMap((g) => g.vitals.map((v) => v.state)).filter((s) => s !== 'dark') ?? [];
            const open = cases.filter((c) => c.slug === b.slug && c.status !== 'resolved' && c.status !== 'closed').length;
            const watch = b.watchUntil && Date.parse(b.watchUntil) > Date.now();
            return (
              <li key={b.slug} className="grid gap-x-10 gap-y-1 border-b border-shoal-2 py-5 md:grid-cols-3">
                <h3 className="text-28 font-normal"><Link href={`/rivers/${b.slug}`} className="water font-normal no-underline hover:underline">{b.name}</Link></h3>
                <p>{b.downstream.length ? <>Flows into {b.downstream.map((d) => names[d]).join(', ')}{b.site?.kmToMouth ? `, ${Math.round(b.site.kmToMouth)} km below its gauge` : ''}</> : <>Receives the {bodies.filter((x) => x.downstream.includes(b.slug)).map((x) => x.name).join(' and the ')}</>}</p>
                <p>{b.site ? <State state={worst(states)} /> : watch ? <State state="watch" word={`On watch until ${when(b.watchUntil!)}`} /> : 'No gauge of its own'}{open > 0 && <>. <Link href={`/rivers/${b.slug}#cases`}>{count(open, 'open case')}</Link></>}</p>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="letters" className="mt-16">
        <h2 id="letters" className="text-40">What they have written</h2>
        {alerts.length > 0 ? <AlertList alerts={alerts} names={names} /> : <p className="mt-4 measure">Nothing yet. A letter goes downstream when a reading is unusual and cannot be put down to a storm alone.</p>}
        <p className="mt-6 measure">These letters are a fixed form with numbers in it, never free text. The agent that receives one checks who sent it before believing it, and any case it opens still needs a guardian before a regulator hears about it.</p>
      </section>
    </div>
  );
}
