# Database baseline, revision r2

Three SQL files install the complete application schema into an **empty** database: a fresh production, local resets, CI and the real-Auth
suite. They hold the schema of version 2.2.0. They replace revision r1 and the 55 migrations that followed it (`20261213120000` to
`20270102000000`), which are kept unchanged in `supabase/migration-archive/baseline-r1/`.

**A database that already exists never runs these three files.** It keeps its history and receives only the migrations it lacks, archived ones
included; the planner below lists them.

| Order | File | Contents |
| --- | --- | --- |
| 1 | `20270103000000_baseline_r2_schema.sql` | Extensions, the `private` schema, types, tables with keys, foreign keys and indexes, row-level security switched on per table, the three initialization rows. |
| 2 | `20270103000100_baseline_r2_logic.sql` | Functions, RPCs and triggers (including the application-owned triggers on `auth.users` and `auth.identities`), and the one view. In an order in which each finds what it calls. |
| 3 | `20270103000200_baseline_r2_security.sql` | Privileges and row-level security policies. |

The files are separate because they have a real dependency order and different readers: structure, behaviour, and the security surface that
is reviewed on its own.

Apply all three, in order, before the application connects. File 1 refuses to run unless the database is empty. A database that stops
part-way is never exposed, and this does not rest on row-level security (tables are created with it enabled and no policy exists before file 3,
but it does not restrict TRUNCATE, REFERENCES, TRIGGER or MAINTAIN, and the service role bypasses it). Each of files 1 and 2 revokes, inside its
own transaction, every privilege on every object it created from every API role and from PUBLIC, whatever default privileges the platform
applied to them:

- file 1 revokes the private schema as soon as it is created, then every privilege on every table and sequence it created and on the functions
  that table constraints call (the objects are named, never "everything in public", so a platform object in public keeps its privileges);
- file 2 revokes every function and view it created (public ones by name, functions of `private` by schema);
- file 3 revokes and grants again, so the finished privileges are exactly what it states and do not depend on the platform's defaults.

`tests/infrastructure/baseline-install-safety.test.mjs` measures the effective privileges (a grant to the role, through membership or to PUBLIC;
table, column, sequence, function and private-schema privileges; `anon`, `authenticated`, `service_role`) after each file under the hosted
defaults, the local-stack defaults and a hostile variant (every default privilege, on any schema, and usage on new schemas); after files 1 and 2
the answer must be nothing at all, and the finished installation must be identical under all three.

## What the baseline does not contain

- Members, administrators, invitations, historical (V1) data, credentials, deployment identity tokens, environment-specific secrets.
  Historical data import is a separate, later step.
- Supabase-managed configuration: the Before User Created hook binding, Auth settings, Data API exposure and similar dashboard or
  management-API settings. The application schema requires them; the production setup steps apply them.
- The archived calendar-subscription objects and the development-only `_v1_import_backup` schema (accepted exclusions).
- The schedule of the background jobs (`pg_cron`, `pg_net` and the secret they send). It is set up by hand on production, never by a migration.
- The switch of an optional feature that is off: a missing row reads as off.

## Initialization rows

Exactly three rows exist after installation, and no other table holds data:

| Table | Row |
| --- | --- |
| `private.registration_policy` | `mode = 'invite_only'` |
| `private.badge_input_epoch` | `epoch = 1`, the value the historical chain leaves an empty installation at |
| `private.apple_music_release_matching` | matching disabled |

## Lineages and who runs what

A database's migration history is one **lineage** followed by incremental migrations. `lineages.json` declares them; the classifier is
`scripts/lib/migration-lineage.mjs`.

| Lineage | Versions | Used by |
| --- | --- | --- |
| `chain-001` | the 41 historical migrations, archived unchanged in `supabase/migration-archive/chain-001/` | no live database since 2026-12-12; kept for history and the equivalence comparison |
| `baseline-r1` | three files (`20261211150000` to `20261211150200`), archived with the 55 migrations it was followed by in `supabase/migration-archive/baseline-r1/` | production, hosted development (rebuilt on it on 2026-12-12) and every installation made before r2 |
| `baseline-r2` | the three files above | every new database |

All lineages reach the same application schema. The comparison is made by the schema-equivalence tooling. Policy `chain-001-vs-baseline-r1` has one
intentional difference: four `artists` constraints that the chain added `NOT VALID` are created validated on an empty database (identical for
every new row). Policy `baseline-r1-folded-vs-baseline-r2` has none.

Incremental migrations that come after the newest baseline apply to a database of every lineage. A database of one lineage never runs another
lineage's files; the migrations r2 folded (`folded` in `lineages.json`) belong to the older lineages and are never applied to an r2 database. Do not assume two databases share a version list; compare lineage plus
incrementals.

## Applying migrations

The supported procedure for each lineage. `supabase/diagnostics/migration-state.sql` is a read-only probe (it prints whether the database
holds any application object, then the registered versions); `scripts/check-migration-history.mjs` reads that output and prints the plan.
Nothing here connects to a database by itself, and a remote operation keeps the approvals that govern it (`AGENTS.md` section 4, the
production target authorization): the plan decides *what* may be applied, never whether you may apply it.

```
set -o pipefail
psql "<connection>" -X -At -v ON_ERROR_STOP=1 -f supabase/diagnostics/migration-state.sql | node scripts/check-migration-history.mjs -
```

The probe is one statement and ends with a closing line that counts the versions it printed (`state:`, `version:` lines, `probe:complete
versions=<n>`). The planner **fails closed**: it refuses an answer that is empty (a failed connection or query prints nothing on standard output),
cut off (no closing line, a count that does not match, no final line break), malformed (an unknown or blank line, a message mixed in, a version
that is not 14 digits) or contradictory (two states, a repeated version). It never reads a failed probe as an empty database or an empty history.
`set -o pipefail` and `ON_ERROR_STOP` additionally make the shell report the failure of `psql` itself. The probe input `-` is not combined with
`--state` or versions on the command line.

| The database | The plan | What you apply |
| --- | --- | --- |
| Empty: no history, no application object (a new database) | `install-baseline` | the three `baseline_r2` files in order, then every incremental migration after them |
| Any lineage, plus the first *k* incremental migrations of its path | `apply-incremental` | the incremental migrations it lacks, in order, and nothing else. A file that is not in `supabase/migrations/` is in `supabase/migration-archive/baseline-r1/` |
| The same, with nothing missing | `up-to-date` | nothing |
| Anything else | refused, with the reason | nothing: stop and ask |

After applying, register every applied version in the migration history (the CLI does; a manual apply inserts the row), run the probe
again (`up-to-date` is expected) and, where an authorization record names an application schema digest, capture and compare the catalog
(`scripts/schema-equivalence.mjs`).

Read the plan before the first file and again after registration, not between the files. Part-way through an installation the planner
refuses whatever it is shown: application objects with no history before any version is registered, a *partial* installation once one or
two are. That refusal is expected while the same session continues with the next file; it is what stops a later session from resuming an
unfinished installation (Recovery, below).

Per target:

- **Local development, CI and the test suites** install the files in `supabase/migrations/` (`supabase db reset`, `npm test`, `npm run test:auth`).
- **Hosted development** is lineage `baseline-r1` (rebuilt from the three files on 2026-12-12) and receives incremental migrations only,
  by the recipe in `DATABASE.md` section 3 (never `supabase db push`, never the baseline again); every remote step needs its own approval
  (`AGENTS.md` section 4).
- **Production** is lineage `baseline-r1` with its 55 migrations. Like hosted development it receives incremental migrations only, each with its
  own approval, and is never moved to r2.
- **A fresh production** (a new project) is lineage `baseline-r2`: the three files, then the incremental migrations after them. A data backup is
  restored into a database that holds **the versions of the backup**: for a backup of production that is r1 and its migrations, from the archive.

**Refused, and where it is enforced.** The planner refuses every history that is not one lineage followed by incremental migrations in
order: a *mixed* history (versions of two lineages, or a folded migration on an r2 database), a *partial* installation (one or two baseline files), a *missing* or *unexpected*
version (including a version this checkout does not have), a gap or an *out-of-order* incremental migration, a history with no schema
(the database was emptied or replaced) and an *unknown* lineage. A baseline is never applied to a populated database: with no history but
application objects the planner refuses, and file 1 itself refuses (any relation in `public`, or the `private` schema) whatever tool applies
it. Files 2 and 3 refuse a repeat or an out-of-order run on their own (a missing schema, existing functions, existing policies); every
refusal leaves the database as it was, because each file is one transaction.

## Line endings and function bodies

A function body is stored byte for byte, so a carriage return in the text reaches the database. Two things stop it (DR-144):

- The migration files are LF (`.gitattributes`), and `tests/infrastructure/migration-carriage-returns.test.mjs` fails on a file that holds a
  carriage return. The hosted apply script refuses such a file too, because its bytes no longer match the pin.
- A paste into the SQL editor can add carriage returns to a clean file (that is how MIG-061 reached `V2 Prod`), so only the database can
  see it. **Every new incremental migration ends with the block in [migration-guard.sql](migration-guard.sql), unchanged, just before its
  `commit;`.** It refuses the whole transaction when a function written by that transaction holds a carriage return. The test above requires
  the block in every incremental migration after `20261216100000`; earlier files are pinned and stay as they are, so apply them with the
  script rather than by pasting.

## Waiting for a lock

**Every new incremental migration starts with `set local lock_timeout = '5s';`, directly after `begin;`.** A statement that waits longer than
five seconds for a lock ends the migration with `canceling statement due to lock timeout` (SQLSTATE 55P03). Without the limit it would wait as
long as the transaction in its way, and every later request for that table would wait behind it.

- It limits each wait for a lock, not the migration: a statement that is working may take as long as it needs. Set no `statement_timeout`.
- `local` ends with the transaction, so nothing else is affected. The refused file is one transaction and leaves nothing behind.
- The same file can be applied again once the transaction in its way has ended. Do not raise the limit or edit the file.

`tests/infrastructure/incremental-migrations.test.mjs` requires the line in every file that is not pinned yet; pinned files stay as they are.

## Integrity pins

Three classes of migration file are pinned (SHA-256 of the text with LF line endings), each in its own test, so that none is ever edited to make
room for another:

| Class | Pinned in | Rule |
| --- | --- | --- |
| The 41 archived historical migrations (`chain-001`) | `tests/infrastructure/migration-integrity.test.mjs` | Immutable. Exactly 41 pins; the test reads the archive. Never extended. |
| An accepted baseline revision (`baseline-r1`, `baseline-r2`: three files each) | `tests/infrastructure/migration-lineage.test.mjs` | Pinned when the revision is accepted; a new revision gets its own set. |
| Incremental migrations (version after the first baseline revision's last file; archived when a later revision folds them) | `tests/infrastructure/incremental-migrations.test.mjs` | One line per file, added for the final, locally accepted file in the commit that is applied to hosted development. The line stays when the file is archived. |

A new incremental migration is a new file after the last one; it needs no pin while it is only local. Once it is final and accepted locally, `node
scripts/migration-pin.mjs supabase/migrations/<file>.sql` prints its line, which is added to `PINNED_INCREMENTAL` (nothing else is touched) in the
commit that is then applied to hosted development: the apply script refuses a file that is not already pinned. The
check then fails if a pinned file is modified, renamed, renumbered or deleted, if a file is inserted with a version before a pinned one, if two
files share a version or a name is malformed, or if a pin names a baseline or historical file. The test demonstrates this on a synthetic future
migration in a temporary directory; no synthetic migration is kept in the repository.

## Recovery

- A file fails part-way: it is one transaction (`begin;` ... `commit;`), so a failing file leaves nothing of itself behind; this is tested
  with an injected failure at the end of each file, the worst case, on PGlite and on a PostgreSQL 17 Supabase stack. Fix the cause and
  re-run **that file** within the same installation (the earlier files stay applied), or recreate the empty database.
- An installation that was abandoned between files (the history lists one or two baseline versions) is a *partial installation*. The
  planner refuses to continue it in a later session, because nothing proves what state the unfinished installation is in. The database
  was empty, so the supported recovery is to recreate it empty and install again; nothing is lost. Until then it exposes nothing (above).
- A file was applied twice: it refuses and changes nothing (file 3 by the policy that already exists).
- Never edit an accepted baseline file. Fix forward with an incremental migration; a new baseline revision follows the rolling baseline
  convention (below).

## Layout

`supabase/migrations/` holds the three files of the newest revision and, after them, only incremental migrations. Everything older is in
`supabase/migration-archive/`, unchanged, still pinned, each folder with a manifest, checksums and traceability: `chain-001/` (41 files) and
`baseline-r1/` (58 files: r1 and the 55 migrations r2 folded). Tests find a file by its name wherever it lives
(`tests/helpers/database/migration-source.mjs`). `ST_MIGRATION_SOURCE` chooses what a test database is built from: `active` (the default:
`supabase/migrations/`), `chain`, `baseline`, or a folder. `ST_MIGRATION_SOURCE=supabase/migration-archive/baseline-r1` builds the database
production has.

## Rolling baseline convention

From **V2.1.0**, every **minor and major** version release is a baseline consolidation checkpoint (DEC-582). **Patch releases** keep their
separate incremental migrations. Routine consolidation happens only at these milestones; a consolidation outside them needs the
owner's explicit approval.

1. **During development** each change is a small, focused forward migration in `supabase/migrations/`, after the current baseline.
2. **At a checkpoint**, after the release is closed and before the next feature cycle begins, the incremental migrations
   accumulated since the current revision are folded into the next one (`r2`, ...), in the same three files: **schema, logic, security**.
   Superseded definitions and intermediate steps disappear from the fresh-install files. If no database change has accumulated, the
   current revision is retained.
3. **The originals are preserved unchanged.** The folded incrementals and the superseded baseline files move to
   `supabase/migration-archive/<lineage>/` with a manifest, checksums and traceability, and stay pinned; `lineages.json` declares the
   new lineage and what it supersedes.
4. **Existing databases** receive only the incrementals they lack, archived ones included, and never another revision's baseline files.
   A refresh never resets a production database, loses data, edits an applied migration or rewrites applied migration history.
5. **Verification** at every checkpoint:
   - schema equivalence: a fresh install of the new baseline against the previous baseline plus the incrementals
     (`node scripts/schema-equivalence.mjs compare`, new policy in `scripts/lib/schema-equivalence/policies.mjs`), with the same
     initialization rows;
   - a fresh installation from an empty database;
   - the upgrade of an existing database that holds none, some and all of the folded incrementals, with its data preserved;
   - regression compatibility: the same behavioural suites pass against both builds.

### Tooling

Revision r2 was made with it from the 58 files of version 2.2.0.

- **Declaration.** `supabase/lineages.json` lists the lineages in history order. A baseline revision that a later one supersedes names its
  `archive` directory and, under `folded`, the incremental migrations (versions and files) it absorbed; the later revision names what it
  `supersedes`. `validateLineages` (tested) refuses a declaration whose versions are not strictly increasing or whose archive is missing.
- **Upgrade planning.** A database of any lineage needs the incrementals folded by every revision from its own onward, then those still in
  `supabase/migrations/`. `scripts/check-migration-history.mjs` classifies and plans on that rule, names archived files like any other, and
  refuses a mixed, partial, skipped or out-of-order history as before. A fresh database installs the newest revision and the incrementals after it.
- **Integrity.** An accepted revision's three files are pinned in `tests/infrastructure/migration-lineage.test.mjs` (`BASELINE_PINS`, one set
  per revision). A folded incremental keeps its line in `incremental-migrations.test.mjs`; the test reads it from the archive. Each archive
  has `MANIFEST.json`, `SHA256SUMS` and `TRACEABILITY.md`, checked by `verifyArchive`. The hosted apply script finds a pinned archived file.
- **Generator.** `node scripts/generate-baseline.mjs generate` reads the catalog (`supabase/diagnostics/baseline-catalog.sql`) of a
  scratch database that holds the current revision plus every incremental and writes the next revision's three files into a new directory;
  `archive` copies the superseded files and the folded incrementals with their records. The generator refuses anything it cannot write
  (materialized views, generated columns, default privileges in `private`, a function that keeps the default privileges, unexpected rows). Function
  bodies are the database's own text, and privileges are granted in the order the database stores them. The notes authors wrote above a function, view, table, index, trigger or policy (locking order, why a
  function runs as its owner) are read from the files in `--from` and written above the same definition, oldest first; a note from an incremental
  starts with that file's version. Area headings, the introduction of a migration and notes above anything else stay in the archive. The
  committed files must come from a PostgreSQL 17 target (a local Supabase container); `tests/infrastructure/baseline-generator.test.mjs` proves
  the round trip on PGlite.

At a checkpoint (after a minor or major release is closed): build a scratch local database from the current revision and every
migration after it, and run `generate`; run `archive`; move the superseded revision and the folded incrementals into `supabase/migration-archive/<lineage>/` and the
new files into `supabase/migrations/`; declare the revision and its `folded` list in `lineages.json`; add its pin set to `BASELINE_PINS`; run the
verification above (equivalence, fresh install, upgrade from the previous revision with none, some and all folded incrementals, real Auth).
The install-safety and equivalence tests read the newest revision from `lineages.json`; what they expect of each revision by name (the pins, the
functions anon may call, the views) gets an entry for the new one in that change.

## Reading the SQL without the private documentation

Comments name decisions by identifier (DEC, MIG, SEC, B, BD). The identifiers are stable; the rationale behind each lives in the project
documentation's database decision index. The files keep short comments for structure, non-obvious logic, security invariants and
concurrency; `COMMENT ON` statements are database metadata and are all kept.
