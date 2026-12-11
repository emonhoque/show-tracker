# Migration archive: chain-001

The 41 migrations that built hosted development, as accepted and applied (source checkpoint in `MANIFEST.json`). They are preserved
unchanged: names, bytes, versions and SHA-256 digests. They are not edited, renumbered or removed.

| File | Purpose |
| --- | --- |
| `*.sql` (41) | The original migrations, in version order. Re-applying them in order to an empty database rebuilds the historical schema. |
| `MANIFEST.json` | Per file: version, name, SHA-256, Git blob id, bytes and lines; totals; the source checkpoint. |
| `SHA256SUMS` | The same digests in `sha256sum -c` form. |
| `TRACEABILITY.md` | For every migration: what it contributed to baseline revision r1 and what the baseline does not carry. |

## Verify

```
cd supabase/migration-archive/chain-001 && sha256sum -c SHA256SUMS
npm test            # tests/infrastructure/migration-lineage.test.mjs also compares MANIFEST.json, the files and the integrity pins
```

The files are stored with LF line endings on every platform (`.gitattributes`). The digests are of those bytes, and the integrity test
that pins the same digests normalizes CRLF to LF before hashing.

## Rebuild the historical chain

Apply the 41 files in order into an empty database (for example `ST_MIGRATION_SOURCE=chain` for the test helpers). The historical
upgrade-path checks of `tests/db/baseline.test.mjs` read this directory.

## Why a separate lineage

New databases install baseline revision r1 (the `baseline_r1` files, `supabase/README.md`). A database built from this chain keeps this migration history and
receives only later incremental migrations; it never runs the baseline. The equivalence of the two is proven by
`node scripts/schema-equivalence.mjs compare ... --policy chain-001-vs-baseline-r1`. Procedures are in `supabase/README.md`.
