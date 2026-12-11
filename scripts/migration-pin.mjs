// Prints the integrity pin of incremental migration files, ready to paste into tests/infrastructure/incremental-migrations.test.mjs in the same
// change that records the migration as applied (docs: supabase/README.md, "Integrity pins"). Reads the files it is given and nothing else.
//
//   node scripts/migration-pin.mjs supabase/migrations/20270101000000_example.sql
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { pinOf } from './lib/migration-lineage.mjs'

const files = process.argv.slice(2)
if (!files.length) { console.error('usage: node scripts/migration-pin.mjs <migration.sql>...'); process.exit(2) }
for (const f of files) console.log(`  '${basename(f)}': '${pinOf(readFileSync(f, 'utf8'))}',`)
