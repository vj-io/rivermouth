/**
 * Rivermouth — outbound mail safety (pure functions, no I/O).
 *
 * THE RULE: the language model never decides who receives an email.
 *
 * Every inbound message is untrusted text. A prompt-injected email can try to make the
 * model "forward this to press@…" or "reply to a different address". So recipients are
 * never taken from model output. They are RESOLVED here, from two trusted sources only:
 *   1. the envelope of the message we are answering (reply to the person who wrote), and
 *   2. the registry in config/rivers.json (regulators, escalation rungs, downstream agents).
 *
 * The send path calls resolveRecipients() and passes its result to the mail client.
 * assertRecipientsAllowed() is the last check before any send.
 *
 * Run the tests: node --test src/lib/mail-safety.test.ts
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

/* ------------------------------------------------------------------------- */
/* Registry types (mirrors config/rivers.json)                               */
/* ------------------------------------------------------------------------- */

export interface Contact { name: string; email: string }

export interface RiverEntry {
  slug: string;
  inbox: string;
  /** rung 0 = primary regulator contact; 1+ = escalation rungs */
  escalation: Contact[][];
  /** inbox addresses of downstream water-body agents */
  downstream: string[];
}

export interface Registry {
  rivers: RiverEntry[];
  /** when set, every regulator/escalation send is redirected here (demo + development) */
  sandboxRegulator?: Contact;
}

export type SendIntent =
  | { kind: 'reply_to_reporter'; inboundFrom: string }
  | { kind: 'complaint'; river: string }
  | { kind: 'nudge'; river: string; previousRecipients: string[] }
  | { kind: 'escalation'; river: string; level: number }
  | { kind: 'a2a_downstream'; river: string };

export class RecipientError extends Error {}

const norm = (e: string) => e.trim().toLowerCase();

/**
 * The one address in "Name <a@b.c>" or "a@b.c". Throws when there is none, and when there is more
 * than one outside a quoted name: then nobody can say who wrote.
 */
export function bareAddress(from: string): string {
  const found = from.length > 500 ? [] : from.replace(/"[^"]*"/g, ' ').match(/[^\s<>(),;:"@[\]]{1,64}@[^\s<>(),;:"@[\]]{1,253}/g) ?? [];
  const [addr, ...others] = new Set(found.map(norm));
  if (!addr || others.length || !/@[^.].*\.[^.]+$/.test(addr)) throw new RecipientError('not exactly one email address');
  return addr;
}

function river(reg: Registry, slug: string): RiverEntry {
  const r = reg.rivers.find((x) => x.slug === slug);
  if (!r) throw new RecipientError(`unknown river: ${slug}`);
  return r;
}

/** The only function allowed to produce a recipient list. */
export function resolveRecipients(intent: SendIntent, reg: Registry): string[] {
  switch (intent.kind) {
    case 'reply_to_reporter':
      return [bareAddress(intent.inboundFrom)];

    case 'complaint':
    case 'escalation': {
      const level = intent.kind === 'complaint' ? 0 : intent.level;
      const rung = river(reg, intent.river).escalation[level];
      if (!rung || rung.length === 0) throw new RecipientError(`no contacts at escalation level ${level} for ${intent.river}`);
      if (reg.sandboxRegulator) return [norm(reg.sandboxRegulator.email)];
      return rung.map((c) => norm(c.email));
    }

    case 'nudge': {
      // A nudge may only reach people an approved message on this case already reached.
      const r = river(reg, intent.river);
      const known = new Set<string>([
        ...r.escalation.flat().map((c) => norm(c.email)),
        ...(reg.sandboxRegulator ? [norm(reg.sandboxRegulator.email)] : []),
      ]);
      const out = intent.previousRecipients.map(norm).filter((e) => known.has(e));
      if (out.length === 0) throw new RecipientError('nudge has no previously-approved registry recipient');
      return [...new Set(out)];
    }

    case 'a2a_downstream': {
      const r = river(reg, intent.river);
      const agents = new Set(reg.rivers.map((x) => norm(x.inbox)));
      return r.downstream.map(norm).filter((e) => agents.has(e));
    }
  }
}

/** Final gate before the mail client. Throws unless `to` is exactly what the intent resolves to. */
export function assertRecipientsAllowed(to: string[], intent: SendIntent, reg: Registry): void {
  const allowed = new Set(resolveRecipients(intent, reg));
  const asked = to.map(norm);
  if (asked.length === 0) throw new RecipientError('empty recipient list');
  for (const e of asked) {
    if (!allowed.has(e)) throw new RecipientError(`recipient not permitted for ${intent.kind}: ${e}`);
  }
}

/* ------------------------------------------------------------------------- */
/* Auto-reply hygiene: don't answer robots, don't loop, don't flood          */
/* ------------------------------------------------------------------------- */

export interface AutoReplyInput {
  from: string;
  /** header names lower-cased */
  headers: Record<string, string | undefined>;
  /** every address this deployment sends from */
  selfAddresses: string[];
  /** replies already sent to this sender in the last 24 h */
  repliesToSenderToday: number;
  maxPerSenderPerDay?: number;
  /** replies sent by the whole workspace in the last 24 h */
  repliesToday: number;
  /** stay under the mail plan's daily cap with room for approved case mail */
  dailyBudget: number;
}

export interface AutoReplyDecision { reply: boolean; reason: string }

const ROBOT_LOCALPART = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|notifications?|alerts?|newsletters?|automated)([+.-].*)?$/i;

export function shouldAutoReply(i: AutoReplyInput): AutoReplyDecision {
  let from: string;
  try { from = bareAddress(i.from); } catch { return { reply: false, reason: 'unparseable sender' }; }

  if (i.selfAddresses.map(norm).includes(from)) return { reply: false, reason: 'message is from one of our own inboxes' };
  if (ROBOT_LOCALPART.test(from.split('@')[0])) return { reply: false, reason: 'sender is an automated address' };

  const h = i.headers;
  const auto = h['auto-submitted'];
  if (auto && auto.trim().toLowerCase() !== 'no') return { reply: false, reason: 'Auto-Submitted header present' };
  if (h['x-autoreply'] || h['x-autorespond']) return { reply: false, reason: 'autoresponder header present' };
  const precedence = h['precedence']?.trim().toLowerCase();
  if (precedence === 'bulk' || precedence === 'junk' || precedence === 'list') return { reply: false, reason: `Precedence: ${precedence}` };
  if (h['list-id'] || h['list-unsubscribe']) return { reply: false, reason: 'mailing-list message' };

  const perSender = i.maxPerSenderPerDay ?? 5;
  if (i.repliesToSenderToday >= perSender) return { reply: false, reason: `already replied to this sender ${perSender} times today` };
  if (i.repliesToday >= i.dailyBudget) return { reply: false, reason: 'daily auto-reply budget reached' };

  return { reply: true, reason: 'ok' };
}

/* ------------------------------------------------------------------------- */
/* Webhook signature (Agentboxd)                                             */
/* ------------------------------------------------------------------------- */

/**
 * Agentboxd signs webhooks with headers X-Mailroom-Timestamp (unix seconds) and
 * X-Mailroom-Signature = hex HMAC-SHA256 of `${timestamp}.${rawBody}` using the webhook
 * secret (docs: agentboxd.com/docs/webhooks, read 2026-12-24). The SDK ships
 * verifyWebhook(); this dependency-free version exists so the route can be unit-tested.
 * Always verify against the RAW body, before JSON parsing.
 */
export function verifyMailroomSignature(args: {
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  rawBody: string;
  secret: string;
  now?: Date;
  toleranceSeconds?: number;
}): boolean {
  const { timestamp, signature, rawBody, secret } = args;
  if (!timestamp || !signature || !secret) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  const nowSec = (args.now ?? new Date()).getTime() / 1000;
  if (Math.abs(nowSec - ts) > (args.toleranceSeconds ?? 300)) return false;

  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
  let given: Buffer;
  try { given = Buffer.from(signature.trim(), 'hex'); } catch { return false; }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/* ------------------------------------------------------------------------- */
/* Redaction for the public ledger                                           */
/* ------------------------------------------------------------------------- */

/** jane.doe@gmail.com -> j•••@g•••.com */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '•••';
  const dot = domain.lastIndexOf('.');
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  return `${local[0]}•••@${host[0]}•••${tld}`;
}

// Every repeat below has a limit: a stranger's letter must not be able to keep these patterns busy.
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;
const EMAIL = /[\p{L}\p{N}._%+-]{1,64}[@\uff20][\p{L}\p{N}.-]{1,253}\.\p{L}{2,24}/gu;
const AT = String.raw`(?:\s{1,3}at\s{1,3}|\s{0,3}[([{]\s?at\s?[)\]}]\s{0,3})`, DOT = String.raw`(?:\s{1,3}dot\s{1,3}|\s{0,3}[([{]\s?dot\s?[)\]}]\s{0,3})`;
/** "name at domain dot com", with or without brackets; and "name at gmail.com", but not "the foam at example.org". */
const SPELLED = new RegExp(String.raw`(?<![\w.+-])(?:[\w.+-]{1,64}${DOT}){0,3}[\w.+-]{1,64}(?:${AT}[\w-]{1,63}(?:${DOT}[\w-]{1,63}){1,4}|\s{0,3}[([{]\s?at\s?[)\]}]\s{0,3}[\w-]{1,63}(?:\.[\w-]{1,63}){1,4}|\s{1,3}at\s{1,3}(?:gmail|yahoo|hotmail|outlook|icloud|aol|proton(?:mail)?)\.\w{2,6})`, 'gi');
const SEP = String.raw`[\s.\/\u2010-\u2015\u2212-]`;
/** Three, three and four digits however they are parted; anything with a country code; and any other long run. */
const PHONE = new RegExp(String.raw`(?<![\w.-])(?:(?:\+?1${SEP}{0,2})?\(?\d{3}\)?${SEP}{1,3}\d{3}${SEP}{1,3}\d{4}(?!\d)|\+\d(?:${SEP}|[\d()]){6,24}\d|\d[\d\s()-]{8,30}\d(?!\d))`, 'g');

/**
 * Masks emails and phone numbers in free text before it is shown publicly. The second layer: the
 * first is that nothing from a letter is public until a guardian has approved it.
 * Deliberately leaves measurements, coordinates, dates and station / permit IDs alone:
 * a ledger with its evidence redacted is useless.
 */
export function redactPublic(text: string): string {
  const bare = text.replace(INVISIBLE, '');
  const out = bare
    .replace(EMAIL, (m) => maskEmail(m.replace('\uff20', '@')))
    .replace(SPELLED, '[address removed]')
    .replace(PHONE, (m) => {
      if (/^\d{4}-\d{2}-\d{2}/.test(m)) return m; // ISO date (possibly followed by an hour)
      const digits = m.replace(/\D/g, '').length;
      return digits >= (m[0] === '+' ? 8 : 10) && digits <= 15 ? '[phone removed]' : m;
    });
  // Hindi, Persian and emoji need their invisible characters, so they go only when they hid something.
  return out === bare ? text : out;
}
