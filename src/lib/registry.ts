/**
 * The registry the send path uses: config/rivers.json with the real inbox addresses the mail
 * provider returned (stored in the database) laid over the placeholders.
 */
import { db, json } from '../db/index.ts';
import { loadRegistryFile, type WaterBodyConfig } from './registry-file.ts';
import type { Registry } from './mail-safety.ts';

export interface WaterBody extends WaterBodyConfig {
  /** null until the inbox has been provisioned */
  inboxId: string | null;
  inboxAddress: string | null;
  watchUntil: string | null;
}
interface SandboxInbox { id: string; address: string }

if (process.env.LIVE_REGULATOR_SENDS === 'true') {
  throw new Error('LIVE_REGULATOR_SENDS=true is not supported: this build only ever writes to the sandbox regulator.');
}

export async function getBodies(): Promise<WaterBody[]> {
  const rows = await db.query<{ slug: string; inbox_id: string | null; inbox_address: string | null; watch_until: string | null }>(
    'select slug, inbox_id, inbox_address, watch_until from water_bodies');
  const by = new Map(rows.map((r) => [r.slug, r]));
  return loadRegistryFile().rivers.map((c) => {
    const r = by.get(c.slug);
    return { ...c, inbox: r?.inbox_address ?? c.inbox, inboxId: r?.inbox_id ?? null, inboxAddress: r?.inbox_address ?? null, watchUntil: r?.watch_until ?? null };
  });
}
export async function getBody(slug: string): Promise<WaterBody | null> {
  return (await getBodies()).find((b) => b.slug === slug) ?? null;
}

export async function getSandboxInbox(): Promise<SandboxInbox | null> {
  const [r] = await db.query<{ value: SandboxInbox | null }>("select value from settings where key = 'sandbox_inbox'");
  return r?.value ?? null;
}
export async function setSandboxInbox(v: SandboxInbox): Promise<void> {
  await db.query("insert into settings (key, value) values ('sandbox_inbox', $1::jsonb) on conflict (key) do update set value = excluded.value", [json(v)]);
}

/** What resolveRecipients() and assertRecipientsAllowed() take. The sandbox is always set. */
export async function getMailRegistry(): Promise<Registry> {
  const f = loadRegistryFile();
  const bodies = await getBodies();
  const inboxOf = (slug: string) => bodies.find((b) => b.slug === slug)?.inbox;
  const sandbox = await getSandboxInbox();
  return {
    sandboxRegulator: { name: f.sandboxRegulator.name, email: sandbox?.address ?? f.sandboxRegulator.email },
    rivers: bodies.map((b) => ({
      slug: b.slug,
      inbox: b.inbox,
      escalation: b.escalation,
      downstream: b.downstream.map(inboxOf).filter((x): x is string => !!x),
    })),
  };
}
