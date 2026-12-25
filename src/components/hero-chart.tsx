import type { VitalsPayload } from '@/lib/types';
import { num, placeOf, plainName, when } from './format';
import { RiverChart, type RiverChartProps } from './river-chart';
import { soundings, type Course } from './river-geo';

/** The Maumee as the hero: one chart for wide screens and one drawn for narrow ones. */
export function HeroChart({ course, vitals, now }: { course: Course; vitals: VitalsPayload | null; now: number }) {
  const kmOf = (site: string) => course.gauges.find((g) => g.site === site)!.km;
  const gauges = (vitals?.gauges ?? []).map((g) => {
    const by = (code: string) => g.vitals.find((v) => v.code === code);
    const live = (code: string) => { const v = by(code); return v?.latest && v.state !== 'unavailable' && v.state !== 'dark' ? v.latest.v : null; };
    return { name: g.name, km: kmOf(g.site), turbidity: live('63680'), flow: live('00060'), series: by('63680')?.series ?? [], vitals: g.vitals };
  });
  const known = gauges.length ? gauges : course.gauges.map((g) => ({ name: g.site === 'USGS-04193500' ? 'Maumee River at Waterville OH' : 'Maumee River at Antwerp OH', km: g.km, turbidity: null, flow: null, series: [], vitals: [] }));
  const asOf = vitals?.replay ? Date.parse(vitals.replay.cursor) : now;
  const marks = (step: number) => soundings(course.lengthKm, known, asOf, step);
  const base = {
    course, gauges: known.map(({ name, km, turbidity }) => ({ name, km, turbidity })), flow: known.find((g) => g.km === Math.max(...known.map((x) => x.km)))?.flow ?? null,
    silence: vitals ? 'No turbidity reading has arrived in the last two hours, so there are no numerals on the chart.' : 'The readings are unavailable right now, so there are no numerals on the chart.',
  };
  const wide: RiverChartProps = {
    ...base, id: 'river', frame: { w: 1000, h: 760, top: 74, right: 74, bottom: 46, left: 40 }, font: 17, soundings: marks(4.6),
    names: [['Maumee River', 146, 250, 92, 50], ['St. Marys River', 68, 8, -26, 24]],
    places: [{ text: 'Fort Wayne', km: 73.4, dx: 14, dy: 24 }, { text: 'Antwerp gauge', km: kmOf('USGS-04183500'), dx: -16, dy: -58, anchor: 'end' }, { text: 'Waterville gauge', km: kmOf('USGS-04193500'), dx: 66, dy: 40 }],
    mouth: { text: 'Lake Erie', dx: 66, dy: -46 }, scaleAt: [330, 728],
  };
  const narrow: RiverChartProps = {
    ...base, id: 'river-s', frame: { w: 400, h: 330, top: 44, right: 40, bottom: 34, left: 16 }, font: 13, soundings: marks(9),
    names: [['Maumee River', 150, 246, 60, 25], ['St. Marys River', 68, 1, -16, 13]],
    places: [{ text: 'Fort Wayne', km: 73.4, dx: 6, dy: 18 }, { text: 'Antwerp', km: kmOf('USGS-04183500'), dx: -8, dy: -30, anchor: 'end' }, { text: 'Waterville', km: kmOf('USGS-04193500'), dx: 36, dy: 26 }],
    mouth: { text: 'Lake Erie', dx: 36, dy: -24 }, scaleAt: [150, 296],
  };
  return (
    <>
      <RiverChart {...wide} className="hidden md:block" />
      <RiverChart {...narrow} className="md:hidden" />
      <details className="mt-3 max-w-xl text-15">
        <summary className="text-river underline underline-offset-2">How to read this chart, and the same readings as a table</summary>
        <p className="mt-2">
          The line is the real course of the river from the USGS network: the St. Marys from its source to Fort Wayne, then the Maumee to Lake Erie, {Math.round(course.lengthKm)} km in all. The small italic numerals are turbidity readings in FNU, placed about where that water has got to since it passed the gauge, taking it to move at 0.6 m/s (a rough guide). The line turns browner as the water gets cloudier: measured at the two gauges, blended between them. Upstream of Antwerp we read no sensor, so the line is bare. It flows faster when the river does.
        </p>
        <table className="mt-3 w-full text-left">
          <caption className="sr-only">Newest readings at both gauges, provisional USGS data</caption>
          <thead><tr className="border-b border-ink"><th scope="col">Newest reading</th>{known.map((g) => <th key={g.name} scope="col" className="pl-4">{placeOf(g.name)}</th>)}</tr></thead>
          <tbody>
            {['63680', '00060', '00300', '00400', '00095'].map((code) => (
              <tr key={code} className="border-b border-shoal-2 align-top">
                <th scope="row" className="py-1 font-normal">{plainName(code)}</th>
                {known.map((g) => { const v = g.vitals.find((x) => x.code === code); return <td key={g.name} className="py-1 pl-4">{v?.latest ? <>{num(v.latest.v, code)} {v.unit}<br /><span className="text-13 text-ink-soft">{when(v.latest.t)}</span></> : 'Unavailable'}</td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}
