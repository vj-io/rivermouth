'use client';
/**
 * The river line. Drawn from the real course; its colour, numerals and speed are readings.
 * The SVG is complete without JavaScript. The canvas on top only adds the moving water.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { num, placeOf, when } from './format';
import { layLine, nameCurve, placeSoundings, toCurve, tint, toPath, type Box, type Course, type Frame, type Line, type Sounding } from './river-geo';

export interface ChartGauge { name: string; km: number; turbidity: number | null }
export interface RiverChartProps {
  id: string; course: Course; frame: Frame; font: number; soundings: Sounding[]; gauges: ChartGauge[];
  /** ft³/s at the lowest gauge; null when unavailable, and then the water stands still */
  flow: number | null;
  /** letters the names along the course: [text, from km, to km, offset, size] */
  names: [string, number, number, number, number][];
  places: { text: string; km: number; dx: number; dy: number; anchor?: 'start' | 'end' }[];
  mouth: { text: string; dx: number; dy: number };
  /** where the scale bar starts */
  scaleAt: [number, number];
  className?: string;
}

const SEGMENTS = 56;

export function RiverChart(p: RiverChartProps) {
  const { frame: f, font } = p;
  const line = useMemo(() => layLine(p.course, f), [p.course, f]);
  const first = Math.min(...p.gauges.map((g) => g.km));
  const scale = f.w / 1000;
  const half = (km: number) => ((km - first) / (line.lengthKm - first)) ** 0.8;
  const widthAt = (km: number) => (km < first ? 2 : 5 + 10 * half(km)) * Math.max(scale, 0.6);

  /** Turbidity is measured at the gauges and blended between them. */
  const turbidityAt = (km: number) => {
    const g = p.gauges.filter((x) => x.turbidity !== null).sort((a, b) => a.km - b.km);
    const lo = g.findLast((x) => x.km <= km), hi = g.find((x) => x.km > km);
    if (!lo) return null;
    return hi ? lo.turbidity! + ((km - lo.km) / (hi.km - lo.km)) * (hi.turbidity! - lo.turbidity!) : lo.turbidity;
  };
  const step = (line.lengthKm - first) / SEGMENTS;
  const reaches = Array.from({ length: SEGMENTS }, (_, i) => {
    const km = first + i * step;
    return { d: toPath(line.slice(km, Math.min(line.lengthKm, km + step * 1.15))), km: km + step / 2 };
  });

  // The page heading sits over the empty top left of the large chart, so no grid is drawn there.
  const head = f.w > 600 ? [620, 300] : [0, 0];
  const curves = p.names.map(([, from, to, offset]) => nameCurve(line, from, to, offset));
  const end = line.at(line.lengthKm), before = line.at(line.lengthKm - 6);
  const placeBoxes: Box[] = [
    ...curves.flatMap((c, i) => c.map(([x, y]) => ({ x, y: y - p.names[i][4] * 0.25, w: p.names[i][4], h: p.names[i][4] }))),
    ...p.places.map((x) => { const [a, b] = line.at(x.km), w = x.text.length * font * 0.5; return { x: a + x.dx + (x.anchor === 'end' ? -w / 2 : w / 2), y: b + x.dy - font * 0.3, w: w + 10, h: font * 1.3 }; }),
    ...p.gauges.map((g) => { const [x, y] = line.at(g.km); return { x, y, w: 26, h: 26 }; }),
  ];
  const marks = placeSoundings(line, p.soundings.map((s) => ({ ...s, label: num(s.v, '63680') })), font, [27 * Math.max(scale, 0.72), 50 * Math.max(scale, 0.72)], placeBoxes, f);
  const [picked, setPicked] = useState<number | null>(null);
  // Until someone moves it, point at the newest reading from the gauge nearest the mouth.
  const start = Math.max(0, marks.findIndex((m) => m.gauge === p.gauges.reduce((a, b) => (b.km > a.km ? b : a)).name));
  const at = Math.min(picked ?? start, marks.length - 1);
  const sel = marks[at];
  const say = (s: (typeof marks)[number]) =>
    `${s.label} FNU at ${placeOf(s.gauge)}, ${when(s.t)}. ${s.kmSince < 1 ? 'That water is at the gauge now.' : `That water is now about ${Math.round(s.kmSince)} km downstream.`}`;

  const nearest = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * f.w, y = ((e.clientY - r.top) / r.height) * f.h;
    let best = -1, d = 34 * Math.max(scale, 0.8);
    marks.forEach((m, i) => { const q = Math.hypot(m.x - x, m.y - y); if (q < d) { d = q; best = i; } });
    if (best >= 0) setPicked(best);
  };

  const kmPx = Math.hypot(line.project(-84, 41)[0] - line.project(-84.1, 41)[0], 0) / (0.1 * 111.32 * Math.cos((41 * Math.PI) / 180));
  const degrees = (v: number, pos: string) => `${Math.floor(Math.abs(v))}°${v % 1 ? '30′' : ''} ${pos}`;

  return (
    <figure className={`relative ${p.className}`}>
      <div className="relative">
        <svg viewBox={`0 0 ${f.w} ${f.h}`} className="block w-full h-auto select-none" role="img" aria-labelledby={`${p.id}-t`} onPointerMove={nearest} onPointerDown={nearest}>
          <title id={`${p.id}-t`}>{`Chart of the ${p.names[0][0]} from its source to ${p.mouth.text}. ${marks.length} turbidity readings from the past week are written along it.`}</title>
          <defs>
            <mask id={`${p.id}-m`} maskUnits="userSpaceOnUse" x="0" y="0" width={f.w} height={f.h}>
              <path d={toPath([...line.slice(0, line.lengthKm), [end[0] + (end[0] - before[0]) * 9, end[1] + (end[1] - before[1]) * 9]])} pathLength={1} className="river-draw" fill="none" stroke="#fff" strokeWidth={250 * Math.max(scale, 0.6)} strokeLinejoin="round" />
            </mask>
          </defs>
          <g stroke="var(--color-shoal)" strokeWidth="1">
            {[-85, -84.5, -84, -83.5].map((lon) => { const x = line.project(lon, 41)[0]; return x > 0 && x < f.w && <line key={lon} x1={x} x2={x} y1={x < head[0] ? head[1] : 0} y2={f.h} />; })}
            {[41, 41.5].map((lat) => { const y = line.project(-84, lat)[1]; return <line key={lat} y1={y} y2={y} x1={y < head[1] ? head[0] : 0} x2={f.w} />; })}
          </g>
          <g className="narrow" fontSize={font * 0.8} fill="var(--color-ink-soft)">
            {[-84.5, -84, -83.5].map((lon) => { const x = line.project(lon, 41)[0]; return x < f.w - 60 && <text key={lon} x={x + 4} y={f.h - 6}>{degrees(lon, 'W')}</text>; })}
            <text x={f.w - 4} textAnchor="end" y={line.project(-84, 41)[1] - 5}>{degrees(41, 'N')}</text>
          </g>

          <g mask={`url(#${p.id}-m)`} fill="none" strokeLinecap="round" strokeLinejoin="round">
            {reaches.map((r) => <path key={`o${r.km}`} d={r.d} stroke="var(--color-shoal)" strokeWidth={(66 + 62 * half(r.km)) * Math.max(scale, 0.7)} />)}
            {reaches.map((r) => <path key={`i${r.km}`} d={r.d} stroke="var(--color-shoal-2)" strokeWidth={(14 + 26 * half(r.km)) * Math.max(scale, 0.6)} />)}
            <path d={toPath(line.slice(0, first))} stroke="var(--color-river)" strokeWidth={widthAt(0)} />
            {reaches.map((r) => <path key={`r${r.km}`} d={r.d} stroke={tint(turbidityAt(r.km))} strokeWidth={widthAt(r.km)} />)}
            <g className="water" fontSize={font} fill="var(--color-ink)" stroke="none" textAnchor="middle">
              {sel && <rect x={sel.x - sel.label.length * font * 0.29 - 5} y={sel.y - font * 0.72} width={sel.label.length * font * 0.58 + 10} height={font * 1.4} fill="#fff" stroke="var(--color-ink)" strokeWidth="1.5" />}
              {marks.map((m, i) => <text key={m.km} x={m.x} y={m.y + font * 0.32} className={i === at ? 'sounding-on' : undefined}>{m.label}</text>)}
            </g>
          </g>

          <g className="river-late">
            {p.gauges.map((g) => { const [x, y] = line.at(g.km); return (
              <g key={g.name}><circle cx={x} cy={y} r={9 * Math.max(scale, 0.7)} fill="#fff" stroke="var(--color-ink)" strokeWidth="2" /><circle cx={x} cy={y} r="2.5" fill="var(--color-ink)" /></g>
            ); })}
            {p.places.map((x) => { const [a, b] = line.at(x.km); return <text key={x.text} x={a + x.dx} y={b + x.dy} textAnchor={x.anchor ?? 'start'} fontSize={font} fontWeight="600" className="chart-halo" fill="var(--color-ink)">{x.text}</text>; })}
          </g>
          {p.names.map(([text, , , , size], i) => (
            <g key={text}>
              <path id={`${p.id}-n${i}`} d={toCurve(curves[i])} fill="none" />
              <text className="water" fontSize={size} letterSpacing={size * 0.05} fill="var(--color-river)"><textPath href={`#${p.id}-n${i}`} startOffset="50%" textAnchor="middle">{text}</textPath></text>
            </g>
          ))}
          <text className="water" x={line.at(line.lengthKm)[0] + p.mouth.dx} y={line.at(line.lengthKm)[1] + p.mouth.dy} textAnchor="end" fontSize={p.names[0][4] * 0.8} letterSpacing={2} fill="var(--color-river)">{p.mouth.text}</text>
          <g transform={`translate(${p.scaleAt[0]} ${p.scaleAt[1]})`} stroke="var(--color-ink)" fill="none">
            <path d={`M0 -5V0H${(20 * kmPx).toFixed(1)}V-5`} strokeWidth="1.2" />
            <text x={(20 * kmPx + 6).toFixed(1)} y="1" fontSize={font * 0.8} stroke="none" fill="var(--color-ink-soft)" className="narrow">20 km</text>
          </g>
        </svg>
        {p.flow !== null && <Water line={line} from={first} widthAt={widthAt} flow={p.flow} frame={f} />}
      </div>
      <figcaption className="mt-3 text-15 md:absolute md:bottom-10 md:right-0 md:mt-0 md:w-[46%]">
        {sel ? (
          <>
            <label className="block">
              <span className="block font-semibold">Follow the water downstream</span>
              <input type="range" min={0} max={marks.length - 1} step={1} value={at} onChange={(e) => setPicked(Number(e.target.value))} aria-valuetext={say(sel)} className="river-range mt-1 w-full" />
            </label>
            <p className="water text-21 leading-snug min-h-[3.4em] sm:min-h-0 max-w-[34rem]" aria-live="off">{say(sel)}</p>
          </>
        ) : <p>No turbidity reading has arrived in the last two hours, so there are no numerals on the chart.</p>}
      </figcaption>
    </figure>
  );
}

/** Short light strokes carried along the line. Speed follows the discharge at the lowest gauge. */
function Water({ line, from, widthAt, flow, frame }: { line: Line; from: number; widthAt: (km: number) => number; flow: number; frame: Frame }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const width = useRef(widthAt);
  useEffect(() => {
    const canvas = ref.current, ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    // The course as evenly spaced points, so a streak is a run of neighbours.
    const n = 600, pts = Array.from({ length: n + 1 }, (_, i) => line.at(from + ((line.lengthKm - from) * i) / n));
    let px = 0;
    for (let i = 1; i <= n; i++) px += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const perPoint = px / n, speed = (12 + 17 * Math.log10(Math.max(flow, 100) / 100)) / perPoint;
    const streaks = Array.from({ length: Math.round(px / 9) }, (_, i) => ({ s: (i * 97.13) % n, side: ((i * 0.618) % 1) * 1.3 - 0.65, len: 3 + ((i * 7) % 9), pace: 0.75 + ((i * 0.37) % 0.5) }));

    let raf = 0, last = 0, seen = false, stopped = false;
    const size = () => { const r = Math.min(devicePixelRatio, 2); canvas.width = canvas.clientWidth * r; canvas.height = canvas.clientHeight * r; };
    const draw = (now: number) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      const k = canvas.width / frame.w;
      ctx.setTransform(k, 0, 0, k, 0, 0);
      ctx.clearRect(0, 0, frame.w, frame.h);
      ctx.strokeStyle = 'rgb(255 255 255 / 0.62)';
      ctx.lineCap = 'round';
      for (const q of streaks) {
        q.s = (q.s + speed * q.pace * dt) % n;
        const a = Math.floor(q.s), b = Math.min(n, a + q.len), w = width.current(from + ((line.lengthKm - from) * a) / n);
        ctx.lineWidth = Math.max(0.7, w * 0.11);
        ctx.beginPath();
        for (let i = a; i <= b; i++) {
          const [x, y] = pts[i], [x0, y0] = pts[Math.max(0, i - 2)], [x1, y1] = pts[Math.min(n, i + 2)], d = Math.hypot(x1 - x0, y1 - y0) || 1;
          const o = (q.side * w) / 2;
          ctx[i === a ? 'moveTo' : 'lineTo'](x - ((y1 - y0) / d) * o, y + ((x1 - x0) / d) * o);
        }
        ctx.stroke();
      }
      raf = requestAnimationFrame(draw);
    };
    const update = () => {
      const run = seen && !document.hidden && !stopped;
      cancelAnimationFrame(raf); last = 0;
      canvas.dataset.flowing = run ? 'yes' : 'no';
      if (run) raf = requestAnimationFrame(draw);
    };
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; update(); });
    const ro = new ResizeObserver(size);
    // The water starts moving once the line has finished drawing itself.
    const drawing = canvas.parentElement!.querySelector('.river-draw')?.getAnimations() ?? [];
    void Promise.allSettled(drawing.map((a) => a.finished)).then(() => {
      if (stopped) return;
      size(); ro.observe(canvas); io.observe(canvas);
      document.addEventListener('visibilitychange', update);
    });
    return () => { stopped = true; cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, [line, from, flow, frame]);
  return <canvas ref={ref} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" />;
}
