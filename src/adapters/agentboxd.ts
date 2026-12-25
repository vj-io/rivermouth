/** The only file that imports the Agentboxd SDK. Owner: voice. */
import { Agentboxd, AgentboxdError, DEFAULT_BASE_URL, type Message } from 'agentboxd';
import { bareAddress } from '../lib/mail-safety.ts';
import { MailError, MAX_ATTACHMENT_BYTES, type InboundMail, type MailAdapter } from './mail.ts';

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

const sameAddress = (a: string, b: string) => { try { return bareAddress(a) === bareAddress(b); } catch { return false; } };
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
  };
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
      return { id: m.id };
    },
    async reply(inboxId, inReplyTo, msg, idempotencyKey) {
      // The provider's reply goes to the message's Reply-To, which its sender chose. Use it only when
      // that is exactly who the registry or the envelope says we are writing to.
      const parent = await call(client.messages.get(inReplyTo));
      const target = parent.direction === 'inbound' ? parent.reply_to ?? senderOf(parent) : '';
      if (msg.to.length !== 1 || !sameAddress(target, msg.to[0])) return mail.send(inboxId, msg, idempotencyKey);
      const { text, html, type, data } = msg;
      const m = await call(client.messages.reply(inboxId, inReplyTo, { text, html, type, data: data as never }, { idempotencyKey }));
      return { id: m.id };
    },
  };
  return mail;
}
