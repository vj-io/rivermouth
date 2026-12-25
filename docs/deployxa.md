# How Rivermouth runs on Deployxa

Live address: **https://rivermouth.deployxa.online**

Rivermouth is one container on Deployxa's free plan: half a CPU, 512 MB of memory, one copy. That container is the web server, the mail receiver and the scheduler. The database is a separate Postgres (Neon, Frankfurt), because the free plan has no managed one and the embedded database we use for local work needs more memory than 512 MB leaves.

The database's free plan allows 100 compute-hours and 5 GB of outgoing data per project, counted from the first of each month. The scheduler looks for work every few seconds, so the database never sleeps: about 6 compute-hours a day at its smallest size, to which it is capped. Its console counted 17 MB an hour of outgoing data in a busy hour and a half with a release and full test rounds; at rest we measured about 9 MB an hour (both on 25 December). That is enough for at least the first 12 days of a month, and 16 in quiet times. To run longer, move to a paid plan or lengthen `EVERY_MS` in `src/scheduler/tick.ts` until the database can sleep between passes.

## An agent did the deploying

No one clicked "New project". Claude Code created the project, set its environment, started each deployment, read the failures and fixed them, through Deployxa's own MCP server (`https://deployxa.com/api/mcp`). The access key can read, deploy and set environment variables. It cannot touch billing or domains, and it expires after 30 days.

| Step | MCP tool |
|---|---|
| Create the project from the public repository, with our Dockerfile and `/api/health` as the health check | `deployxa_create_project` |
| Set each setting. Values go from a git-ignored file straight to the call and are never printed | `deployxa_set_environment` |
| Start a deployment and follow it | `deployxa_create_deployment`, `deployxa_get_deployment` |
| Find out why one failed | `deployxa_diagnose_deployment`, `deployxa_get_deployment_logs` |
| Ask whether anything is missing | `deployxa_get_readiness` |

The build itself needs nothing from us but a [Dockerfile](../Dockerfile): one stage installs and builds, the second holds only the compiled server and runs it as an ordinary user.

## What the first deployments taught us

| Attempt | What happened | What we changed |
|---|---|---|
| 1 | The build stopped with `Cannot find name 'nextConfig'`. Before building, Deployxa edits some source files to help beginners' projects through. It added two lines to `next.config.ts` that assume the settings object is called `nextConfig`. Ours had another name. | We use the usual name. |
| 2 | The build stopped with `Invalid URL`. The same step replaces `'http://localhost:3000'` in the source with an empty string, and our page header used it as a fallback address. | No fallback address: without a configured one there is none. |
| 3 | The build passed and the app ran: it created its tables and polled the river gauges for four minutes. The release step then ended as failed, without a reason in the log. | Nothing. Deployxa marked it as worth retrying. |
| 4 | The same commit went live at the first health check. | |

Attempt 3 repeated itself once, many deployments later: failed at the first health check, no reason given, and fine on the next try. The version before it stayed up all the while.

To stop guessing about the first two, we made the same edits to a clean copy of the repository and built that copy in our own Docker until it passed. The deployment then built on the first try.

## What we learned from the live site

- **Everyone looked like one visitor.** Two proxies stand between a visitor and the app, Cloudflare and Deployxa's own. Our limits on sign-in tries and lookups believed the last address in `X-Forwarded-For`, which here is Deployxa's internal proxy. One stranger with five wrong passcodes could have kept the guardian out for a quarter of an hour. The limiter now reads the header named in `CLIENT_ADDRESS_HEADER` (here `cf-connecting-ip`, which Cloudflare always overwrites).
- **The old version does not leave at once.** Four minutes after a new version went live, a test letter was still answered in the old way. The previous container was still running and, sharing the database, still held the lease that lets one process at a time send mail. Minutes later the lease had a new owner, and the next letter was answered by the new version. Now the process that started last takes the lease at once, and we still send a fresh letter before we call a release checked.
- **The page a visitor gets is not always the page we sent.** Cloudflare, in front of Deployxa, replaces email addresses in a page with a script that puts them back. Our content policy blocks scripts we did not send, so React found a page that did not match and drew it again. Every river page looked right and still had two errors in the console. We first told it to leave pages alone altogether (`Cache-Control: no-transform`), which also switched off compression and made the home page four times as heavy. Now a comment that Cloudflare documents marks each address, and after a release we open every page of the live site in a browser that lists errors.
- **Half a CPU is little.** The river page read about 8,000 sensor values for every view and took up to four seconds. Pages now share one reading from memory and renew it in the background. The home page took 3.5 seconds when a visit set off a new count of a week of readings, and about one second when it did not. The scheduler now counts when new readings arrive, so no visitor waits for it.
- **Old releases can stop the site.** On 25 December the live site answered 503 for 13 minutes, four minutes after a good release. Deployxa keeps the image of every release for seven days as build cache, and counts them against the free plan's 1 GB. For us that is about 100 MB each, going by the difference between the last two releases. With twelve of them stored we went over, and the storage monitor paused every container. The deployment still said success, the project still said active, and nobody was told; only the Storage page said "Paused, over quota". Purging the cache (`deployxa cache clear`) brought it down to 27 MB, and the site came back by itself about a minute later. A letter mailed during the outage was answered after it. We now purge before each release, so only the running image is stored. The meter is slow (half an hour after the next release it had not counted the new image yet), so a good reading right after a release proves little. [A check](../.github/workflows/watch.yml) looks at the site from outside. Started by hand, it passed. It is also on a 15-minute schedule, but GitHub runs schedules when it has room and had not started it once in the first two and a half hours, so the check is a second line, not a promise.

## Settings on the server

`DATABASE_URL`, `PUBLIC_BASE_URL`, `CLIENT_ADDRESS_HEADER`, `SESSION_SECRET`, `CRON_SECRET`, `REPORTER_HASH_SALT`, `GUARDIAN_PASSCODE`, `GUARDIAN_NAME`, `LIVE_REGULATOR_SENDS=false`, and for mail `AGENTBOXD_API_KEY`, `AGENTBOXD_WEBHOOK_SECRET` and `MAIL_INGEST=webhook`. [`.env.example`](../.env.example) says what each one does.

`GET /api/health` answers with the state of the database, the time of the last scheduler run and the last gauge reading, and which mail and model back ends are in use. It holds nothing private.

## Doing it yourself

1. Fork the repository and make a project on Deployxa from it. Choose the Dockerfile strategy and set the health check to `/api/health`.
2. Create a Postgres database anywhere and set the settings above. The app creates its own tables.
3. Deploy. Without mail or model keys the site still works: letters are answered by fixed rules and stay on the site, and a band at the top says so.
