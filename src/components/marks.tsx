import type { ContextLabel } from '@/lib/anomaly';
import type { Engine, VitalState } from '@/lib/types';
import { when } from './format';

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
  return <span className={`${colour} whitespace-nowrap font-semibold`}><span aria-hidden="true">{shape}</span> {word ?? name}</span>;
}
const ORDER: VitalState[] = ['unexplained', 'watch', 'suspect', 'normal', 'unavailable', 'dark'];
export const worst = (states: VitalState[]): VitalState => ORDER.find((s) => states.includes(s)) ?? 'unavailable';

export const CONTEXT: Record<ContextLabel, { word: string; state: VitalState; meaning: string }> = {
  storm_explained: { word: 'Explained by a storm', state: 'normal', meaning: 'The river was high or it had rained. Noted, and nothing more.' },
  storm_associated: { word: 'Linked to the weather', state: 'watch', meaning: 'Wet weather can do this, but so can a sewer overflow after rain. Worth a look.' },
  possible_road_salt: { word: 'Possibly road salt', state: 'watch', meaning: 'A winter rise in dissolved salts with melt or rain. Worth a look.' },
  unexplained: { word: 'Unexplained', state: 'unexplained', meaning: 'The flow was steady and there was no real rain. The agent investigates.' },
};

export function Time({ t }: { t: string }) { return <time dateTime={t} className="whitespace-nowrap">{when(t)}</time>; }
export function Sandbox() {
  return <span className="inline-block border-2 border-magenta px-2 py-0.5 text-15 font-semibold text-magenta">Sandbox, not a real agency</span>;
}
export function DemoClock() { return <span className="whitespace-nowrap text-15 font-semibold text-silt">◷ demo clock</span>; }
export const wroteIt = (e: Engine | null) => (e === 'model' ? 'Written by an AI model' : e === 'rules' ? 'Written by fixed rules, without a model' : 'Written by the agent');
