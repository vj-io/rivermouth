import Link from 'next/link';
import type { SiteStatus } from '@/server/status';
import { count, day } from './format';

const WATERS = [['/rivers/maumee', 'Maumee'], ['/rivers/cuyahoga', 'Cuyahoga'], ['/rivers/lake-erie', 'Lake Erie']] as const;
const PAGES = [['/network', 'Network'], ['/your-river', 'Your river'], ['/about', 'How it works'], ['/guardian', 'Guardian']] as const;

export function Header() {
  return (
    <header>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-white focus:px-3 focus:py-2">Skip to the page</a>
      <div className="page flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1 py-3">
        <Link href="/" className="water text-28 leading-none text-river no-underline">Rivermouth</Link>
        <nav aria-label="Site">
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-15">
            {WATERS.map(([href, name]) => <li key={href}><Link href={href} className="water text-17 no-underline hover:underline">{name}</Link></li>)}
            {PAGES.map(([href, name]) => <li key={href}><Link href={href} className="text-ink no-underline hover:underline">{name}</Link></li>)}
          </ul>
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
  if (s.replay) bands.push(['bg-silt', <><b>Replay of archived USGS data</b> from {day(s.replay.from)} to {day(s.replay.to)} on the <Link className="text-white" href={`/rivers/${s.replay.slug}`}>river it belongs to</Link>. These are not today&rsquo;s readings.</>]);
  if (s.clockDays) bands.push(['bg-silt', <><b>Demo clock:</b> {count(Math.round(s.clockDays * 10) / 10, 'day')} ahead, so follow-ups can be seen. Sensor times are never changed.</>]);
  if (s.model === 'no_key') bands.push(['bg-ink-soft', <><b>Running without a model key:</b> replies are written by fixed rules.</>]);
  if (s.model === 'budget_spent') bands.push(['bg-ink-soft', <><b>The agent is resting:</b> today&rsquo;s model budget is spent, so replies are written by fixed rules.</>]);
  if (s.localMail) bands.push(['bg-ink-soft', <><b>Local mailbox:</b> no email leaves this machine.</>]);
  if (!bands.length) return null;
  return (
    <section aria-label="Notices" className="text-15 text-white">
      {bands.map(([tone, text], i) => <p key={i} className={`${tone} ${i ? 'border-t border-white/40' : ''}`}><span className="page block py-1.5">{text}</span></p>)}
    </section>
  );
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
