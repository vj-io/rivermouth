# How Rivermouth uses Agentboxd

Rivermouth's idea is an inbox for something that cannot type. Without real, separate mailboxes there is no product, so Agentboxd is the ground it stands on rather than an add-on.

## The inboxes

| Inbox | Who it is | Who writes to it |
|---|---|---|
| Maumee River | A water body | People, and the sandbox office answering a complaint |
| Cuyahoga River | A water body | People, and the sandbox office answering a complaint |
| Lake Erie | A water body | People, and the two rivers when something is on its way |
| Sandbox office | Our stand-in for a regulator, labelled SANDBOX wherever it appears | The rivers, after a named person approves |

The app creates them itself the first time it runs with a key; `node scripts/provision-inboxes.ts` does the same by hand. Each has a fixed `client_id`, so asking again finds the same inboxes instead of making new ones.

## What we use, and where

| Agentboxd feature | What it does here | Code |
|---|---|---|
| `inboxes.create` with `client_id` | One lasting address for each river | `src/adapters/agentboxd.ts` |
| Signed webhooks | A letter starts work within seconds. The signature is checked over the raw body, and old timestamps are refused | `src/app/api/webhooks/agentboxd/handler.ts` |
| `messages.get` | A webhook only says that a message exists. The content is always fetched again through the API, so a forged body changes nothing | `src/agent/pipeline.ts` |
| `messages.reply` and `messages.send` with idempotency keys | Answers stay in their thread, and a retry after a crash cannot send twice | `src/adapters/agentboxd.ts`, `src/outbound/dispatch.ts` |
| The `authentication-results` header it adds | An answer repeats the writer's subject only when DMARC proved who wrote, so a faked letter cannot put its words in a stranger's inbox | `src/adapters/agentboxd.ts` |
| Agent-to-agent messages (`type: event` with `data`) | A river warns the lake below it with a versioned JSON message and a plain-language copy | `src/agent/a2a.ts` |
| `agent.verified` and `agent.from` | Who really sent an agent message. The From header is never believed | `src/agent/pipeline.ts`, `src/agent/a2a.ts` |
| `withheld` and `virus-unscanned` | Mail held for screening waits for a person, and an attachment nobody scanned is never opened | `src/adapters/agentboxd.ts` |

## Why agents writing to agents matters here

Water does not stop at a county line. When a gauge on the Maumee shows something that rain and flow do not explain, the river's agent writes to Lake Erie's agent: what was measured, where, when, and a rough range of hours before that water could arrive. The lake accepts the message only if all of these are true:

1. Agentboxd says the sender is verified.
2. The sender is a registered water body that flows into this one.
3. The payload matches the `rivermouth.a2a/v1` schema, speaks for its own sender and names one of that sender's gauges.
4. It links to nothing outside this site.

Anything else is refused, logged with a fixed reason, and shown to the guardian. None of the sender's words reach the log.

## Four kinds of agent mail

Mail between two Agentboxd inboxes always arrives on the agent channel, whoever wrote it. So the channel alone does not say what a message is. We sort it by proof first:

1. Verified, from the sandbox office: an answer to a complaint.
2. Carries `data`, or comes from one of our own rivers: a message between water bodies, checked as above.
3. Verified, from anyone else: an ordinary letter from a person or their agent, answered like any other letter and trusted no further.
4. Not verified: held for a guardian.

## The model never picks a recipient

No text from an email or a model can become an address. `resolveRecipients()` reads recipients from the message being answered or from the registry file, and `assertRecipientsAllowed()` checks them again just before the send. `src/outbound/dispatch.ts` is the only file that sends for a river. The one other sender is the sandbox office's script, `src/scheduler/sandbox.ts`, which can only answer our own inboxes. `tests/unit/voice-static.test.ts` fails if any other file tries.

## What the live service taught us

Our first real answer went to the writer's spam folder. The same words sent again with `messages.reply`, inside the writer's own thread, arrived in the inbox. But that call takes no recipient and no subject: it uses the other side's From, Reply-To and subject, and a stranger controls all three. So the adapter reads the original message first and uses `messages.reply` only when it would send exactly what we would: to the one address we resolved, under the subject we recorded. In every other case the message goes out as a new one. `fixtures/agentboxd/message.json` is that first real letter, with the personal details replaced.

Staying in the thread helps, but it promises nothing. On 25 December we sent five answers to one Gmail account. The two that went out as new messages both landed in spam. Of the three sent inside the thread, two reached the inbox in the morning and the third went to spam that evening. The domain and the sending server are shared by everyone on the service, so their reputation is not ours to manage. The site and the README therefore tell writers to look in their spam folder, and a letter written on the site is always answered on its own page.

## Without a key

The app then uses a local mailbox with the same interface, and says so on screen. Everything above except the provider itself runs and is tested that way.
