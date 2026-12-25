/** The only file that imports the Agentboxd SDK. Owner: voice. */
import { Agentboxd, AgentboxdError, DEFAULT_BASE_URL, type Message } from 'agentboxd';
import { bareAddress } from '../lib/mail-safety.ts';
import { MailError, MAX_ATTACHMENT_BYTES, replySubject, type InboundMail, type MailAdapter, type OutboundMail } from './mail.ts';

/** Refusals that pass with time. Every other 4xx needs a person. */
const RETRYABLE = new Set([408, 423, 425, 429]);

async function call<T>(work: Promise<T>): Promise<T> {
  try { return await work; } catch (e) {
    if (!(e instanceof AgentboxdError)) throw new MailError('the mail provider could not be reached', true);
    // The provider's own message can quote an address, so only its code goes any further.
    throw new MailError(`mail provider: ${e.status} ${e.code}`, e.status >= 500 || RETRYABLE.has(e.status), e.retryAfter ?? null);
  }
}

/** The provider's verdicts on the sender. Its documentation names the first two. */
const AUTH_FAILED = /^(?:dmarc|spf|dkim|auth)[-_]fail(?:ed)?$/i;

/** The verdict line the provider's own server writes. Two such lines, one from elsewhere, or a second verdict that a sender could have put in their own address, prove nothing. */
const proven = (line: unknown): boolean => typeof line === 'string' && /^mx\.agentboxd\.com;(?:[^;]*;)*\s*dmarc=pass\b/.test(line) && line.match(/(?<![.\w])dmarc=/g)!.length === 1;

/** Who really sent it: on the agent channel the provider's signature says, never the From header. */
const senderOf = (m: Message) => (m.channel === 'agent' ? m.agent?.from ?? '' : m.from);

export function toInbound(m: Message): InboundMail {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(m.headers ?? {})) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
  if (m.auto_reply) headers['auto-submitted'] ??= 'auto-replied';
  return {
    id: m.id, inboxId: m.inbox_id, threadId: m.thread_id ?? null, channel: m.channel === 'agent' ? 'agent' : 'email',
    from: senderOf(m), subject: m.subject ?? '', text: m.extracted_text ?? m.text ?? '', headers,
    // An attachment that has not been virus-scanned is never opened.
    attachments: m.labels?.includes('virus-unscanned') ? [] : (m.attachments ?? []).filter((a) => a.available !== false).map((a) => ({
      id: a.id, filename: a.filename ?? '', contentType: a.content_type ?? '', size: a.size_bytes ?? 0,
    })),
    receivedAt: m.received_at ?? m.created_at, agentVerified: m.channel === 'agent' && m.agent?.verified === true,
    data: m.data ?? null, withheld: !!m.withheld, authFailed: !!m.labels?.some((l) => AUTH_FAILED.test(l)),
    senderProven: m.channel !== 'agent' && proven(m.headers?.['authentication-results']),
  };
}

function wouldSendTheSame(m: Message, msg: OutboundMail): boolean {
  if (m.direction !== 'inbound' || m.channel === 'agent' || msg.data !== undefined || msg.subject !== replySubject(m.subject ?? '')) return false;
  // `bareAddress` throws when there is not exactly one address.
  try { return msg.to.length === 1 && bareAddress(msg.to[0]) === bareAddress(m.from) && (!m.reply_to || bareAddress(m.reply_to) === bareAddress(m.from)); } catch { return false; }
}

// The SDK sets no time limit of its own.
const timedFetch: typeof fetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });

export function agentboxdMail(client = new Agentboxd({ fetch: timedFetch }), fetchFile: typeof fetch = timedFetch): MailAdapter {
  const mail: MailAdapter = {
    kind: 'agentboxd',
    async ensureInbox(client_id, username, display_name) {
      const i = await call(client.inboxes.create({ client_id, username, display_name }));
      return { id: i.id, address: i.address };
    },
    async fetchMessage(id) { return toInbound(await call(client.messages.get(id))); },
    async listRecent(inboxId, since) {
      const ids: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await call(client.messages.list(inboxId, { direction: 'inbound', limit: 100, cursor }));
        for (const m of page.data) {
          if (Date.parse(m.received_at ?? m.created_at) < since.getTime()) return ids.reverse();
          ids.push(m.id);
        }
        cursor = page.next_cursor ?? undefined;
      } while (cursor);
      return ids.reverse();
    },
    async fetchAttachment(_messageId, attachmentId) {
      const res = await fetchFile(`${process.env.AGENTBOXD_BASE_URL ?? DEFAULT_BASE_URL}/v1/attachments/${encodeURIComponent(attachmentId)}`, {
        headers: { Authorization: `Bearer ${process.env.AGENTBOXD_API_KEY}` },
      });
      if (!res.ok) throw new MailError(`attachment: ${res.status}`, res.status >= 500);
      if (Number(res.headers.get('content-length') ?? 0) > MAX_ATTACHMENT_BYTES) throw new MailError('attachment is too large', false);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_ATTACHMENT_BYTES) throw new MailError('attachment is too large', false);
      return { bytes, contentType: res.headers.get('content-type') ?? '' };
    },
    async send(inboxId, msg, idempotencyKey) {
      const { to, subject, text, html, type, data } = msg;
      const m = await call(client.messages.send(inboxId, { to, subject, text, html, type, data: data as never }, { idempotencyKey }));
      return { id: m.id, threadId: m.thread_id ?? null };
    },
    // An answer inside its thread reaches the inbox; the same words in a thread of their own were taken for spam. But the
    // provider's reply takes no subject and no recipient: it uses the other side's subject and their Reply-To. So it is
    // used only when those are exactly what we would send. Otherwise the message goes out as given, in a new thread.
    async reply(inboxId, inReplyTo, msg, idempotencyKey) {
      const m = await call(client.messages.get(inReplyTo));
      if (!wouldSendTheSame(m, msg)) return mail.send(inboxId, msg, idempotencyKey);
      const r = await call(client.messages.reply(inboxId, inReplyTo, { text: msg.text, html: msg.html }, { idempotencyKey }));
      return { id: r.id, threadId: r.thread_id ?? null };
    },
  };
  return mail;
}
