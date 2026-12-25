/** Tells Agentboxd where to announce new mail, signed with AGENTBOXD_WEBHOOK_SECRET. Safe to run again. */
import { Agentboxd } from 'agentboxd';

const { AGENTBOXD_API_KEY: key, AGENTBOXD_WEBHOOK_SECRET: secret, PUBLIC_BASE_URL: base } = process.env;
if (!key || !secret || !base?.startsWith('https://')) throw new Error('AGENTBOXD_API_KEY, AGENTBOXD_WEBHOOK_SECRET and an https PUBLIC_BASE_URL are needed');
const mail = new Agentboxd({ apiKey: key });
const url = new URL('/api/webhooks/agentboxd', base).href;
// Ids only: the content is always fetched through the API, so it is not sent twice.
const wanted = { url, events: ['message.received', 'message.enriched', 'message.released'] as ['message.received', 'message.enriched', 'message.released'], payload: 'envelope' as const };
const old = (await mail.webhooks.list()).data.find((w) => w.url === url);
const hook = old ? await mail.webhooks.update(old.id, { ...wanted, enabled: true }) : await mail.webhooks.create({ ...wanted, secret });
if (old) await mail.webhooks.rotateSecret(old.id, { secret });
console.log(`${old ? 'updated' : 'created'} ${hook.id} for ${hook.url}`);
await mail.webhooks.test(hook.id);
await new Promise((done) => setTimeout(done, 5000));
for (const d of (await mail.webhooks.deliveries(hook.id, { limit: 3 })).data) console.log(d.event_type, d.status, d.last_status_code ?? '');
