// End-to-end rehearsal of the PRODUCTION COMMAND (AB-2) and the marker setup step (AB-4) over TCP, on a scratch database cloned inside a local
// Supabase stack that was built from a baseline revision. The command (runProductionCli) runs exactly as scripts/v1-import-production.mjs runs it, except that the test injects
// the loopback-rehearsal door: the only way any test opens it, honoured for loopback hosts only. SYNTHETIC data only.
//
// Usage: node tests/local-auth/import-production-command.mjs --container supabase_db_<project> --port <host port of the stack database>
// The scratch database `ex1_production` is created and dropped here. The stack's postgres password comes from STACK_DB_PASSWORD (default postgres).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { writeSyntheticSnapshot } from '../helpers/fixtures/v1-snapshot.mjs'
import { runProductionCli } from '../../scripts/lib/v1-import/production-cli.mjs'
import { openProductionExecutor } from '../../scripts/lib/v1-import/remote-executor.mjs'
import { buildPlan } from '../../scripts/lib/v1-import/index.mjs'
import { AUTHORIZATION_FORMAT, AUTHORIZATION_VERSION, PRODUCTION_PIN_VARIABLE, projectRefHash, sha256Text } from '../../scripts/lib/v1-import/production-authorization.mjs'
import { baselinesOf, loadLineages } from '../../scripts/lib/migration-lineage.mjs'
import { parseTsv, applicationDigest } from '../../scripts/lib/schema-equivalence/snapshot.mjs'
import { markerSetup } from '../../scripts/production-identity-marker.mjs'

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const arg = (n, d = null) => { const i = process.argv.indexOf(`--${n}`); return i === -1 ? d : process.argv[i + 1] }
const container = arg('container'), port = arg('port')
if (!container || !port) { console.error('usage: --container <name> --port <host port of the stack database>'); process.exit(2) }
const DB = 'ex1_production'
const PASSWORD = process.env.STACK_DB_PASSWORD ?? 'postgres'
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  [${detail}]`}`) }
const dockerEnv = { ...process.env, MSYS_NO_PATHCONV: '1' }
const psql = (db, sql) => execFileSync('docker', ['exec', '-i', container, 'env', '-u', 'PGSERVICE', 'psql', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', db, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8', env: dockerEnv }).trim()
const counts = () => JSON.parse(psql(DB, `select json_build_object('shows',(select count(*) from public.shows),'audit',(select count(*) from private.audit_events where actor_kind='migration'),'idle',(select count(*) from pg_stat_activity where datname='${DB}' and state like 'idle in transaction%'))`))

const work = mkdtempSync(join(tmpdir(), 'ex1-prodcmd-'))
let exitCode = 0
try {
  const registered = psql('postgres', 'select version from supabase_migrations.schema_migrations order by 1').split('\n')
  if (!baselinesOf(loadLineages()).some(([, l]) => registered.includes(l.versions[0]))) throw new Error('the stack was not built from a baseline revision')
  psql('postgres', `drop database if exists ${DB} with (force); create database ${DB};`)
  psql(DB, 'create schema if not exists extensions; create extension if not exists pgcrypto with schema extensions; create extension if not exists "uuid-ossp" with schema extensions; create extension if not exists unaccent with schema extensions;')
  // Schema only (the stack may hold rehearsal data, which must never be copied), then the migration history and the three initialization rows
  // the baseline writes: the state of a freshly installed V2 Prod (runbook R-26).
  execFileSync('docker', ['exec', container, 'sh', '-c', `pg_dump -U postgres -d postgres --no-owner --no-privileges --schema-only -n auth -n public -n private -n supabase_migrations | psql -U postgres -d ${DB} -q -v ON_ERROR_STOP=0 >/dev/null 2>&1`], { env: dockerEnv })
  execFileSync('docker', ['exec', container, 'sh', '-c', `pg_dump -U postgres -d postgres --no-owner --no-privileges --data-only -t supabase_migrations.schema_migrations | psql -U postgres -d ${DB} -q -v ON_ERROR_STOP=1 >/dev/null 2>&1`], { env: dockerEnv })
  psql(DB, "insert into private.registration_policy (mode) values ('invite_only'); insert into private.badge_input_epoch (epoch) values (1); insert into private.apple_music_release_matching (id, enabled) values (true, false);")
  check('scratch target is empty of application data', counts().shows === 0 && counts().audit === 0)

  // AB-4: the generated setup SQL, run once by the database owner; read back; a second run and an in-place change are refused.
  const PROJECT_HASH = projectRefHash('synthetic-ref-for-ex1-loopback')
  const token = randomBytes(32).toString('hex')
  const setup = markerSetup({ projectRefSha256: PROJECT_HASH, token })
  psql(DB, setup.sql)
  const back = psql(DB, setup.readBackSql).split('|')
  check('AB-4: the marker row reads back as production, the project hash and the token hash', back[0] === 'production' && back[1] === PROJECT_HASH && back[2] === setup.tokenSha256)
  check('AB-4: running the setup a second time is refused', (() => { try { psql(DB, setup.sql); return false } catch (e) { return /already exists/.test(String(e.stderr ?? e.message)) } })())
  check('AB-4: the marker is write-once', (() => { try { psql(DB, `update private.deployment_identity set token_sha256 = '${'0'.repeat(64)}'`); return false } catch (e) { return /write-once/.test(String(e.stderr ?? e.message)) } })())

  // The owner's inputs: private files. The schema digest and versions come from an independent psql capture, not from the executor.
  const snapshot = writeSyntheticSnapshot(join(work, 'snap'))
  const built = buildPlan({ snapshotDir: snapshot })
  const tsv = execFileSync('docker', ['exec', '-i', container, 'psql', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', DB, '-X', '-q', '-At', '-F', '\t'], { input: readFileSync(join(repo, 'supabase/diagnostics/catalog-equivalence.sql'), 'utf8'), encoding: 'utf8', maxBuffer: 1 << 28, env: dockerEnv })
  const schemaDigest = applicationDigest(parseTsv(tsv))
  const versions = psql(DB, 'select version from supabase_migrations.schema_migrations order by 1').split('\n')
  const connectionFile = join(work, 'connection.json')
  writeFileSync(connectionFile, JSON.stringify({ host: '127.0.0.1', port: Number(port), user: 'postgres', database: DB, passwordVariable: 'IMPORT_DB_PASSWORD', sslMode: 'disable' }))
  const record = (over = {}) => ({
    format: AUTHORIZATION_FORMAT, version: AUTHORIZATION_VERSION, mode: 'dry-run', authorizedBy: 'owner (EX-1 loopback rehearsal)',
    issuedAt: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    projectRefSha256: PROJECT_HASH, identityTokenSha256: setup.tokenSha256, snapshotFingerprint: built.snapshot.snapshotFingerprint, planDigest: built.plan.digest,
    applicationSchemaDigest: schemaDigest, expectedMigrationVersions: versions, ...over,
  })
  const file = (name, value) => { const p = join(work, name); writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value)); return p }
  const env = { IMPORT_DB_PASSWORD: PASSWORD, [PRODUCTION_PIN_VARIABLE]: PROJECT_HASH, PATH: process.env.PATH, Path: process.env.Path, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP }
  const rehearsalDoor = (args) => openProductionExecutor({ ...args, enabled: true, rehearsalLoopback: true, deriveProjectHash: () => PROJECT_HASH })
  const outputs = []
  const run = async (argv, { door = rehearsalDoor } = {}) => {
    const out = [], err = []
    const code = await runProductionCli(argv, { repoRoot: repo, env, io: { log: (s) => out.push(String(s)), error: (s) => err.push(String(s)) }, openDoor: door, deriveProjectHash: () => PROJECT_HASH, runOptions: { settle: { attempts: 3, waitMs: 200 } } })
    outputs.push(out.join('\n'), err.join('\n'))
    return { code, out: out.join('\n'), err: err.join('\n') }
  }
  const base = (authz) => ['--snapshot', snapshot, '--connection', connectionFile, '--authorization', authz]

  // The default door, as the real command line uses it: refused even on loopback, because the source switch is closed.
  const closed = await run(['preflight', ...base(file('dry-auth.json', record()))], { door: openProductionExecutor })
  check('the real command (default door) is refused: executor_disabled, exit 3', closed.code === 3 && /executor_disabled/.test(closed.err), `${closed.code} ${closed.err.slice(0, 80)}`)

  const pre = await run(['preflight', ...base(file('dry-auth.json', record()))])
  check('preflight through the door: exit 0 on the empty, marked target', pre.code === 0, `${pre.code} ${pre.err.slice(0, 120)}`)

  const outDir = join(work, 'dry-run-out')
  const dry = await run(['dry-run', ...base(file('dry-auth.json', record())), '--out', outDir])
  const evidencePath = join(outDir, 'dry-run-evidence.json')
  const evidenceText = existsSync(evidencePath) ? readFileSync(evidencePath, 'utf8') : ''
  const evidence = evidenceText ? JSON.parse(evidenceText) : {}
  check('dry run: exit 0, verified and rolled back', dry.code === 0 && evidence.run?.status === 'dry-run-ok-rolled-back', `${dry.code} ${evidence.run?.status} ${dry.err.slice(0, 120)}`)
  check('dry run wrote the production binding observed through its own session', evidence.productionBinding?.projectRefSha256 === PROJECT_HASH && evidence.productionBinding?.applicationSchemaDigest === schemaDigest && JSON.stringify(evidence.productionBinding?.migrationVersions) === JSON.stringify([...versions].sort()))
  check('dry run printed the SHA-256 of the evidence file as written', dry.out.includes(`dryRunEvidenceSha256 ${sha256Text(evidenceText)}`))
  check('dry run left nothing behind', counts().shows === 0 && counts().audit === 0 && counts().idle === 0)
  const again = await run(['dry-run', ...base(file('dry-auth.json', record())), '--out', outDir])
  check('a second dry run into the same folder is refused (evidence never overwritten)', again.code === 1)

  // A commit under the dry-run authorization is refused before any write.
  const wrongMode = await run(['load', ...base(file('dry-auth.json', record())), '--dry-run-evidence', evidencePath, '--commit'])
  check('load with a dry-run authorization: refused (mode_not_allowed), exit 3, nothing written', wrongMode.code === 3 && /mode_not_allowed/.test(wrongMode.err) && counts().shows === 0 && counts().audit === 0, `${wrongMode.code} ${wrongMode.err.slice(0, 100)}`)
  // A commit authorization whose evidence hash does not match the file supplied.
  const badHash = await run(['load', ...base(file('commit-bad.json', record({ mode: 'commit', issuedAt: new Date().toISOString(), dryRunEvidenceSha256: sha256Text('other') }))), '--dry-run-evidence', evidencePath, '--commit'])
  check('load with evidence the owner did not approve: refused, exit 3', badHash.code === 3 && /dry_run_evidence_hash_mismatch/.test(badHash.err), `${badHash.code} ${badHash.err.slice(0, 100)}`)
  // A changed evidence file (one byte) is refused.
  const tampered = file('tampered.json', evidenceText.replace('"dry-run-ok-rolled-back"', '"dry-run-ok-rolled-back" '))
  const tamper = await run(['load', ...base(file('commit-ok.json', record({ mode: 'commit', issuedAt: new Date().toISOString(), dryRunEvidenceSha256: sha256Text(evidenceText) }))), '--dry-run-evidence', tampered, '--commit'])
  check('load with an altered evidence file: refused, exit 3', tamper.code === 3, `${tamper.code} ${tamper.err.slice(0, 100)}`)
  check('nothing was written by any refusal', counts().shows === 0 && counts().audit === 0 && counts().idle === 0)

  // The commit, under a commit authorization issued after the dry run, citing its evidence.
  const commitAuth = file('commit-auth.json', record({ mode: 'commit', issuedAt: new Date().toISOString(), dryRunEvidenceSha256: sha256Text(evidenceText) }))
  const load = await run(['load', ...base(commitAuth), '--dry-run-evidence', evidencePath, '--commit', '--out', join(work, 'load-out')])
  const loadEvidence = existsSync(join(work, 'load-out', 'load-evidence.json')) ? JSON.parse(readFileSync(join(work, 'load-out', 'load-evidence.json'), 'utf8')) : {}
  check('load --commit: exit 0, committed and verified inside and after the transaction', load.code === 0 && loadEvidence.run?.status === 'committed-verified', `${load.code} ${loadEvidence.run?.status} ${load.err.slice(0, 120)}`)
  check('one import event exists and data was loaded', counts().audit === 1 && counts().shows > 0)
  const verify = await run(['verify', ...base(commitAuth)])
  check('independent read-only verify: exit 0', verify.code === 0, `${verify.code} ${verify.err.slice(0, 120)}`)
  const second = await run(['load', ...base(commitAuth), '--dry-run-evidence', evidencePath, '--commit'])
  check('a second load on the committed target stops before any write (exit 2)', second.code === 2 && counts().audit === 1, `${second.code}`)

  const all = outputs.join('\n')
  check('no password, token or full project hash appears in any output', !all.includes(PASSWORD === 'postgres' ? '\u0000never' : PASSWORD) && !all.includes(token) && !all.includes(PROJECT_HASH))
} catch (e) {
  console.error(`ERROR ${e?.name}: ${String(e?.message).slice(0, 300)}`)
  exitCode = 1
} finally {
  try { psql('postgres', `drop database if exists ${DB} with (force);`) } catch { /* the stack may be gone */ }
  rmSync(work, { recursive: true, force: true })
}
const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
process.exit(exitCode || (failed ? 1 : 0))
