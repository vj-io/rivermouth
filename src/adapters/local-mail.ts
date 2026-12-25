/**
 * The local mailbox, used when no Agentboxd key is set. Nothing here leaves the machine: mail to
 * another of our inboxes is delivered there, mail to anyone else is only stored.
 */
import { randomUUID } from 'node:crypto';
import { db, json, tx, type Db } from '../db/index.ts';
import { loadRegistryFile } from '../lib/registry-file.ts';
import { realNow } from '../lib/clock.ts';
import { MailError, type InboundMail, type MailAdapter, type OutboundMail } from './mail.ts';

const DOMAIN = '@inbox.invalid';
const inboxId = (username: string) => `local:${username}`;
const addressOf = (id: string) => id.replace(/^local:/, '') + DOMAIN;
const clean = (s: string) => s.replaceAll('\u0000', '');

/** The local inbox behind an address, or null when the address is not one of ours. */
function ownInbox(address: string): string | null {
  const f = loadRegistryFile();
  const username = [f.sandboxRegulator, ...f.rivers].map((b) => b.inboxUsername).find((u) => u + DOMAIN === address.toLowerCase());
  return username ? inboxId(username) : null;
}

interface LocalRow {
  id: string; inbox_id: string; from_address: string; to_addresses: string[]; subject: string; body_text: string;
  thread_id: string; in_reply_to: string | null; channel: 'email' | 'agent'; data: unknown; headers: Record<string, string>; at: string;
}

const insert = (q: Db, r: Omit<LocalRow, 'at'> & { direction: 'in' | 'out'; key: string | null }) => q.query<{ id: string }>(
  `insert into local_mail (id, inbox_id, direction, from_address, to_addresses, subject, body_text, thread_id, in_reply_to, channel, data, headers, idempotency_key, at)
   values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14) on conflict (idempotency_key) do nothing returning id`,
  [r.id, r.inbox_id, r.direction, r.from_address, r.to_addresses, clean(r.subject), clean(r.body_text), r.thread_id, r.in_reply_to,
    r.channel, json(r.data), json(r.headers), r.key, realNow().toISOString()]);

async function store(from: string, msg: OutboundMail, key: string, inReplyTo: string | null): Promise<{ id: string }> {
  return tx(async (t) => {
    const [parent] = inReplyTo ? await t.query<LocalRow>('select * from local_mail where id = $1', [inReplyTo]) : [];
    const id = `lm_${randomUUID()}`;
    const row = {
      from_address: addressOf(from), to_addresses: msg.to, subject: msg.subject, body_text: msg.text,
      thread_id: parent?.thread_id ?? `lt_${randomUUID()}`, in_reply_to: inReplyTo, data: msg.data ?? null, headers: {},
    };
    const [sent] = await insert(t, { ...row, id, inbox_id: from, direction: 'out', channel: 'email', key });
    if (!sent) return (await t.query<{ id: string }>('select id from local_mail where idempotency_key = $1', [key]))[0];
    for (const to of msg.to) {
      const inbox = ownInbox(to);
      // Mail between two of our inboxes arrives as a verified agent message, as the real provider delivers it.
      if (inbox) await insert(t, { ...row, id: `lm_${randomUUID()}`, inbox_id: inbox, direction: 'in', channel: 'agent', key: null });
    }
    return { id };
  });
}

export const localMail: MailAdapter = {
  kind: 'local',
  async ensureInbox(_clientId, username) { return { id: inboxId(username), address: username + DOMAIN }; },
  async fetchMessage(id): Promise<InboundMail> {
    const [r] = await db.query<LocalRow>("select * from local_mail where id = $1 and direction = 'in'", [id]);
    if (!r) throw new MailError('no such message in the local mailbox', false);
    return {
      id: r.id, inboxId: r.inbox_id, threadId: r.thread_id, channel: r.channel, from: r.from_address, subject: r.subject, text: r.body_text,
      headers: r.headers, attachments: [], receivedAt: r.at, agentVerified: r.channel === 'agent', data: r.data, withheld: false,
    };
  },
  async listRecent(inbox, since) {
    const rows = await db.query<{ id: string }>("select id from local_mail where inbox_id = $1 and direction = 'in' and at >= $2 order by at, id", [inbox, since.toISOString()]);
    return rows.map((r) => r.id);
  },
  async fetchAttachment() { throw new MailError('the local mailbox has no attachments', false); },
  send: (from, msg, key) => store(from, msg, key, null),
  reply: (from, inReplyTo, msg, key) => store(from, { ...msg, subject: /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}` }, key, inReplyTo),
};

/** Puts a letter from the outside world into a local inbox, as if someone had emailed it. For tests and the demo. */
export async function deliverLocal(m: { to: string; from: string; subject: string; text: string; headers?: Record<string, string>; threadId?: string }): Promise<string> {
  const inbox = ownInbox(m.to);
  if (!inbox) throw new MailError('not one of our inboxes', false);
  const id = `lm_${randomUUID()}`;
  await insert(db, {
    id, inbox_id: inbox, direction: 'in', from_address: m.from, to_addresses: [m.to], subject: m.subject, body_text: m.text,
    thread_id: m.threadId ?? `lt_${randomUUID()}`, in_reply_to: null, channel: 'email', data: null, headers: m.headers ?? {}, key: null,
  });
  return id;
}
