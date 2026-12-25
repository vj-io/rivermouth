/** How a letter travels: five steps on one line, the agent's on the water side and people's on land. */
const STEPS: { name: string; bank: 'water' | 'land'; text: string }[] = [
  { name: 'Sense', bank: 'water', text: 'Your letter arrives, or a gauge reads something unusual for that river.' },
  { name: 'Check', bank: 'water', text: 'The agent reads the gauges, the last day of rain and the permits upstream. Weather comes first: a storm is not a spill.' },
  { name: 'Write', bank: 'land', text: 'You get an answer within minutes. If it needs more, a guardian reads the complaint, changes it, and decides whether it goes.' },
  { name: 'Ask again', bank: 'water', text: 'No answer after 3 days, or after 7? A reminder is ready for the guardian to send. On day 14 it proposes writing to the next office up.' },
  { name: 'Remember', bank: 'land', text: 'Every step is sealed into a public ledger that anyone can check, answered or not.' },
];

export function Journey() {
  return (
    <section aria-labelledby="journey">
      <h2 id="journey" className="text-40">How a letter travels</h2>
      <ol className="mt-8 grid gap-y-0 md:grid-cols-5">
        {STEPS.map((s, i) => (
          <li key={s.name} className="relative grid grid-cols-[2.5rem_1fr] md:grid-cols-1 md:grid-rows-[1fr_3rem_1fr]">
            <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true" className="row-start-2 hidden h-12 w-full md:block">
              <path d={i % 2 ? 'M0 20C18 20 26 34 50 34S82 20 100 20' : 'M0 20C18 20 26 6 50 6S82 20 100 20'} fill="none" stroke="var(--color-river)" strokeWidth={3 + i * 1.5} vectorEffect="non-scaling-stroke" />
            </svg>
            <span aria-hidden="true" className="relative row-span-full md:hidden"><span className="absolute inset-y-0 left-3 bg-river" style={{ width: 3 + i * 1.5 }} /></span>
            <div className={`mb-3 p-4 md:mx-1.5 md:mb-0 ${s.bank === 'water' ? 'bg-shoal md:row-start-1 md:self-end' : 'bg-land md:row-start-3 md:self-start'}`}>
              <h3 className="text-21">{s.name}</h3>
              <p className="mt-1 text-15">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
