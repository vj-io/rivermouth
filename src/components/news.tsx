import Link from 'next/link';
import type { NewsLine } from '@/server/read';
import { DemoClock, Time } from './marks';

/** Which bank an entry sits on: people and what they do are on land, the agent and the sensors in the water. */
export const onLand = (actor: string) => actor === 'guardian' || actor === 'reporter' || actor === 'recipient';

export function News({ items }: { items: NewsLine[] }) {
  if (!items.length) return <p className="mt-4 measure">Nothing yet. When a letter opens a case, every step on it is listed here, in the order it happened.</p>;
  return (
    <ol className="mt-6">
      {items.map((n) => (
        <li key={`${n.caseId}${n.at}${n.kind}`} className={`grid grid-cols-1 gap-x-6 gap-y-1 border-b-2 border-white px-4 py-3 md:grid-cols-[10rem_1fr_9rem] ${onLand(n.actor) ? 'bg-land' : 'bg-shoal'}`}>
          <span className="text-15"><Time t={n.at} /> {n.demoClock && <DemoClock />}</span>
          <span className="wrap-anywhere">{n.summary}</span>
          <Link href={`/cases/${n.caseId}`} className="narrow md:text-right">{n.caseId}</Link>
        </li>
      ))}
    </ol>
  );
}
