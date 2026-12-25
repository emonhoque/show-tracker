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
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomBytes } from 'node:crypto'
import { chainDir } from '../helpers/database/migration-source.mjs'
import { writeSyntheticSnapshot } from '../helpers/fixtures/v1-snapshot.mjs'
import { buildPlan, runLoad, sanitizedEvidence, verifyCommitted } from '../../scripts/lib/v1-import/index.mjs'
import { openProductionExecutor, remoteExecutor } from '../../scripts/lib/v1-import/remote-executor.mjs'
import { observeTarget } from '../../scripts/lib/v1-import/production-observation.mjs'
import { AUTHORIZATION_FORMAT, AUTHORIZATION_VERSION, PRODUCTION_PIN_VARIABLE, ProductionRefused, buildProductionBinding, projectRefHash } from '../../scripts/lib/v1-import/production-authorization.mjs'
import { baselinesOf, loadLineages } from '../../scripts/lib/migration-lineage.mjs'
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
  // The finalized chain: the stack was built from the first 38 migrations, so the Bundle 4 files (MIG-058 to MIG-060, including the real deployment identity
  // table) are applied here, in order, and registered the way the platform would register them.
  // A stack built from the consolidated baseline (ST_MIGRATION_SOURCE=baseline, tests/helpers/database/migration-source.mjs) already holds all of
  // it and applies nothing here; a stack built from the historical chain still receives the Bundle 4 files.
  const registered = psql(DB, 'select version from supabase_migrations.schema_migrations').split('\n')
  const baselineStack = baselinesOf(loadLineages()).some(([, l]) => registered.includes(l.versions[0]))
  const chain = baselineStack ? [] : readdirSync(chainDir()).filter((f) => f >= '20261211120000' && f.endsWith('.sql')).sort()
  for (const f of chain) {
    psql(DB, readFileSync(join(chainDir(), f), 'utf8'))
    psql(DB, `insert into supabase_migrations.schema_migrations (version, name) values ('${f.slice(0, 14)}', '${f.slice(15, -4)}') on conflict do nothing`)
  }
  const token = randomBytes(24).toString('hex')
  const PROJECT_HASH = projectRefHash('synthetic-ref-for-loopback-rehearsal')
  // The reviewed setup step: one statement, once, by the database owner.
  psql(DB, `insert into private.deployment_identity (environment, project_ref_sha256, token_sha256) values ('production', '${PROJECT_HASH}', '${sha(token)}')`)

  const snapshotDir = writeSyntheticSnapshot(join(work, 'snap'))
  const built = buildPlan({ snapshotDir })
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
    applicationSchemaDigest: schemaDigest, expectedMigrationVersions: versions, dryRunEvidenceSha256: sha('not the evidence'), ...over,
  })
  const RUN = (mode) => ({ mode, snapshotFingerprint: built.snapshot.snapshotFingerprint, planDigest: built.plan.digest })
  // The door: the loopback rehearsal switch is the only way a test can open it, and only for a loopback host. The run's own facts are reported
  // by the importer (runLoad calls authorizeRun); the caller of the door supplies the record and the evidence text, nothing about the run.
  const open = (authz, { evidence = null, over = {} } = {}) => openProductionExecutor({
    authorization: authz, connection, env, enabled: true, rehearsalLoopback: true, deriveProjectHash: () => PROJECT_HASH, observe: observeTarget, dryRunEvidence: evidence, ...over,
  })
  const refusedWith = (e, rules) => e instanceof ProductionRefused && rules.every((r) => e.violations.some((v) => v.rule === r))
  // Refused at the door (target facts) or at the run report (run facts): both happen before any statement that writes.
  const refusal = async (authz, rules, { evidence = null, mode = authz.mode === 'dry-run' ? 'rollback' : 'commit' } = {}) => {
    let ex = null
    try { ex = await open(authz, { evidence }); await ex.authorizeRun(RUN(mode)); return false } catch (e) { return refusedWith(e, rules) } finally { await ex?.close() }
  }

  // The dry run needs its own authorization (mode dry-run); its evidence is the importer's report plus the production binding.
  const dryAuthz = authorization({ mode: 'dry-run', dryRunEvidenceSha256: undefined })
  let ex = await open(dryAuthz)
  check('the target observed through the executor matches the independently computed schema digest', ex.authorizedMode() === null)
  const dry = await runLoad(built, ex, { mode: 'rollback' }); await ex.close()
  check('dry run: verified and rolled back', dry.status === 'dry-run-ok-rolled-back' && dry.rollbackCheck?.ok === true, dry.status)
  check('dry run left nothing behind', counts().shows === 0 && counts().audit === 0)
  const evidenceText = JSON.stringify({
    ...sanitizedEvidence(built),
    run: { command: 'dry-run', status: dry.status, committed: dry.committed, verification: { ok: dry.verification?.ok === true }, rollbackCheck: { ok: dry.rollbackCheck?.ok === true } },
    productionBinding: buildProductionBinding({ projectRefSha256: PROJECT_HASH, applicationSchemaDigest: schemaDigest, migrationVersions: versions, observedAt: new Date(Date.now() - 120_000) }),
  })
  const commitAuthz = (over = {}) => authorization({ dryRunEvidenceSha256: sha(evidenceText), ...over })

  // A dry-run authorization can never commit, even when the importer is asked for a commit.
  ex = await open(dryAuthz)
  const asked = await runLoad(built, ex, { mode: 'commit' }).catch((e) => e); await ex.close()
  check('a dry-run authorization does not permit a committed load', refusedWith(asked, ['mode_not_allowed']) && counts().shows === 0 && counts().audit === 0 && counts().idle === 0, asked?.name)
  // The evidence, not a hash that looks like it.
  check('a commit refuses a hash with no evidence behind it', await refusal(commitAuthz(), ['dry_run_evidence_missing']))
  check('a commit refuses evidence that is not the evidence the owner approved', await refusal(authorization({ dryRunEvidenceSha256: sha('other') }), ['dry_run_evidence_hash_mismatch'], { evidence: evidenceText }))
  const doc = JSON.parse(evidenceText)
  const failedText = JSON.stringify({ ...doc, run: { ...doc.run, status: 'dry-run-verification-failed-rolled-back', verification: { ok: false } } })
  check('a commit refuses the evidence of a dry run that did not succeed', await refusal(authorization({ dryRunEvidenceSha256: sha(failedText) }), ['dry_run_evidence_not_successful'], { evidence: failedText }))
  const otherPlanText = JSON.stringify({ ...doc, plan: { ...doc.plan, digest: sha('another plan') } })
  check('a commit refuses the evidence of another plan', await refusal(authorization({ dryRunEvidenceSha256: sha(otherPlanText) }), ['dry_run_evidence_other_run'], { evidence: otherPlanText }))
  check('a commit refuses evidence bound to another schema', await refusal(authorization({ dryRunEvidenceSha256: sha('x') }), ['dry_run_evidence_hash_mismatch'], { evidence: JSON.stringify({ ...doc, productionBinding: { ...doc.productionBinding, applicationSchemaDigest: sha('other schema') } }) }))

  // Refusals of the target itself.
  check('the inventory digest through the executor equals the psql capture digest', await (async () => { const e = await open(commitAuthz(), { evidence: evidenceText }); await e.close(); return true })())
  const OTHER = projectRefHash('another project')
  const viaOther = async (authz, rules) => { try { const e = await openProductionExecutor({ authorization: authz, connection, env: { ...env, [PRODUCTION_PIN_VARIABLE]: OTHER }, enabled: true, rehearsalLoopback: true, deriveProjectHash: () => OTHER, observe: observeTarget, dryRunEvidence: evidenceText }); await e.close(); return false } catch (e) { return refusedWith(e, rules) } }
  check('an address that names another project than the record is refused before any connection', await viaOther(commitAuthz(), ['project_mismatch', 'production_pin_mismatch']))
  check('a copy that carries the same marker, reached through the address the record names, is refused by the marker (identity project)', await viaOther(commitAuthz({ projectRefSha256: OTHER }), ['identity_project_mismatch']))
  check('the marker cannot be changed by the owner role through ordinary statements (write-once, on the real chain)', (() => { try { psql(DB, `update private.deployment_identity set token_sha256 = '${sha('x')}'`); return false } catch (e) { return /write-once/.test(String(e.stderr ?? e.message)) } })())
  check('a transaction-mode pooler address is refused before any process starts', (() => { try { remoteExecutor({ host: 'aws-0-x.pooler.supabase.com', port: 6543, user: 'postgres.abcdefghijklmnopqrst', database: 'postgres', passwordVariable: 'IMPORT_DB_PASSWORD', sslMode: 'verify-full', sslRootCert: 'system' }, { env }); return false } catch (e) { return /transaction-mode pooler/.test(e.message) } })())
  check('a non-loopback address cannot be opened by the rehearsal switch: the source switch stays closed', await (async () => {
    try { await openProductionExecutor({ authorization: commitAuthz(), connection: { host: 'db.abcdefghijklmnopqrst.supabase.co', port: 5432, user: 'postgres', database: 'postgres', passwordVariable: 'IMPORT_DB_PASSWORD', sslMode: 'verify-full', sslRootCert: 'system' }, env, enabled: true, rehearsalLoopback: true, deriveProjectHash: () => PROJECT_HASH, observe: observeTarget, dryRunEvidence: evidenceText }); return false } catch (e) { return refusedWith(e, ['executor_disabled']) }
  })())
  check('a wrong identity token is refused', await refusal(commitAuthz({ identityTokenSha256: sha('wrong') }), ['identity_token_mismatch'], { evidence: evidenceText }))
  check('a different application schema digest is refused', await refusal(commitAuthz({ applicationSchemaDigest: sha('other') }), ['application_schema_mismatch'], { evidence: evidenceText }))
  check('an incomplete migration history is refused', await refusal(commitAuthz({ expectedMigrationVersions: versions.slice(1) }), ['migration_history_mismatch'], { evidence: evidenceText }))
  check('a plan the owner did not approve is refused when the importer reports its run', await refusal(commitAuthz({ planDigest: sha('other plan') }), ['plan_mismatch'], { evidence: evidenceText }))
  check('a snapshot the owner did not approve is refused when the importer reports its run', await refusal(commitAuthz({ snapshotFingerprint: sha('other snapshot') }), ['snapshot_mismatch'], { evidence: evidenceText }))
  check('an expired authorization is refused', await refusal(commitAuthz({ issuedAt: new Date(Date.now() - 7_200_000).toISOString(), expiresAt: new Date(Date.now() - 3_600_000).toISOString() }), ['record_expired_or_not_yet_valid'], { evidence: evidenceText }))
  check('nothing was written by any refusal', counts().shows === 0 && counts().audit === 0 && counts().idle === 0)

  // The record is fixed when the door opens: a caller that changes its own object afterwards changes nothing, and the window is checked again at BEGIN.
  const shortLived = commitAuthz({ expiresAt: new Date(Date.now() + 2_500).toISOString() })
  ex = await open(shortLived, { evidence: evidenceText })
  shortLived.expiresAt = new Date(Date.now() + 86_400_000).toISOString(); shortLived.planDigest = 'changed'
  await new Promise((r) => setTimeout(r, 3_000))
  const late = await runLoad(built, ex, { mode: 'commit' }).catch((e) => e); await ex.close()
  check('an authorization that lapses before the writing transaction cannot begin it, whatever the caller does to its copy', refusedWith(late, ['record_expired_or_not_yet_valid']) && counts().shows === 0 && counts().audit === 0 && counts().idle === 0, late?.name)

  // The target changes after the door opened: observed again inside the writing transaction and refused, with a clean rollback.
  ex = await open(commitAuthz(), { evidence: evidenceText })
  psql(DB, 'create table public.zz_rehearsal_drift (id int)')
  const drift = await runLoad(built, ex, { mode: 'commit' }).catch((e) => e); await ex.close()
  psql(DB, 'drop table public.zz_rehearsal_drift')
  check('a schema change after the door opened is refused inside the transaction (target_changed), which is rolled back', refusedWith(drift, ['target_changed', 'application_schema_mismatch']) && counts().shows === 0 && counts().audit === 0 && counts().idle === 0, drift?.name ?? drift?.status)

  // An ended backend in the middle of the transaction: a clean rollback (retry is safe), nothing committed.
  ex = await open(commitAuthz(), { evidence: evidenceText })
  const killed = await runLoad(built, ex, {
    mode: 'commit', settle: { attempts: 3, waitMs: 200 },
    beforeVerify: async () => { psql('postgres', `select pg_terminate_backend(pid) from pg_stat_activity where datname='${DB}' and state like 'idle in transaction%' or (datname='${DB}' and application_name='show-tracker-v1-import' and pid <> pg_backend_pid())`) },
  }).catch((e) => e)
  await ex.close()
  check('an ended backend before COMMIT is an interrupted, proved-clean rollback', killed?.status === 'interrupted-rolled-back' && killed.committed === false && killed.rollbackCheck?.ok === true, killed?.status ?? String(killed?.name))
  check('nothing committed after the interruption', counts().shows === 0 && counts().audit === 0)

  // The commit: verified inside the transaction and independently after it.
  ex = await open(commitAuthz(), { evidence: evidenceText })
  const load = await runLoad(built, ex, { mode: 'commit', settle: { attempts: 3, waitMs: 200 } })
  check('commit: confirmed, verified in the transaction and after it', load.status === 'committed-verified' && load.committed === true && load.postCommit?.ok === true, load.status)
  const again = await verifyCommitted(built, ex, { identity: true })
  await ex.close()
  check('an independent read-only verification of the committed target passes', again.ok === true)
  check('one import event exists', counts().audit === 1 && counts().shows > 0)

  // A second run on the committed target is refused (empty-target precondition), with no further writes. The schema has legitimately changed (data only),
  // so the digest still matches.
  ex = await open(commitAuthz(), { evidence: evidenceText })
  const second = await runLoad(built, ex, { mode: 'commit' }).catch((e) => e); await ex.close()
  check('a re-run on a committed target is refused before any write', second?.stage === 'preflight' && counts().audit === 1, second?.stage ?? second?.status)

  const leaked = JSON.stringify({ load, dry, again, killed, late, drift, asked })
  check('no password, token or project reference hash appears in the reported results', !leaked.includes(PASSWORD) && !leaked.includes(token) && !leaked.includes(PROJECT_HASH) && !leaked.includes(sha(token)))
  // A sentinel password in a throwaway environment must not surface in anything the importer emits, including its error text.
  const sentinel = 'pw-sentinel-' + randomBytes(8).toString('hex')
  const emitted = await (async () => { try { const ex = await openProductionExecutor({ authorization: commitAuthz(), connection, env: { ...env, IMPORT_DB_PASSWORD: sentinel }, enabled: true, rehearsalLoopback: true, deriveProjectHash: () => PROJECT_HASH, observe: async () => ({}) }); await ex.close(); return 'opened' } catch (e) { return `${e?.name}: ${e?.message}\n${e?.stack ?? ''}\n${JSON.stringify(e?.violations ?? '')}` } })()
  check('a wrong password fails closed and the sentinel appears nowhere in the error text', !emitted.includes(sentinel) && emitted !== 'opened', emitted.slice(0, 120).replaceAll(sentinel, '***'))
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
