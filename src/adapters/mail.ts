/** The mail provider as the rest of the app sees it. Owner: voice. */
import { db } from '../db/index.ts';
import { loadRegistryFile } from '../lib/registry-file.ts';
import { setSandboxInbox } from '../lib/registry.ts';

export interface InboundMail {
  id: string; inboxId: string; threadId: string | null;
  channel: 'email' | 'agent';
  /** agent channel: the sender the provider vouches for. Email: the From header, which anyone can write. */
  from: string; subject: string;
  /** quoted history already removed where the provider can */
  text: string;
  /** names lower-cased */
  headers: Record<string, string>;
  attachments: { id: string; filename: string; contentType: string; size: number }[];
  receivedAt: string;
  /** agent channel only: the provider vouches for the sending agent */
  agentVerified: boolean;
  data: unknown;
  /** the provider is still holding it back for screening */
  withheld: boolean;
  /** the provider's own check says the From address is not to be believed */
  authFailed?: boolean;
  /** email: the provider's own check says the From address is who wrote */
  senderProven?: boolean;
}
export interface OutboundMail {
  to: string[]; subject: string; text: string; html?: string;
  /** agent-to-agent only */
  type?: 'message' | 'task' | 'event'; data?: unknown;
}
/** `threadId`: where an answer to this message will arrive, if the provider said. */
export interface SentMail { id: string; threadId?: string | null }
export interface MailAdapter {
  kind: 'agentboxd' | 'local';
  ensureInbox(clientId: string, username: string, displayName: string): Promise<{ id: string; address: string }>;
  fetchMessage(id: string): Promise<InboundMail>;
  /** ids of messages received since a moment, oldest first */
  listRecent(inboxId: string, since: Date): Promise<string[]>;
  fetchAttachment(messageId: string, attachmentId: string): Promise<{ bytes: Uint8Array; contentType: string }>;
  /** Called only from src/outbound/dispatch.ts and src/scheduler/sandbox.ts. A static test enforces it. */
  send(inboxId: string, msg: OutboundMail, idempotencyKey: string): Promise<SentMail>;
  /** Goes out exactly as given: to msg.to, under msg.subject. Stays in the thread wherever that is possible as well. */
  reply(inboxId: string, inReplyTo: string, msg: OutboundMail, idempotencyKey: string): Promise<SentMail>;
}

/** What a failed send means: try the same message again later, or stop and tell a person. */
export class MailError extends Error {
  retryable: boolean;
  retryAfterSeconds: number | null;
  constructor(message: string, retryable: boolean, retryAfterSeconds: number | null = null) {
    super(message);
    this.retryable = retryable;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** How a mail program titles an answer. */
export const replySubject = (theirs: string): string => (/^re:/i.test(theirs.trim()) ? theirs.trim() : `Re: ${theirs.trim()}`);

/** Largest attachment the app will read. */
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

let adapter: Promise<MailAdapter> | undefined;
export function getMail(): Promise<MailAdapter> {
  return (adapter ??= process.env.AGENTBOXD_API_KEY
    ? import('./agentboxd.ts').then((m) => m.agentboxdMail())
    : import('./local-mail.ts').then((m) => m.localMail));
}

/** Creates or finds every inbox and stores the addresses. Idempotent. */
export async function provisionInboxes(): Promise<{ slug: string; address: string }[]> {
  const mail = await getMail();
  const { rivers, sandboxRegulator } = loadRegistryFile();
  const out: { slug: string; address: string }[] = [];
  for (const b of rivers) {
    const inbox = await mail.ensureInbox(`rivermouth-${b.slug}`, b.inboxUsername, `${b.name} (AI agent, Rivermouth)`);
    await db.query('update water_bodies set inbox_id = $2, inbox_address = $3 where slug = $1', [b.slug, inbox.id, inbox.address.toLowerCase()]);
    out.push({ slug: b.slug, address: inbox.address });
  }
  const inbox = await mail.ensureInbox(`rivermouth-${sandboxRegulator.slug}`, sandboxRegulator.inboxUsername, sandboxRegulator.name);
  await setSandboxInbox({ id: inbox.id, address: inbox.address.toLowerCase() });
  out.push({ slug: sandboxRegulator.slug, address: inbox.address });
  return out;
}
