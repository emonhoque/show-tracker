# V1 historical import pipeline (WP-10)

Carries a verified V1 snapshot into the V2 schema. **It runs only against isolated local databases.** It never reads or writes V1,
never connects to a hosted project, and refuses any connection string (exit code 3). Loading a production database needs a
separately reviewed executor (see the cutover runbook); do not point this tool at one.

## What it does

1. **Intake.** Verifies `MANIFEST.sha256`, parses the snapshot's `pg_dump` COPY text against a typed source contract (18 public
   tables), and stops on any unmapped table or column, a missing column, an unknown enum value, a malformed id, or unexpected
   Auth or storage data. The snapshot is only read; its `data.sql` is never replayed.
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
3. **Load.** One generated SQL script, one transaction: `private.audit_begin_import`, selected triggers disabled and re-enabled,
   `sync_billing_entry_ids()` and `seed_legacy_identities()`, then a self-verification block that compares counts and per-table
   digests and rolls back on any mismatch.
4. **Verify.** Checks V-01 to V-12 (counts, digests, no awards, no trigger side effects, no orphans, lineup alignment, venue
   re-derivation, legacy identities seeded and unclaimed, no `user_id` set, secret-badge definitions untouched, audit, reminder
   statuses) read from the target.

## Commands

```text
node scripts/v1-import.mjs inventory --snapshot <dir>
node scripts/v1-import.mjs plan      --snapshot <dir> [manifests] [--out <dir>] [--private-out <dir>]
node scripts/v1-import.mjs preflight --snapshot <dir> --target docker:<container> --expect-target-id <id>
node scripts/v1-import.mjs dry-run   --snapshot <dir> --target ... --expect-target-id <id> [manifests]   (loads, verifies, rolls back)
node scripts/v1-import.mjs load      --snapshot <dir> --target ... --expect-target-id <id> [manifests] --commit
node scripts/v1-import.mjs verify    --snapshot <dir> --target ... --expect-target-id <id> [manifests]
```

Manifests: `--artist-decisions`, `--venue-decisions`, `--member-mappings`, `--artist-report` (a cross-check against the
reconciliation report). Terminal output and `--out` are sanitized (counts, digests, rule names). Anything that carries names goes
only to `--private-out`. Keep the snapshot and every manifest outside Git.

**Targets.** `pglite:*` (tests) or a Docker container named `supabase_db_st-p9-import` or `p9imp-*`. A Docker target must carry
`alter database postgres set show_tracker.import_target = '<id>'` and be run with the same `--expect-target-id`. PGlite 0.6 reports
PostgreSQL 19, not 17; it is accepted only as a test engine, with a warning. Real targets must be PostgreSQL 17.

**Decisions.** A manifest decision is applied only when its `status` is `approved` and it carries `approved_by` and a valid
`approved_at`. `proposed` decisions are reported and never applied. A manifest marked `fixture: true` is refused unless
`--allow-fixture`. A stale billed name or a `snapshot_fingerprint` mismatch is refused. Member mappings carry an
`invitation_email_ref`, never an address.

**Reruns.** The import tables must be empty at preflight, so a second load is refused before it writes anything.

## Safety checks before any write

PostgreSQL major; target id; required functions; retired RSVP sync body; column drift on the loaded tables; every trigger on a
written table classified (`TRIGGER_DISABLE` or `TRIGGER_KEEP` in `load-script.mjs`), otherwise the run stops; enum values; empty
target.

## Adding a table or column

Update `source-contract.mjs`, `transform.mjs` (plan), `load-script.mjs` (`LOAD_COLUMNS`), `verify.mjs`, the synthetic fixture
(`tests/helpers/fixtures/v1-snapshot.mjs`) and the tests in `tests/import/`. A target column that is NOT NULL without a default and
not loaded stops preflight on purpose.

## Tests

`node --test --import ./tests/helpers/env/test-env-guard.mjs tests/import/v1-import.test.mjs` (pipeline, synthetic data) and
`tests/import/v1-import-achievements.test.mjs` (the import, a claim, the reconciliation and a live award together). Nothing in
Git reads real data.
