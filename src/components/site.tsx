import Link from 'next/link';
import type { SiteStatus } from '@/server/status';
import { count, day } from './format';
import { Here } from './here';

const WATERS = [['/rivers/maumee', 'Maumee'], ['/rivers/cuyahoga', 'Cuyahoga'], ['/rivers/lake-erie', 'Lake Erie']] as const;
const PAGES = [['/network', 'Network'], ['/your-river', 'Your river'], ['/about', 'How it works'], ['/guardian', 'Guardian']] as const;

export function Header() {
  return (
    <header>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-white focus:px-3 focus:py-2">Skip to the page</a>
      {/* On a phone the waters sit beside the name and the pages under them: two rows, not three. */}
      <div className="page flex flex-wrap items-baseline justify-between gap-y-1 py-1.5 md:gap-x-8 md:py-3">
        <Link href="/" className="water text-[1.5rem] leading-none text-river no-underline md:text-28">Rivermouth</Link>
        <nav aria-label="Site" className="max-md:contents md:flex md:flex-wrap md:items-baseline md:gap-x-2 md:-mx-1.5">
          <ul className="-mx-1 flex items-baseline md:mx-0 md:gap-x-2">{WATERS.map(([href, name]) => <li key={href}><Here href={href} className="water text-[1rem] md:text-17">{name}</Here></li>)}</ul>
          <ul className="-mx-1 flex flex-wrap items-baseline text-15 max-md:w-full md:mx-0 md:gap-x-2">{PAGES.map(([href, name]) => <li key={href}><Here href={href} className="text-ink">{name}</Here></li>)}</ul>
        </nav>
      </div>
      <div className="neatline" aria-hidden="true" />
    </header>
  );
}

/** Whatever is simulated, paused or missing, said before anything else. Never dismissible. */
export function Bands({ s }: { s: SiteStatus }) {
  const bands: [tone: string, text: React.ReactNode][] = [];
  if (!s.database) bands.push(['bg-magenta', <><b>The database is not answering.</b> Readings, cases and letters cannot be shown until it is back.</>]);
  if (s.paused) bands.push(['bg-magenta', <><b>Outgoing mail is paused.</b> Letters are still received and kept.</>]);
  if (s.replay) bands.push(['bg-silt', <><b>Replay of archived USGS data</b> from {day(s.replay.from)} to {day(s.replay.to)} on the <Link className="text-white" href={`/rivers/${s.replay.slug}`}>{WATERS.find(([href]) => href.endsWith(s.replay!.slug))?.[1]}</Link>. These are not today&rsquo;s readings.</>]);
  if (s.clockDays) bands.push(['bg-silt', <><b>Demo clock:</b> {count(Math.round(s.clockDays * 10) / 10, 'day')} ahead, so follow-ups can be seen. Sensor times are never changed.</>]);
  // The quieter notices share one band, so that together they do not push the page down.
  const quiet = [
    s.model === 'no_key' && <span key="m"><b>Running without a model key:</b> replies are written by fixed rules. </span>,
    s.model === 'budget_spent' && <span key="m"><b>The agent is resting:</b> today&rsquo;s model budget is spent, so replies are written by fixed rules. </span>,
    s.localMail && <span key="l"><b>Local mailbox:</b> no email leaves this machine.</span>,
  ].filter(Boolean);
  if (quiet.length) bands.push(['bg-ink-soft', quiet]);
  if (!bands.length) return null;
  return (
    <section aria-label="Notices" className="text-13 text-white md:text-15">
      {bands.map(([tone, text], i) => <p key={i} className={`${tone} ${i ? 'border-t border-white/40' : ''}`}><span className="page block py-1 md:py-1.5">{text}</span></p>)}
    </section>
  );
}

/** On a phone, the way to the letter form, kept at the foot of the screen until the form itself arrives. */
export function Reach({ kind }: { kind: string }) {
  return <div className="reach border-t border-ink bg-white print:hidden"><div className="page py-2"><a href="#write" className="btn w-full">Write to the {kind}</a></div></div>;
}

export function Footer() {
  return (
    <footer className="mt-24 print:hidden">
      <div className="neatline" aria-hidden="true" />
      <div className="page grid gap-x-12 gap-y-4 py-8 text-15 md:grid-cols-[2fr_1fr]">
        <p className="measure">
          Rivermouth is a GenHacks 2026 project. Its complaints go to a sandbox inbox, not to a real agency. Readings are provisional USGS data. It is not an emergency service: for an active spill call 911 or the National Response Center, <a href="tel:18004248802">1-800-424-8802</a>.
        </p>
        <ul className="space-y-1">
          <li><Link href="/about">How it works and what is simulated</Link></li>
          <li><Link href="/your-river">Could your river have a voice?</Link></li>
          <li><Link href="/guardian">Guardian desk</Link></li>
        </ul>
      </div>
    </footer>
  );
}
