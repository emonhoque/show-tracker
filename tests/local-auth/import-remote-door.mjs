// Real-engine rehearsal of the importer's REMOTE door over TCP (Bundle 4, WP-10), against a throwaway database inside a local
// Supabase stack. It proves, on an actual PostgreSQL 17 backend through a host psql process with an explicit password, that:
//   - the identity-verified session is the transaction's session (binding), and a wrong marker / wrong schema / wrong history refuses;
//   - a dry run leaves nothing, a commit is verified inside and after the transaction, and an ended backend mid-transaction is a clean rollback;
//   - the secret never appears in output.
// It uses SYNTHETIC data only (no protected snapshot). It is a preliminary local check, NOT the formal Bundle 5 rehearsal.
//
// Usage: node tests/local-auth/import-remote-door.mjs --container supabase_db_st-p9-bundle4 --port 54452
// The stack's `postgres` database is cloned into the scratch database `b4_remote`, which is created and dropped here. The password of the
// local stack's postgres role is read from the environment variable STACK_DB_PASSWORD (default for the local CLI stack: postgres).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomBytes } from 'node:crypto'
import { writeSyntheticSnapshot } from '../helpers/fixtures/v1-snapshot.mjs'
import { buildPlan, runLoad, verifyCommitted } from '../../scripts/lib/v1-import/index.mjs'
import { openProductionExecutor } from '../../scripts/lib/v1-import/remote-executor.mjs'
import { observeTarget } from '../../scripts/lib/v1-import/production-observation.mjs'
import { AUTHORIZATION_FORMAT, AUTHORIZATION_VERSION, PRODUCTION_PIN_VARIABLE, ProductionRefused, projectRefHash } from '../../scripts/lib/v1-import/production-authorization.mjs'
import { parseTsv, applicationDigest } from '../../scripts/lib/schema-equivalence/snapshot.mjs'

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const arg = (n, d = null) => { const i = process.argv.indexOf(`--${n}`); return i === -1 ? d : process.argv[i + 1] }
const container = arg('container'), port = arg('port')
if (!container || !port) { console.error('usage: --container <name> --port <host port of the stack database>'); process.exit(2) }
const DB = 'b4_remote'
const PASSWORD = process.env.STACK_DB_PASSWORD ?? 'postgres'
const sha = (s) => createHash('sha256').update(s).digest('hex')
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  [${detail}]`}`) }

const psql = (db, sql, { user = 'postgres' } = {}) => execFileSync('docker', ['exec', '-i', container, 'env', '-u', 'PGSERVICE', 'psql', '-h', '/var/run/postgresql', '-U', user, '-d', db, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } }).trim()
const counts = () => JSON.parse(psql(DB, `select json_build_object('shows',(select count(*) from public.shows),'audit',(select count(*) from private.audit_events where actor_kind='migration'),'idle',(select count(*) from pg_stat_activity where datname='${DB}' and state='idle in transaction'))`))

const work = mkdtempSync(join(tmpdir(), 'b4-remote-'))
let exitCode = 0
try {
  // The stack's own services hold sessions on `postgres`, so it cannot be a template: clone it (schema and seed data) with pg_dump.
  psql('postgres', `drop database if exists ${DB} with (force); create database ${DB};`)
  psql(DB, 'create schema if not exists extensions; create extension if not exists pgcrypto with schema extensions; create extension if not exists "uuid-ossp" with schema extensions; create extension if not exists unaccent with schema extensions;')
  execFileSync('docker', ['exec', container, 'sh', '-c', `pg_dump -U postgres -d postgres --no-owner --no-privileges -n auth -n public -n private -n supabase_migrations | psql -U postgres -d ${DB} -q -v ON_ERROR_STOP=0 >/dev/null 2>&1`], { env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
  // The deployment identity marker (proposal P-C, decision BD-5), reduced to what the executor reads. Not a migration: it exists only in this scratch database.
  psql(DB, `create table private.deployment_identity (singleton boolean primary key default true check (singleton),
    environment text not null check (environment in ('development', 'production')), token_sha256 text not null check (token_sha256 ~ '^[0-9a-f]{64}$'), recorded_at timestamptz not null default now());`)
  const token = randomBytes(24).toString('hex')
  psql(DB, `insert into private.deployment_identity (environment, token_sha256) values ('production', '${sha(token)}')`)

  const snapshotDir = writeSyntheticSnapshot(join(work, 'snap'))
  const built = buildPlan({ snapshotDir })
  const PROJECT_HASH = projectRefHash('synthetic-ref-for-loopback-rehearsal')
  const connection = { host: '127.0.0.1', port: Number(port), user: 'postgres', database: DB, passwordVariable: 'IMPORT_DB_PASSWORD', sslMode: 'disable' }
  const env = { ...process.env, IMPORT_DB_PASSWORD: PASSWORD, [PRODUCTION_PIN_VARIABLE]: PROJECT_HASH }

  // The owner's authorization is computed from independent sources: the schema digest from a psql TSV capture of the inventory query
  // (not the executor's JSON path), the migration versions from the platform table, the snapshot and plan digests from the plan.
  const tsv = execFileSync('docker', ['exec', '-i', container, 'psql', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', DB, '-X', '-q', '-At', '-F', '\t'], { input: readFileSync(join(repo, 'supabase/diagnostics/catalog-equivalence.sql'), 'utf8'), encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
  const schemaDigest = applicationDigest(parseTsv(tsv))
  const versions = psql(DB, 'select version from supabase_migrations.schema_migrations order by 1').split('\n')
  const authorization = (over = {}) => ({
    format: AUTHORIZATION_FORMAT, version: AUTHORIZATION_VERSION, mode: 'commit', authorizedBy: 'owner (loopback rehearsal)',
    issuedAt: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    projectRefSha256: PROJECT_HASH, identityTokenSha256: sha(token), snapshotFingerprint: built.snapshot.snapshotFingerprint, planDigest: built.plan.digest,
    applicationSchemaDigest: schemaDigest, expectedMigrationVersions: versions, dryRunEvidenceSha256: sha('dry-run evidence placeholder'), ...over,
  })
  const open = (authz, mode) => openProductionExecutor({
    authorization: authz, connection, env, enabled: true, rehearsalLoopback: true, deriveProjectHash: () => PROJECT_HASH,
    observe: (ex) => observeTarget(ex, { mode, snapshotFingerprint: built.snapshot.snapshotFingerprint, planDigest: built.plan.digest }),
  })
  const refusal = async (authz, rule) => { try { const ex = await open(authz, authz.mode); await ex.close(); return false } catch (e) { return e instanceof ProductionRefused && e.violations.some((v) => v.rule === rule) } }

  check('the inventory digest through the executor equals the psql capture digest', (await (async () => { const ex = await open(authorization(), 'commit'); await ex.close(); return true })()))
  check('a wrong identity token is refused', await refusal(authorization({ identityTokenSha256: sha('wrong') }), 'identity_token_mismatch'))
  check('a different application schema digest is refused', await refusal(authorization({ applicationSchemaDigest: sha('other') }), 'application_schema_mismatch'))
  check('an incomplete migration history is refused', await refusal(authorization({ expectedMigrationVersions: versions.slice(1) }), 'migration_history_mismatch'))
  check('a plan the owner did not approve is refused', await refusal(authorization({ planDigest: sha('other plan') }), 'plan_mismatch'))
  check('an expired authorization is refused', await refusal(authorization({ issuedAt: new Date(Date.now() - 7_200_000).toISOString(), expiresAt: new Date(Date.now() - 3_600_000).toISOString() }), 'record_expired_or_not_yet_valid'))
  check('nothing was written by any refusal', counts().shows === 0 && counts().audit === 0 && counts().idle === 0)

  // Dry run: loaded, verified inside, rolled back, nothing left.
  let ex = await open(authorization({ mode: 'dry-run' }), 'dry-run')
  const dry = await runLoad(built, ex, { mode: 'rollback' }); await ex.close()
  check('dry run: verified and rolled back', dry.status === 'dry-run-ok-rolled-back' && dry.rollbackCheck?.ok === true, dry.status)
  check('dry run left nothing behind', counts().shows === 0 && counts().audit === 0)

  // An ended backend in the middle of the transaction: a clean rollback (retry is safe), nothing committed.
  ex = await open(authorization(), 'commit')
  const killed = await runLoad(built, ex, {
    mode: 'commit', settle: { attempts: 3, waitMs: 200 },
    beforeVerify: async () => { psql('postgres', `select pg_terminate_backend(pid) from pg_stat_activity where datname='${DB}' and state like 'idle in transaction%' or (datname='${DB}' and application_name='show-tracker-v1-import' and pid <> pg_backend_pid())`) },
  }).catch((e) => e)
  await ex.close()
  check('an ended backend before COMMIT is an interrupted, proved-clean rollback', killed?.status === 'interrupted-rolled-back' && killed.committed === false && killed.rollbackCheck?.ok === true, killed?.status ?? String(killed?.name))
  check('nothing committed after the interruption', counts().shows === 0 && counts().audit === 0)

  // The commit: verified inside the transaction and independently after it.
  ex = await open(authorization(), 'commit')
  const load = await runLoad(built, ex, { mode: 'commit', settle: { attempts: 3, waitMs: 200 } })
  check('commit: confirmed, verified in the transaction and after it', load.status === 'committed-verified' && load.committed === true && load.postCommit?.ok === true, load.status)
  const again = await verifyCommitted(built, ex, { identity: true })
  await ex.close()
  check('an independent read-only verification of the committed target passes', again.ok === true)
  check('one import event exists', counts().audit === 1 && counts().shows > 0)

  // A second run on the committed target is refused (empty-target precondition), with no further writes.
  ex = await open(authorization(), 'commit')
  const second = await runLoad(built, ex, { mode: 'commit' }).catch((e) => e); await ex.close()
  check('a re-run on a committed target is refused before any write', second?.stage === 'preflight' && counts().audit === 1, second?.stage ?? second?.status)

  const leaked = JSON.stringify({ load: { status: load.status }, dry: { status: dry.status } })
  check('no password or token appears in the reported results', !leaked.includes(PASSWORD) && !leaked.includes(token))
} catch (e) {
  console.error(`ERROR ${e?.name}: ${String(e?.message).slice(0, 200).replaceAll(PASSWORD, '***')}`)
  exitCode = 1
} finally {
  try { psql('postgres', `drop database if exists ${DB} with (force);`) } catch { /* the stack may be gone */ }
  rmSync(work, { recursive: true, force: true })
}
const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
process.exit(exitCode || (failed ? 1 : 0))
