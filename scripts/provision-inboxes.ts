/** Creates or finds the rivers' inboxes and the sandbox regulator's, and stores their addresses. Safe to run again. */
import { closeDb } from '../src/db/index.ts';
import { getMail, provisionInboxes } from '../src/adapters/mail.ts';

console.log(`mail provider: ${(await getMail()).kind}`);
for (const { slug, address } of await provisionInboxes()) console.log(`${slug}\t${address}`);
await closeDb();
