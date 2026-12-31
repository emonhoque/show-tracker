# Show Tracker demo mode

The public demo is this same application, built with Demo Mode switched on. It needs no database server, no Supabase project and no other hosted service. It runs on Vercel like any Next.js app.

## How it works

- At build time, `demo/build-snapshot.mjs` creates a PostgreSQL 17 database in PGlite (PostgreSQL compiled to WebAssembly). It applies every migration in `supabase/migrations`, loads the fictional data from `demo/seed.mjs` and saves the result to `demo/.build/`, which is git-ignored.
- At run time, the Supabase clients in `lib/supabase/*` get an in-process `fetch` (`lib/demo/supabase-fetch.ts`). It answers Auth and REST requests from that database. The Supabase URL is a sentinel, `https://demo.show-tracker.invalid`, that never resolves.
- Every request runs in one transaction, which `lib/demo/engine.ts` always rolls back:
  1. Replay the visitor's own changes.
  2. Run the statement with the role and JWT claims PostgREST would set, so the real RLS policies, functions and triggers apply.
  3. Record what changed.
- Each visitor's changes travel in a signed, compressed cookie (`st-demo-changes.*`). Nothing about a visitor is stored on the server. Any function instance can serve any request, and one visitor can never see or change another visitor's demo.
- Visitors pick **Continue as a member** or **Continue as an administrator** on the sign-in page. There is no password, email or sign-up. Sign-out returns to that choice. **Reset demo** in Settings, under Account, throws away this browser's changes. Changes are kept for 24 hours; after that the visitor starts again from the fictional baseline.
- Both accounts start without a chosen theme, so the first visit opens the app's own welcome, whose last step offers the look. The choice follows the visitor when they switch between member and administrator, and Reset offers it again.
- The dates move forward one week at a time from the snapshot's anchor day, so upcoming shows stay upcoming. Days are counted on the America/New_York calendar and each show keeps the clock of its own venue, so show times stay put across daylight-saving changes. A goal for a calendar year stays on a calendar year.
- "Today" is always day 0 (Sunday) to day 6 (Saturday) of the seed's calendar. The shows on those days are what opens Concert Day and Festival Mode, by the application's own rules: a concert on Sunday and on Tuesday, and a three-day festival from Thursday to Saturday. On Monday and Wednesday nothing is on, so a visitor sees an ordinary day. Both accounts are Going to all of them.
- Badges are awarded at build time by the application's own code, as of the first moment of the week. Awards are never taken back, so a badge for this week's shows must not be in the snapshot: those shows come round again next week.
- Artwork (posters, release covers, artist images, merchandise) lives in `demo/art/` and is copied to `public/demo-art/` only for demo builds; see `demo/art/README.md`.

## Turning it on

Demo Mode turns on only when the server has exactly this configuration. If anything is missing or inconsistent, the app refuses to start (`isDemoMode()` in `lib/supabase/project-guard.ts`):

| Variable | Value |
| --- | --- |
| `SHOW_TRACKER_DEMO` | `1` |
| `NEXT_PUBLIC_SHOW_TRACKER_DEMO` | `1` |
| `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_URL` | `https://demo.show-tracker.invalid` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_demo_mode_no_network` |
| `SUPABASE_SECRET_KEY` | `sb_secret_demo_mode_no_network` |
| `DEMO_SESSION_SECRET` | a random value of at least 32 characters, unique to the demo |
| `CRON_SECRET` | any value (the build requires one; cron routes are refused in Demo Mode) |

None of the real-service variables may be set (`DEMO_FORBIDDEN_VARIABLES`): a real Supabase key or project reference, `DATABASE_URL`, `POSTGRES_URL`, `BLOB_READ_WRITE_TOKEN`, `RESEND_API_KEY`, `EMAIL_TEST_RECIPIENTS`, `ACCOUNT_RECORDS_BLOB_TOKEN`, `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SONGSTATS_API_KEY`, `PIRATE_WEATHER_API_KEY`, `OPENROUTESERVICE_API_KEY`, `DISCORD_BOT_API_URL`, `CALENDAR_FEED_BASE_URL`, one of the `VAPID_*` push keys or one of the monitoring keys `PUSHOVER_*` and `HEALTHCHECKS_PING_KEY`. If any is present, the demo will not start.

A normal build never includes the demo engine, PGlite or the demo artwork: `next.config.ts` swaps the engine for a stub, and `demo/prepare.mjs` removes any `public/demo-art/` copy left by a demo build.

The hosted demo is the `demo-release` branch, built as a Preview of the existing Vercel project with these variables scoped to that branch only. Any all-branch Preview variable not overridden there still reaches the build, which is why the list of refused variables matters.

## Running it locally

```sh
export SHOW_TRACKER_DEMO=1 NEXT_PUBLIC_SHOW_TRACKER_DEMO=1 \
  NEXT_PUBLIC_SUPABASE_URL=https://demo.show-tracker.invalid SUPABASE_URL=https://demo.show-tracker.invalid \
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_demo_mode_no_network SUPABASE_SECRET_KEY=sb_secret_demo_mode_no_network \
  DEMO_SESSION_SECRET=local-only-demo-secret-0123456789abcdef CRON_SECRET=unused
npm run build && npm start      # or: npm run dev
```

Use a shell with no `.env.local` from the real app, because a real Supabase variable makes the demo refuse to start.

## Checking it

- `npm run demo:check` builds the snapshot and runs the demo tests: the configuration guards, the signed cookies, the engine across two instances, and the query translator, which runs every Supabase query in the app (158 at 2.0.1).
- `npm run demo:check -- --full` also builds the demo app, starts two server processes and drives a real browser across both with `demo/verify.mjs`. It covers both roles, isolation between visitors, tampered cookies, reset, refused operations, and state surviving a switch of process. It needs Playwright: see the top of `demo/verify.mjs`.
- The full check keeps each server's output in a new folder, `.local/demo-check/<time>-<commit>/` by default or `--out <dir>` (new or empty, never inside a folder marked `.evidence-protected`), with `RUN-INFO.txt` and `server-output-review.txt`. It fails when the output shows a blocking pattern from `demo/server-output.mjs`: a server action that could not stream its result (`failed to get redirect response`), an integration meeting the network guard, a snapshot or journal error, an unhandled rejection, a stack trace or a 5xx. The `metadataBase` and `outputFileTracingRoot` warnings are expected.
- `node demo/smoke.mjs [base] --expect-commit <sha> [--shots <dir>]` checks a deployed demo, by default https://show-tracker.emontofazzal.com: the chooser, both roles, an RSVP that persists and stays private, Not going after a ticket status and across the account switch, Sign out, the administrator's demo notices, refused operations (Apple Music search included), visitor isolation (a copied journal is ignored, an edited one is rejected, a signed-out session cannot be replayed), the legal texts, Reset, and the deployed revision. The revision check is mandatory on a hosted demo: `/sw.js` must name the `--expect-commit` commit. On a local demo it is reported as not applicable, because a local build serves the checked-in `public/sw.js`. The script refuses any site that does not show the demo chooser, including the production application. It changes nothing for anyone else: it starts from fresh sessions, writes only inside its own visits (kept in their own cookies), moves cookies only between its own sessions, and resets its visit at the end. Run it from a checkout of the deployed commit; it needs Playwright like `verify.mjs`.

## Updating the demo

The demo moves only by the owner's decision, to a reviewed commit on `main`; a release tag is welcome but not required. Record that commit and the current `demo-release` commit, the rollback target. In a clean checkout of the exact commit (no `.env.local`), run `npm run demo:check -- --full` and review the kept server output. Then fast-forward `demo-release` to the commit, and check the public address with `demo/smoke.mjs --expect-commit <sha>` and the hosted logs. A defect that only affects the demo is fixed on a topic branch from `main` through a reviewed pull request, never on `demo-release`. The full procedure is kept in the project's private documentation.

When a release adds something worth showing, add data for it to `demo/seed.mjs`: the header explains the offsets. Write no date in a text, because the calendar moves on. Then run `node demo/generate-art.mjs --missing` for the pictures that are not there yet.

Migrations and seed are applied fresh at every build, so a new migration needs no demo work unless it renames something the seed writes; the snapshot step then fails and names the statement. A new query shape the translator does not support fails the conformance test. The badge step uses the app's own `lib/badges.ts` and the TypeScript loader in `tests/helpers/app/`; if it cannot run, the build says why and the demo awards badges on first visits instead.
