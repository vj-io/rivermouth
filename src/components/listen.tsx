'use client';
/** Seven days of a gauge as half a minute of sound: water that rushes with the flow, and a low note that sinks as it clouds. */
import { useEffect, useRef, useState } from 'react';
import { shortDay } from './format';

const SECONDS = 28, STEPS = 168, DAY = 86_400_000;
type Series = [string, number][];

/** Hourly values between 0 and 1 on the week's own (logarithmic) range; null where there was no reading within two hours. */
function level(series: Series, from: number, to: number): (number | null)[] {
  const v = series.map(([t, n]) => [Date.parse(t), Math.log(Math.max(n, 0.1))] as const);
  const lo = Math.min(...v.map((p) => p[1])), hi = Math.max(...v.map((p) => p[1]));
  return Array.from({ length: STEPS }, (_, i) => {
    const t = from + ((to - from) * i) / (STEPS - 1);
    const near = v.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a));
    return Math.abs(near[0] - t) > 2 * 3_600_000 ? null : hi > lo ? (near[1] - lo) / (hi - lo) : 0.5;
  });
}
const curve = (xs: (number | null)[], f: (x: number) => number, silent: number) => Float32Array.from(xs, (x) => (x === null ? silent : f(x)));

export function Listen({ flow, turbidity, from, to, place }: { flow: Series; turbidity: Series; from: number; to: number; place: string }) {
  const audio = useRef<AudioContext | null>(null), timer = useRef(0);
  const [at, setAt] = useState<number | null>(null);
  const stop = () => { clearInterval(timer.current); void audio.current?.close(); audio.current = null; setAt(null); };
  useEffect(() => stop, []);

  function play() {
    const ctx = new AudioContext(), t0 = ctx.currentTime + 0.1, end = t0 + SECONDS;
    audio.current = ctx;
    const out = new GainNode(ctx, { gain: 0.8 });
    out.connect(ctx.destination);
    out.gain.setValueAtTime(0.8, end - 0.6); out.gain.linearRampToValueAtTime(0, end);

    // Brown noise is the sound of moving water once a filter opens and closes over it.
    const noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), d = noise.getChannelData(0);
    for (let i = 0, last = 0; i < d.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    const water = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true }), filter = new BiquadFilterNode(ctx, { type: 'lowpass', Q: 0.6 }), loud = new GainNode(ctx, { gain: 0 });
    const f = level(flow, from, to);
    filter.frequency.setValueCurveAtTime(curve(f, (x) => 260 * 14 ** x, 260), t0, SECONDS);
    loud.gain.setValueCurveAtTime(curve(f, (x) => 0.12 + 0.6 * x, 0), t0, SECONDS);
    water.connect(filter).connect(loud).connect(out);
    water.start(t0); water.stop(end);

    if (turbidity.length > 1) {
      const c = level(turbidity, from, to), note = new OscillatorNode(ctx, { type: 'triangle' }), hush = new GainNode(ctx, { gain: 0 });
      note.frequency.setValueCurveAtTime(curve(c, (x) => 220 * 2 ** (-1.6 * x), 220), t0, SECONDS);
      hush.gain.setValueCurveAtTime(curve(c, (x) => 0.05 + 0.12 * x, 0), t0, SECONDS);
      note.connect(hush).connect(out);
      note.start(t0); note.stop(end);
    }
    for (let m = Math.ceil(from / DAY) * DAY; m < to; m += DAY) {
      const t = t0 + ((m - from) / (to - from)) * SECONDS, bell = new OscillatorNode(ctx, { frequency: 880 }), fade = new GainNode(ctx, { gain: 0 });
      fade.gain.setValueAtTime(0.08, t); fade.gain.exponentialRampToValueAtTime(0.0005, t + 1.1);
      bell.connect(fade).connect(out); bell.start(t); bell.stop(t + 1.2);
    }
    setAt(from);
    timer.current = window.setInterval(() => {
      const p = (ctx.currentTime - t0) / SECONDS;
      if (p >= 1) stop(); else setAt(from + Math.max(0, p) * (to - from));
    }, 250);
  }
  return (
    <div className="mt-6 grid items-center gap-x-8 gap-y-2 bg-shoal px-5 py-4 sm:grid-cols-[auto_1fr] print:hidden">
      <button type="button" className="btn min-w-48" aria-describedby="listen-how" onClick={at === null ? play : stop}>{at === null ? 'Listen to the week' : 'Stop'}</button>
      <div className="text-15">
        <p id="listen-how">Seven days at {place} in {SECONDS} seconds. The rush of water follows the flow{turbidity.length > 1 && ', and the low note sinks as the water clouds'}. A bell marks each midnight, UTC. Silence means no reading.</p>
        <p className="mt-1 flex items-center gap-3 text-ink-soft" aria-hidden="true"><span className="h-1.5 flex-1 bg-shoal-2"><span className="block h-full bg-river" style={{ width: `${at === null ? 0 : ((at - from) / (to - from)) * 100}%` }} /></span><span className="w-16 text-ink">{at === null ? '' : shortDay(new Date(at).toISOString())}</span></p>
      </div>
    </div>
  );
}
