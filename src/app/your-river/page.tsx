import type { Metadata } from 'next';
import { RiverFinder } from '@/components/river-finder';
export const metadata: Metadata = { title: 'Could your river have a voice?', description: 'Find the nearest working USGS gauge, what it can sense, and what it would take to give that river an inbox.' };

export default function YourRiver() {
  return (
    <div className="page pt-10">
      <h1 className="max-w-4xl text-40 sm:text-64">Could your river have a voice?</h1>
      <p className="mt-4 measure text-21 leading-normal">Pick a spot in the United States. You will see the nearest working stream gauges, what each can sense, and what it would take to give that river an inbox.</p>
      <RiverFinder />
      <noscript><p className="mt-6 font-semibold">Looking up gauges needs JavaScript. USGS lists them all at waterdata.usgs.gov.</p></noscript>
      <section aria-labelledby="takes" className="mt-20">
        <h2 id="takes" className="text-40">What it takes</h2>
        <ol className="mt-6 grid gap-x-10 gap-y-8 sm:grid-cols-2 xl:grid-cols-4">
          {([
            ['A gauge', 'One that reports now. Turbidity, oxygen, pH or conductance let the agent notice trouble by itself. With flow alone, people have to be the sensors, as on the Cuyahoga.'],
            ['An inbox', 'One email address of its own. Letters to it, and everything it sends, go through that address.'],
            ['A guardian', 'A named person who reads every complaint before it goes, and can stop all mail. Without one, the river can answer letters but never write to an authority.'],
            ['The right office', 'The regulator’s address for that river, found and checked by a person. The agent is never allowed to look one up or make one up.'],
          ] as const).map(([name, text]) => <li key={name} className="border-t-2 border-ink pt-3"><h3 className="text-21">{name}</h3><p className="mt-1">{text}</p></li>)}
        </ol>
      </section>
    </div>
  );
}
