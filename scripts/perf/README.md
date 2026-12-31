# Performance bench

Measures the application against a throwaway local Supabase stack (real Auth, PostgREST and Postgres 17) with synthetic members of four
sizes: `small`, `ordinary`, `large` and `extreme` went to 1, 8, 40 and 100 percent of the past shows. Nothing here reads or writes a
hosted database, and no real member data is used.

A local database answers in under a millisecond, which hides what a page waits for. The application therefore reaches it through
`latency-proxy.mjs`, which adds a hosted round trip (40 ms by default, what production measured) and records every call by member.

## A checkpoint, from nothing

A checkpoint is everything that can be measured of one build, in one folder. The tools are used from this checkout; the application that is
measured is another checkout of its own, so that every release is measured by the same tools.

```sh
export PERF_DIR=<a folder outside the repository, or .local/perf-stack>
git worktree add --detach ../measured v2.4.0 && (cd ../measured && npm ci)
export PERF_CHECKOUT=$(cd ../measured && pwd)                         # whose migrations the database is built from
node scripts/perf/stack.mjs start && node scripts/perf/stack.mjs seed 900 60 && node scripts/perf/stack.mjs edge
node scripts/perf/build.mjs ../measured
node scripts/perf/checkpoint.mjs v2.4.0 ../measured --reps 5            # about five minutes; with --browser everything
node scripts/perf/checkpoint.mjs v2.4.0-again ../measured --reps 5      # how much two runs of one build differ
node scripts/perf/compare.mjs v2.3.1 v2.4.0 --out report.md
node scripts/perf/stack.mjs scale                                      # then the large catalogue, under a label of its own
node scripts/perf/checkpoint.mjs v2.4.0-large ../measured --reps 5
node scripts/perf/stack.mjs stop
```

It needs Node 24, Docker and Supabase CLI 3.5; the browser parts also need `playwright-core` and Chromium (`PERF_PLAYWRIGHT`,
`CHROMIUM_PATH`). Nothing else may work on the computer meanwhile. Measure the two builds you compare **on one computer, on one day**: counts and
sizes carry over between computers, milliseconds do not, and `compare.mjs` refuses to judge times that were not taken under the same conditions.

`build.mjs` says in `.next/perf-build.json` what the build was made of. Where Fontshare cannot be reached it uses a stand-in for the
application's font. That changes nothing in scripts, styles, server or database figures; a browser figure of such a build is not comparable with
one of a real build, and `compare.mjs` says so.

## What is measured, and what it means

| Figure | Definition |
| --- | --- |
| scripts by route | what the first load of the route asks for, brotli 11, from the build's own statistics |
| `rounds` | database calls that had to wait for one another; times the hosted round trip, the least a member can wait |
| `calls`, `again` | database calls of one request, and how many of them repeat an earlier one word for word |
| `sentKb`, `readKb` | what travels to the member (compressed), and what the server read from the database for it |
| `ms`, `first` | the wait for the whole answer over loopback with 40 ms a database call: median of the repetitions, and the very first request |
| `dbMs` | time inside PostgREST and Postgres, without the added delay, summed over the calls (they overlap) |
| `cpuMs` | processor time of the server process for the request, rendering included |
| `slope` | memory still held after a full collection, per 1,000 requests, over the second half of a long run |
| `screen`, `content` | browser: when the first screen is full of the page's real text, and when the page has finished growing. Placeholders count as neither |

The statements the database spent its time on are in `endpoints-<label>.json` under `statements` (from `pg_stat_statements`, without values).

`thresholds.json` holds the limits beyond which a difference counts, for each measure a share **and** an amount, with the runs they come from. Both
have to be passed. They are the noise of this bench, not targets for the application.

## What each script answers

| Script | Question | Browser |
| --- | --- | --- |
| `checkpoint.mjs <label> [checkout]` | Everything below that belongs to a checkpoint, with the facts of the computer | with `--browser` |
| `compare.mjs <before> <after>` | What became better or worse? Exit code 1 after a regression, 2 when the data differ; `--json` for a program | no |
| `bundles.mjs <label> [checkout]` | How much JavaScript and CSS does the build hold, by route? | no |
| `endpoints.mjs <label> [members] [reps] [filter] [all\|api\|page]` | What does each API address and page document cost: calls, rounds, repeats, database and processor time, kilobytes, wait? | no |
| `soak.mjs <label> [rounds]` | Does the server keep more memory the longer it runs? | no |
| `memory.mjs <label> [rounds] [member]` | Does the page keep more memory the longer it is used? | yes |
| `pages.mjs <label> [load\|tap\|both] [member] [reps] [filter] [good\|slow\|recent] [lanes]` | When is a page's own content there, on a first open and after a tap? Also paint, layout shift, long tasks, scripts, images, requests, repeats, Supabase calls, elements | yes |
| `opens.mjs [member] [filter] [compact]` | What does the server draw before any code runs, and does the browser agree with it (a phone in Tokyo set to French)? | yes |
| `actions.mjs <label> [member] [reps]` | What does an answer cost, and going back after it? Does the offline page open? | yes |
| `same.mjs <second build>` | Does the second build give the same answers as the first, address by address? | yes |
| `requests.mjs <from> [link selectors]` | Which requests are sent, and when, on opening a page and after each tap? | yes |
| `chunks.mjs [paths]` | Which scripts does a page's document name, and what is in them? | yes |
| `cpu.mjs`, `trace.mjs`, `shift.mjs` `<from> '<link selector>' [member]` | Where does the time after one tap go, and what moves? | yes |
| `tables.mjs <load\|tap> <time\|cost> <title=file> ...` | The results of several states side by side, as tables for a report | no |
| `audit-log.mjs [events ...]` | How large does the administrative audit log grow, and how fast are its page and each filter at 10,000, 50,000 and 200,000 invented events? `PERF_AUDIT_TRY=<file.sql>` measures a proposal the same way. No browser needed; everything is rolled back | no |
| `growth.mjs [things] [member]` | Which pages grow, and by how much, when one thing grows: members, answers, coming or past shows (also filtered, and all attended by one member), festival sets, artists, releases, badges, notifications, Journal cards? Needs no browser. The audit log has a measurement of its own | no |
| `feature-usage/run.mjs` | Which way of counting feature use is right (FT-0412)? Its own README says how | no |
| `db-scale.mjs`, `demo-requests.mjs` | The earlier pass: the past search at size, and calls for each page in Demo Mode | the second |

`addresses.mjs` is the one list of pages and API addresses: add a new page there and every tool measures it. `probe.mjs` is loaded into the measured
server from outside and tells its processor time and memory; the application is not changed. `PERF_APP` names a server you started yourself
(default `http://127.0.0.1:3460`).

`PERF_FRESH=1` empties the kept answers on the device before every tap, as on a new device; without it a tap finds what the member had before.
`PERF_TOUCH_MS=80` lets a finger rest on a link before it lifts, as a real one does; a tap is always timed from the lift.

## Reading the figures

- `rounds` and the number of calls carry over to a hosted database; milliseconds do not. Nothing measured here proves a saving on production.
- Every phone here is emulated: a desktop Chromium with a phone's screen, network and a slowed processor. `good` is 40 ms and 20 Mbit/s with a
  processor four times slower than this computer's (a mid-range phone); `recent` is the same network with a fast processor; `slow` is 150 ms and
  1.6 Mbit/s. What a physical iPhone does has to be measured on one.
- Three runs show large differences only. Repeat a page with a filter before believing a difference under about 15 percent.
- The first run on a new seed awards the badges of the measured members once, so the very first opening of Badges is slow in it (`first`).

## Hosted measurements

Not part of a checkpoint. They need the owner's word each time, because they use hosted capacity: `hosted-signin.mjs` signs a test account in at a Preview,
`PERF_STATE` hands that session to `pages.mjs` with the profiles `real` and `real-recent`. Never against production, and never as a load test.
