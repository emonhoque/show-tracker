# Performance bench

Measures the application against a throwaway local Supabase stack (real Auth, PostgREST and Postgres 17) with synthetic members of four
sizes: `small`, `ordinary`, `large` and `extreme` went to 1, 8, 40 and 100 percent of the past shows. Nothing here reads or writes a
hosted database, and no real member data is used.

A local database answers in under a millisecond, which hides what a page waits for. The application therefore reaches it through
`latency-proxy.mjs`, which adds a hosted round trip (40 ms by default, what production measured) and records every call by member.

## Start

```sh
export PERF_DIR=<a git-ignored folder>                       # default: .local/perf-stack
node scripts/perf/stack.mjs start && node scripts/perf/stack.mjs seed 900 60 && node scripts/perf/stack.mjs edge
node scripts/perf/latency-proxy.mjs                          # leave running
. "$PERF_DIR/app.env" && npm run build && npx next start -p 3460 -H 127.0.0.1
git checkout public/sw.js                                    # the build stamps it
```

`PERF_APP` names the server to measure (default `http://127.0.0.1:3460`). To compare two builds, start the older one from a second
worktree on another port and measure the two **straight after one another**: the speed of the computer changes from hour to hour, and
only figures of the same session can be compared. `node scripts/perf/stack.mjs stop` removes the stack and its data.

## What each script answers

| Script | Question |
| --- | --- |
| `endpoints.mjs <label> [members] [reps] [filter]` | What does each API address cost: calls, rounds one after another, database time, kilobytes, wait? |
| `pages.mjs <label> [load\|tap\|both] [member] [reps] [filter] [good\|slow\|recent] [lanes]` | When is a page's own content there, on a first open and after a tap? Also first and largest paint, layout shift, long tasks, scripts, images, requests, prefetches, Supabase calls, elements |
| `opens.mjs [member] [filter] [compact]` | What does the server draw before any code runs, and does the browser agree with it (a phone in Tokyo set to French)? |
| `actions.mjs <label> [member] [reps]` | What does an answer cost, and going back after it? Does the offline page open? |
| `same.mjs <second build>` | Does the second build give the same answers as the first, address by address? |
| `requests.mjs <from> [link selectors]` | Which requests are sent, and when, on opening a page and after each tap? |
| `tables.mjs <load\|tap> <time\|cost> <title=file> ...` | The results of several states side by side, as tables for a report |
| `chunks.mjs [paths]` | Which scripts does a page download, and what is in them? |
| `cpu.mjs`, `trace.mjs`, `shift.mjs` `<from> '<link selector>' [member]` | Where does the time after one tap go, and what moves? |
| `growth.mjs [things] [member]` | Which pages grow, and by how much, when one thing grows: members, answers, coming or past shows (also filtered, and all attended by one member), festival sets, artists, releases, badges, notifications, Journal cards? Needs no browser. The audit log has a measurement of its own |
| `db-scale.mjs`, `demo-requests.mjs` | The earlier pass: the past search at size, and calls for each page in Demo Mode |

`PERF_FRESH=1` empties the kept answers on the device before every tap, as on a new device; without it a tap finds what the member had before.

`PERF_TOUCH_MS=80` lets a finger rest on a link before it lifts, as a real one does; a tap is always timed from the lift.

## Reading the figures

- `screen` is when the first screen is full of the page's real content; `content` is when the page has finished growing. Placeholders count
  as neither.
- `rounds` and the number of calls carry over to a hosted database; milliseconds do not. Nothing measured here proves a saving on production.
- `good` is 40 ms and 20 Mbit/s with a processor four times slower than this computer's (a mid-range phone); `recent` is the same network
  with a fast processor; `slow` is 150 ms and 1.6 Mbit/s.
- Three runs show large differences only. Repeat a page with a filter before believing a difference under about 15 percent.
