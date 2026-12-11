# V1 historical import pipeline (WP-10)

Carries a verified V1 snapshot into the V2 schema. **It runs only against isolated local databases.** It never reads or writes V1,
never connects to a hosted project, and refuses any connection string (exit code 3). Loading a production database needs a
separately reviewed executor (see the cutover runbook); do not point this tool at one.

## What it does

1. **Intake, fail closed.** Every required input (`EXPORT-LOG.txt`, `full-backup/roles.sql`, `schema.sql`, `data.sql`, and the
   other files the export contract lists) must be in `MANIFEST.sha256`; duplicate or conflicting entries, paths that escape the
   snapshot, and links or junctions are refused; each file is opened once, hashed and parsed from the same bytes, so a file that
   changes after checking is never consumed. Unlisted files are reported, never read. The parser reads the `pg_dump` COPY text
   against a typed source contract (18 public tables) and stops on any unmapped table or column, a missing column, an unknown
   enum value, a malformed id, unexpected Auth or storage data, an integer outside the safe range, or a JSON number that cannot
   be represented exactly. A missing COPY block is **never** an empty table: the accepted export writes an (empty) block and a
   `Data for Name` header for every table and ends `data.sql` with the completion marker, and anything else (a missing block, a
   truncated file, `INSERT` statements, invalid UTF-8) stops the run. The snapshot is only read; its `data.sql` is never replayed.
2. **Transform.** A deterministic plan: derived ids are UUIDv5 from a fixed namespace, so the same snapshot always gives the
   same plan digest.
   - Venues follow MIG-030 grouping (case and spacing; a different city never merges; placeholders such as "TBA" get no venue).
   - Lineups follow MIG-029: an exact 22-character Spotify id links; an untracked id gets an inactive identity; **names never
     match**; entries without an id stay unresolved.
   - Ownership stays as V1 text (`legacy_user_name`, `user_id` null). No account, email or association is created.
   - **V1 awards (`user_badges`) are excluded.** They are recomputed by the V2 evaluator when a member's verified claim is
     reconciled; historical awards are silent.
   - Discord history is carried as it is. The RSVP sync triggers are disabled for the load and the retired function body is
     checked beforehand. Rounded Discord ids are not reconstructed.
3. **Load.** One transaction in one database session. It takes a share-row-exclusive lock on every table it writes (so a second
   importer waits and is then refused), re-checks the target identity and emptiness **inside** the transaction, runs the generated
   script (`private.audit_begin_import`, selected triggers disabled and re-enabled, `sync_billing_entry_ids()`,
   `seed_legacy_identities()`), and then runs the **mandatory verification before COMMIT**. Any failure, or any missing or
   malformed evidence, rolls the whole import back. A dry run executes the identical steps and always rolls back.
4. **Verify.** One verifier (`verify.mjs`) serves both moments, so the rules exist once: **V-01 to V-15** (counts and per-table
   digests; exact column values by `EXCEPT ALL` against the plan; no awards; no trigger side effects; foreign keys by schema and
   relation identity; lineup and billing alignment; exact venue mappings against the plan and approved decisions; the exact
   identity set, ten historical identifiers of which nine bear ownership; legacy identities unclaimed; secret-badge definitions
   untouched; exactly one import audit event; exact preserved presale state; derived artist, tracked-status and lineup data;
   trigger states restored). `verify` runs it again read-only in a fresh session; the checks that need the pre-import baseline
   (V-09, V-11, V-15) are reported as **not evaluated** there rather than passed. A failure after commit is reported as
   "committed, investigate", never as a rollback.

## Commands

```text
node scripts/v1-import.mjs inventory --snapshot <dir>
node scripts/v1-import.mjs plan      --snapshot <dir> [manifests] [--out <dir>] [--private-out <dir>]
node scripts/v1-import.mjs preflight --snapshot <dir> --target docker:<container> --expect-target-id <id>
node scripts/v1-import.mjs dry-run   --snapshot <dir> --target ... --expect-target-id <id> [manifests]   (loads, verifies, rolls back)
node scripts/v1-import.mjs load      --snapshot <dir> --target ... --expect-target-id <id> [manifests] --commit
node scripts/v1-import.mjs verify    --snapshot <dir> --target ... --expect-target-id <id> [manifests]
```

Arguments are strict. Flags (`--commit`, `--allow-fixture`) take no value, so `--commit false` is refused rather than read as
consent; unknown, repeated, contradictory or value-less options are refused; `load` without `--commit` is refused. Exit codes:
`0` only for a committed and independently verified load, a dry run whose rollback was confirmed, or a passing read-only check; `1` usage error, or a failure that was rolled back with the rollback proved clean (failed verification, **a COMMIT the database rejected**, a lost session before COMMIT: a retry is safe), `2` preflight stopped the run, `3` target
refused, `4` **committed but the independent verification failed: investigate**, `5` the rollback left state behind (do not use
the target), `6` **the outcome is not known** (the connection ended while COMMIT was awaiting confirmation, or a lost session could not be settled, the rollback check could not be completed, or the result was unknown or contradicted itself): never retry; establish the actual database state first. The mapping is explicit and exhaustive per status (`scripts/lib/v1-import/outcome.mjs`); a passed verification alone is never success, and anything unrecognised fails closed. An unexpected failure that carries a rollback check is classified by it: state left behind is `5`, a check that could not be completed is `6`. `7` means the run **succeeded** (exit 0 would have been returned) but its evidence could not be printed or written: the outcome stands, keep the terminal log, never rerun a committed load, regenerate evidence with `verify`. Every other established code is kept when evidence output fails (a COMMIT that happened is never reported as an ordinary failure). Terminal output never carries names, addresses, SQL text or credentials; an unexpected error prints its class and
SQLSTATE only, and detail goes to `--private-out` (which must be outside the repository or under its git-ignored `.local`).

Manifests: `--artist-decisions`, `--venue-decisions`, `--member-mappings`, `--artist-report` (a cross-check against the
reconciliation report). Terminal output and `--out` are sanitized (counts, digests, rule names). Anything that carries names goes
only to `--private-out`. Keep the snapshot and every manifest outside Git.

**Session safety.** Every statement of the load transaction runs in the one session that opened it, verified at BEGIN (backend pid and start time). If that session ends, nothing is sent to another one: the importer reconnects explicitly (never inside a transaction; container identity checked again), waits for the old backend to disappear, and reads the audit event written inside the same transaction to establish whether it committed. Each run has its own attempt id, appended to the audit label (`<pipeline> snapshot <fp> plan <digest> attempt <id>`), so a run recognises only its own audit event; the script digest identifies the deterministic load content and does not include the attempt id. An interrupted run that finds another importer's commit (same plan) is not credited with it and reports the target as changed (exit `5`). A rollback is compared with the baseline captured before the load; it is not reported as restoring the original state without that comparison. The result separates *confirmed commit*, *confirmed rollback* (retry allowed, target proven pristine) and *outcome uncertain* (no retry). An exception while verifying an already-committed load is reported as a committed import to investigate (exit 4), not as a failed run.

**Targets.** `pglite:*` (tests) or a Docker container named `supabase_db_st-p9-import`, `supabase_db_st-p9-integration` or `p9imp-*`. Every database command,
`verify` included, first checks that the Docker engine is local (no remote `DOCKER_HOST` or context, no TLS endpoint) and that the
container is the named, running Supabase Postgres image of the expected project. The `psql` session is started with every `PG*`
client variable removed and an explicit local socket, user and database, so the environment cannot redirect it. A Docker target
must carry `alter database postgres set show_tracker.import_target = '<id>'` (set by `supabase_admin`) and be run with the same
`--expect-target-id`. PGlite 0.6 reports PostgreSQL 19, not 17; it is accepted only as a test engine, with a warning. Real targets
must be PostgreSQL 17. There is no connection-string executor and no hosted allowlist entry.

**Decisions.** A manifest decision is applied only when its `status` is `approved` and it carries `approved_by` and a valid
`approved_at`. `proposed` decisions are reported and never applied. An approved decision must carry the `snapshot_fingerprint` of the snapshot
being imported: a missing fingerprint is not the same as a matching one, and a mismatch invalidates the decision. A manifest
marked `fixture: true` is refused unless `--allow-fixture`. A stale billed name is refused. An artist decision can never replace an
entry that already has an exact Spotify identity; repeated-name acknowledgements must match the actual repeated entry; venue
mappings must name existing groups and may not conflict, chain or form a cycle; member mappings carry an
`invitation_email_ref`, never an address or account.

**Reruns.** The import tables must be empty at preflight, so a second load is refused before it writes anything.

## Safety checks before any write

PostgreSQL major; target id; required functions; **the retired RSVP sync functions are verified to be no-ops by their catalog
definition, not by a source comment**; column drift on the loaded tables; every trigger on a written table classified
(`TRIGGER_DISABLE` or `TRIGGER_KEEP` in `load-script.mjs`), otherwise the run stops; enum values; empty target; clean private
import state and no earlier import event. All of it is checked again inside the load transaction after the locks are taken.

## Adding a table or column

Update `source-contract.mjs`, `transform.mjs` (plan), `load-script.mjs` (`LOAD_COLUMNS`), `verify.mjs`, the synthetic fixture
(`tests/helpers/fixtures/v1-snapshot.mjs`) and the tests in `tests/import/`. A target column that is NOT NULL without a default and
not loaded stops preflight on purpose.

## Tests

`node --test --import ./tests/helpers/env/test-env-guard.mjs tests/import/*.test.mjs`: `v1-import.test.mjs` (pipeline, synthetic
data), `v1-import-intake.test.mjs` (fail-closed snapshot intake), `v1-import-verification.test.mjs` (damage injected after the
load and before verification: detected, nothing committed, every table, audit record and trigger restored, a clean import
afterwards), `v1-import-cli.test.mjs` (strict arguments, target refusal, manifests, sanitized output) and
`v1-import-achievements.test.mjs` (the import, a claim, the reconciliation and a live award together). Nothing in Git reads
real data. `tests/local-auth/import-claim.mjs` (not part of `npm test`) runs the same story on a real PostgreSQL 17 Supabase
stack with real Auth: `node tests/local-auth/import-claim.mjs --workdir <dir> --container supabase_db_<project> --api
http://127.0.0.1:<port> --mail http://127.0.0.1:<port> --target-id <id>`; it resets that stack's import tables, so point it at a
throwaway stack only.
