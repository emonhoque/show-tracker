# Testing guide

Everything here is synthetic. The automated suite never needs, and refuses to use, a hosted database, a real key or a
third-party service. Real member data and credentials never belong in this directory.

## Commands

| Command | What it checks | Needs | Time |
| --- | --- | --- | --- |
| `npm run typecheck` | TypeScript | Node 24 | ~25 s |
| `npm run lint` | ESLint, no exclusions | Node 24 | ~45 s |
| `npm test` | Every `tests/**/*.test.mjs`: guards, migration integrity, the PGlite database suite, route, component and source tests | Node 24 | ~1.2 min (16 threads), longer on fewer cores |
| `node --test tests/migration-integrity.test.mjs` | The 33 applied migration files still match their pinned hashes | Node 24 | seconds |
| `npm run art:medals:check` | Achievement artwork is complete, within budget and reproducible | Node 24 | seconds |
| `npm run build` | Production build (see Build below) | Node 24, the five placeholder variables | ~20 to 40 s |
| `npm run test:auth` | Real GoTrue, PostgREST and Postgres on a throwaway Docker stack, plus the privilege (ACL) guard | Docker and Supabase CLI **3.5.0** (major 3) | ~4 min |

Run one file with `node --test --import ./tests/helpers/test-env-guard.mjs tests/<file>.test.mjs`. The `--import` keeps
the environment guard below on; `npm test` adds it for you.

## Suite layout

44 test files, 27 helper modules. Test names are what the reporter prints; `npm test` runs files in parallel.

| Where | What |
| --- | --- |
| `db/baseline.test.mjs` | **One** test: applies the 33 migrations to PGlite and runs ~1,580 database checks (RLS, grants, triggers, upgrade fingerprints). The checks of later milestones live in `helpers/*-database.mjs` and run inside it |
| `helpers/db-session.mjs` | The one place that switches a database role and sets the JWT claims for a check (`as`, `member`, `server`, `failure`). Every `*-database` helper uses it; change it only with the database suite open |
| `route-*.test.mjs` | Client pages rendered in jsdom with a stubbed `fetch`, one file per feature: `route-states` (loading, empty and error states per route), `route-recap`, `route-shows-list`, `route-show-editing`, `route-settings`, `route-search-audit`, `route-refinements`. All use `helpers/route-harness.mjs` (`mount`, module hooks, shared fixtures); add a test to the file for its feature |
| `maint*.test.mjs`, `maintenance-checkpoint`, `ux-corrections` | Milestone suites, named for the milestone that introduced them (acceptance documents cite these names): route handlers against a PostgREST double, pure rules, source contracts |
| `recap*`, `tickets`, `series-calendar`, `attendance-*`, `identities-profiles`, `introduction`, `achievements`, `home-dashboard`, `global-search`, … | Area suites |
| `*-guard`, `migration-integrity`, `ci-workflow`, `pglite-api-isolation`, `test-env-guard` | Safety nets for the environment, migrations, CI and the test adapter itself |
| `local-auth/` | The real-Auth harness (`npm run test:auth`); not part of `npm test` |

Counts are not additive: `npm test` reports ~790 tests, **one** of which is the database script (~1,580 checks); `npm run test:auth` is a
separate ~81 checks. Each test file is its own process, so a new file costs about 2 to 5 s of loading; prefer adding to the
file for the feature unless it is already hard to navigate. A test that opens a PGlite must close it, and a test must not
leave a long timer running, or the process stays alive after the last test.

## Safety rules the suite enforces

- **Fail-closed environment.** `tests/helpers/test-env-guard.mjs` runs before every test process. It stops the run
  (naming the variables, never the values) if the shell holds a hosted Supabase address, key, JWT, Blob token or
  connection string; it removes every application variable (`SUPABASE_*`, `SPOTIFY_*`, `DISCORD_*`, `CRON_SECRET` and
  the like); and it makes `fetch` refuse any host that is not this machine or a reserved name (`.test`, `.invalid`).
  Rules and their tests: `tests/helpers/test-env-policy.mjs`, `tests/test-env-guard.test.mjs`.
- **Synthetic data only.** Fixtures use `example.test` addresses, fake project references and generated passwords.
- **Nothing to clean up.** The database suites run in memory (PGlite). The real-Auth suite builds its own Docker
  project (`st-local-reg-test`, ports 54420 to 54429, files under the git-ignored `.local/auth-stack/`) and removes it
  on exit, including after a failure; it also removes any leftover of itself before it starts.
- **Real-Auth targeting.** `tests/local-auth/localreg.mjs` refuses any address except `127.0.0.1:54421`, never reads
  `.env.local`, and does not pass Supabase, database, Vercel or Blob variables to the CLI or Docker. It records the CLI
  version it ran with and refuses a major version other than 3.
- **One connection, one writer.** `tests/helpers/pglite-api.mjs` runs each simulated API request in its own PGlite
  transaction, so a direct query on the same connection can never inherit a request's role (B-86). Do not bypass it with
  separate `begin`/`commit` calls.

## Build

`npm run build` needs `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`,
`SUPABASE_SECRET_KEY` and `CRON_SECRET`. For a check that is not a release, use placeholders: a loopback URL
(`http://127.0.0.1:54321`), `sb_publishable_` and `sb_secret_` followed by at least 16 letters, and any string for the
cron secret; the project guard accepts a local address outside Vercel. The build rewrites `public/sw.js`; restore it
(`git checkout -- public/sw.js`) unless you are preparing a release.

## Continuous integration

`.github/workflows/ci.yml` runs on pushes and pull requests for `show-tracker-v2`: job `verify` (types, lint, tests,
migration integrity, artwork, build with placeholders) and job `real-auth` (Supabase CLI 3.5.0, `npm run test:auth`).
Read-only permissions, no repository secrets, pinned actions, no hosted address (checked by
`tests/ci-workflow.test.mjs`). It does not deploy. The existing release workflow is unchanged.

## Before a deployment

1. Clean tree on the intended commit; `git status` shows nothing unexpected.
2. `npm run typecheck`, `npm run lint`, `npm test`, `npm run art:medals:check`, `npm run build` (restore `public/sw.js`).
3. `npm run test:auth` when a migration, a privilege, registration or Auth code changed (and always before cutover).
4. Migration changes: a new file only, never an edit; hash added to the integrity manifest in the change that records it
   as applied.

## Proposed deployment gate (not yet in force)

Proposal for the owner to adopt after the first green CI run: both CI jobs green on the commit to be deployed, and a
named person confirms the pre-deployment list above. Making the jobs a required status check is a repository setting
and is the owner's decision. Until then CI is advisory.

## After a deployment (smoke checks)

Signed out: a protected page sends the visitor to sign-in; a member API route answers 401, not 500; static assets and
the manifest load. Signed in as a test member (never a real member's data): Home, a show page, My Shows, Badges,
Recap and Settings render; one harmless write (an RSVP toggle on a test show) succeeds and can be undone; the browser
console shows no new errors. Then check the host's logs for errors in the first ten minutes. A Vercel rollback does not
reverse database changes.
