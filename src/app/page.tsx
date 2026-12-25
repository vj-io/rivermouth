import Link from 'next/link';
import lines from '../../config/river-lines.json';
import { HeroChart } from '@/components/hero-chart';
import { Journey } from '@/components/journey';
import { LetterForm } from '@/components/letter-form';
import { News } from '@/components/news';
import { Reach } from '@/components/site';
import { Waters } from '@/components/waters';
import { loadRegistryFile } from '@/lib/registry-file';
import { formBodies } from '@/server/form';
import { readAlerts, readBodies, readCases, readNews } from '@/server/read';
import { siteStatus, vitalsOf } from '@/server/status';

export default async function Home() {
  const up = (await siteStatus()).database, { emergency } = loadRegistryFile();
  const [bodies, news, cases, alerts] = up ? [await readBodies(), await readNews(6), await readCases(null, 50), await readAlerts('lake-erie', 1)] : [[], [], [], []];
  const vitals = Object.fromEntries(await Promise.all(bodies.map(async (b) => [b.slug, await vitalsOf(b.slug)] as const)));

  return (
    <>
      <div className="grid xl:grid-cols-[minmax(0,1fr)_27rem]">
        <section aria-labelledby="top" className="pl-[calc(max(0px,(100vw-90rem)/2)+clamp(1.25rem,4vw,4rem))] pr-[clamp(1.25rem,4vw,4rem)] pt-8 pb-10">
          <div className="relative z-10 xl:max-w-[31rem]">
            <h1 id="top" className="text-40 sm:text-64">This river has an inbox.</h1>
            <p className="mt-4 max-w-[34rem] text-17 sm:text-21 sm:leading-normal">
              Write to it. An AI agent reads the river&rsquo;s gauges, answers you, and asks the regulator to look into pollution, once a person has approved the letter. Then it keeps asking until someone answers.
            </p>
            <a href="#write" className="btn mt-4 xl:hidden">Write to the river</a>
          </div>
          <div className="mt-6 xl:-mt-36 min-[90rem]:-mt-48"><HeroChart course={lines.maumee} vitals={vitals.maumee ?? null} now={Date.now()} /></div>
        </section>
        <section id="write" aria-label="Write a letter" className="scroll-mt-4 bg-land px-[clamp(1.25rem,4vw,2rem)] py-8">
          {up ? <LetterForm bodies={formBodies(bodies)} to="maumee" emergency={emergency} /> : (
            <>
              <h2 className="text-28">Write to the river</h2>
              <p className="mt-3">Letters cannot be taken right now, because the database is not answering. Come back in a few minutes.</p>
              <p className="mt-5 border-l-4 border-magenta pl-3 text-15">{emergency.text} <a href={emergency.source}>About the National Response Center</a></p>
            </>
          )}
        </section>
      </div>

      <div>
        <div className="page mt-14 space-y-16 pb-16 md:mt-20 md:space-y-24 md:pb-0">
          {up && <Waters bodies={bodies} vitals={vitals} cases={cases} alert={alerts[0] ?? null} />}
          <Journey />
          {up && (
            <section aria-labelledby="news">
              <h2 id="news" className="text-40">What has happened lately</h2>
              <News items={news} />
            </section>
          )}
          <section aria-labelledby="why" className="grid gap-x-16 gap-y-6 lg:grid-cols-2">
            <div className="measure space-y-4">
              <h2 id="why" className="text-40">Why these waters</h2>
              <p>In August 2014 about 400,000 people around Toledo were told not to drink their tap water, for a little over two days, because of a toxin from an algal bloom in Lake Erie (<a href="https://www.cdc.gov/mmwr/volumes/65/wr/pdfs/mm6535a1.pdf">CDC</a>). The Maumee, which meets the lake there, is the main source of the phosphorus that feeds those blooms (<a href="https://repository.library.noaa.gov/view/noaa/25954">NOAA</a>).</p>
              <p>In 2019 Toledo&rsquo;s voters passed a Lake Erie Bill of Rights. A federal judge declared it invalid a year later (<a href="https://www.ohioattorneygeneral.gov/Media/News-Releases/February-2020/Federal-Judge-Invalidates-Lake-Erie-Bill-of-Rights">Ohio Attorney General</a>). Rivermouth asks for less: that when somebody writes on a river&rsquo;s behalf, somebody answers.</p>
              <p>The gauges here do not measure phosphorus or the toxin. They measure flow, cloudiness, oxygen, pH and dissolved salts.</p>
            </div>
            <div>
              <h2 className="text-40">Where the data comes from</h2>
              <dl className="mt-4 divide-y divide-shoal-2 border-y border-shoal-2">
                {([
                  ['River readings', 'USGS Water Data, every 15 minutes, provisional', 'https://api.waterdata.usgs.gov/'],
                  ['River courses and what lies upstream', 'USGS Network Linked Data Index', 'https://waterdata.usgs.gov/blog/nldi-intro/'],
                  ['Discharge permits and compliance', 'EPA ECHO', 'https://echo.epa.gov/'],
                  ['Rain', 'Open-Meteo', 'https://open-meteo.com/'],
                ] as const).map(([what, who, url]) => (
                  <div key={what} className="grid gap-x-6 py-3 sm:grid-cols-[14rem_1fr]"><dt className="font-semibold">{what}</dt><dd><a href={url}>{who}</a></dd></div>
                ))}
              </dl>
              <p className="mt-4"><Link href="/about">How it works, its eight rules, and what is simulated</Link></p>
            </div>
          </section>
        </div>
        {up && <Reach kind="river" />}
      </div>
    </>
  );
}
