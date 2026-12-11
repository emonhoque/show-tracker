# Database baseline, revision r1

Three SQL files install the complete application schema into an **empty** database. They replace the 41 historical migrations
(`20261205000000` to `20261211140000`) for every new database: fresh production, local resets, CI and the real-Auth suite.

| Order | File | Contents |
| --- | --- | --- |
| 1 | `20261211150000_baseline_r1_schema.sql` | Extensions, the `private` schema, types, tables with keys, foreign keys and indexes, row-level security switched on per table, the three initialization rows. |
| 2 | `20261211150100_baseline_r1_logic.sql` | Functions, RPCs and triggers (including the application-owned triggers on `auth.users`), grouped by area. |
| 3 | `20261211150200_baseline_r1_security.sql` | Privileges and row-level security policies. |

The files are separate because they have a real dependency order and different readers: structure, behaviour, and the security surface that
is reviewed on its own. Tables are created with RLS already enabled, so a table is never readable between files 1 and 3.

Apply all three, in order, in one session, before the application connects. File 1 refuses to run if the database already holds the
schema.

## What the baseline does not contain

- Members, administrators, invitations, historical (V1) data, credentials, deployment identity tokens, environment-specific secrets.
  Historical data import is a separate, later step.
- Supabase-managed configuration: the Before User Created hook binding, Auth settings, Data API exposure and similar dashboard or
  management-API settings. The application schema requires them; the production setup steps apply them.
- The archived calendar-subscription objects and the development-only `_v1_import_backup` schema (accepted exclusions).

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
| `chain-001` | the 41 historical migrations, archived unchanged in `supabase/migration-archive/chain-001/` | hosted development |
| `baseline-r1` | the three files above | every new database |

Both lineages produce the same application schema. The comparison is made by the schema-equivalence tooling with the policy
`chain-001-vs-baseline-r1`; its one intentional difference is that four `artists` constraints that the chain added `NOT VALID` are
created validated on an empty database (identical for every new row).

Incremental migrations that come after the baseline (version greater than `20261211150200`) apply to a database of either lineage. A
database of one lineage never runs the other lineage's files. Do not assume two databases share a version list; compare lineage plus
incrementals.

## Installing

- **Local development and CI** (`supabase db reset`, the test suites): use the files in `supabase/migrations/` after the cutover (see
  below). The test helpers read the install source from `tests/helpers/database/migration-source.mjs`.
- **Fresh production**: apply the three files with the migration tool the production runbook names, then record the three versions in the
  migration history. Never apply a squash, repair or reset to a database that already holds data.

## Recovery

- An installation fails part-way: each file is one transaction (`begin;` ... `commit;`), so a failing file leaves nothing of itself behind. Fix
  the cause and re-run that file; if an earlier file succeeded, continue with the next one. Since the database was empty, dropping it and
  starting again is always safe.
- A file was applied twice: files 1 and 2 refuse (they check for their own objects). File 3 is not designed to be re-run; start again from
  an empty database for anything but a test database.
- Never edit an accepted baseline file. Fix forward with an incremental migration.

## Cutover (one commit, after independent acceptance)

The three files wait in `supabase/baseline/` and the 41 originals are still in `supabase/migrations/` (identical copies are in
`supabase/migration-archive/chain-001/`). The cutover makes the baseline the active installation:

```
(cd supabase/migration-archive/chain-001 && sha256sum -c SHA256SUMS)     # the archive is complete
node -e "for (const f of require('./supabase/lineages.json').lineages['chain-001'].files) console.log('supabase/migrations/' + f)" | xargs git rm
git mv supabase/baseline/*.sql supabase/migrations/
npm test && npm run test:auth && npm run typecheck && npm run lint && npm run build
```

No test needs editing: historical files are read through `tests/helpers/database/migration-source.mjs` and the integrity test reads the
archive. A database built from the chain keeps its history; see the lineage section above.

## Rolling baseline convention

1. **During development** each change is a small, focused forward migration in `supabase/migrations/`, after the current baseline.
2. **At a release milestone** the accepted incremental migrations are folded into a new baseline revision (`r2`, ...): superseded
   definitions and intermediate steps disappear from the fresh-install files. The originals, their checksums and decisions move to a new
   archive directory `supabase/migration-archive/<lineage>/` with a manifest, checksums and traceability.
3. **Existing databases** receive only the incrementals they lack. A refresh never resets production, loses data or edits a migration
   that was applied.
4. **Verification** at every refresh: a fresh install of the new baseline and the previous baseline plus the incrementals produce
   equivalent schemas (`node scripts/schema-equivalence.mjs compare`, new policy in `scripts/lib/schema-equivalence/policies.mjs`) and
   the same initialization rows; the same behavioural suites pass against both.
5. Do not consolidate after every small change. Consolidate when a release milestone or accumulated complexity justifies it.

## Reading the SQL without the private documentation

Comments name decisions by identifier (DEC, MIG, SEC, B, BD). The identifiers are stable; the rationale behind each lives in the project
documentation's database decision index. The files keep short comments for structure, non-obvious logic, security invariants and
concurrency; `COMMENT ON` statements are database metadata and are all kept.
