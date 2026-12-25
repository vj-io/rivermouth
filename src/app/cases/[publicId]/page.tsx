import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import lines from '../../../../config/river-lines.json';
import { CaseLedger } from '@/components/case-ledger';
import { Findings } from '@/components/findings';
import { CASE_STATUS, count, day } from '@/components/format';
import { DemoClock, Sandbox, State } from '@/components/marks';
import { layLine, meander, type Course } from '@/components/river-geo';
import { bodyConfig } from '@/lib/registry-file';
import { readCase, type CasePage as Case } from '@/server/read';

const load = cache(readCase);
type Props = { params: Promise<{ publicId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = await load((await params).publicId);
  return c ? { title: `${c.publicId}, ${bodyConfig(c.slug)?.name}`, description: c.summary ?? c.title } : { title: 'No such case' };
}

/** The headline of a case is how long somebody has waited. */
function standing(c: Case): string {
  if (c.answered) return c.days === 0 ? 'Answered within a day.' : `Answered after ${count(c.days ?? 0, 'day')}.`;
  if (c.status === 'closed') return 'Closed.';
  if (c.sentAt === null) return 'Not sent yet. A guardian has to approve it first.';
  if (c.days === 0) return 'Sent today. No answer yet.';
  return `${count(c.days ?? 0, 'day')} without an answer.`;
}

export default async function CasePage({ params }: Props) {
  const c = await load((await params).publicId);
  if (!c) notFound();
  const river = bodyConfig(c.slug)!;
  const course = (lines as Record<string, Course>)[c.slug] ?? lines.maumee;
  const reaches = meander(layLine(course, { w: 1000, h: 800, top: 0, right: 0, bottom: 0, left: 0 }), Math.max(1, c.ledger.length));
  return (
    <div className="page pt-10">
      <p><Link href={`/rivers/${c.slug}`} className="water text-21">{river.name}</Link> <span className="ml-3">Case {c.publicId}</span></p>
      <h1 className="mt-3 max-w-4xl text-40 sm:text-64">{standing(c)}</h1>
      {c.ledger.some((l) => l.entry?.data.demo_clock_offset_seconds) && <p className="mt-3"><DemoClock /> <span className="text-15">Some of these days passed on the demonstration clock, not in the world.</span></p>}
      <div className="mt-6 grid gap-x-16 gap-y-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="measure space-y-3">
          <p className="text-21 font-semibold leading-snug">{c.title}</p>
          {c.summary && <p>{c.summary}</p>}
          {c.trigger === 'citizen_report' && <p>The words of the person who wrote stay private. {c.sentAt ? <>The <a href="#ledger">approved letter further down</a> holds what the guardian chose to publish.</> : 'If a guardian approves a letter about this, that letter is published further down.'}</p>}
          {c.demo && <p><Sandbox /> <span className="text-15">Complaints on this case go to a demo inbox that we own.</span></p>}
        </div>
        <dl className="grid h-fit grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-15">
          <dt>Status</dt><dd className="font-semibold">{CASE_STATUS[c.status]}{c.stale && <> <State state="unexplained" word="unanswered for 30 days" /></>}</dd>
          <dt>Opened</dt><dd>{day(c.openedAt)}, {c.trigger === 'citizen_report' ? 'after a letter' : c.trigger === 'sensor_anomaly' ? 'after an unusual reading' : 'after an alert from another water'}</dd>
          {c.place && <><dt>Place</dt><dd>{c.place}</dd></>}
          <dt>Asked again</dt><dd>{c.nudges === 0 ? 'not yet' : count(c.nudges, 'time')}{c.escalation > 0 && `, and taken ${count(c.escalation, 'office')} up`}</dd>
          <dt>Looked into by</dt><dd>{c.engine === 'model' ? 'an AI model' : 'fixed rules, without a model'}</dd>
        </dl>
      </div>

      <section aria-labelledby="ledger" className="mt-16">
        <h2 id="ledger" className="text-40">The ledger</h2>
        <p className="mb-5 mt-2 measure">Every step, in order. What the river&rsquo;s agent did is on the water side; what people did is on the land side.</p>
        <CaseLedger caseId={c.publicId} lines={c.ledger} reaches={reaches} />
      </section>

      {c.findings && (
        <section aria-labelledby="findings" className="mt-20">
          <h2 id="findings" className="text-40">What the agent found</h2>
          <p className="mb-5 mt-2 measure">Code puts these sentences together from the sources they link to. Anything an AI model writes about a case is published only after a guardian approves it.</p>
          <Findings f={c.findings} />
        </section>
      )}
    </div>
  );
}
