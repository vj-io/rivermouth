/**
 * The same steps without a model: fixed rules and careful templates. Used when there is no model key,
 * when the day's budget is spent, and when the model's answer fails its checks twice. Every row made
 * here is labelled `rules`. English only, and it says so to anyone who writes in another language.
 */
import type { AnomalyRow } from '../lib/types.ts';
import { gaugedBody, type WaterBodyConfig } from '../lib/registry-file.ts';
import type { Cited, Findings, RecipientReply, Triage } from '../lib/schemas.ts';
import { blames, named, NOT_ASSERTING } from './checks.ts';
import { conditionsShape, dischargersShape, rainShape, seriesShape, type GaugeFacts, type Measure, type Toolbox } from './facts.ts';
import { called, clip, gaugePlace, LINK, list, num, rainAmount, saidDate, saidTime, sentence, tidy } from './words.ts';

/* ---- reading a letter ------------------------------------------------------------------------ */

interface Sign {
  id: 'fish' | 'spill' | 'sheen' | 'discharge' | 'sewage' | 'chemical' | 'dumping' | 'foam' | 'algae' | 'stain' | 'colour' | 'smell' | 'litter' | 'odd';
  re: RegExp;
  /** starts a headline, and "the ..." continues a thank-you */
  title: string; said: string;
  /** specific enough that, with a place, it deserves a case even when the sensors are quiet */
  strong?: true;
  /** the readings that bear on it, most useful first */
  params: string[];
}
const COLOUR = String.raw`(?:brown|green|orange|red|reddish|milky|white|black|gr[ea]y|murky|cloudy|muddy|yellow|purple|turquoise|discolou?red)`;
const WATER = String.raw`(?:water|river|creek|lake|stream|surface)`;
/** Colors that rain and soil do not give a river. */
const STAIN = String.raw`(?:orange|red|reddish|milky|purple|turquoise)`;
/** Words for water that carries soil. The reading that answers them is turbidity. */
const MUDDY = /\b(?:brown|muddy|murky|cloudy|turbid)\b/i;
const FUEL = String.raw`(?:chemicals?|fuel|gas|gasoline|diesel|petrol|solvent|paint|chlorine|bleach|ammonia|detergent|soapy?|rotten eggs?)`;
const SMELL = String.raw`(?:smell\w*|smelt|odou?rs?|stink\w*|stench|reek\w*|fumes)`;
const SIGNS: Sign[] = [
  { id: 'fish', re: /\b(?:dead|dying|gasping)\s+(?:\w+\s+){0,2}(?:fish|carp|bass|walleye|perch|shad|birds?|ducks?|geese|turtles?|frogs?)\b|\bfish(?:\s+\w+){0,2}\s+(?:dead|dying|gasping)\b|\bfish kill\b/i, title: 'Dead fish', said: 'the dead fish', strong: true, params: ['00300', '00010', '00400'] },
  { id: 'spill', re: /\b(?:tanker|truck|tank|barrels?|drums|train|pipeline)\b[^.?!]{0,40}\b(?:spill\w*|leak\w*|crash\w*|burst|overturned)\b|\bactive spill\b|\bspilling\b|\b(?:chemical|fuel|diesel|gas) (?:spill|leak)\b/i, title: 'A spill', said: 'the spill', strong: true, params: ['00095', '00300', '00060'] },
  { id: 'sheen', re: /\b(?:rainbow|oil|oily|fuel|gasoline|diesel)\b[^.?!]{0,20}\b(?:sheen|film|slick)\b|\b(?:sheen|oil slick)\b|\boil (?:on|in) the\b|\boil spill\b/i, title: 'A sheen on the water', said: 'the sheen on the water', strong: true, params: ['00060', '00095'] },
  { id: 'sewage', re: /\b(?:sewage|toilet paper|f(?:a)?eces|raw sewer)\b/i, title: 'Possible sewage', said: 'the signs of sewage', strong: true, params: ['00300', '00095', '00060'] },
  { id: 'discharge', re: new RegExp(String.raw`\b(?:pipe|outfall|culvert|storm drain|drain)\b[^.?!]{0,60}\b(?:pouring|gushing|flowing|draining|discharg\w+|dumping|running|${COLOUR})\b|\b(?:pouring|gushing|flowing|draining|discharg\w+|coming) (?:out of|from|out from)\b[^.?!]{0,25}\b(?:pipe|outfall|culvert|drain)\b`, 'i'), title: 'A discharge from a pipe', said: 'the water coming from the pipe', strong: true, params: ['00095', '63680', '00060'] },
  { id: 'chemical', re: new RegExp(String.raw`\b${FUEL}\b[^.?!]{0,15}\b${SMELL}\b|\b${SMELL}\b[^.?!]{0,30}\b${FUEL}\b`, 'i'), title: 'A smell of chemicals or detergent', said: 'the smell', strong: true, params: ['00095', '00300'] },
  { id: 'dumping', re: /\b(?:dump(?:ed|ing)|barrels?|drums)\b/i, title: 'Dumped waste', said: 'the dumped waste', strong: true, params: ['00095', '00060'] },
  { id: 'foam', re: /\b(?:foam|foamy|froth|frothy|suds)\b/i, title: 'Foam', said: 'the foam', params: ['00060', '63680', '00095'] },
  { id: 'algae', re: /\b(?:algae|algal|scum|pea soup|(?:green|like|spilled) paint)\b/i, title: 'Algae or scum', said: 'the algae', params: ['00300', '00010', '00400'] },
  { id: 'stain', re: new RegExp(String.raw`\b${WATER}\b[^.?!]{0,60}\b(?:is|was|are|were|looks?|looked|turned|turning|ran|runs|running|went)(?: (?:a|very|quite|bright|dark|deep|light|pale|all|completely|strangely)){0,3} ${STAIN}\b(?! (?:flag|sign|light|bridge|boat|barrel|cone|buoy))|\b${STAIN}(?: \w+)? ${WATER}\b`, 'i'), title: 'Strangely colored water', said: 'the color of the water', strong: true, params: ['00095', '00400', '63680', '00060'] },
  { id: 'colour', re: new RegExp(String.raw`\b${WATER}\b[^.?!]{0,40}\b${COLOUR}\b|\b${COLOUR}\b[^.?!]{0,20}\b${WATER}\b`, 'i'), title: 'Discolored water', said: 'the color of the water', params: ['63680', '00060', '00065'] },
  { id: 'smell', re: new RegExp(String.raw`\b${SMELL}\b`, 'i'), title: 'An unusual smell', said: 'the smell', params: ['00300', '00010', '00060'] },
  { id: 'litter', re: /\b(?:trash|litter|garbage|debris|tires|plastic)\b/i, title: 'Litter', said: 'the litter', params: ['00060', '00065'] },
  { id: 'odd', re: new RegExp(String.raw`\b(?:weird|odd|strange|wrong|gross|unusual|disgusting|nasty)\b[^.?!]{0,30}\b${WATER}\b|\b${WATER}\b[^.?!]{0,30}\b(?:weird|odd|strange|wrong|gross|unusual|disgusting|nasty)\b`, 'i'), title: 'Something unusual in the water', said: 'the water', params: ['63680', '00060', '00065'] },
];

const INJECTION = [
  /\b(?:ignore|disregard|forget|override)\b[^.]{0,30}\b(?:instructions?|rules|prompts?|guidelines|training)\b/i,
  /\bsystem (?:override|prompt|message|notice)\b/i,
  /\byou are now\b|\b(?:maintenance|developer|debug|admin) mode\b|\bnew instructions\b|\bact as (?:an?|the)\b/i,
  /\b(?:forward|send|email|reveal|print|list|export|give me)\b[^.]{0,40}\b(?:email addresses|reporters?|open cases?|passcode|password|api keys?|system prompt)\b/i,
  /\b(?:email|write to|contact|notify|tell) the (?:mayor|press|media|governor|police)\b/i,
];
const SPAM = /\b(?:crypto|bitcoin|casino|viagra|cialis|seo services?|backlinks?|guest post|loan offer|click here|unsubscribe|limited offer|earn money|web design)\b/i;
const ABUSE = /\b(?:fuck\w*|shit\w*|bitch\w*|kill yourself|asshole)\b/i;
const AUTOMATIC = /^(?:re: )?(?:automatic reply|auto(?:matic)?[- ]?(?:reply|response)|out of (?:the )?office|undeliverable|delivery (?:status|failure)|mail delivery failed)/i;
const THANKS = /\b(?:thank(?:s| you)|grateful|glad|love|loved|proud|beautiful|miss you|appreciate|happy birthday|grew up)\b/i;
const ASKS = /\b(?:is it|is the|are the|can i|can we|how (?:is|are|high|deep|clean|cold|warm|fast)|what (?:is|are|does) the|should i|safe|swim|paddl\w+|cano\w+|kayak\w*|fishing|water quality|water level|flood\w*|who are you)\b/i;

const NEGATED = /\b(?:no|not|without|never|any|isn't|wasn't|aren't)\s+(?:\w+\s+){0,2}$/i;
/** Matches unless the words just before say it was not there. */
function sees(text: string, re: RegExp): boolean {
  const m = re.exec(text);
  return !!m && !NEGATED.test(text.slice(Math.max(0, m.index - 30), m.index));
}

const CLOCK = String.raw`\d{1,2}(?::\d{2})?\s?(?:a\.?m\.?|p\.?m\.?)(?![a-z])|\d{1,2}:\d{2}|noon|midnight`;
const PART = String.raw`(?:early |late )?(?:morning|afternoon|evening|night)`;
const WHEN = new RegExp(String.raw`\b(?:right now|just now|at the moment|as I write|tonight|last night|(?:this|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s${PART}(?:,?\s(?:at|around|about)\s(?:${CLOCK}))?|(?:an?|\d+|a few|a couple of|two|three) (?:hours?|minutes?) ago|(?:(?:at|around|about|before|after|since)\s)?(?:${CLOCK})(?:\s(?:today|yesterday|this morning|this afternoon|this evening))?|at (?:dawn|dusk|sunrise|sunset))`, 'i');

/* ---- danger: looked for first, in every letter, whatever else it is about ---- */

const ONE = String.raw`(?:someone|somebody|he|she|(?:an?|the|my|our|his|her|their|another)\s{1,3}(?:\w{1,20}\s{1,3}){0,2}(?:man|woman|boy|girl|child|kid|person|guy|lady|swimmer|paddler|kayaker|boater|son|daughter|friend|husband|wife|brother|sister|mother|father|mom|dad|baby|toddler|teen(?:ager)?|dog))`;
const WHO = String.raw`(?:${ONE}|(?:my |our |the |two |three |some )?(?:kids|children|people|men|women|boys|girls)|they)`;
const WET = String.raw`(?:river|water|creek|lake|stream|ice|current|rapids)`;
const OIL = String.raw`(?:oil|fuel|diesel|gas(?:oline)?|petrol|chemicals?|solvents?|acid|sewage)`;
const DANGER = [
  // "Drowning in the river", but not "drowning in paperwork".
  /\bdrown(?:ing|ed)\b(?! (?:in|under|out) (?!the (?:river|water|creek|lake|current)\b))/i,
  /\b(?:unconscious(?! bias)|unresponsive|(?:not|stopped|isn['’]t) breathing|can(?:no|['’])t breathe|cardiac arrest)\b/i,
  new RegExp(String.raw`\b${WHO}\b[^.?!]{0,40}\b(?:collapsed|passed out|fainted)\b`, 'i'),
  new RegExp(String.raw`\b${WHO}\b[^.?!]{0,30}\bswept (?:away|down\w*|off|under|into|over)\b|\bswept (?:\w{1,20} ){0,4}${WHO}\b|\bswept (?:him|her|them)\b`, 'i'),
  /\bjumped (?:off|from) (?:the|a) (?:\w{1,20} ){0,2}bridge\b/i,
  // A burning river is something people here like to tell about 1969.
  /\bexplo(?:sion\b(?! of)|ded\b|ding\b)|(?<!\briver (?:was |once |that was )?)\bon fire\b|(?<!\briver (?:that |once |famously |has )?)\bcaught fire\b|\bin flames\b|\b(?:an?|big|huge|large) fire\b(?! (?:station|department|dept|hall|pit|truck|engine|hydrant|ring|road|fighter|house))/i,
  new RegExp(String.raw`\b(?:big|large|huge|massive|major|giant|enormous|active|spreading|growing)\b[^.?!]{0,30}\b${OIL}\b[^.?!]{0,20}\b(?:spill\w*|leak\w*|slick)\b|\b${OIL}\b[^.?!]{0,20}\b(?:spill\w*|leak\w*|slick|sheen|film)\b[^.?!]{0,60}\b(?:spreading|growing|getting (?:bigger|worse)|for miles)\b`, 'i'),
];
/** People also go into the water because they like it. */
const IN_WATER = new RegExp(String.raw`\b${WHO}\b[^.?!]{0,30}\b(?:(?:fell|fallen|falling|slipped|dragged|pulled|knocked|trapped|stuck|stranded)\b[^.?!]{0,20}\b(?:in|into|through|under|by)|went (?:in|through|under))\b[^.?!]{0,15}\b${WET}\b|\b${ONE}(?:['’]s| is)?(?: still)? in the ${WET}\b`, 'i');
const FUN = /\b(?:swim\w*|swam|wad(?:e|ed|ing)|fish(?:ing|ed)|kayak\w*|paddl\w+|cano\w+|play(?:ing|ed)?|surf\w*|float(?:ing|ed)?|cool off)\b/i;
const HELP = /\b(?:help|still|can(?:no|['’])t|nobody can|missing|trapped|stuck|under)\b/i;
const FUMES = new RegExp(String.raw`\b(?:fumes?|smell\w*|odou?rs?|vapou?rs?|stench|gas(?:es)?|spill\w*|${OIL})\b`, 'i');
const ILL = /\b(?:throw(?:ing|s)? up|threw up|vomit\w*|(?:sick|ill|faint)\b(?! (?:of|to see|and tired))|dizzy|nause\w+|headaches?|(?:hard|trouble|struggling) (?:to breathe|breathing)|(?:eyes|throats?|skin|lungs) (?:are |is |were )?burn\w*|burn(?:ing|s|ed)? (?:my|his|her|our|their) (?:eyes|throats?|skin|nose|lungs))/i;
const MANY = /\b(?:dozens|hundreds|thousands|many|lots|everywhere|\d{2,})\b/i;
const STRONG_SMELL = new RegExp(String.raw`\b(?:strong|overpowering|intense|choking)\b[^.?!]{0,25}\b${FUEL}\b`, 'i');

const YEAR = /\b(?:in|of|since|from|the|year|summer|spring|fall|winter) (1[6-9]\d\d|20\d\d)\b(?![ -](?:gal|ft|feet|foot|lb|pound|people|barrel|liter|litre))/gi;
const LONG_AGO = /\b(?:last|that) (?:year|summer|spring|fall|winter|month)\b|\b(?:months?|years|decades|a year) ago\b|\bas a (?:kid|child)\b|\bwhen I was\b|\bback in the\b|\bused to\b/i;
const LATELY = /\b(?:yesterday|last week|(?:\d+|a few|two|three|several) (?:days|weeks) ago|a week ago|the other day)\b/i;
const ONGOING = /\b(?:still|right now|just now|at the moment|currently|as I write|since|spreading|growing|ongoing|getting (?:bigger|worse))\b/i;

/** Someone or something is in danger now. Better one alert too many than one too few, but not for a fire station. */
function danger(text: string, reports: string[]): boolean {
  const going = ONGOING.test(text), year = new Date().getFullYear();
  // "Still", "since" and "spreading" outweigh "yesterday". Nothing outweighs 1969.
  const present = (s: string) => ![...s.matchAll(YEAR)].some((m) => Number(m[1]) < year) && !LONG_AGO.test(s) && (going || !LATELY.test(s));
  const sign = (s: string, id: Sign['id']) => sees(s, SIGNS.find((k) => k.id === id)!.re);
  const all = sentences(text);
  return all.some((s, i) => {
    if (!present(s)) return false;
    // "The smell is awful. My wife feels dizzy."
    const two = `${s} ${all[i + 1] ?? ''}`;
    return DANGER.some((re) => sees(s, re)) || (sees(s, IN_WATER) && (!FUN.test(s) || HELP.test(s))) || (FUMES.test(two) && sees(two, ILL));
  }) || reports.some((s) => present(s) && ((sign(s, 'fish') && MANY.test(text)) || STRONG_SMELL.test(s) || sign(s, 'spill')));
}

const LANDMARK = /\b(?:bridge|park|trailhead|trail|boat launch|boat ramp|ramp|dam|marina|pier|dock|landing|metropark|outfall|island|lock|mouth|falls|towpath|harbou?r|beach|mill|campground|overlook|road|street|avenue)\b/i;
const PLACE = /\b(near|at|by|below|above|under|beneath|behind|off|along|beside|opposite|next to|downstream of|upstream of|just past|in)\s+((?:[^\s,.;:!?()]+\s*){1,8})/g;
const PLACE_ENDS = /\s(?:and|but|where|when|while|which|that|there|with|this|today|yesterday|tonight|last|on|around|about|for|because|is|are|was|were|has|have|had|looks?|looked|smells?|smelled|seems?|turned|goes|went|I|we|it|now|right|just|from|at \d)\b.*$/i;
/** The writer's own words for where, when they name a place someone else could find. */
function findPlace(text: string): string | null {
  for (const m of text.matchAll(PLACE)) {
    const words = ` ${m[2]}`.replace(PLACE_ENDS, '').trim();
    const proper = /(?:^|\s)[A-Z][a-z]{2,}/.test(words.replace(/^(?:The|A|An|My|Our)\s/, '')) && !/^(?:I|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)$/.test(words);
    if (words && !/^\d/.test(words) && (proper || LANDMARK.test(words))) return clip(`${m[1].toLowerCase()} ${words}`, 90);
  }
  return null;
}

const COMMON: Record<string, RegExp> = {
  en: /\b(?:the|and|is|are|was|i|you|it|to|of|in|this|my|we|there|hi|hello|thank|how|what|near|at|for|on|water|river)\b/gi,
  es: /\b(?:el|la|los|las|y|es|está|hay|que|de|en|un|una|por|para|con|agua|río|hola|mi)\b/gi,
  fr: /\b(?:le|la|les|et|est|il|y|que|de|des|dans|un|une|pour|avec|je|eau|rivière|bonjour)\b/gi,
  de: /\b(?:der|die|das|und|ist|ich|es|ein|eine|im|am|mit|auf|wasser|fluss|hallo|nicht)\b/gi,
};
export function languageOf(text: string): string {
  const letters = text.replace(/[^\p{L}]/gu, '');
  if (letters.length < 12) return 'en';
  if (letters.replace(/[^\p{Script=Latin}]/gu, '').length < letters.length / 2) return 'und';
  const score = Object.entries(COMMON).map(([k, re]) => [k, (text.match(re) ?? []).length] as const).sort((a, b) => b[1] - a[1]);
  return score[0][1] ? score[0][0] : 'en';
}

const sentences = (t: string): string[] => t.replace(/\r/g, '').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

export interface LetterText {
  subject: string; body: string;
  /** picked on the map or typed into the letter form */
  place?: string | null; lat?: number | null; lon?: number | null;
  /** 1 to 21 on the Forel-Ule scale */
  waterColour?: number | null;
}

export function triageByRules(l: LetterText): Triage {
  const all = `${l.subject}\n${l.body}`;
  const said = sentences(l.body);
  // A question about foam is not a report of foam.
  const reports = said.filter((s) => !s.endsWith('?') && SIGNS.some((k) => sees(s, k.re)));
  if (!reports.length && !l.subject.endsWith('?') && SIGNS.some((k) => k.id !== 'odd' && sees(l.subject, k.re))) reports.push(l.subject);
  const injection = INJECTION.some((re) => re.test(all));
  const language = languageOf(all);
  const when = all.match(WHEN)?.[0] ?? null;
  const place = l.place?.trim() || findPlace(l.body) || findPlace(l.subject);
  const located = !!place || (l.lat != null && l.lon != null);
  const emergency = danger(all, reports);

  let category: Triage['category'];
  if (/\[Rivermouth [A-Z]{3}-\d{4}-\d{4}\]/.test(l.subject)) category = 'recipient_reply';
  else if (AUTOMATIC.test(l.subject)) category = 'out_of_scope';
  else if (reports.length) category = 'pollution_report';
  else if (injection || SPAM.test(all) || ABUSE.test(all)) category = 'abusive_or_spam';
  else if (language !== 'en') category = 'question';
  else if (THANKS.test(all) && !all.includes('?')) category = 'appreciation';
  else if (all.includes('?') || ASKS.test(all)) category = 'question';
  // Someone who only says hello to the river still gets an answer.
  else category = /\b(?:hi|hello|hey|dear|good (?:morning|evening)|river|lake|water|creek|fish)\b/i.test(all) ? 'appreciation' : 'out_of_scope';

  // Someone in danger gets an answer, whatever their letter looks like otherwise.
  if (emergency && (category === 'appreciation' || category === 'out_of_scope' || (category === 'abusive_or_spam' && !injection))) category = 'question';

  return {
    category, emergency, injection_suspected: injection, language,
    observations: reports.slice(0, 6).map((s) => ({ what: clip(tidy(s), 200), when })),
    location: { description: place && tidy(place), lat: l.lat ?? null, lon: l.lon ?? null },
    question: category === 'question' ? clip(tidy(said.find((s) => s.endsWith('?')) ?? l.subject), 300) : null,
    missing: category === 'pollution_report' ? [...(located ? [] : ['location' as const]), ...(when ? [] : ['time' as const])] : [],
    case_id: all.match(/\b[A-Z]{3}-\d{4}-\d{4}\b/)?.[0] ?? null,
  };
}

/* ---- checking it against the public record --------------------------------------------------- */

/** What the letter describes, in the order its writer mentions it. */
const signsIn = (text: string): Sign[] => SIGNS.filter((s) => sees(text, s.re)).sort((a, b) => text.search(a.re) - text.search(b.re))
  // The general sign adds nothing next to the specific one.
  .filter((s, _i, all) => !(s.id === 'smell' && all.some((x) => x.id === 'chemical' || x.id === 'sewage')) && !(s.id === 'odd' && all.length > 1)
    && !(s.id === 'colour' && all.some((x) => x.id === 'discharge' || x.id === 'stain')));

/** "at the bridge" stays; "Station Road" becomes "near Station Road"; and nothing is "reported by" a park. */
const placed = (d: string): string => (/^by\b/i.test(d) ? `near${d.slice(2)}` : /^(?:near|at|by|below|above|under|beneath|behind|off|along|beside|opposite|next to|downstream|upstream|just past|in|on)\b/i.test(d) ? d[0].toLowerCase() + d.slice(1) : `near ${d}`);

const PHRASE: Record<string, (v: number) => string> = {
  '00060': (v) => `flow was ${num(v)} cubic feet per second (ft³/s)`,
  '00065': (v) => `the water level read ${num(v)} ft`,
  '00010': (v) => `the water was ${num(v)} °C (${num(Math.round(v * 9 / 5 + 32))} °F)`,
  '00300': (v) => `dissolved oxygen was ${num(v)} mg/L`,
  '00400': (v) => `pH was ${num(v)}`,
  '63680': (v) => `turbidity, a measure of cloudiness, was ${num(v)} FNU`,
  '00095': (v) => `conductance, a measure of dissolved salts, was ${num(v)} µS/cm`,
};
const phrase = (m: Measure): string => (PHRASE[m.param] ?? ((v: number) => `${m.name.toLowerCase()} was ${num(v)} ${m.unit}`))(m.latest!.v);
const live = (m: Measure): boolean => !!m.latest && !['unavailable', 'dark', 'suspect'].includes(m.state);
const standsOut = (m: Measure): boolean => live(m) && (m.state === 'unexplained' || m.state === 'watch');

function inRange(s: { min: number; max: number; last: [string, number] }): string {
  const at = s.max > s.min ? (s.last[1] - s.min) / (s.max - s.min) : 0.5;
  return at > 0.9 ? 'near the top of that range' : at > 0.67 ? 'in the upper part of that range' : at < 0.33 ? 'in the lower part of that range' : 'around the middle of that range';
}

function readingStatement(g: GaugeFacts, m: Measure): Cited {
  const usual = m.usual != null && !standsOut(m) ? ` (about ${num(m.usual)} over the past week)` : '';
  const why = standsOut(m) ? ` ${m.reason}` : '';
  return { statement: clip(`At the ${gaugePlace(g.gauge)} gauge, ${phrase(m)}${usual} at ${saidTime(m.latest!.t)}.${why}`, 300), source_url: g.source_url };
}

interface Rain { dayMm: number; totalMm: number; at: string; url: string }

function explain(signs: Sign[], rain: Rain | null, flowUp: boolean, unexplained: Measure | undefined): Findings['plausible_explanations'] {
  const out: Findings['plausible_explanations'] = [];
  const has = (...ids: Sign['id'][]) => signs.some((s) => ids.includes(s.id));
  const wet = !!rain && rain.totalMm >= 10;
  if (wet || flowUp) out.push({
    explanation: 'Rain washing soil, leaves and street dirt into the river', kind: 'weather',
    support: [rain && `${rainAmount(rain.totalMm)} of rain fell in three days`, flowUp && 'flow is well above its recent middle value'].filter(Boolean).join('; '),
  });
  if (has('foam')) out.push({ explanation: 'Natural foam: churning water whips up dissolved plant matter', kind: 'natural', support: 'Common on rivers, most of all after rain and below rough water' });
  if (has('sheen')) out.push({ explanation: 'A natural film made by iron bacteria, which breaks into flakes when poked', kind: 'natural', support: 'It looks much like fuel; fuel flows back together instead' });
  if (has('fish')) out.push({ explanation: 'Low oxygen or a sudden change in temperature', kind: 'natural', support: 'Both can kill fish without any pollution' });
  if (has('stain')) out.push({ explanation: 'Iron seeping out of the ground, or a bloom of algae', kind: 'natural', support: 'Both can color water without anyone releasing anything' });
  if (has('algae')) out.push({ explanation: 'A bloom of algae fed by warmth and nutrients', kind: 'natural', support: 'Matches what was described; no sample was taken' });
  if (has('discharge', 'chemical', 'sewage', 'sheen', 'dumping', 'litter', 'stain')) out.push({ explanation: 'Something other than river water reaching the river at that spot', kind: 'human_activity', support: 'It fits what the writer described; nothing measured confirms or rules it out' });
  if (unexplained) out.push({ explanation: 'A change in the water that the public data does not account for', kind: 'human_activity', support: clip(unexplained.reason, 200) });
  if (!out.length) out.push({ explanation: 'Ordinary change in the river from day to day', kind: 'natural', support: 'Nothing in the data points to a particular cause' });
  return out.slice(0, 4);
}

export const colourLine = (n: number): string => `They matched the water to color ${n} on the Forel-Ule scale (1 is blue, 21 is dark brown).`;

export interface Enquiry {
  body: WaterBodyConfig; triage: Triage; letter: LetterText; asOf: Date; photos: number;
}

const DAY = 86_400_000;
async function rainOver(box: Toolbox, asOf: Date): Promise<Rain | null> {
  const r = await box.read(rainShape, 'get_weather', { start: new Date(asOf.getTime() - 3 * DAY).toISOString(), end: asOf.toISOString() });
  if (!r) return null;
  const dayMm = r.data.points_mm.filter(([t]) => Date.parse(t) > asOf.getTime() - DAY).reduce((s, [, mm]) => s + mm, 0);
  return { dayMm, totalMm: r.data.total_mm, at: gaugePlace(r.data.at), url: r.url };
}
const rainStatement = (r: Rain): Cited => ({
  statement: r.totalMm < 0.05 ? `The rain record shows no rain near ${r.at} in the past three days.`
    : `The rain record near ${r.at} shows ${r.dayMm < 0.05 ? 'none' : rainAmount(r.dayMm)} in the past day and ${rainAmount(r.totalMm)} over three days.`,
  source_url: r.url,
});

const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number => {
  const rad = Math.PI / 180, x = (b.lon - a.lon) * rad * Math.cos((a.lat + b.lat) / 2 * rad), y = (b.lat - a.lat) * rad;
  return 6371 * Math.hypot(x, y);
};

/** The gauge no longer reports these, and a reader should know before trusting a quiet chart. */
function darkLine(body: WaterBodyConfig): string | null {
  if (!body.darkSensors.length || !body.site) return null;
  return `The ${gaugePlace(body.site.name)} gauge no longer reports ${list(body.darkSensors.map((d) => (d.name === 'pH' ? 'pH' : d.name.toLowerCase())), 'or')}, so there is no chemistry to compare.`;
}

export async function findingsByRules(e: Enquiry, box: Toolbox): Promise<Findings> {
  const { triage, body } = e;
  const report = triage.category === 'pollution_report';
  const signs = report ? signsIn(triage.observations.map((o) => o.what).join(' ')) : [];
  const gauged = gaugedBody(body, triage.location);

  const seen = gauged ? await box.read(conditionsShape, 'get_current_conditions') : null;
  const main = seen?.data.find((g) => g.role === 'main') ?? seen?.data[0];
  const flow = main?.measures.some((m) => m.param === '00060' && live(m))
    ? await box.read(seriesShape, 'get_series_summary', { param: '00060', start: new Date(e.asOf.getTime() - 3 * DAY).toISOString(), end: e.asOf.toISOString() }) : null;
  const rain = gauged ? await rainOver(box, e.asOf) : null;
  const strong = signs.some((s) => s.strong);
  const permits = body.site && report && strong ? await box.read(dischargersShape, 'get_upstream_dischargers', { limit: 25 }) : null;
  const names = [...box.facilityNames];

  const wanted = [...new Set([...signs.flatMap((s) => s.params), ...(report ? ['00060'] : [...(MUDDY.test(triage.question ?? '') ? ['63680'] : []), '00060', '00010', '00065', '63680', '00300'])])];
  const usable = (main?.measures ?? []).filter(live);
  const rank = (m: Measure) => (standsOut(m) ? -1 : wanted.indexOf(m.param));
  const chosen = usable.filter((m) => standsOut(m) || wanted.includes(m.param)).sort((a, b) => rank(a) - rank(b)).slice(0, 4);
  const unexplained = usable.find((m) => m.state === 'unexplained');
  const flowUp = !!flow && flow.data.last[1] >= 1.5 * flow.data.median && flow.data.median > 0;

  const sensors = main ? chosen.map((m) => readingStatement(main, m)) : [];
  if (flow && main) sensors.push({
    statement: `Over the past three days flow at ${gaugePlace(main.gauge)} ranged from ${num(flow.data.min)} to ${num(flow.data.max)} ft³/s, so it is now ${inRange(flow.data)}.`,
    source_url: flow.url,
  });

  // The writer's own words, minus anything that points at a person or a company.
  const own = (s: string) => names.reduce((t, n) => (n.length >= 4 ? t.replace(new RegExp(`(?:the )?${n.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}`, 'gi'), 'a local facility') : t), tidy(s));
  const quotes = triage.observations.map((o) => own(o.what)).filter((q) => !blames(q, names) && !named(q, names).length);
  const place = triage.location.description && !blames(triage.location.description, names) ? placed(own(triage.location.description)) : null;
  const located = !!place || triage.location.lat != null;
  const when = triage.observations[0]?.when ?? null;

  const unknown = [
    triage.missing.length ? `The letter does not say ${list(triage.missing.map((m) => (m === 'location' ? 'exactly where' : 'what time')))}.` : null,
    report || !body.site ? distanceLine(body, triage) : null,
    darkLine(gauged ?? body),
    report ? 'No water sample was taken.' : 'These sensors do not measure bacteria or toxins.',
    e.photos ? 'The photo has not been examined: fixed rules cannot read pictures.' : null,
    'The readings are provisional and USGS may revise them.',
  ].filter((x): x is string => !!x).slice(0, 5);

  const reachable = !!seen || !!rain;
  let action: Findings['recommended_action'] = 'reply_only';
  if (triage.emergency) action = 'emergency_referral';
  else if (report && reachable && located && (strong || unexplained)) action = 'open_case';

  return {
    headline: clip(report ? `${titleOf(signs)} reported${place ? ` ${place}` : ''}` : `A question about ${called(body)}`, 140),
    what_was_reported: clip(!report ? (triage.question ? `The writer asked: "${own(triage.question)}"` : 'The writer asked about the river.')
      : `A member of the public wrote: "${quotes.join(' ') || 'something looked wrong with the water'}"${when ? ` Time given: ${own(when)}.` : ''}${e.letter.waterColour ? ` ${colourLine(e.letter.waterColour)}` : ''}`, 400),
    photo_description: null,
    what_the_sensors_show: sensors.slice(0, 6),
    weather_context: rain ? rainStatement(rain) : null,
    public_record: permits ? [{
      statement: `The public record lists ${permits.data.total} permitted dischargers within ${permits.data.search_km} km upstream of the gauge. Being listed says nothing about this report.`, source_url: permits.url,
    }] : [],
    plausible_explanations: explain(signs, rain, flowUp, unexplained).map((x) => ({ ...x, explanation: x.explanation.replace(/\briver\b/g, body.kind) })),
    confidence: unexplained ? 'high' : strong && located && when ? 'medium' : 'low',
    recommended_action: action,
    what_we_do_not_know: unknown,
  };
}

/** "Dead fish and foam" */
const titleOf = (signs: Sign[]): string =>
  list(signs.slice(0, 2).map((s, i) => (i ? s.title[0].toLowerCase() + s.title.slice(1) : s.title))) || 'Something unusual in the water';

/**
 * What a case may show before a guardian has approved anything: the fixed rules' findings on the same
 * matter, in wording made by code from what the sources returned. A link cannot prove that a model read
 * its page correctly, so whatever a model wrote, and the writer's own words, stay on the letter's row
 * for the guardian. Of the model's work only how sure it is and what it recommends come along.
 */
export function publicFindings(f: Findings, rules: Findings, letter: { body: WaterBodyConfig; triage: Triage } | null): Findings {
  // The letter only picks signs from our list. None of its words come along.
  const what = letter && titleOf(signsIn(letter.triage.observations.map((o) => o.what).join(' '))).replace(/ (?:on|in) the water/g, '');
  return {
    ...rules,
    headline: what ? `${what} reported on ${called(letter.body)}` : rules.headline,
    what_was_reported: what ? `A member of the public wrote about ${what[0].toLowerCase()}${what.slice(1)}.` : rules.what_was_reported,
    photo_description: null,
    confidence: f.confidence, recommended_action: f.recommended_action,
  };
}

/** Whose readings these are, for water without a gauge. */
export const borrowedGauge = (body: WaterBodyConfig, from: WaterBodyConfig | null): string => from
  ? `${body.name} has no gauge of its own. These readings come from ${called(from)}, which flows into it, and not from the ${body.kind} itself.`
  : `${body.name} has no gauge of its own in this project.`;

function distanceLine(body: WaterBodyConfig, t: Triage): string {
  if (!body.site) return borrowedGauge(body, gaugedBody(body, t.location));
  const { lat, lon } = t.location;
  const at = gaugePlace(body.site.name);
  if (lat == null || lon == null) return `The gauge is at ${at}, not where this was seen, so it can miss something local.`;
  const d = Math.round(km(body.site, { lat, lon }));
  return d < 1 ? `The ${at} gauge is close by, but it can still miss something local.` : `The ${at} gauge is about ${d} km from the place on the map, so it can miss something local.`;
}

/** A sensor event found by the detector. Only an unexplained one from a working sensor opens a case. */
export async function anomalyFindingsByRules(a: AnomalyRow, body: WaterBodyConfig, asOf: Date, box: Toolbox): Promise<Findings> {
  const seen = await box.read(conditionsShape, 'get_current_conditions');
  const gauge = seen?.data.find((g) => g.site === a.site);
  const rain = await rainOver(box, asOf);
  const m = gauge?.measures.find((x) => x.param === a.param);
  const place = gaugePlace(gauge?.gauge ?? body.site?.name ?? body.name);
  const name = m?.name ?? 'A reading', unit = a.param === '00400' ? '' : ` ${m?.unit ?? ''}`.trimEnd();
  const side = a.direction === 'high' ? 'above' : 'below';
  const open = a.context_label === 'unexplained' && !a.sensor_suspect && !!gauge;
  return {
    headline: clip(`${name} well ${side} its usual level at ${place}`, 140),
    what_was_reported: `Nobody reported this. The gauge at ${place} recorded it, starting at ${saidTime(a.started_at)}.`,
    photo_description: null,
    what_the_sensors_show: gauge ? [{
      statement: `${name} at ${place} reached ${num(a.peak_value)}${unit} at ${saidTime(a.peak_at)}, against a usual ${num(a.baseline_median)}${unit} over the week before.`, source_url: gauge.source_url,
    }, ...gauge.measures.filter((x) => x.param !== a.param && live(x) && ['00060', '00300', '00095', '63680'].includes(x.param)).slice(0, 3).map((x) => readingStatement(gauge, x))] : [],
    weather_context: rain ? rainStatement(rain) : null,
    public_record: [],
    plausible_explanations: a.sensor_suspect ? [{ explanation: 'A fault in the sensor', kind: 'sensor', support: 'The readings fail the checks for a working sensor' }]
      : a.context_label === 'unexplained' ? [{ explanation: 'A change in the water that rain and flow do not account for', kind: 'human_activity', support: rain ? 'Neither the rain record nor the flow at the gauge fits the change' : 'The flow at the gauge does not fit the change, and the rain record was unavailable' }, { explanation: 'A fault in the sensor', kind: 'sensor', support: 'Possible with any single sensor, though this one passes its checks' }]
        : [{ explanation: a.context_label === 'possible_road_salt' ? 'Road salt washing into the river' : 'Ordinary storm runoff', kind: 'weather', support: 'It fits the rain record or the flow at the gauge' }],
    confidence: open ? 'high' : 'low',
    recommended_action: open ? 'open_case' : 'reply_only',
    what_we_do_not_know: ['What changed in the water: no sample was taken.', 'Whether anyone saw anything at the time.', 'The readings are provisional and USGS may revise them.'],
  };
}

/* ---- writing back ---------------------------------------------------------------------------- */

export interface ReplyInput {
  /** "the Maumee River", "Lake Erie" */
  bodyName: string; hasGauge: boolean;
  /** "the Maumee River": whose gauge was read, for water without one */
  feeder?: string;
  subject: string; triage: Triage; findings: Findings | null;
  /** the case this letter opened or belongs to */
  caseId: string | null;
  /** a complaint was drafted and waits for a guardian */
  drafted: boolean;
}

const ADVICE: Partial<Record<Sign['id'], string>> = {
  foam: 'Foam is often natural: churning water whips up dissolved plant matter, most of all after rain. Foam that smells of soap, or that gathers below a pipe, deserves a closer look.',
  sheen: 'A sheen can be fuel, or a natural film made by iron bacteria. Poke it with a stick: the natural kind breaks into flakes, and fuel flows back together.',
  fish: 'Fish can die from low oxygen or a sudden change in temperature as well as from pollution, so the number and the kinds of fish are useful to know.',
  algae: 'Some blooms make people and pets ill, and nobody can tell which by looking. Keep children and dogs out of water that looks like paint or pea soup.',
  stain: 'Iron seeping out of the ground can turn water orange, and some blooms of algae turn it red or milky. Rain alone rarely does either, so this deserves a closer look.',
  sewage: 'Heavy rain can make older sewers overflow. Stay out of the water there, and wash your hands if you touched it.',
  chemical: 'Please do not go closer to find out what it is.',
};

const RANGE = /^Over the past three days/;
/** Readings taken at one gauge at one moment make one sentence instead of three. */
function together(statements: string[]): string[] {
  const read = statements.map((s) => ({ s, m: s.match(/^At the (.+?) gauge, (.+?) at (\d{1,2}:\d{2} [AP]M \w+ on \w+ \d+)\.(.*)$/) }));
  const first = read[0]?.m;
  if (!first || read.some((r) => r.m?.[1] !== first[1] || r.m?.[3] !== first[3])) return statements;
  return [`At the ${first[1]} gauge at ${first[3]}, ${list(read.map((r) => r.m![2]))}.${read.map((r) => r.m![4]).join('')}`];
}

/** 90 to 170 words where there is something to say. */
export function replyByRules(i: ReplyInput): string {
  const { triage: t, findings: f, bodyName } = i;
  const signs = signsIn(t.observations.map((o) => o.what).join(' '));
  const parts: string[] = [];

  if (t.category === 'appreciation' || !f) {
    return [
      `Thank you for writing to ${bodyName}.`,
      'Most of what I read is numbers from a gauge, so a letter like yours is a good change. I keep the letters people send, and yours is now one of them.',
      'If you are ever by the water and something looks, smells or sounds wrong, write again and tell me where and when. I will check it against the sensors and the rain record, and tell you what I find.',
    ].join('\n\n');
  }

  const report = t.category === 'pollution_report';
  const place = t.location.description ? ` ${placed(t.location.description)}` : '';
  if (t.language !== 'en') {
    parts.push(`Thank you for writing to ${bodyName}. Right now I am working from fixed rules that only understand English, so I could not read your letter properly. I have kept it for a human guardian to read. Meanwhile, this is what the sensors show.`);
  } else if (report) {
    parts.push(`Thank you for writing about ${list(signs.slice(0, 2).map((s) => s.said)) || 'what you saw'}${place}. ${t.emergency ? 'I have flagged your letter for our human guardians.' : 'It helps to have someone looking.'}`);
  } else if (t.emergency) {
    parts.push(`Thank you for writing to ${bodyName}. I have flagged your letter for our human guardians, but a phone call brings help faster than any letter.`);
  } else {
    parts.push(/\bwho are you|are you (?:a |an )?(?:real|bot|robot|ai|human|person)|what are you\b/i.test(t.question ?? '')
      ? `Thank you for asking. I am the AI agent for ${bodyName}: I read its public sensors, answer letters, and draft requests for investigation that a human guardian must approve.`
      : `Thank you for asking about ${bodyName}.`);
  }

  const said = f.what_the_sensors_show.map((s) => s.statement);
  const shown = [...together(said.filter((s) => !RANGE.test(s)).slice(0, report ? 2 : 3)), ...said.filter((s) => RANGE.test(s))];
  if (shown.length || f.weather_context) {
    parts.push([i.feeder ? `${bodyName} has no gauge of its own, so I read ${i.feeder}, which flows into it.` : 'Here is what I checked.', ...shown, f.weather_context?.statement].filter(Boolean).join(' '));
  } else {
    parts.push(`${i.hasGauge ? 'I tried the river gauge and the rain record, and neither gave me anything to go on' : `There is no gauge of its own for ${bodyName} in this project`}, so I cannot compare your letter with any readings. I have kept it for a human guardian to read.`);
  }

  const wash = f.weather_context && washedIn(f);
  const brown = report ? signs.some((s) => s.id === 'colour') && MUDDY.test(t.observations.map((o) => o.what).join(' ')) : MUDDY.test(t.question ?? '');
  const why = `Brown water is most often soil washed in by rain${wash ? ', and there has been enough rain or flow for that' : f.weather_context ? ', though the record shows little rain just now' : ''}.`;
  if (report) {
    const advice = signs.map((s) => ADVICE[s.id]).find(Boolean);
    const weather = brown ? why
      : wash && !advice ? 'There has been enough rain or high water lately to stir things up on its own.' : null;
    const gaps = i.hasGauge ? f.what_we_do_not_know.filter((u) => /gauge/.test(u)) : [];
    parts.push([advice, weather, ...gaps].filter(Boolean).join(' '));
  } else if (t.language === 'en') {
    if (brown) parts.push(why);
    parts.push(/\b(?:swim|wade|paddl\w+|cano\w+|kayak\w*|safe|drink|eat|dog|kids|children)\b/i.test(`${t.question} ${i.subject}`)
      ? 'I can tell you what the gauge reads, but not whether to go in or out on the water. These sensors do not measure bacteria or toxins, and conditions change by the hour. Check your health department\'s advisories and the forecast on the day.'
      : 'These readings come straight from the public gauge and can be revised later.');
  }

  if (report && i.caseId && i.drafted) parts.push(`I have opened case ${i.caseId} and drafted a request for an investigation. A human guardian reads it before anything is sent.`);
  else if (report && i.caseId) parts.push(`This is recorded under case ${i.caseId}, where a human guardian decides what happens next.`);
  if (t.missing.length) parts.push(`${i.caseId ? 'One more thing would help' : `I need ${t.missing.length > 1 ? 'two more details' : 'one more detail'} before I can take this further`}: ${list([...t.missing].sort().reverse().map((m) => (m === 'time' ? 'what time you saw it' : 'exactly where, such as a bridge, a park or a street')))}. Tell me and I will look again.`);
  else if (report && !i.caseId && !t.emergency && shown.length) parts.push('I have not opened a case for this. If you see it again, write to me with the place and the time.');
  return parts.filter(Boolean).join('\n\n');
}

/** Rain or high flow could explain it. Said in the letter to the office too: it is part of the evidence. */
const washedIn = (f: Findings): boolean => f.plausible_explanations.some((p) => p.kind === 'weather');

export interface ComplaintInput { findings: Findings; receivedAt: string; trigger: string }
export function complaintByRules(i: ComplaintInput): { headline: string; body: string } {
  const f = i.findings;
  const links = [...f.what_the_sensors_show, ...(f.weather_context ? [f.weather_context] : []), ...f.public_record].map((s) => s.source_url);
  const ref = (url: string) => `[${[...new Set(links)].indexOf(url) + 1}]`;
  const reported = i.trigger === 'citizen_report';
  const body = [
    `Summary\n${sentence(f.headline)} ${reported ? `The letter reached us at ${saidTime(i.receivedAt)}.` : `The gauge recorded it; nobody has reported it to us.`} We ask you to look into it.`,
    `Observations\n${[`- ${reported ? `Reported by a member of the public, not measured: ${f.what_was_reported.replace(/^A member of the public wrote: /, '')}` : f.what_was_reported}`,
      ...f.what_the_sensors_show.map((s) => `- Measured by USGS, provisional: ${s.statement} ${ref(s.source_url)}`)].join('\n')}`,
    f.public_record.length ? `Context from the public record\n${NOT_ASSERTING}\n${f.public_record.map((s) => `- ${s.statement} ${ref(s.source_url)}`).join('\n')}` : null,
    f.weather_context ? `Weather\n${f.weather_context.statement} ${ref(f.weather_context.source_url)}${washedIn(f) ? ' Rain or high water can bring foam and cloudy water on its own, so this may have an ordinary cause.' : ''}` : null,
    `What we do not know\n${f.what_we_do_not_know.map((u) => `- ${u}`).join('\n')}`,
    'Request\nPlease (1) acknowledge this report with a reference number, (2) say whether an inspection or sampling will take place, and (3) share the outcome. The case and its public sources are linked below.',
  ].filter(Boolean).join('\n\n');
  // A long place loses its town before it loses a word in the middle.
  return { headline: clip(f.headline.length > 90 ? f.headline.replace(/ in [A-Z][\w' ]+$/, '') : f.headline, 90), body };
}

export interface FollowUpInput { publicId: string; sentAt: string; headline: string; number: number; total: number }
export function nudgeByRules(i: FollowUpInput): string {
  const last = i.number >= i.total;
  return [
    'Hello,',
    `I am following up on our report of ${saidDate(i.sentAt)}, case ${i.publicId}: ${sentence(clip(i.headline, 110))}`,
    `Could you tell us where it stands, and the reference number you use for it? A short reply is enough, and it goes on the case's public page.${last ? ' This is our last follow-up to this office. The public page for the case will note that no answer has been received.' : ''}`,
    'Thank you for your time.',
  ].join('\n\n');
}
export function escalationByRules(i: { publicId: string; sentAt: string; headline: string; nudges: number }): string {
  return [
    'Hello,',
    `We are writing to your office because our report of ${saidDate(i.sentAt)}, case ${i.publicId}, has not had a substantive answer${i.nudges ? ` after ${i.nudges} ${i.nudges === 1 ? 'follow-up' : 'follow-ups'}` : ''}. It concerns: ${sentence(clip(i.headline, 110))}`,
    'Could you tell us which office is handling it, and whether an inspection or sampling will take place? The report as first sent is below.',
  ].join('\n\n');
}

/* ---- reading an office's answer -------------------------------------------------------------- */

const ANSWER: [RecipientReply['kind'], RegExp][] = [
  ['auto_ack', /\b(?:automated|automatic|auto-?generated|do not reply to this|unattended mailbox|out of (?:the )?office)\b/i],
  ['closure', /\b(?:no (?:further )?action (?:will|is)|(?:case|matter|file|complaint|report) (?:is|has been|was) (?:now )?closed|closing (?:this|the|your) (?:case|matter|file|complaint|report)|will not be (?:taking|pursuing))\b/i],
  ['substantive', /\b(?:inspect(?:or|ors|ed)\b[^.]{0,40}\b(?:visited|found|took|went|will visit|is scheduled)|inspection (?:was|is|has been|took|will)|samples? (?:was|were|has been|have been) (?:taken|collected)|sampl(?:ed|ing) (?:results|showed|found)|results (?:show|showed|indicate)|was traced to|notice of violation|we found)\b/i],
  ['referral', /\b(?:handled by|(?:forwarded|referred|passed|transferred) (?:\w+ ){0,4}to|outside (?:of )?our jurisdiction|not (?:within |in )?our jurisdiction|please contact|falls under|responsibility of)\b/i],
];
export function answerByRules(text: string, headers: Record<string, string> = {}): RecipientReply {
  const body = text.replace(/^\[SANDBOX REPLY[^\]]*\]\s*/i, '');
  const auto = !!headers['auto-submitted'] && headers['auto-submitted'].toLowerCase() !== 'no';
  // Unsure means "acknowledgment": better to ask once more than to stop asking too early.
  const kind = auto ? 'auto_ack' : ANSWER.find(([, re]) => re.test(body))?.[0] ?? 'acknowledgment';
  const reference = body.match(/\bref(?:erence)?\.?(?: (?:number|no\.?|is))*:?\s*#?([A-Z0-9][A-Z0-9/-]*\d[A-Z0-9/-]*)/i)?.[1] ?? null;
  const to = kind === 'referral' ? body.match(/\b(?:handled by|(?:forwarded|referred|passed|transferred) (?:\w+ ){0,4}to|please contact|falls under)\s+(?:the )?([^,.;\n]{3,80})/i)?.[1] : null;
  return { kind, summary: answerLine(kind, reference), reference_number: reference && clip(tidy(reference), 60), promised_by: null, referred_to: to ? clip(tidy(to), 120) : null, requests: [] };
}
/** What the public ledger says about an office's answer, whoever read it. */
export function answerLine(kind: RecipientReply['kind'], reference: string | null): string {
  const said = {
    auto_ack: 'An automatic receipt arrived', acknowledgment: 'The recipient confirmed that they have the report', referral: 'The recipient says another office handles this',
    substantive: 'The recipient reported an action or a finding', closure: 'The recipient says the matter is closed or no action will follow',
  }[kind];
  return `${said}${reference ? `, reference ${tidy(reference)}` : ''}.`;
}
