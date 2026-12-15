# Testing guide

Everything here is synthetic. The automated suite never needs, and refuses to use, a hosted database, a real key or a
third-party service. Real member data and credentials never belong in this directory.

## Commands

| Command | What it checks | Needs | Time |
| --- | --- | --- | --- |
| `npm run typecheck` | Generates Next.js's route and page types (`next typegen`), then TypeScript. See Typecheck below | Node 24 | ~25 s |
| `npm run lint` | ESLint, no exclusions | Node 24 | ~45 s |
| `npm test` | Every `tests/**/*.test.mjs`, found recursively: `test:fast` and `test:db` together | Node 24 | ~1.2 min on 16 threads, ~11 min on 2 cores |
| `npm run test:changed` | What this branch and working tree need, and no more. See Choosing what to run | Node 24 | depends on the change |
| `npm run test:feature -- <name ...>` | The tests of one feature folder or file: `apple-music`, `auth/proxy-gates` | Node 24 | seconds |
| `npm run test:fast` | Every test that needs no database | Node 24 | |
| `npm run test:db` | Every test that runs on PGlite, the in-process PostgreSQL | Node 24 | |
| `node --test tests/infrastructure/migration-integrity.test.mjs` | The applied migration files still match their pinned hashes | Node 24 | seconds |
| `npm run art:medals:check` | Achievement artwork is complete, within budget and reproducible | Node 24 | seconds |
| `npm run build` | Production build (see Build below) | Node 24, the five placeholder variables | ~20 to 40 s |
| `npm run demo:check` | The public demo: its snapshot and tests; `-- --full` also builds it and drives a browser | Node 24 | ~30 s |
| `npm run test:auth` | Real GoTrue, PostgREST and Postgres on a throwaway Docker stack, plus the privilege (ACL) guard | Docker and Supabase CLI **3.5.0** (major 3) | ~4 min |

Run one file with `npm run test:feature -- infrastructure/migration-integrity`. To call Node directly, keep the environment guard
below on: `node --test --import ./tests/helpers/env/test-env-guard.mjs tests/<folder>/<file>.test.mjs`.

## Choosing what to run

While you work, run the feature you are changing. Before you finish, run `npm run test:changed`: it compares your branch and
working tree with `main`, says what it found, and runs what that needs. `-- --plan` only prints the choice.

| Level | What changed | Runs |
| --- | --- | --- |
| Trivial | Prose (`*.md` outside `supabase/` and `.github/`), or scripts proven to differ only in comments and visible JSX text | types, lint, fast |
| Standard | Application code, styles, assets, tests | also the database tests, and a production build unless only tests changed |
| High risk | Authentication, authorization, database, API routes and server actions, server-only code, input validation and uploads, the service worker, the demo boundary, dependencies, configuration, CI, security tests, safety nets and shared test code, and **any path without a rule** | everything, with `test:auth` and `demo:check -- --full` |

A release candidate always runs everything (`-- --release`). Before one, also run `npm run demo:check -- --full`, which builds the
public demo and drives it in a browser; CI does not. The rules are in `scripts/lib/test-selection.mjs`, and
`tests/infrastructure/test-selection.test.mjs` fails if a file that uses the service role, an API route or a server action is ever
rated lower. `test:changed` does not start `test:auth` or `demo:check` itself; it names them at the end.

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

Tests are organized by feature. `npm test` finds every `*.test.mjs` under `tests/`, so a new file needs no registration: put it in
the folder of its feature and name it after the behaviour, never after a milestone, phase or ticket. A file belongs to the
database suite when it, or anything it imports, loads PGlite; nothing has to be declared.

| Folder | Covers |
| --- | --- |
| `achievements/` | Catalogue, eligibility, achieved dates, historical reconciliation, secret badge revocation |
| `administration/` | Navigation, page conventions, audit log, invitations, Bulk Import, Artist, Group, Show and Venue Management, the release catalog, integrations and diagnostics, timestamps |
| `appearance/` | Colour themes, the appearance cookie, RSVP status colours |
| `apple-music/` | The client, artist links and matching, release matching, worker, management and card |
| `artists/` | The identity guard (no silent duplicates), Spotify linking |
| `auth/` | Session kinds, the session cookie, recovery boundaries, the proxy's gates |
| `community/` | Members, RSVPs, identities and profiles, the introduction |
| `import/` | The V1 historical import on a synthetic snapshot |
| `music/` | Release credits, an artist's recent releases |
| `recap/` | Recap calculations, stories and artwork |
| `shows-and-attendance/` | Home, attendance, expenses, tickets, series and calendar, the My Shows card, show artwork and export |
| `ui/` | Pages rendered in jsdom (`route-*`), search, navigation, metadata, install, focus and gestures |
| `demo/` | The public demo: engine, sessions, query conformance |
| `infrastructure/` | Safety nets: environment, Supabase and Blob guards, migrations, CI, test selection, image and cron boundaries |
| `db/` | `baseline.test.mjs` is **one** test that applies every migration to PGlite and runs about 1,800 checks; the checks of each feature are in `db/features/` and called from it. Add the checks of a new migration there |
| `helpers/` | Shared code that asserts no requirement: `env/` (the preloaded guard), `app/` (loading TypeScript, stubs for a feature's clients), `database/` (roles, members, the SQL adapter), `ui/` (jsdom, the route harness), `fixtures/` |
| `local-auth/` | The real-Auth harness (`npm run test:auth`, its own README), not part of `npm test`. `import-claim.mjs` and `import-session-loss.mjs` are separate manual PostgreSQL 17 checks of the V1 importer (`scripts/lib/v1-import/README.md`) |

Each test file is its own process and costs 2 to 5 s of loading, so add to the file of the behaviour unless it is hard to
navigate. `helpers/database/db-session.mjs` is the one place that switches a database role and sets the JWT claims for a check.
Importing a `helpers/app/*-stubs.mjs` file registers module hooks, so load the application modules under test after it. A test that
opens a PGlite must close it, and must not leave a long timer running, or the process stays alive after the last test.

### Where did a test go?

Suites used to be named after the milestone that introduced them. They were reorganized by feature from commit `5a69de4`, with no
test removed and every body kept. To read an original, use `git show 5a69de4:tests/milestones/<file>`; to find a test now, search
for its title, which changed only by losing a label such as `MAINT-20` or `20B`. Maintainers keep a file and case crosswalk with the
private project records; a later move, split, merge or removal of a test is added to it in the same change.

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

`.github/workflows/ci.yml` runs on pushes to `main`, on pull requests into it and on request (Actions, **Run workflow**). The checks run
as parallel jobs: `static` (types, lint, migration integrity), `tests-1` and `tests-2` (the test files, in two shares), `art` (artwork), `build`
(placeholders; it waits for the four jobs before it) and `real-auth` (Supabase CLI 3.5.0, `npm run test:auth`). Three checks are required
on `main`: `Vercel`, `Real-Auth suite (throwaway local stack)` and **`Types, lint, tests, artwork, build`, which is the gate job**: it waits for
the others, always runs, and passes only when every job succeeded and ran exactly what the plan owed it, down to the list of test files
(`scripts/lib/ci-checks.mjs`). A job that failed, was cancelled or skipped, a step that was owed and did not run, or a test file that no
shard ran fails it. Every job runs `node scripts/test.mjs ci-plan` itself and applies the levels above to a pull request; a step is left
out only when the plan succeeded and said `false` for it.

| Event | Runs |
| --- | --- |
| Pull request, trivial | types, lint, `test:fast`, migration integrity |
| Pull request, standard | also the database tests; the build unless only tests changed; artwork when artwork files changed |
| Pull request, high risk | everything, with the real-Auth suite |
| Push to `main`, manual run, a branch with `release` in its name | everything |
| The plan fails, or the event or comparison commit cannot be read | everything |

The plan step's log and the run summary say what was decided and why. CI does not run `demo:check`.
The Types step is `npm run typecheck`, the same command as above, with no extra environment.
### Test shards

`node scripts/test.mjs ci-shard <n>/2 <all|fast>` runs one of two shares of the test files. The split is made by recorded duration
(`scripts/lib/test-weights.json`, seconds per file, heaviest first into the lighter share), not by file count, and depends only on file
names and weights. A new test file needs no registration: it weighs the median until it is recorded. Each share reports the exact files it
ran, and the gate compares their union with the files the plan owes; nothing is counted instead of listed. Two shards is the limit while
`tests/db/baseline.test.mjs` and `tests/infrastructure/schema-equivalence.test.mjs` stay whole files: the longest file bounds a share.
To refresh the weights, read the "seconds per file" table in the log and summary of a CI run's test jobs (written by
`scripts/lib/file-seconds-reporter.mjs`) and update the JSON; stale weights only worsen the balance, never the coverage. Jobs are two
explicit jobs, not a matrix, because the jobs of a matrix share an output name and the last to finish would hide the other's file list.

Read-only permissions, no repository secrets, pinned actions, no hosted address (checked by
`tests/infrastructure/ci-workflow.test.mjs`, which also runs the plan step against sample changes). It does not deploy. The existing release workflow is unchanged.

## Before a deployment

1. Clean tree on the intended commit; `git status` shows nothing unexpected.
2. `npm run typecheck`, `npm run lint`, `npm test`, `npm run art:medals:check`, `npm run build` (restore `public/sw.js`).
3. `npm run test:auth` when a migration, a privilege, registration or Auth code changed (and always before cutover).
4. Migration changes: a new file only, never an edit; hash added to the integrity manifest in the change that records it
   as applied.

## After a deployment (smoke checks)

Signed out: a protected page sends the visitor to sign-in; a member API route answers 401, not 500; static assets and
the manifest load. Signed in as a test member (never a real member's data): Home, a show page, My Shows, Badges,
Recap and Settings render; one harmless write (an RSVP toggle on a test show) succeeds and can be undone; the browser
console shows no new errors. Then check the host's logs for errors in the first ten minutes. A Vercel rollback does not
reverse database changes.
