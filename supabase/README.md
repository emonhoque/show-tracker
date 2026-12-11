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

Apply all three, in order, before the application connects. File 1 refuses to run unless the database is empty. A database that stops
part-way is never exposed: after file 1 and after file 2 no table is reachable (row-level security is on and no policy exists yet) and no
function is callable by an API role (file 2 ends by revoking every function it created; file 3 grants exactly what each one needs).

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

## Applying migrations

The supported procedure for each lineage. `supabase/diagnostics/migration-state.sql` is a read-only probe (it prints whether the database
holds any application object, then the registered versions); `scripts/check-migration-history.mjs` reads that output and prints the plan.
Nothing here connects to a database by itself, and a remote operation keeps the approvals that govern it (`AGENTS.md` section 4, the
production target authorization): the plan decides *what* may be applied, never whether you may apply it.

```
psql "<connection>" -X -At -f supabase/diagnostics/migration-state.sql | node scripts/check-migration-history.mjs -
```

| The database | The plan | What you apply |
| --- | --- | --- |
| Empty: no history, no application object (a new database) | `install-baseline` | the three `baseline_r1` files in order, then every incremental migration in order |
| Lineage `baseline-r1` or `chain-001`, plus the first *k* incremental migrations | `apply-incremental` | the incremental migrations it lacks, in order, and nothing else |
| The same, with nothing missing | `up-to-date` | nothing |
| Anything else | refused, with the reason | nothing: stop and ask |

After applying, register every applied version in the migration history (the CLI does; a manual apply inserts the row), run the probe
again (`up-to-date` is expected) and, where an authorization record names an application schema digest, capture and compare the catalog
(`scripts/schema-equivalence.mjs`).

Per target:

- **Local development, CI and the test suites** install the files in `supabase/migrations/` (`supabase db reset`, `npm test`, `npm run test:auth`).
- **Hosted development** is lineage `chain-001` and receives incremental migrations only, by the recipe in `DATABASE.md` section 3
  (never `supabase db push`, never the baseline); every remote step needs its own approval (`AGENTS.md` section 4).
- **Fresh production** is lineage `baseline-r1`: the three files, then the incremental migrations, by the production runbook, on a target
  that carries the production target authorization record. The record names the three baseline versions plus the incrementals and the
  schema digest measured on the production-like build; the import executor still refuses any other history, digest or target identity.

**Refused, and where it is enforced.** The planner refuses every history that is not one lineage followed by incremental migrations in
order: a *mixed* history (versions of both lineages), a *partial* installation (one or two baseline files), a *missing* or *unexpected*
version (including a version this checkout does not have), a gap or an *out-of-order* incremental migration, a history with no schema
(the database was emptied or replaced) and an *unknown* lineage. A baseline is never applied to a populated database: with no history but
application objects the planner refuses, and file 1 itself refuses (any relation in `public`, or the `private` schema) whatever tool applies
it. Files 2 and 3 refuse a repeat or an out-of-order run on their own (a missing schema, existing functions, existing policies); every
refusal leaves the database as it was, because each file is one transaction.

## Recovery

- A file fails part-way: it is one transaction (`begin;` ... `commit;`), so a failing file leaves nothing of itself behind; this is tested
  with an injected failure at the end of each file, the worst case, on PGlite and on a PostgreSQL 17 Supabase stack. Fix the cause and
  re-run **that file** within the same installation (the earlier files stay applied), or recreate the empty database.
- An installation that was abandoned between files (the history lists one or two baseline versions) is a *partial installation*. The
  planner refuses to continue it in a later session, because nothing proves what state the unfinished installation is in. The database
  was empty, so the supported recovery is to recreate it empty and install again; nothing is lost. Until then it exposes nothing (above).
- A file was applied twice: it refuses and changes nothing (file 3 by the policy that already exists).
- Never edit an accepted baseline file. Fix forward with an incremental migration, or a new baseline revision at a release milestone.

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
