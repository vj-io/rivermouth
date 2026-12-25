/**
 * The scripted sandbox regulator: the one sender outside dispatch(). It is not a real agency and
 * every reply says so in its first line. It writes only from the sandbox inbox, only to one of our
 * own river inboxes, and only about a letter dispatch() sent there.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getMail } from '../adapters/mail.ts';
import { db } from '../db/index.ts';
import { now, realNow } from '../lib/clock.ts';
import { bareAddress } from '../lib/mail-safety.ts';
import { getBodies, getSandboxInbox } from '../lib/registry.ts';
import { getSettings } from '../lib/settings.ts';

interface Script { label_line: string; scripts: Record<'short' | 'full', Record<string, { delay_seconds: number; body: string }>> }
interface Letter { id: string; case_id: string; public_id: string; water_body: string; intent: string; nudge_number: number | null; created_at: string; message_id: string | null }

const DAY = 86_400_000;
const address = (from: string) => { try { return bareAddress(from); } catch { return null; } };

/** Answers mail waiting in the sandbox inbox. Returns how many replies went out. */
export async function runSandboxRegulator(mail = getMail): Promise<number> {
  if (process.env.SANDBOX_REGULATOR_AUTOREPLY !== 'true') return 0;
  const settings = await getSettings();
  const sandbox = await getSandboxInbox();
  if (!settings.outbound_enabled || !sandbox) return 0;

  const waiting = await db.query<Letter>(
    `select o.id, o.case_id, c.public_id, o.water_body, o.intent, o.nudge_number, o.created_at, r.message_id
     from outbound_messages o join cases c on c.id = o.case_id left join sandbox_replies r on r.outbound_id = o.id
     where o.intent in ('complaint', 'nudge', 'escalation') and o.status in ('sending', 'sent') and $1 = any(o.to_addresses)
       and r.done_at is null and o.created_at > now() - interval '14 days' order by o.created_at`, [sandbox.address]);
  if (!waiting.length) return 0;

  const adapter = await mail();
  // A day of margin: the mail provider's clock is not ours.
  const ids = await adapter.listRecent(sandbox.id, new Date(Date.parse(waiting[0].created_at) - DAY));
  const seen = await db.query<{ message_id: string }>('select message_id from sandbox_replies where done_at is not null and message_id = any($1::text[])', [ids]);
  const finished = new Set(seen.map((r) => r.message_id));
  const rivers = await getBodies();
  const file = JSON.parse(readFileSync(join(process.cwd(), 'fixtures', 'emails', 'sandbox-regulator-script.json'), 'utf8')) as Script;
  const done = (id: string) => db.query('insert into sandbox_replies (message_id, done_at) values ($1, now()) on conflict (message_id) do update set done_at = now()', [id]);

  let sent = 0;
  for (const id of ids.filter((x) => !finished.has(x))) {
    const m = await adapter.fetchMessage(id);
    if (m.withheld) continue;
    const from = address(m.from);
    const river = rivers.find((b) => b.inboxAddress !== null && b.inboxAddress.toLowerCase() === from);
    if (!river || (m.channel === 'agent' && !m.agentVerified)) { await done(id); continue; }

    // What this message is comes from our own record of what was sent, never from its wording.
    const about = `${m.subject}\n${m.text}`;
    const i = waiting.findIndex((o) => o.message_id === id || (o.message_id === null && o.water_body === river.slug && about.includes(o.public_id)));
    if (i < 0) continue;
    const [letter] = waiting.splice(i, 1);

    const step = letter.intent === 'nudge' ? `on_nudge_${letter.nudge_number}` : `on_${letter.intent}`;
    const answer = file.scripts[settings.sandbox_script][step];
    if (answer && realNow().getTime() < Date.parse(m.receivedAt) + answer.delay_seconds * 1000) continue;

    const [{ reference }] = await db.query<{ reference: number }>(
      `insert into sandbox_replies (message_id, outbound_id, reference) values ($1, $2, coalesce(
         (select r.reference from sandbox_replies r join outbound_messages o on o.id = r.outbound_id where o.case_id = $3 limit 1),
         (select coalesce(max(reference), 0) + 1 from sandbox_replies)))
       on conflict (message_id) do update set message_id = excluded.message_id returning reference`, [id, letter.id, letter.case_id]);
    if (answer) {
      // Read again each time: someone may have pressed pause since the last reply.
      if (!(await getSettings()).outbound_enabled) return sent;
      const date = (await now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
      await adapter.reply(sandbox.id, id, {
        to: [river.inboxAddress!],
        subject: /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`,
        text: `${file.label_line}\n\n${answer.body.replaceAll('{{SEQ}}', String(reference).padStart(4, '0')).replaceAll('{{DATE}}', date)}`,
      }, `sandbox:${id}`);
      sent++;
    }
    await done(id);
  }
  return sent;
}
