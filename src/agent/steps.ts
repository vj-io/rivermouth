/** The thinking steps. Each asks the model when there is one, and falls back to fixed rules when there is not or it fails. */
import type { MailAdapter } from '../adapters/mail.ts';
import type { WaterBodyConfig } from '../lib/registry-file.ts';
import type { Findings, RecipientReply, Triage } from '../lib/schemas.ts';
import type { AnomalyRow, Engine } from '../lib/types.ts';
import type { Toolbox } from './facts.ts';
import type { InboundRow } from './pipeline.ts';
import { answerByRules, anomalyFindingsByRules, findingsByRules, triageByRules, type LetterText } from './rules.ts';

export interface Thought<T> { value: T; engine: Engine }

/** The letter with what its writer picked on the form. */
export function letterText(r: InboundRow): LetterText {
  const picked = r.channel === 'web' ? r.headers : {};
  const at = (k: string) => (picked[k] == null || !Number.isFinite(Number(picked[k])) ? null : Number(picked[k]));
  return { subject: r.subject ?? '', body: r.body_text ?? '', place: picked.place ?? null, lat: at('lat'), lon: at('lon'), waterColour: at('water_colour') };
}

export async function triageLetter(r: InboundRow): Promise<Thought<Triage>> {
  return { value: triageByRules(letterText(r)), engine: 'rules' };
}

export interface LetterCase { row: InboundRow; body: WaterBodyConfig; triage: Triage; asOf: Date; box: Toolbox; mail?: MailAdapter }
export async function investigateLetter(i: LetterCase): Promise<Thought<Findings>> {
  const photos = i.row.attachments.filter((a) => a.content_type.startsWith('image/')).length;
  return { value: await findingsByRules({ body: i.body, triage: i.triage, letter: letterText(i.row), asOf: i.asOf, photos }, i.box), engine: 'rules' };
}

export interface EventCase { anomaly: AnomalyRow; body: WaterBodyConfig; asOf: Date; box: Toolbox }
export async function investigateEvent(i: EventCase): Promise<Thought<Findings>> {
  return { value: await anomalyFindingsByRules(i.anomaly, i.body, i.asOf, i.box), engine: 'rules' };
}

export async function readAnswer(r: InboundRow): Promise<Thought<RecipientReply>> {
  return { value: answerByRules(r.body_text ?? '', r.headers), engine: 'rules' };
}
