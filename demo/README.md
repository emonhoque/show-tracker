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
- Visitors pick **Continue as a member** or **Continue as an administrator** on the sign-in page. There is no password, email or sign-up. Sign-out returns to that choice. **Reset demo** in Settings, under Account, throws away this browser's changes.
- The dates move forward one week at a time from the snapshot's anchor day, so upcoming shows stay upcoming.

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

None of the real-service variables may be set (`DEMO_FORBIDDEN_VARIABLES`): a real Supabase key or project reference, `DATABASE_URL`, `POSTGRES_URL`, `BLOB_READ_WRITE_TOKEN`, `RESEND_API_KEY`, `EMAIL_TEST_RECIPIENTS`, `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` or `DISCORD_BOT_API_URL`. If any is present, the demo will not start.

A normal build never includes the demo engine or PGlite: `next.config.ts` swaps them for a stub.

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

- `node --test tests/demo/*.test.mjs` covers the configuration guards, the signed cookies, the engine across two instances and the query translator. The translator test runs every Supabase query in the app.
- `node demo/verify.mjs http://localhost:3000 [--second http://localhost:3001] [--shots <dir>]` drives a real browser through both roles. It checks that visitors are isolated from each other, that reset works and that the restrictions hold. With `--second`, it switches between two server processes during one visit.

## Updating the demo to a new release

Merge or check out the release, then run the build. Migrations and seed are applied fresh at every build, so a new migration needs no demo work unless it renames something the seed writes. In that case, `demo/build-snapshot.mjs` fails loudly. The full procedure is in the project's private records.
