# Monitoring

Three parts, each optional and off until its variable is set. A failure in any of them is a line in the log and never reaches the work it watches.

| Part | Sees | On with |
| --- | --- | --- |
| [Administrator alerts](../admin-alerts/README.md) | What the application notices itself: a job that fails, a service that keeps refusing, a limit, news for the administrator | `PUSHOVER_APP_TOKEN`, `PUSHOVER_USER_KEY`, then its switches |
| Heartbeats to [Healthchecks.io](https://healthchecks.io/docs/http_api/) (`heartbeat.server.ts`) | A scheduled job that is not called or never ends | `HEALTHCHECKS_PING_KEY` |
| Health addresses for an availability monitor such as [HetrixTools](https://hetrixtools.com/uptime-monitor/) (`health.server.ts`) | The application or its database does not answer | `HEALTH_CHECKS_ENABLED=1` |

Healthchecks.io and HetrixTools send to Pushover themselves, from their own accounts. Nothing here receives from them.

## Who tells what

One failure should be one message, so each kind has one part that tells it:

| Failure | Told by | Why the others are silent |
| --- | --- | --- |
| The application or the database is away | HetrixTools | The alerts keep their record in the database, so they cannot send either |
| A job is not called, or hangs | Healthchecks.io | The application does not run then |
| A job runs and fails | The application's alert, if `scheduled_jobs` is on; the heartbeat then says only that the job ran | |
| The same, with that alert off, or while its message does not get out (Pushover refuses it, or the most for a day is reached) | Healthchecks.io: the heartbeat says "failed" | |
| One step of a job fails and the others work | The application's alert, for the steps in `scheduled-runs.server.ts` (`operations`) | These steps run once an hour or once a day, so their failures are never the failures in a row that `scheduled_jobs` waits for |
| An outside service, news | The application's alert | Nobody else is told |

A database that is away for longer than a check's grace time is told twice, by HetrixTools and by Healthchecks.io, because the jobs cannot run either.

## Heartbeats

`cronRoute` (lib/cron-route.server.ts) calls `runEnded` once the scheduler has its answer. The job is the last part of the address, which is also its name in the list of runs, so a new scheduled
address has a heartbeat by itself. One request for each run, to `https://hc-ping.com/<ping key>/show-tracker-<job>`, with `/fail` for a failure nobody else tells. An overlapping call
that did nothing, and a call without the right secret, send nothing. The service needs a check with that slug; it is not created from here.

Another service would be another function of the type `Heartbeat`.

## Health addresses

`GET /api/health` answers without asking anything. `GET /api/health/database` sends one small question through the API into Postgres, as a visitor may. Both are public and answer
`200 {"status":"ok"}` or `503 {"status":"unavailable"}` and nothing else; off, they answer 404.

**Meant to be asked every 10 minutes from two places.** How often, and from where, is set at the monitor alone; nothing here depends on it as long as it is more than a minute.

**Asked too often,** they cost little and refuse nobody, so the monitor is never locked out: they pass the proxy by, Vercel's network gives out a good answer for 60 seconds without running anything, and one
answer of the database serves every caller of a server for 30 seconds (5 after a failure). "Unavailable" is never kept by the network. The question to the database only reads, and ends after 5 seconds;
the address itself after 10.
