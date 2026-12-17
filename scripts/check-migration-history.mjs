// Classify a database's migration history against the declared lineages (supabase/lineages.json) and, with --state, decide what may be
// applied next. Reads no database and no secret: pass what you already read, as arguments or, with `-`, on stdin. Docs:
// supabase/README.md ("Applying migrations").
//
//   set -o pipefail; psql ... -X -At -v ON_ERROR_STOP=1 -f supabase/diagnostics/migration-state.sql | node scripts/check-migration-history.mjs -
//   node scripts/check-migration-history.mjs --state populated 20261211150000 20261211150100 20261211150200
//   node scripts/check-migration-history.mjs 20261205000000 20261205120000 ...                               # classification only
//
// With `-` the input must be a complete, well-formed probe answer (state line, version lines, closing line with their count); anything else,
// including no input at all (a failed connection or query), is refused with the reason: the history is never assumed empty.
//
// `--migrations <dir>` reads the incremental migrations from another directory (a rehearsal of a migration that is not yet in supabase/migrations);
// `--lineages <file>` reads the lineage declaration from another file (a rehearsal of a baseline revision that is not yet declared).
//
// The planner knows every declared baseline revision: a database of an older revision is planned the incrementals that later revisions folded
// (they are archived, and listed here by file name) followed by those still in supabase/migrations.
//
// Without a state the history is only classified: exit 0 when it is a known lineage followed by the repository's incremental migrations,
// in order, none missing (it may be behind: `pending` lists what it lacks). With a state (`empty` or `populated`) the output is a plan: `apply` lists the migration files to apply, in order. Exit 1: refused
// (mixed, partial, missing, unexpected or out-of-order versions, a baseline against a populated database, a history without a schema,
// an unknown lineage). Output carries versions and file names only.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { classifyHistory, fileLocations, loadLineages, newestBaseline, parseProbeOutput, planApplication, validateLineages } from './lib/migration-lineage.mjs'

const args = process.argv.slice(2)
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1] }
const lineages = loadLineages(opt('--lineages'))
const last = newestBaseline(lineages)[1].versions.at(-1)
const dir = opt('--migrations') ?? fileURLToPath(new URL('../supabase/migrations/', import.meta.url))
const incrementalFiles = readdirSync(dir).filter((f) => /^\d{14}_.*\.sql$/.test(f) && f.slice(0, 14) > last).sort()
const incremental = incrementalFiles.map((f) => f.slice(0, 14))
const fileOf = Object.fromEntries([...fileLocations(lineages, incrementalFiles).keys()].map((f) => [f.slice(0, 14), f]))

// Probe mode (`-`): the whole input is the output of supabase/diagnostics/migration-state.sql, parsed strictly (a failed, cut-off, malformed or
// self-contradicting probe is refused). Manual mode: `--state` and the versions as arguments. The two are never combined.
const stateFlag = args.includes('--state')
let state = opt('--state')
let given = []
let refusal = stateFlag && state === undefined ? '--state needs a value (empty or populated)' : undefined
if (refusal !== undefined) { /* refused below */ } else if (args.includes('-')) {
  if (state !== undefined || args.length !== 1) refusal = 'the probe input (-) is not combined with --state or versions given as arguments'
  else {
    let text = ''
    try { text = readFileSync(0, 'utf8') } catch { /* nothing could be read: refused below as an empty probe */ }
    const probe = parseProbeOutput(text)
    if (probe.ok) ({ state, versions: given } = probe); else refusal = probe.reason
  }
} else {
  given = args.filter(Boolean)
}

let result
const unsound = validateLineages(lineages)
if (unsound.length) refusal = `the lineage declaration is unsound: ${unsound.join('; ')}`
if (refusal !== undefined) {
  result = { ok: false, reason: refusal }
} else if (state !== undefined) {
  result = planApplication(given, state, lineages, incremental)
  if (result.ok) result = { ...result, apply: result.apply.map((v) => fileOf[v] ?? v) }
} else {
  // Classification only. The history may be behind: `pending` lists the incremental migrations it lacks.
  result = given.length ? classifyHistory(given, lineages, incremental) : { ok: false, reason: 'no versions given' }
  if (result.ok) result = { ...result, pending: incremental.slice(result.incremental.length) }
}
console.log(JSON.stringify(result, null, 2))
process.exit(result.ok ? 0 : 1)
