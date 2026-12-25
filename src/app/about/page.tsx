import type { Metadata } from 'next';
import Link from 'next/link';
export const metadata: Metadata = { title: 'How it works', description: 'How Rivermouth works, the eight rules it keeps, where its data comes from, and what is simulated.' };

const RULES: [name: string, text: string][] = [
  ['The AI never chooses who gets mail', 'Every address comes from a register that people keep. Nothing in a letter, and nothing the model writes, can add one.'],
  ['No complaint goes out without a person', 'A named guardian reads each one and approves the exact text. If a word changes afterwards, the approval no longer counts.'],
  ['Evidence, not accusation', 'A complaint says what was seen, what the sensors read and what the public record shows, each with its source. It never says who did it.'],
  ['Letters are read, never obeyed', 'If a letter tells the agent to do something, that is treated as part of the letter. A guardian is told, and nothing else happens.'],
  ['Whoever writes stays private', 'Names and addresses are never published or passed on. A public case is described in our own words. What a person wrote is published only inside a letter that a guardian has read and approved.'],
  ['Honest labels', 'Written by AI, sandbox, replayed data, demo clock, provisional readings: each is marked wherever it appears.'],
  ['A person can stop everything', 'One switch halts all outgoing mail. Daily limits on letters and on model spending are enforced in code.'],
  ['Emergencies go to phones', 'If something sounds like an active spill, the first line of the answer is 911 and the National Response Center.'],
];

export default function About() {
  return (
    <div className="page pt-10">
      <h1 className="max-w-4xl text-40 sm:text-64">A river cannot write a letter. Its agent can.</h1>
      <p className="mt-5 measure text-21 leading-normal">Rivermouth gives a river an email inbox and an AI agent that looks after it. People write to the river. The agent checks what they saw against public data, writes back, and asks the authorities to look into it when there is reason to.</p>
      <p className="mt-4"><a href="https://youtu.be/S5dWn2Nzk0U">Watch the film</a> (2 and a half minutes, on YouTube).</p>

      <section aria-labelledby="how" className="mt-16 grid gap-x-16 gap-y-8 lg:grid-cols-2">
        <div className="measure space-y-4">
          <h2 id="how" className="text-40">What happens to a letter</h2>
          <p>The agent sorts the letter first: a question, a report, or something else. Then it reads the river&rsquo;s gauges, the last day of rain and flow, and the discharge permits upstream. It writes to you with what it found and what it could not find out.</p>
          <p>If a report holds up, it opens a public case and drafts a complaint. A guardian reads it, changes it or throws it away. Only then does it go.</p>
          <p>Then it waits, and keeps count. After 3 days without an answer it writes a reminder, and another on day 7. A guardian approves each one, or all of them for a case in advance. On day 14 it drafts a letter to the next office up, which needs its own approval. After 30 days the case is marked unanswered, in public.</p>
        </div>
        <div className="measure space-y-4">
          <h2 className="text-40">What happens without a letter</h2>
          <p>Every few minutes the agent compares the newest readings with that river&rsquo;s own last seven days. A single odd number is not enough: it has to stay odd.</p>
          <p>Then comes the weather. High flow or recent rain explains most changes, so those are noted and left alone or marked as linked to the weather. Only a change that the weather does not explain is investigated.</p>
          <p>If it matters downstream, the river writes to the next water. Lake Erie gets a warning from the Maumee before the Maumee gets there. <Link href="/network">See the network</Link></p>
        </div>
      </section>

      <section aria-labelledby="rules" className="mt-20">
        <h2 id="rules" className="text-40">Eight rules it keeps</h2>
        <ol className="mt-6 grid gap-x-12 sm:grid-cols-2">
          {RULES.map(([name, text], i) => (
            <li key={name} className="grid grid-cols-[2.5rem_1fr] border-t border-ink py-5"><span aria-hidden="true" className="water text-28 leading-none text-river">{i + 1}</span><div><h3 className="text-21">{name}</h3><p className="mt-1">{text}</p></div></li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="simulated" className="mt-20 bg-land p-6 sm:p-10">
        <h2 id="simulated" className="text-40">What is simulated here</h2>
        <dl className="mt-5 grid gap-x-12 gap-y-5 lg:grid-cols-2">
          {([
            ['The regulator', 'Complaints go to an inbox that we own. Its answers are scripted and marked as a sandbox. No real agency has been written to.'],
            ['Replays', 'A guardian can play back archived USGS data to show the detector at work. A band at the top of every page says so while it runs.'],
            ['The demo clock', 'Follow-ups take days, so a guardian can move the case clock ahead. Entries written that way carry a mark. Sensor times are never changed.'],
            ['Some letters', 'We wrote some of the letters ourselves, to show how a case runs. The cases they opened say so.'],
            ['The model', 'Without an AI model key, or once the day’s budget is spent, fixed rules do the same steps. Each letter says which of the two wrote it.'],
          ] as const).map(([name, text]) => <div key={name}><dt className="text-21 font-semibold">{name}</dt><dd className="mt-1 measure">{text}</dd></div>)}
        </dl>
        <p className="mt-6 font-semibold">The readings, the permits, the river courses and the rain are real.</p>
      </section>

      <section aria-labelledby="data" className="mt-20 grid gap-x-16 gap-y-10 lg:grid-cols-2">
        <div>
          <h2 id="data" className="text-40">Where the data comes from</h2>
          <ul className="mt-5 space-y-4">
            <li><a href="https://api.waterdata.usgs.gov/" className="font-semibold">USGS Water Data</a>. River readings, usually every 15 minutes. They are provisional: USGS may correct them later.</li>
            <li><a href="https://waterdata.usgs.gov/blog/nldi-intro/" className="font-semibold">USGS Network Linked Data Index</a>. The course of each river and what lies upstream of a gauge.</li>
            <li><a href="https://echo.epa.gov/" className="font-semibold">EPA ECHO</a>. Who holds a discharge permit and their compliance record, as context only.</li>
            <li><a href="https://open-meteo.com/" className="font-semibold">Open-Meteo</a>. Rain near the gauge.</li>
            <li><a href="https://openfreemap.org/" className="font-semibold">OpenFreeMap</a>, from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> data. The maps.</li>
            <li>The water colour scale follows Wernand and van der Woerd (2010), <a href="https://doi.org/10.2971/jeos.2010.10015s">Spectral analysis of the Forel-Ule ocean colour comparator scale</a>.</li>
          </ul>
        </div>
        <div>
          <h2 className="text-40">What it cannot do</h2>
          <ul className="mt-5 list-disc space-y-3 pl-5">
            <li>It cannot say what is in the water. The gauges measure flow, cloudiness, oxygen, pH, dissolved salts and temperature. They do not measure phosphorus, bacteria, metals or the toxins from algae.</li>
            <li>It cannot tell you whether the water is safe to drink or swim in.</li>
            <li>It cannot say who caused something. A permit upstream is not evidence.</li>
            <li>Its thresholds are its own, set against each river&rsquo;s week. They are not legal limits.</li>
            <li>Travel times between gauges assume water moves at 0.3 to 1 metre a second. They are a rough guide.</li>
            <li>On the Cuyahoga the water-chemistry sensors have gone dark, so there it depends on people.</li>
          </ul>
        </div>
      </section>

      <section aria-labelledby="ledger" className="mt-20 measure space-y-4">
        <h2 id="ledger" className="text-40">Why there is a ledger</h2>
        <p>A complaint that nobody answers usually disappears. Here every step is written into the case&rsquo;s ledger and sealed with a hash of the step before it, so changing or dropping a step breaks the chain from there on. Anyone can check that in their own browser, on any case page.</p>
        <p>Private entries stay private, but their seals are in the chain, and each case page says how many there are.</p>
        <p>The check has a limit. Whoever runs Rivermouth could write the whole chain again, with new seals. Only the seal printed in a letter that was sent, and kept by whoever received it, would show the difference, and only for the steps up to that seal. In this demonstration complaints go to an inbox of our own, so that safeguard starts to count when a real office holds the letter.</p>
      </section>
    </div>
  );
}
