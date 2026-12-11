// Classify a database's migration history as one lineage plus incremental migrations (supabase/lineages.json; docs: supabase/baseline/README.md).
// Reads no database and no secret: pass the versions you already read, one per line on stdin or as arguments.
//
//   psql ... -At -c "select version from supabase_migrations.schema_migrations" | node scripts/check-migration-history.mjs
//   node scripts/check-migration-history.mjs 20261205000000 20261205120000 ...
//
// Exit 0: the history is a known lineage followed by the repository's incremental migrations, in order, with none missing (it may be
// behind: `pending` lists the incrementals the database still lacks). Exit 1: unknown, mixed or incomplete. Output carries versions only.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { classifyHistory, loadLineages } from './lib/migration-lineage.mjs'

const lineages = loadLineages()
const last = lineages.lineages['baseline-r1'].versions.at(-1)
const dir = fileURLToPath(new URL('../supabase/migrations/', import.meta.url))
const incremental = readdirSync(dir).filter((f) => /^\d{14}_.*\.sql$/.test(f) && f.slice(0, 14) > last).map((f) => f.slice(0, 14)).sort()
const given = process.argv.slice(2).length ? process.argv.slice(2) : readFileSync(0, 'utf8').split(/\s+/).filter(Boolean)

// A database may be behind: try the history as given against every prefix of the incremental list.
let result = { ok: false, reason: 'no versions given' }
for (let n = incremental.length; n >= 0 && given.length; n--) {
  const r = classifyHistory(given, lineages, incremental.slice(0, n))
  if (r.ok) { result = { ...r, pending: incremental.slice(n) }; break }
  result = r
}
console.log(JSON.stringify(result, null, 2))
process.exit(result.ok ? 0 : 1)
