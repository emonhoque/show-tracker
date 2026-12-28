#!/usr/bin/env node
// Baseline revision tooling for a release checkpoint (DR-150; docs: supabase/README.md, "Rolling baseline convention"). It writes only into a
// NEW directory that you name, never into supabase/, and it never opens a connection string.
//
//   node scripts/generate-baseline.mjs generate --from supabase/migrations --version <14 digits> --out <new directory>
//        (--target docker:<local container> [--database <name>] | --catalog <catalog.json>) [--revision r2]
//   node scripts/generate-baseline.mjs archive --lineage baseline-r1 --from supabase/migrations --out <new directory>
//
// generate  Reads the catalog of a database that holds the newest revision in --from plus every incremental migration after it (a scratch
//           database on a LOCAL container, read-only; or a catalog file captured earlier) and writes the three files of the next revision.
//           The previous revision's extensions and initialization rows are read from its schema file in --from, and the notes authors wrote
//           above a definition from every file there. The database must hold no application data: its initialization rows are compared with
//           the previous revision's. Output: file names, sizes and digests, and notices (anything that needs a look; none is the normal case).
// archive   Copies the files of a baseline lineage and every incremental migration after it from --from into the directory that becomes
//           supabase/migration-archive/<lineage>/, with MANIFEST.json, SHA256SUMS and a traceability table, and prints the `folded` part of that
//           lineage's declaration in supabase/lineages.json. Moving the files, declaring the new revision and pinning it stay manual steps.
//
// Exit 0 done, 1 refused (the reasons are printed), 2 usage error.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GeneratorError, authoredChecksOf, authoredNotesOf, extensionsOf, initializationAfter, initializationOf, renderBaseline } from './lib/baseline-generator.mjs'
import { archiveRecords, loadLineages, pinOf } from './lib/migration-lineage.mjs'

const CATALOG_SQL = fileURLToPath(new URL('../supabase/diagnostics/baseline-catalog.sql', import.meta.url))
const LOCAL_CONTAINER = /^(supabase_db_st-[a-z0-9-]{1,40}|p9imp-[a-z0-9-]{1,40})$/
const usage = (message) => { console.error(`USAGE: ${message}`); process.exit(2) }

const [command, ...rest] = process.argv.slice(2)
const flags = {}
for (let i = 0; i < rest.length; i += 2) { if (!rest[i]?.startsWith('--') || rest[i + 1] === undefined) usage(`${rest[i] ?? ''}: a flag needs a value`); flags[rest[i].slice(2)] = rest[i + 1] }
const sqlFiles = (dir) => readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()

function newOutput() {
  if (!flags.out) usage('--out <new directory> is required')
  const out = resolve(flags.out)
  if (existsSync(out) && readdirSync(out).length) { console.error(`REFUSED: ${flags.out} already exists and is not empty`); process.exit(1) }
  mkdirSync(out, { recursive: true })
  return out
}

function readCatalog() {
  if (flags.catalog) return JSON.parse(readFileSync(flags.catalog, 'utf8'))
  const m = /^docker:(.+)$/.exec(flags.target ?? '')
  if (!m || !LOCAL_CONTAINER.test(m[1])) usage('--target docker:<local container> or --catalog <file> is required; connection strings and hosted targets are refused')
  const r = spawnSync('docker', ['exec', '-i', m[1], 'psql', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', flags.database ?? 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'],
    { input: readFileSync(CATALOG_SQL), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (r.status !== 0) { console.error('REFUSED: the catalog could not be read (the query is read-only; see the container)'); process.exit(1) }
  return JSON.parse(r.stdout.trim())
}

try {
  if (command === 'generate') {
    if (!flags.from || !/^\d{14}$/.test(flags.version ?? '')) usage('generate needs --from <migrations directory> and --version <14 digits>')
    const files = sqlFiles(flags.from)
    const schemas = files.filter((f) => /_baseline_r\d+_schema\.sql$/.test(f))
    const newest = schemas.sort((a, b) => Number(/_r(\d+)_/.exec(a)[1]) - Number(/_r(\d+)_/.exec(b)[1])).at(-1)
    if (!newest) { console.error('REFUSED: --from holds no baseline revision'); process.exit(1) }
    const n = Number(/_r(\d+)_/.exec(newest)[1])
    const schemaText = readFileSync(join(flags.from, newest), 'utf8')
    const texts = files.map((name) => ({ name, text: readFileSync(join(flags.from, name), 'utf8') }))
    const catalog = readCatalog()
    const result = renderBaseline(catalog, {
      revision: flags.revision ?? `r${n + 1}`, version: flags.version, previousRevision: `r${n}`, previousLineage: `baseline-r${n}`,
      initialization: [...initializationOf(schemaText), ...initializationAfter(texts.map((f) => f.text))], extensions: extensionsOf(schemaText),
      authoredChecks: authoredChecksOf(texts.map((f) => f.text)), authoredNotes: authoredNotesOf(texts),
    })
    const out = newOutput()
    for (const f of result.files) writeFileSync(join(out, f.name), f.text)
    console.log(JSON.stringify({ files: result.files.map((f) => ({ name: f.name, bytes: Buffer.byteLength(f.text), lines: f.text.split('\n').length - 1, sha256: pinOf(f.text) })), notices: result.notices }, null, 2))
  } else if (command === 'archive') {
    if (!flags.lineage || !flags.from) usage('archive needs --lineage <baseline-rN> and --from <migrations directory>')
    const lineage = loadLineages().lineages[flags.lineage]
    if (lineage?.kind !== 'baseline') usage(`${flags.lineage} is not a declared baseline lineage`)
    const last = lineage.versions.at(-1)
    const folded = sqlFiles(flags.from).filter((f) => /^\d{14}_[a-z0-9_]+\.sql$/.test(f) && f.slice(0, 14) > last && !/_baseline_r\d+_/.test(f))
    const names = [...lineage.files, ...folded]
    const texts = new Map(names.map((f) => { if (!existsSync(join(flags.from, f))) { console.error(`REFUSED: ${f} is not in ${flags.from}`); process.exit(1) } return [f, readFileSync(join(flags.from, f), 'utf8').replace(/\r\n/g, '\n')] }))
    const out = newOutput()
    for (const [f, text] of texts) writeFileSync(join(out, f), text)
    for (const [f, text] of Object.entries(archiveRecords(flags.lineage, texts))) writeFileSync(join(out, f), text)
    const title = (text) => text.split('\n')[0].replace(/^--\s*/, '').replace(/\|/g, '/')
    const rows = names.map((f) => `| ${f.slice(0, 14)} | ${f} | ${lineage.files.includes(f) ? `${flags.lineage} file` : 'folded incremental'} | ${createHash('sha256').update(texts.get(f)).digest('hex').slice(0, 12)} | ${title(texts.get(f))} |`)
    writeFileSync(join(out, 'TRACEABILITY.md'), `# ${flags.lineage}: what this archive holds\n\nThe files of the revision and the incremental migrations folded into the next one, unchanged. The next revision is generated from the catalog of a database built from exactly these files (scripts/generate-baseline.mjs) and verified against it (tests/infrastructure/baseline-generator.test.mjs).\n\n| Version | File | Role | SHA-256 (start) | First line |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}\n`)
    console.log(JSON.stringify({ archive: `supabase/migration-archive/${flags.lineage}`, folded: { versions: folded.map((f) => f.slice(0, 14)), files: folded } }, null, 2))
  } else usage('generate | archive')
} catch (e) {
  if (e instanceof GeneratorError) { console.error(`REFUSED: ${e.message}`); process.exit(1) }
  throw e
}
