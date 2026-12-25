/** The mail provider as the rest of the app sees it. Owner: voice. */
export interface InboundMail {
  id: string; inboxId: string; threadId: string | null;
  channel: 'email' | 'agent';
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
}
export interface OutboundMail {
  to: string[]; subject: string; text: string; html?: string;
  /** agent-to-agent only */
  type?: 'message' | 'task' | 'event'; data?: unknown;
}
export interface MailAdapter {
  kind: 'agentboxd' | 'local';
  ensureInbox(clientId: string, username: string, displayName: string): Promise<{ id: string; address: string }>;
  fetchMessage(id: string): Promise<InboundMail>;
  /** ids of messages received since a moment, oldest first */
  listRecent(inboxId: string, since: Date): Promise<string[]>;
  fetchAttachment(messageId: string, attachmentId: string): Promise<{ bytes: Uint8Array; contentType: string }>;
  /** Called only from src/outbound/dispatch.ts and src/scheduler/sandbox.ts. A static test enforces it. */
  send(inboxId: string, msg: OutboundMail, idempotencyKey: string): Promise<{ id: string }>;
  reply(inboxId: string, inReplyTo: string, msg: OutboundMail, idempotencyKey: string): Promise<{ id: string }>;
}
export async function getMail(): Promise<MailAdapter> { throw new Error('not built yet'); }
/** Creates or finds every inbox and stores the addresses. Idempotent. */
export async function provisionInboxes(): Promise<{ slug: string; address: string }[]> { throw new Error('not built yet'); }
