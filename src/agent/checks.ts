/** Checks on every text before it becomes a message, whoever wrote it: the model, the rules or both. Pure. */
import { redactPublic } from '../lib/mail-safety.ts';
import type { Cited, Findings } from '../lib/schemas.ts';
import { LINK, tidy, writtenTimes } from './words.ts';

export const NOT_ASSERTING = 'For context only. We are not asserting a source.';

const BLAME = /\b(caused by|responsible for|(?:is|was|are|were|be) (?:the )?(?:likely |probable |probably )?(?:source|cause)s? of|source of the|discharged by|released by|dumped by|to blame|at fault|violat\w+ by|polluted by|traced to|(?:coming|came|comes) from)\b/gi;
/** A company the model named itself is not in our list, so ordinary words for one count as well. */
const SOME_COMPANY = /\b(?:facility|facilities|factory|refinery|treatment plant|power plant|the plant|the company|permit holder|the operator|steel mill|landfill)\b|\b[A-Z][\w&.-]{1,40}(?:\s[A-Z][\w&.-]{1,40}){0,5}\s(?:Inc|LLC|Corp|Corporation|Company|Co|Ltd|Industries|WWTP)\b\.?/g;
const NEAR = 120;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
function positions(text: string, re: RegExp): [number, number][] {
  return [...text.matchAll(re)].map((m) => [m.index, m.index + m[0].length]);
}
/** Where any of these names appears. Two-letter leftovers and the like are ignored. */
export function named(text: string, names: string[]): [number, number][] {
  const real = names.map((n) => n.trim()).filter((n) => n.length >= 4);
  return real.length ? positions(text, new RegExp(real.map(escape).join('|'), 'gi')) : [];
}

/** What a permit list adds to a name. People leave it out: "Example Point WWTP" is "Example Point" to them. */
const SUFFIX = /\b(?:wwtp|wwtf|wpcf|wrf|wtp|stp|inc|llc|ltd|corp|corporation|company|co|plant|facility|works|wastewater|sewage|treatment|water|reclamation)\b\.?/gi;
// "Holds a discharge permit" is what a permit list says, so the bare noun counts only in "discharge from".
const DID = String.raw`\b(?:dump\w*|discharg(?:ed|es|ing)|leak\w*|releas(?:ed|es|ing)|spill\w*|pollut\w*|pour\w*|poison\w*|illegal\w*|killed)\b`;
/** Someone said to have done it, by the short form of a listed name. A place "near Example Point" is not that. */
function accuses(text: string, facilityNames: string[]): boolean {
  const short = [...new Set(facilityNames.map((n) => n.replace(SUFFIX, ' ').replace(/[^\p{L}\p{N}' -]+/gu, ' ').replace(/\s+/g, ' ').trim()))].filter((n) => /^\S{3,}(?: \S+)+$/.test(n));
  if (!short.length) return false;
  const who = `(?:the )?(?:${short.map(escape).join('|')})\\b`;
  return new RegExp(String.raw`(?:${DID}|\b(?:discharge|release|runoff|sewage)\b)[^.?!]{0,60}\b(?:from|by) ${who}|(?<!\b(?:near|at|in|by|to|past|below|above|around|behind|of) (?:the )?)\b${who}[^.?!]{0,40}${DID}`, 'i').test(text);
}

/** True when words of blame stand within 120 characters of a facility. */
export function blames(text: string, facilityNames: string[]): boolean {
  const who = [...named(text, facilityNames), ...positions(text, SOME_COMPANY)];
  return positions(text, BLAME).some(([a, b]) => who.some(([c, d]) => a - d <= NEAR && c - b <= NEAR)) || accuses(text, facilityNames);
}

/** Names that say nothing about who wrote or where they live. */
const EVERYDAY = /^(?:January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|River|Lake|Creek|Ohio|EPA|USGS|EST|EDT|UTC)$/;
const RUN = 5;
const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const runsOf = (words: string[]): string[] => words.slice(RUN - 1).map((_, i) => words.slice(i, i + RUN).join(' '));
/** A name or five words in a row that came from the letter: no source said them, so a citation does not cover them. */
function fromLetter(statement: string, letter: string, known: string): boolean {
  const names = (letter.match(/(?<=[\p{Ll}\p{N},;"'(] ?)\p{Lu}[\p{L}'’-]{2,}/gu) ?? []).filter((n) => !EVERYDAY.test(n));
  const said = new Set(wordsOf(statement)), knownWords = wordsOf(known);
  if (names.some((n) => wordsOf(n).every((w) => said.has(w) && !knownWords.includes(w)))) return true;
  const theirs = new Set(runsOf(wordsOf(letter))), sourced = ` ${knownWords.join(' ')} `;
  return runsOf(wordsOf(statement)).some((r) => theirs.has(r) && !sourced.includes(` ${r} `));
}

const UNIT = String.raw`\s?(?:FNU|mg\/L|°C|°F|ft³\/s|cfs|cubic feet|µS\/cm|uS\/cm|mm|inches|in\)|ft\b|feet|km\b|miles)`;
const MEASURED = new RegExp(String.raw`(?<![\w.]|\d,)(-?\d[\d,]*(?:\.\d+)?)(?=${UNIT})|\bpH (?:of |was |is |at )?(\d+(?:\.\d+)?)`, 'g');
const ANY_NUMBER = /-?\d[\d,]*(?:\.\d+)?/g;
const value = (s: string) => Number(s.replaceAll(',', ''));
/** Measurements in the text that appear nowhere in the material it was written from (rounding is fine). */
export function inventedNumbers(text: string, material: string): string[] {
  const known = [...material.matchAll(ANY_NUMBER)].map((m) => value(m[0]));
  return [...text.matchAll(MEASURED)].map((m) => m[1] ?? m[2]).filter((said) => {
    const decimals = said.split('.')[1]?.length ?? 0;
    return !known.some((k) => Math.abs(k - value(said)) <= 0.5 * 10 ** -decimals + 1e-9 || Math.abs(Math.abs(k) - Math.abs(value(said))) < 1e-9);
  });
}

export interface TextCheck {
  kind: 'reply' | 'complaint' | 'nudge';
  /** exactly the links the text may contain */
  links: Set<string>;
  facilityNames: string[];
  /** what it was written from: measurements must come from here */
  material: string;
  caseId: string | null;
  maxLength: number;
}

/** Every reason this text may not be used. Empty when it may. */
export function textProblems(text: string, c: TextCheck): string[] {
  const out: string[] = [];
  if (!text.trim()) out.push('it is empty');
  if (text.length > c.maxLength) out.push(`it is longer than ${c.maxLength} characters`);
  if (text.includes('@')) out.push('it contains an @');
  else if (redactPublic(text) !== text) out.push('it contains a phone number');
  if ((text.match(LINK) ?? []).some((u) => !c.links.has(u.replace(/[.,;:]+$/, '')))) out.push('it contains a link that no source returned');
  if ((text.match(/\b[A-Z]{3}-\d{4}-\d{4}\b/g) ?? []).some((id) => id !== c.caseId)) out.push('it names a case that is not this one');

  // A complaint may name a facility only under its public-record heading, after the sentence that says it proves nothing.
  const start = c.kind === 'complaint' ? text.indexOf(NOT_ASSERTING) : -1;
  const end = start < 0 ? -1 : start + (text.slice(start).search(/\n\s*\n/) + 1 || text.length);
  if (named(text, c.facilityNames).some(([a, b]) => start < 0 || a < start || b > end)) out.push('it names a facility outside the public record section');
  if (blames(text, c.facilityNames)) out.push('it blames a facility');
  if (/(?<!\b(?:whether|cannot|can't|not|if|isn't)\b[^.]{0,60})\bsafe (?:to|for|enough)\b/i.test(text)) out.push('it says something is safe');
  const invented = inventedNumbers(text, c.material);
  if (invented.length) out.push(`it contains measurements that are not in the findings: ${invented.slice(0, 3).join(', ')}`);
  return out;
}

export interface Cleaned { findings: Findings; dropped: string[] }
/**
 * Findings after the checks no prompt can guarantee. `sources` maps each link a tool returned in this
 * run to what it returned. Statements that cite anything else, blame someone, repeat the letter or carry
 * a measurement their source did not give are dropped. `given` is what the model was told besides: the
 * letter, or the event the detector found.
 */
export function checkFindings(f: Findings, sources: Map<string, string>, facilityNames: string[], emergency: boolean, given = ''): Cleaned {
  // A model may still write a time the way machines do.
  const clean = (s: string) => tidy(writtenTimes(s));
  const dropped: string[] = [];
  const known = [...sources].flat().join('\n');
  const keep = (s: { statement: string; source_url: string }): boolean => {
    const why = !sources.has(s.source_url) ? 'no tool returned its link'
      : blames(s.statement, facilityNames) ? 'it blames a facility'
        : inventedNumbers(s.statement, sources.get(s.source_url)!).length ? 'its source does not give that measurement'
          : fromLetter(s.statement, given, known) ? 'it repeats the letter' : null;
    if (why) dropped.push(why);
    return !why;
  };
  const free = [f.headline, f.what_was_reported, f.photo_description ?? '', ...f.plausible_explanations.flatMap((p) => [p.explanation, p.support]), ...f.what_we_do_not_know];
  if (free.some((t) => blames(t, facilityNames) || named(t, facilityNames).length)) throw new Error('the findings name or blame a facility outside the public record');
  if (free.some((t) => t.includes('@') || t.search(LINK) >= 0)) throw new Error('the findings carry an address or a link outside a citation');
  // The guardian and the complaint writer read these, so what the prompt asks to leave out is also taken out here.
  const cite = (s: Cited): Cited => ({ statement: clean(s.statement), source_url: s.source_url });
  const findings: Findings = {
    ...f,
    headline: clean(f.headline), what_was_reported: clean(f.what_was_reported), photo_description: f.photo_description && clean(f.photo_description),
    what_the_sensors_show: f.what_the_sensors_show.filter(keep).map(cite),
    weather_context: f.weather_context && keep(f.weather_context) ? cite(f.weather_context) : null,
    public_record: f.public_record.filter(keep).map(cite),
    plausible_explanations: f.plausible_explanations.map((p) => ({ ...p, explanation: clean(p.explanation), support: clean(p.support) })),
    what_we_do_not_know: f.what_we_do_not_know.map(clean),
  };
  // A text without a link may only repeat a measurement that a cited statement or the letter gives.
  const cited = [...findings.what_the_sensors_show, ...findings.public_record, ...(findings.weather_context ? [findings.weather_context] : [])].map((s) => s.statement).join('\n');
  const invented = free.flatMap((t) => inventedNumbers(t, `${cited}\n${given}`));
  if (invented.length) throw new Error(`the findings carry measurements that no cited statement gives: ${invented.slice(0, 3).join(', ')}`);
  if (emergency) findings.recommended_action = 'emergency_referral';
  // With nothing checked there is no evidence to put in a complaint.
  else if (!sources.size && findings.recommended_action === 'open_case') findings.recommended_action = 'reply_only';
  return { findings, dropped };
}

/** The links a findings object cites, in order, each once. */
export const citedLinks = (f: Findings): string[] =>
  [...new Set([...f.what_the_sensors_show, ...(f.weather_context ? [f.weather_context] : []), ...f.public_record].map((s) => s.source_url))];
