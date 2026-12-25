import { Sandbox } from './marks';

export interface Sheet { from: string; to: string; subject: string; body: string; sandbox?: boolean }
/** A letter as a letter: who it is from, who it is to, what it is about, then the words. */
export function LetterSheet({ letter, river, note }: { letter: Sheet; river: boolean; note?: React.ReactNode }) {
  return (
    <div className={river ? 'bg-shoal p-5 sm:p-7' : 'bg-land p-5 sm:p-7'}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 border-b border-ink pb-3 text-15">
        <dt>From</dt><dd className="font-semibold">{letter.from}</dd>
        <dt>To</dt><dd className="font-semibold">{letter.to}</dd>
        <dt>Subject</dt><dd className="font-semibold wrap-anywhere">{letter.subject}</dd>
      </dl>
      {letter.sandbox && <p className="mt-4 -rotate-2"><Sandbox /></p>}
      <div className={`mt-4 max-w-[62ch] space-y-4 whitespace-pre-line wrap-anywhere ${river ? 'water text-[1.2rem] leading-relaxed' : ''}`}>
        {letter.body.split(/\n{2,}/).map((p, i) => <p key={i}><Linked text={p} /></p>)}
      </div>
      {note && <p className="mt-5 text-15 text-ink-soft">{note}</p>}
    </div>
  );
}
/** Turns bare http links in plain text into links. Everything else stays text. */
export function Linked({ text }: { text: string }) {
  return <>{text.split(/(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:])/).map((s, i) => (i % 2 ? <a key={i} href={s} rel="noreferrer" className="wrap-anywhere">{s}</a> : s))}</>;
}
