'use client';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import type { LetterCreated, LetterInput } from '@/lib/types';
import { colourWord, FOREL_ULE } from './forel-ule';

const PlaceMap = dynamic(() => import('./place-map').then((m) => m.PlaceMap), { ssr: false, loading: () => <p className="py-6 text-15">Loading the map…</p> });

export interface FormBody { slug: string; name: string; kind: 'river' | 'lake'; address: string | null; centre: [lon: number, lat: number] }
const NOTE = '\n\n(This is a sample letter from the Rivermouth site.)';
const SAMPLES: Record<string, { label: string; place: string; body: string }[]> = {
  maumee: [
    { label: 'Brown water', place: 'Side Cut Metropark, Maumee', body: 'The river looked the colour of milky coffee at about 9 this morning, much browner than last week. Is that normal after rain, or should somebody look at it?' },
    { label: 'Foam below a pipe', place: 'Farnsworth Metropark, Waterville', body: 'I was walking by the river at about 8:15 this morning. There was thick tan foam below a concrete pipe on the west bank. The water coming out looked grey and smelled of detergent. I have never seen that here before. Should I tell someone?' },
  ],
  cuyahoga: [
    { label: 'Foam below a pipe', place: 'Station Road Bridge trailhead, Brecksville', body: 'I was walking the Towpath Trail at about 8:15 this morning. There was thick tan foam along the east bank below a concrete pipe, and the water coming out of the pipe looked grey. It also smelled a bit like detergent. Is this normal? Should I tell someone?' },
    { label: 'A paddling question', place: 'Peninsula', body: 'I am thinking of taking a canoe out near Peninsula on Saturday. How is the river running, and is the water quality okay right now?' },
  ],
  'lake-erie': [{ label: 'A question for the lake', place: '', body: 'What have your rivers been carrying to you this week?' }],
};
/** The subject line, from the first sentence of the letter. */
const subjectOf = (body: string) => {
  const s = body.trim().split(/(?<=[.?!])\s|\n/)[0].replace(/[.!]$/, '');
  return s.length <= 90 ? s : `${s.slice(0, 90).replace(/\s+\S*$/, '')}…`;
};
const LINK = 'cursor-pointer text-river underline underline-offset-2';

/**
 * Cloudflare, in front of the live site, swaps an address in a page for a script that puts it back, and our policy
 * blocks that script. These comments tell it not to. React cannot write a comment, hence the markup.
 */
const mailLink = (a: string) => ({ __html: /^[\w.-]+@[\w.-]+$/.test(a) ? `<!--email_off--><a href="mailto:${a}" class="break-all">${a}</a><!--/email_off-->` : '' });

export function LetterForm({ bodies, to, emergency }: { bodies: FormBody[]; to: string; emergency: { text: string; source: string } }) {
  const router = useRouter(), id = useId();
  const [slug, setSlug] = useState(to), [body, setBody] = useState(''), [place, setPlace] = useState('');
  const [point, setPoint] = useState<[number, number] | null>(null), [mapOpen, setMapOpen] = useState(false);
  const [colour, setColour] = useState<number | null>(null);
  const [ready, setReady] = useState(false), [sending, setSending] = useState(false), [error, setError] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setReady(true), []);
  const river = bodies.find((b) => b.slug === slug)!;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (body.trim().length < 10) { setError('Write at least a sentence, so the agent has something to look into.'); box.current?.focus(); return; }
    setError(''); setSending(true);
    const letter: LetterInput = { to: slug, subject: subjectOf(body), body: body.trim(), waterColour: colour, place: place.trim() || null, lat: point?.[1] ?? null, lon: point?.[0] ?? null };
    try {
      const r = await fetch('/api/letters', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(letter) });
      if (r.status === 201) {
        const { url } = (await r.json()) as LetterCreated;
        router.push(new URL(url, location.origin).pathname);
        return;
      }
      setError(r.status === 429 ? 'You have written several letters in the last hour. Wait a little and send it again; your words are still here.'
        : r.status === 400 ? 'The river could not read that letter. Check that it is under 4,000 characters, then send it again.'
          : 'The letter was not sent: the server had a problem. Your words are still here; try again in a minute.');
    } catch {
      setError('The letter was not sent: there is no connection. Your words are still here; try again when you are back online.');
    }
    setSending(false);
  }

  return (
    <form onSubmit={send} method="post" className="space-y-4">
      <h2 className="text-28">Write to the {river.kind}</h2>
      <div className="flex items-baseline gap-3 border-b border-ink pb-1">
        {bodies.length > 1
          ? <><label htmlFor={`${id}-to`} className="text-15">To</label><select id={`${id}-to`} value={slug} onChange={(e) => { setSlug(e.target.value); setPoint(null); }} className="water min-h-8 min-w-0 flex-1 bg-transparent text-21 text-river">{bodies.map((b) => <option key={b.slug} value={b.slug}>{b.name}</option>)}</select></>
          : <><span className="text-15">To</span><span className="water text-21 text-river">{river.name}</span></>}
      </div>
      {river.address && <Address address={river.address} />}
      <div>
        <label htmlFor={`${id}-body`} className="font-semibold">What did you see, or what do you want to know?</label>
        <textarea id={`${id}-body`} ref={box} value={body} onChange={(e) => setBody(e.target.value)} maxLength={3800} rows={5} required aria-describedby={`${id}-hint`} className="field mt-1 block resize-y" />
        <p id={`${id}-hint`} className="mt-1 text-15 text-ink-soft">
          When and where helps most. No river nearby? Try a sample letter:{' '}
          {SAMPLES[slug]?.map((s, i) => <span key={s.label}>{i > 0 && ' or '}<button type="button" className={LINK} onClick={() => { setBody(s.body + NOTE); setPlace(s.place); setError(''); }}>{s.label.toLowerCase()}</button></span>)}.
        </p>
      </div>
      <div>
        <label htmlFor={`${id}-place`} className="font-semibold">Where <span className="font-normal text-ink-soft">(optional)</span></label>
        <input id={`${id}-place`} value={place} onChange={(e) => setPlace(e.target.value)} maxLength={160} placeholder="A bridge, a park, a street" autoComplete="off" className="field mt-1 placeholder:text-ink-soft" />
        <p className="mt-1 text-15">
          <button type="button" className={LINK} aria-expanded={mapOpen} onClick={() => setMapOpen(!mapOpen)}>{mapOpen ? 'Close the map' : 'Pick it on a map'}</button>
          {point && <span> Marked at {point[1].toFixed(3)}, {point[0].toFixed(3)}. <button type="button" className={LINK} onClick={() => setPoint(null)}>Remove</button></span>}
        </p>
        {mapOpen && <PlaceMap centre={river.centre} point={point} onPick={setPoint} className="mt-2 h-56" />}
      </div>
      <fieldset>
        <legend className="font-semibold">What colour is the water? <span className="font-normal text-ink-soft">(optional)</span></legend>
        <div className="mt-1 grid grid-cols-[repeat(11,minmax(0,1fr))] gap-0.5">
          {FOREL_ULE.map((hex, i) => (
            <label key={hex} className="relative block h-7 cursor-pointer has-focus-visible:outline-3 has-focus-visible:outline-offset-1 has-focus-visible:outline-magenta" style={{ background: hex }}>
              <input type="radio" name={`${id}-colour`} value={i + 1} checked={colour === i + 1} onChange={() => setColour(i + 1)} className="peer absolute inset-0 cursor-pointer appearance-none outline-none" aria-label={`${i + 1}, ${colourWord(i + 1)}`} />
              <span aria-hidden="true" className="pointer-events-none absolute inset-0 hidden border-3 border-ink ring-2 ring-white ring-inset peer-checked:block" />
            </label>
          ))}
          {colour !== null && <button type="button" onClick={() => setColour(null)} className="cursor-pointer text-13 text-river underline">Clear</button>}
        </div>
        <p className="mt-1 text-15 text-ink-soft" aria-live="polite">{colour === null ? 'The Forel-Ule scale, used at sea since the 1890s. Screen colours are approximate.' : `${colour} of 21 on the Forel-Ule scale, ${colourWord(colour)}. Screen colours are approximate.`}</p>
      </fieldset>
      <p className="border-l-4 border-magenta pl-3 text-15">{emergency.text} <a href={emergency.source}>About the National Response Center</a></p>
      {error && <p role="alert" className="font-semibold text-magenta">{error}</p>}
      <button type="submit" disabled={!ready || sending} className="btn w-full">{sending ? 'Sending…' : 'Send the letter'}</button>
      <noscript><p>Sending a letter from this page needs JavaScript.</p></noscript>
      <p className="text-15 text-ink-soft">An AI agent reads your letter and answers it, and a guardian may read it too. It stays private, unless a guardian approves a complaint that quotes it. You get a private link to the answer. No account, and no email address needed.</p>
    </form>
  );
}

function Address({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 text-15">
      <span>Or by email: <span dangerouslySetInnerHTML={mailLink(address)} /></span>
      <button type="button" className={LINK} onClick={() => navigator.clipboard.writeText(address).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy the address'}</button>
      <span className="w-full text-ink-soft">No answer after a few minutes? Look in your spam folder.</span>
    </p>
  );
}
