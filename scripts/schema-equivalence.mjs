#!/usr/bin/env node
// Catalog equivalence tool (Bundle 4, WP-09). Read-only.
//
//   node scripts/schema-equivalence.mjs capture --target docker:<container> --out <file.tsv>
//   node scripts/schema-equivalence.mjs summary <snapshot>
//   node scripts/schema-equivalence.mjs compare <left> <right> [--policy <name>]
//
// A snapshot is the output of supabase/diagnostics/catalog-equivalence.sql: tab-separated psql output (-At), or the JSON of
// `supabase db query` (for a hosted capture the owner runs; this tool never connects to a hosted project). `capture` runs that
// query only against a LOCAL container (a Supabase stack or a p9imp- scratch database); it never opens a connection string.
// Reports name objects and rule ids, never definitions. Exit 0 equivalent, 1 not equivalent, 2 usage or input error.
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseSnapshot, summarize, snapshotDigest, applicationDigest, SnapshotError } from './lib/schema-equivalence/snapshot.mjs'
import { compareSnapshots, formatReport } from './lib/schema-equivalence/compare.mjs'
import { POLICIES } from './lib/schema-equivalence/policies.mjs'

const QUERY = fileURLToPath(new URL('../supabase/diagnostics/catalog-equivalence.sql', import.meta.url))
const LOCAL_CONTAINER = /^(supabase_db_st-[a-z0-9-]{1,40}|p9imp-[a-z0-9-]{1,40})$/
const usage = (m) => { console.error(`USAGE: ${m}`); process.exit(2) }

const [command, ...rest] = process.argv.slice(2)
const flags = {}, positional = []
for (let i = 0; i < rest.length; i++) { if (rest[i].startsWith('--')) { flags[rest[i].slice(2)] = rest[++i] } else positional.push(rest[i]) }
const load = (path) => { try { return parseSnapshot(readFileSync(path, 'utf8')) } catch (e) { if (e instanceof SnapshotError || e.code === 'ENOENT') usage(`${path}: ${e.message}`); throw e } }

if (command === 'capture') {
  const target = flags.target ?? ''
  const m = /^docker:(.+)$/.exec(target)
  if (!m || !LOCAL_CONTAINER.test(m[1])) usage('--target docker:<local container> is required; connection strings and hosted targets are refused')
  if (!flags.out) usage('--out <file> is required')
  const r = spawnSync('docker', ['exec', '-i', m[1], 'psql', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', flags.database ?? 'postgres', '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], { input: readFileSync(QUERY), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) { console.error('capture failed (the query is read-only; see the container)'); process.exit(2) }
  writeFileSync(flags.out, r.stdout)
  const snap = parseSnapshot(r.stdout)
  console.log(JSON.stringify({ captured: snap.rows.size, digest: snapshotDigest(snap), applicationDigest: applicationDigest(snap) }))
} else if (command === 'summary') {
  if (positional.length !== 1) usage('summary <snapshot>')
  const snap = load(positional[0])
  console.log(JSON.stringify({ objects: snap.rows.size, digest: snapshotDigest(snap), applicationDigest: applicationDigest(snap), sections: summarize(snap) }, null, 2))
} else if (command === 'compare') {
  if (positional.length !== 2) usage('compare <left> <right> [--policy <name>]')
  const name = flags.policy ?? 'strict'
  if (!Object.hasOwn(POLICIES, name)) usage(`unknown policy "${name}" (${Object.keys(POLICIES).join(', ')})`)
  const result = compareSnapshots(load(positional[0]), load(positional[1]), { rules: POLICIES[name] })
  console.log(formatReport(result, { leftName: positional[0], rightName: positional[1] }))
  process.exit(result.equivalent ? 0 : 1)
} else usage('capture | summary | compare')
