import type { ContextLabel } from '@/lib/anomaly';
import type { Engine, Vital, VitalState } from '@/lib/types';
import { plainName, when } from './format';

const STATES: Record<VitalState, [shape: string, word: string, colour: string]> = {
  normal: ['●', 'Normal', 'text-kelp'],
  watch: ['▲', 'Watch, weather-linked', 'text-silt'],
  unexplained: ['◆', 'Unexplained', 'text-magenta'],
  suspect: ['◌', 'Sensor suspect', 'text-ink-soft'],
  dark: ['○', 'Gone dark', 'text-ink-soft'],
  unavailable: ['–', 'Unavailable', 'text-ink-soft'],
};
/** Always a word, a shape and a colour. */
export function State({ state, word }: { state: VitalState; word?: string }) {
  const [shape, name, colour] = STATES[state];
  return <span className={`${colour} font-semibold`}><span aria-hidden="true">{shape}&nbsp;</span>{word ?? name}</span>;
}
const ORDER: VitalState[] = ['unexplained', 'watch', 'suspect', 'normal', 'unavailable', 'dark'];
/** What to call a measure. "Normal" is kept for one that has a usual range and is inside it. */
export function standing(v: Vital): { state: VitalState; word?: string } {
  if (v.state !== 'normal') return { state: v.state };
  if (!v.latest || !v.baseline) return { state: 'normal', word: 'Reporting' };
  return v.latest.v > v.baseline.high ? { state: 'watch', word: 'Above usual' } : v.latest.v < v.baseline.low ? { state: 'watch', word: 'Below usual' } : { state: 'normal' };
}
/** One measure's standing, or for several the one that most needs a look, by name. */
export function Standing({ vitals }: { vitals: Vital[] }) {
  if (vitals.length === 1) return <State {...standing(vitals[0])} />;
  const all = vitals.map((v) => ({ v, ...standing(v) }));
  // Of the measures outside their range, those above it are named first.
  const top = ORDER.map((s) => all.find((x) => x.state === s && x.word !== 'Below usual') ?? all.find((x) => x.state === s)).find(Boolean);
  if (!top) return <State state="unavailable" />;
  if (top.state === 'normal') return <State state="normal" word={all.some((x) => x.state === 'normal' && !x.word) ? undefined : 'Reporting'} />;
  if (!top.word) return <State state={top.state} />;
  const names = [...new Set(all.filter((x) => x.word === top.word).map((x) => plainName(x.v.code, x.v.name)))];
  return <State state={top.state} word={`${names[0]}${names.slice(1).map((n) => ` and ${n === 'pH' ? n : n.toLowerCase()}`).join('')} ${top.word.toLowerCase()}`} />;
}

export const CONTEXT: Record<ContextLabel, { word: string; state: VitalState; meaning: string }> = {
  storm_explained: { word: 'Explained by a storm', state: 'normal', meaning: 'The river was high or it had rained. Noted, and nothing more.' },
  storm_associated: { word: 'Linked to the weather', state: 'watch', meaning: 'Wet weather can do this, but so can a sewer overflow after rain. Worth a look.' },
  possible_road_salt: { word: 'Possibly road salt', state: 'watch', meaning: 'A winter rise in dissolved salts with melt or rain. Worth a look.' },
  unexplained: { word: 'Unexplained', state: 'unexplained', meaning: 'The flow was steady and there was no real rain. The agent investigates.' },
};
export const HEALTHY_EVENT = { word: 'Unusual, but healthy', state: 'normal' as VitalState, meaning: 'A change for this river, within what water life needs. Noted, and nothing more.' };

export function Time({ t }: { t: string }) { return <time dateTime={t} className="whitespace-nowrap">{when(t)}</time>; }
export function Sandbox() {
  return <span className="inline-block border-2 border-magenta px-2 py-0.5 text-15 font-semibold text-magenta">Sandbox, not a real agency</span>;
}
export function DemoClock() { return <span className="whitespace-nowrap text-15 font-semibold text-silt">◷ demo clock</span>; }
export const wroteIt = (e: Engine | null) => (e === 'model' ? 'Written by an AI model' : e === 'rules' ? 'Written by fixed rules, without a model' : 'Written by the agent');
