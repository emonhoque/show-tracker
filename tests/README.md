# Testing guide

Everything here is synthetic. The automated suite never needs, and refuses to use, a hosted database, a real key or a
third-party service. Real member data and credentials never belong in this directory.

## Commands

| Command | What it checks | Needs | Time |
| --- | --- | --- | --- |
| `npm run typecheck` | Generates Next.js's route and page types (`next typegen`), then TypeScript. See Typecheck below | Node 24 | ~25 s |
| `npm run lint` | ESLint, no exclusions | Node 24 | ~45 s |
| `npm test` | Every `tests/**/*.test.mjs`, found recursively: guards, migration integrity, the PGlite database suite, route, component and source tests | Node 24 | ~1.2 min (16 threads), longer on fewer cores |
| `node --test tests/infrastructure/migration-integrity.test.mjs` | The 33 applied migration files still match their pinned hashes | Node 24 | seconds |
| `npm run art:medals:check` | Achievement artwork is complete, within budget and reproducible | Node 24 | seconds |
| `npm run build` | Production build (see Build below) | Node 24, the five placeholder variables | ~20 to 40 s |
| `npm run test:auth` | Real GoTrue, PostgREST and Postgres on a throwaway Docker stack, plus the privilege (ACL) guard | Docker and Supabase CLI **3.5.0** (major 3) | ~4 min |

Run one file with `node --test --import ./tests/helpers/env/test-env-guard.mjs tests/<directory>/<file>.test.mjs`, for
example `tests/infrastructure/migration-integrity.test.mjs`. The `--import` keeps the environment guard below on;
`npm test` adds it for you.

## Typecheck

`npm run typecheck` is `node scripts/typecheck.mjs`, and it works on a fresh clone with no other step. Next.js declares
the global `PageProps`, `LayoutProps` and route types in `.next/types`, which is git-ignored build output; a bare
`tsc --noEmit` fails on a clean checkout until `next typegen` (or a build) has produced them. The script runs
`next typegen`, then `tsc --noEmit`, and stops at the first failure. Local use and CI are the same command.

`next typegen` loads `next.config.ts`, which fails closed unless the Supabase and cron variables are present and
well formed. Type generation needs none of their values, so the script gives it the loopback placeholders the CI build
uses, and they override whatever the shell or `.env.local` holds: no hosted value is read, and nothing can reach a hosted
project. It writes only `.next/` and `next-env.d.ts` (both git-ignored). `tests/infrastructure/ci-workflow.test.mjs` checks
the script, the placeholders and that CI runs exactly this command.

## Directory layout

`npm test` finds every `*.test.mjs` under `tests/` (the glob is recursive), so a new suite needs no registration:
put it in the directory for its feature. A file that does not end in `.test.mjs` is never run on its own. Test
filenames, test titles and milestone identifiers are kept as they were (acceptance documents cite them); only the
directories changed (WP-01, DEC-336).

```text
tests/
  README.md                          this guide
  achievements/    (2)               catalogue, eligibility rules, presentation; the retrospective-versus-live award rule (DEC-362)
  auth/            (3)               link sessions are not sign-ins: the session-kind rule (TypeScript and SQL parity) and the recovery boundary guards (AUTH-D01 to D05); the session cookie attributes (Secure, HttpOnly, SameSite) on every write, chunk, refresh and removal (session-cookie, SEC-033)
  administration/  (3)               audit log route, Bulk Import (package, review, routes, paste)
  community/       (3)               member routes and RSVPs, artist/venue identities and profiles, the introduction
  import/          (7)               the V1 historical import pipeline (WP-10) on a synthetic snapshot and a PGlite copy of the schema; the Bundle 2 reconciliation; session safety (a transaction never moves to another session; confirmed, rejected and uncertain COMMIT; DEC-363); the exit-code contract of the real command (a genuinely rejected COMMIT, interruptions, rollback baseline, attempt-level attribution, rollback check on a failure)
  infrastructure/  (11)              safety nets: environment, Supabase and Blob guards, migrations, CI, the PGlite adapter, the cron boundary; the image proxy boundary (G-28); the poster and merchandise upload contract and month-organized names (image-upload, Bundle 7B); the service-worker caching boundary (service-worker)
  milestones/      (12)              historical milestone suites (MAINT-15 to MAINT-22, WP-02, the pre-Phase 4 checkpoint, UX corrections)
  recap/           (2)               Recap 2.0 calculations and stories, Recap artwork
  shows-and-attendance/ (7)          Home, attendance and expenses, artist attendance, series and calendar, tickets, show artwork, legacy API input validation (G-29)
  ui/              (16)              pages rendered in jsdom (route-*), the focus indicator, the UI Kit gate, global search, badge contrast, the pull-to-refresh gesture; browser titles, the generic link preview and indexing (page-metadata, DEC-395)
  db/                                database verification (below)
    baseline.test.mjs                the one test that applies the migrations to PGlite and runs ~1,680 checks
    features/    (10 modules)        checks for one feature, called by baseline
    milestones/  (10 modules)        checks recorded per milestone (MAINT-15, MAINT-18 to MAINT-22, WP-02 and G-07a, Bundle 2 reconciliation, the MIG-056 session gate, the MIG-057 index changes), called by baseline
  helpers/                           reusable code only; nothing here asserts a requirement
    env/                             the fail-closed environment: test-env-guard (preloaded), test-env-policy (the rules)
    app/                             loading application TypeScript and sending a request through the real proxy
    database/                        db-session (role and JWT claims for a check), pglite-api (the SQL adapter), v2-target (a fresh PGlite database with every migration)
    ui/                              jsdom environment, the route-rendering harness, the recording canvas
    fixtures/                        synthetic fixtures shared by suites (including a synthetic V1 snapshot writer)
  local-auth/                        the real-Auth harness (npm run test:auth), kept whole; not part of npm test
```

| Where | What |
| --- | --- |
| `db/baseline.test.mjs` | **One** test: applies the 38 migrations (MIG-055 to MIG-057 are unapplied, unpinned candidates) to PGlite and runs ~1,757 database checks (RLS, grants, triggers, upgrade fingerprints). It imports the modules under `db/features/` and `db/milestones/` and runs them inside itself |
| `db/features/`, `db/milestones/` | Verification modules (they contain the checks), not helpers. Name = the feature, or the milestone that introduced the checks. Add checks for a new migration here and register the module in `baseline.test.mjs` |
| `helpers/database/db-session.mjs` | The one place that switches a database role and sets the JWT claims for a check (`as`, `member`, `server`, `failure`). Every database module uses it; change it only with the database suite open |
| `ui/route-*.test.mjs` | Client pages rendered in jsdom with a stubbed `fetch`, one file per feature: `route-states` (loading, empty and error states per route), `route-recap`, `route-shows-list`, `route-show-editing`, `route-settings`, `route-search-audit`, `route-refinements`. All use `helpers/ui/route-harness.mjs` (`mount`, module hooks, shared fixtures); add a test to the file for its feature |
| `milestones/` | Suites named for the milestone that introduced them: route handlers against a PostgREST double, pure rules, source contracts. Keep their names: acceptance documents cite them |
| `infrastructure/` | Safety nets for the environment (`test-env-guard`), migrations (`migration-integrity`), CI (`ci-workflow`), the test adapter (`pglite-api-isolation`), the Supabase and Blob guards, and the cron path through the proxy (`backfill-boundary`) |
| `local-auth/` | The real-Auth harness (`localreg.mjs`, `config.toml`, its own README); one coherent subsystem, run by `npm run test:auth`. `import-claim.mjs` is a separate, manual PostgreSQL 17 check of the V1 importer with real Auth, a claim and the achievement reconciliation (see `scripts/lib/v1-import/README.md`); `import-session-loss.mjs` ends the importer's real PostgreSQL 17 backend at each interruption point (before insertion, after insertion, during verification, before COMMIT, while COMMIT is processed, acknowledgement lost, during the post-commit check, a COMMIT the server really rejects, a second importer of the same plan, and the real command's exit codes) and needs the protected V1 snapshot. Both need a running throwaway stack with an allowlisted container name (`supabase_db_st-p9-import` or `supabase_db_st-p9-integration`) and are not part of `npm test` |

Counts are not additive: `npm test` reports ~1,166 tests, of which **one** is the database script when run through `npm test` (its ~1,784 checks); `npm run test:auth` is a
separate 141 checks (including the recovery-session lifecycle LR-90 to LR-105). Each test file is its own process, so a new file costs about 2 to 5 s of loading; prefer adding to the
file for the feature unless it is already hard to navigate. A test that opens a PGlite must close it, and a test must not
leave a long timer running, or the process stays alive after the last test.

### Where did a file go?

Files kept their names. Before WP-01 every suite sat directly in `tests/` and every helper in `tests/helpers/`; find a
file by name with `git log --follow -- tests/<new path>`, or from this table.

| Formerly | Now |
| --- | --- |
| `tests/achievements.test.mjs` | `tests/achievements/` |
| `tests/audit-log`, `show-import`, `show-import-paste` `.test.mjs` | `tests/administration/` |
| `tests/identities-profiles`, `introduction`, `member-routes` `.test.mjs` | `tests/community/` |
| `tests/backfill-boundary`, `blob-store-guard`, `ci-workflow`, `migration-integrity`, `pglite-api-isolation`, `supabase-guard`, `test-env-guard` `.test.mjs` | `tests/infrastructure/` |
| `tests/maint15-achievements`, `maint15-app`, `maint18`, `maint19`, `maint20`, `maint21`, `maint21-integration`, `maint22`, `maint22-ui-refinements`, `maintenance-checkpoint`, `ux-corrections` `.test.mjs` | `tests/milestones/` |
| `tests/recap`, `recap-artwork` `.test.mjs` | `tests/recap/` |
| `tests/artwork`, `attendance-finance`, `attendance-selection`, `home-dashboard`, `series-calendar`, `tickets` `.test.mjs` | `tests/shows-and-attendance/` |
| `tests/dev-kit-access`, `focus-indicator`, `global-search`, `route-*` `.test.mjs` | `tests/ui/` |
| `tests/helpers/test-env-guard`, `test-env-policy` | `tests/helpers/env/` |
| `tests/helpers/app-boundary`, `load-app-typescript`, `tsx-loader` | `tests/helpers/app/` |
| `tests/helpers/db-session`, `pglite-api` | `tests/helpers/database/` |
| `tests/helpers/canvas-recorder`, `jsdom-env`, `route-harness` | `tests/helpers/ui/` |
| `tests/helpers/artwork-fixtures` | `tests/helpers/fixtures/` |
| `tests/helpers/attendance-application`, `attendance-database`, `audit-log`, `badge-permissions`, `badge-redesign`, `identity-diagnostics`, `introduction-database`, `search-database`, `show-import-database`, `show-import-enrichment-database` | `tests/db/features/` |
| `tests/helpers/maint15-database`, `maint18-database`, `maint19-database`, `maint20-database`, `maint21-database`, `maint22-database` | `tests/db/milestones/` |
| `tests/db/baseline.test.mjs`, `tests/local-auth/*` | unchanged |

Older documents and comments in application code and applied migrations still cite the former paths; read them through
this table. Applied migration files and application source were not edited for this move.

## Safety rules the suite enforces

- **Fail-closed environment.** `tests/helpers/env/test-env-guard.mjs` runs before every test process. It stops the run
  (naming the variables, never the values) if the shell holds a hosted Supabase address, key, JWT, Blob token or
  connection string; it removes every application variable (`SUPABASE_*`, `SPOTIFY_*`, `DISCORD_*`, `CRON_SECRET` and
  the like); and it makes `fetch` refuse any host that is not this machine or a reserved name (`.test`, `.invalid`).
  Rules and their tests: `tests/helpers/env/test-env-policy.mjs`, `tests/infrastructure/test-env-guard.test.mjs`.
- **Synthetic data only.** Fixtures use `example.test` addresses, fake project references and generated passwords.
- **Nothing to clean up.** The database suites run in memory (PGlite). The real-Auth suite builds its own Docker
  project (`st-local-reg-test`, ports 54420 to 54429, files under the git-ignored `.local/auth-stack/`) and removes it
  on exit, including after a failure; it also removes any leftover of itself before it starts.
- **Real-Auth targeting.** `tests/local-auth/localreg.mjs` refuses any address except `127.0.0.1:54421`, never reads
  `.env.local`, and does not pass Supabase, database, Vercel or Blob variables to the CLI or Docker. It records the CLI
  version it ran with and refuses a major version other than 3.
- **One connection, one writer.** `tests/helpers/database/pglite-api.mjs` runs each simulated API request in its own PGlite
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
The Types step is `npm run typecheck`, the same command as above, with no extra environment.
Read-only permissions, no repository secrets, pinned actions, no hosted address (checked by
`tests/infrastructure/ci-workflow.test.mjs`). It does not deploy. The existing release workflow is unchanged.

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
