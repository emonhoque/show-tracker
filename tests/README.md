# Testing guide

Everything here is synthetic. The automated suite never needs, and refuses to use, a hosted database, a real key or a
third-party service. Real member data and credentials never belong in this directory.

## Commands

| Command | What it checks | Needs | Time |
| --- | --- | --- | --- |
| `npm run typecheck` | Generates Next.js's route and page types (`next typegen`), then TypeScript. See Typecheck below | Node 24 | ~25 s |
| `npm run lint` | ESLint, no exclusions | Node 24 | ~45 s |
| `npm test` | Every `tests/**/*.test.mjs`, found recursively: `test:fast` and `test:db` together | Node 24 | ~1.2 min on 16 threads, ~11 min on 2 cores |
| `node scripts/test.mjs quick` | The development loop: types, ESLint on the changed files only, and the tests that name them. Never evidence | Node 24 | ~10 s to 1 min |
| `npm run test:feature -- <name ...>` | The tests of one feature folder or file: `apple-music`, `auth/proxy-gates` | Node 24 | seconds |
| `npm run test:changed` | What this change needs, measured from the newest verified checkpoint (else `main`), and no more. See Choosing what to run | Node 24 | depends on the change |
| `node scripts/test.mjs record auth -- <command>` | Runs a command that ends in `npm run test:auth` (or `demo:check`) and records the result for this exact tree | as that command | |
| `node scripts/test.mjs evidence` | What has passed on this exact tree, and what the whole change still owes. Exit 1 when it is not enough | Node 24 | instant |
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

The policy (which check for which stage, who repeats what, what a report must contain) is `docs/operations/TESTING-AND-VERIFICATION.md` §2; this
section says how the commands behave.

**While you work**, run what the code you touched needs and nothing wider: `node scripts/test.mjs quick` (types, ESLint of the changed files,
the tests that name them, and the tests that hold a rule for every route, page or component; one to two minutes) or `npm run test:feature -- <name>`. Run
`quick` before a complete run too: complete runs have failed on those rules, and each such failure costs a second one. After a failure rerun only the failed file; `test:fast`, `test:db` and
`test:feature` print the files that failed and the command for rerunning just them.

**When a piece of work is complete**, run `npm run test:changed` once, on the final tree. It prints two classifications and what it trusted:

```
Cumulative vs main: high (100 files)
Incremental vs checkpoint ec6d7f8: standard (19 files)
Checkpoint trusted: an ancestor of HEAD with this very content on a clean commit; passed there: types, lint, fast, db, art, build, auth; same Node 24, ...
Carried forward from it (this change owes them no more than it did): art, auth
```

`-- --plan` prints this without running anything. A suite the checkpoint has no result for is still run, so a small change after a verified
high-risk one never drops real Auth, the artwork check or the demo check that the whole change owes. `-- --no-checkpoint` and `-- --release`
measure from `main`; a release candidate is everything but unchanged artwork. `main` means `origin/main` when the local branch is older, and an option the
runner does not know is refused. For a commit that is already on GitHub it names `trust-ci`, which records CI's run instead of repeating it. `-- --base <commit>` must name a verified ancestor, otherwise `main` is used.

| Level | What changed | Runs |
| --- | --- | --- |
| Trivial | Prose (`*.md` outside `supabase/` and `.github/`), or scripts proven to differ only in comments and visible JSX text | types, lint, fast |
| Standard | Application code, styles, assets, tests | also the database tests, and a production build unless only tests changed |
| High risk | Authentication, authorization, database, API routes and server actions, server-only code, input validation and uploads, the service worker, the demo boundary, dependencies, configuration, CI, security tests, safety nets and shared test code, and **any path without a rule** | everything, with `test:auth` and `demo:check -- --full` |

The levels are unchanged. The rules are in `scripts/lib/test-selection.mjs`, and `tests/infrastructure/test-selection.test.mjs` fails if a
file that uses the service role, an API route or a server action is ever rated lower. `test:changed` does not start `test:auth` or
`demo:check`; it names them, and `record` runs them and keeps the result (the command must end in the real check, so a wrapper such as the
heavy lock may come first). On the homelab `show-tracker-test-auth` tests the main checkout, so `record` does not accept it from a linked worktree.

### Failures, and the verification ledger

After a failure, `test:changed -- --only <step,...>` runs just those steps (`types lint fast db art build`) and `-- --from <step>` continues
from one; both are for the fix loop and never complete a verification. A plain `test:changed` skips every step that already passed on this
exact tree, and runs the fast and database tests as one pool (the same files and guard: measured 299 s against 328 s as two pools on the homelab, two runs each, 1,411 tests either way). Real Auth has no per-check rerun: its checks share one stack and state, so a filter would test something else; keep the stack
with `npm run test:auth -- --keep` to investigate, and give a fix one full run.

Every run appends a line to `show-tracker-verification.jsonl` in the git directory (shared by all worktrees of the clone, never committed,
at most 400 lines). A line says which tree (the content of the working tree, so a dirty tree is never taken for its commit), which steps
passed or failed in how many seconds, the plan, the checkpoint and the environment (Node, platform, lock file, TypeScript, Next.js, ESLint).
A result is reused only for the same tree and the same environment, for 14 days, when the step ran as a whole suite and the run was not
disturbed by an edit. A delta run carries its checkpoint's other steps forward only when its own plan passed. `node scripts/test.mjs
evidence` prints it (`--log` lists the last runs); `trust-ci [<commit>]` records a CI run after checking that it is the CI workflow, on
this commit, with every required job and step green and not skipped, and that a pull request run tested this content (its base is in the
commit's history). It is the one command that uses the network, through `gh`, and only when asked; CI never runs the demo check.
The ledger protects against honest mistakes. CI on the pull request and the release candidate are the independent checks.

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
| `notifications/` | The notification engine, show-change and reminder consumers, the job, quiet hours and choices, the Web Push adapter and routes, the service worker's push handlers, the Notification Center and Settings → Notifications |
| `recap/` | Recap calculations, stories and artwork |
| `shows-and-attendance/` | Home, attendance, expenses, tickets, series and calendar, the My Shows card, show artwork and export |
| `studio/` | Ticket stubs and dream festivals: documents, saving, and that released designs are drawn as they were |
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
  on exit, including after a failure; it also removes any leftover of itself before it starts. `ST_AUTH_SLOT=<n>` gives a run its own
  project id, port block and folder, so independent runs can be active at the same time (`tests/local-auth/README.md`).
- **Real-Auth targeting.** `tests/local-auth/localreg.mjs` refuses any address except its slot's API address (`127.0.0.1:54421` in slot 0), never reads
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
group ran fails it. Every job runs `node scripts/test.mjs ci-plan` itself and applies the levels above to a pull request; a step is left
out only when the plan succeeded and said `false` for it.

| Event | Runs |
| --- | --- |
| Pull request, trivial | types, lint, `test:fast`, migration integrity |
| Pull request, standard | also the database tests; the build unless only tests changed; artwork when what it is drawn from changed |
| Pull request, high risk | everything, with the real-Auth suite; artwork as above |
| Push to `main` of a tree its pull request proved (below) | nothing again; the gate names the run that proved it |
| Any other push to `main`, manual run | everything |
| A branch with `release` in its name | everything; artwork as above |
| The plan fails, or the event or comparison commit cannot be read | everything |

"What it is drawn from" is `ART_INPUTS` in `scripts/lib/test-selection.mjs` and the versions of the drawing library.
**A push to `main` reuses the pull request's proof** (`scripts/lib/ci-reuse.mjs`) only when all of this holds: one merged pull request
ends in the pushed commit; its newest CI run succeeded, is at most 14 days old, ran every suite (only unchanged artwork may be left
out) and tested exactly the pushed tree; and both GitHub checks of that run succeeded. On any doubt everything runs. `trust-ci` does
not accept such a push run: trust the pull request's commit, whose tree is the same.
The plan step's log and the run summary say what was decided and why. CI does not run `demo:check`.
The Types step is `npm run typecheck`, the same command as above, with no extra environment.
### Test groups

`node scripts/test.mjs ci-group <n>/2 <all|fast>` runs one of two shares of the test files. The split is made by recorded duration
(`scripts/lib/test-weights.json`, seconds per file, heaviest first into the lighter share), not by file count, and depends only on file
names and weights. A new test file needs no registration: it weighs the median until it is recorded. Each share reports the exact files it
ran, and the gate compares their union with the files the plan owes; nothing is counted instead of listed. Two groups is the limit while
`tests/db/baseline.test.mjs` and `tests/infrastructure/schema-equivalence.test.mjs` stay whole files: the longest file bounds a share.
To refresh the weights: `gh run view <run id> --log > run.log`, then `node scripts/test.mjs weights run.log` (each file's seconds plus
one for the start of its process). Stale weights only worsen the balance, never the coverage. Jobs are two
explicit jobs, not a matrix, because the jobs of a matrix share an output name and the last to finish would hide the other's file list.

### Verification timing and cold runs

Local verification prints the elapsed time for each command and saves it in the ledger. On Windows, the full commands with a measured
reference warn when they take longer than the reference by more than 30% and 15 seconds. The fast and database suites share a measurement
when they run in one process pool. The warnings leave the check result unchanged.

`node scripts/test.mjs trust-ci` records the elapsed and job times and reports the duration of each successful timed step. The two test
groups each contain both fast and database files. Read their individual times in the CI output or in the ledger's CI timing record.
The command warns on a large increase over the measured CI elapsed time.

For verification without reusable caches, use a clean checkout and an empty npm cache directory. Run the release checks with
`node scripts/test.mjs changed --release --fresh` and set `ST_TEST_NO_DB_TEMPLATE=1` so each database test section that needs a
fresh installation applies the entire migration chain. Record real Auth and the full Demo check separately as usual. Keep the
checkout and dependency cache paths with the timing evidence.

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
