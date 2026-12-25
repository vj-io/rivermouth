/** How the river's agent says numbers, times and places, and how outside text is made safe to repeat. */
import { redactPublic } from '../lib/mail-safety.ts';

/** Both rivers are in Ohio, so times are given as a local reader would read them. */
const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric' });
const dayYear = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' });
/** "10:15 AM EST on December 25", and with the year when it is not this one: archived data must not read as news. */
export const saidTime = (t: string | Date): string => {
  const at = new Date(t), old = at.getUTCFullYear() !== new Date().getUTCFullYear();
  return `${clock.format(at).replace(/\s/g, ' ')} on ${(old ? dayYear : day).format(at)}`;
};
/**
 * Times written for machines, wherever they stand in a text or in JSON, as a reader here says them.
 * Everything the model reads and writes goes through this. A time inside a link stays as it is.
 */
export const writtenTimes = (s: string): string =>
  s.replace(/(?<![\w=/&-])\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?\s?(?:Z|UTC|GMT|[+-]\d{2}:?\d{2})(?!\w)/g, (t) => {
    const at = new Date(t.replace(/\s?(?:UTC|GMT)$/, 'Z').replace(' ', 'T'));
    return Number.isNaN(at.getTime()) ? t : saidTime(at);
  });
export const saidDate = (t: string | Date): string => dayYear.format(new Date(t));

export const num = (v: number): string => v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 2 });
export const rainAmount = (mm: number): string => `${num(Math.round(mm * 10) / 10)} mm (${num(Math.round(mm / 25.4 * 100) / 100)} in)`;
/** "a", "a and b", "a, b and c" */
export const list = (xs: string[], last = 'and'): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${last} ${xs.at(-1)}`);
export const sentence = (s: string): string => { const t = s.trim(); return t && t[0].toUpperCase() + t.slice(1) + (/[.?!"”]$/.test(t) ? '' : '.'); };

/** "the Maumee River", but "Lake Erie" */
export const called = (b: { name: string; kind: string }): string => (b.kind === 'river' ? `the ${b.name}` : b.name);

/** Cuts at a word, never in the middle of one. */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

/** "Maumee River at Waterville OH" -> "Waterville" */
export const gaugePlace = (name: string): string => name.match(/\b(?:at|near) (.+?)(?: [A-Z]{2})?$/)?.[1] ?? name;

// Common endings, without those that often start a sentence: "by the pipe.Today it was brown" is not a link.
const TLD = 'com|org|net|gov|edu|io|info|co|us|example|app|dev|ly|me|xyz|ru|cn|biz|link|site|online|click|top|test|invalid|zip|mov|shop|store|icu|pw|cc|tv|su|tk|ml|cf|gq|ga|ai|gg|gl|sh|cloud|website|tech|pro|vip|club|blog|email|loan|bid|download|cam|cyou|sbs|buzz|lol|mobi|de|uk|fr|ca|eu|nl|pl|jp|kr|br|au|nz|ch|se|es|ir|ua|kz|hk|sg|tw|vn|ng|za|mx|xn--[a-z0-9-]{2,59}';
const UNTIL = String.raw`[^\s<>"')\]]`;
/** Anything that is or could be turned into a link. Every repeat has a limit, so that no letter can keep the pattern busy. */
export const LINK = new RegExp([
  String.raw`(?:\b[a-z][a-z0-9+.-]{1,20}:\/\/|www\.)${UNTIL}+`,
  // Schemes that run or carry something, also with a character slipped in to hide them.
  String.raw`\b(?:java|vb)\W?script\s?:\S*`, String.raw`\bdata:[a-z]{1,20}\/\S*`,
  String.raw`\b(?:[a-z0-9-]{1,63}\.){1,8}(?:(?:${TLD})\b(?:\/${UNTIL}*)?|[a-z]{2,24}\/${UNTIL}+)`, String.raw`\b\d{1,3}(?:\.\d{1,3}){3}\b(?:[:\/]${UNTIL}*)?`,
].join('|'), 'gi');
const HOUSE = /\b\d{1,5}[A-Za-z]?\s+(?=(?:[A-Z][\w'’.]*\s+){1,3}(?:St|Street|Ave|Avenue|Rd|Road|Ln|Lane|Dr|Drive|Ct|Court|Blvd|Way|Pl|Place)\b)/g;
/** Someone else's words, safe to repeat in public: no links, addresses, phone numbers or house numbers. */
export function tidy(s: string): string {
  return redactPublic(s.replace(/[\u0000-\u001f\u007f<>]+/g, ' ')).replace(LINK, '[link removed]').replace(HOUSE, '').replaceAll('@', ' at ').replace(/\s+/g, ' ').trim();
}

/** What a public link is, for the "what I checked" list. */
export function sourceLabel(url: string): string {
  if (/waterdata\.usgs\.gov/.test(url)) return 'USGS gauge readings';
  if (/open-meteo\.com/.test(url)) return 'Rain record, Open-Meteo';
  if (/echo\.epa\.gov|echodata\.epa\.gov/.test(url)) return 'Permit record, US EPA';
  if (/water\.usgs\.gov/.test(url)) return 'Permitted dischargers upstream, USGS river network';
  return 'Source';
}

export const publicBase = (): string => (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
export const caseUrl = (publicId: string): string => `${publicBase()}/cases/${publicId}`;
