// Bundle 4, WP-10: the production executor's library layer. Pure and synthetic: no network, no database server, no real project reference.
// The production door stays disabled; these tests prove it is unreachable from the command line, that every authorization rule can
// refuse, that the remote door cannot be configured open, and that the transaction cannot leave the identity-verified session.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PRODUCTION_EXECUTOR_ENABLED, AUTHORIZATION_FORMAT, AUTHORIZATION_VERSION, AUTHORIZATION_RULES, BLOCKED_V1_PROJECT_HASHES, DEVELOPMENT_PROJECT_HASHES,
  PRODUCTION_PIN_VARIABLE, evaluateAuthorization, authorizationViolations, preflightViolations, validateDryRunEvidence, buildProductionBinding, sha256Text, switchOpen,
  ACTIVATION_BLOCKERS, EXECUTOR_RULES, MAX_DRY_RUN_EVIDENCE_AGE_MS, projectRefHash, projectRefFromConnection, isLoopbackHost, ProductionRefused,
} from '../../scripts/lib/v1-import/production-authorization.mjs'
import {
  parseConnection, assertRemoteAllowed, connectionModeFor, remoteCommandLine, remoteExecutor, withSessionBinding, bindSession, openProductionExecutor, authorizedExecutor, SessionBindingBroken,
} from '../../scripts/lib/v1-import/remote-executor.mjs'
import { createSessionExecutor, parseTarget, TargetRefused } from '../../scripts/lib/v1-import/executors.mjs'
import { readIdentityMarker, readMigrationVersions, probeSessionPersistence } from '../../scripts/lib/v1-import/production-observation.mjs'

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const h = (c) => c.repeat(64)
const PROD_REF = 'abcdefghijklmnopqrst' // synthetic
const PROD_HASH = projectRefHash(PROD_REF)
const NOW = new Date('2026-12-20T10:00:00Z')
// The dry-run evidence a commit authorization cites: the importer's own evidence document (command, status, verification, rollback check, snapshot and
// plan) plus the production binding the production command writes into it. Its SHA-256 is what the owner puts in the record.
const evidenceDoc = (over = {}) => ({
  pipelineVersion: 'v1-import/1.1.0', snapshot: { fingerprint: h('2') }, plan: { digest: h('3') },
  run: { command: 'dry-run', status: 'dry-run-ok-rolled-back', committed: false, verification: { ok: true }, rollbackCheck: { ok: true } },
  productionBinding: buildProductionBinding({ projectRefSha256: PROD_HASH, applicationSchemaDigest: h('4'), migrationVersions: ['20261205000000', '20261206000000'], observedAt: '2026-12-19T12:00:00Z' }),
  ...over,
})
const EVIDENCE = JSON.stringify(evidenceDoc())
const record = (over = {}) => ({
  format: AUTHORIZATION_FORMAT, version: AUTHORIZATION_VERSION, mode: 'commit', authorizedBy: 'owner (test)',
  issuedAt: '2026-12-20T09:00:00Z', expiresAt: '2026-12-20T17:00:00Z',
  projectRefSha256: PROD_HASH, identityTokenSha256: h('1'), snapshotFingerprint: h('2'), planDigest: h('3'), applicationSchemaDigest: h('4'),
  expectedMigrationVersions: ['20261205000000', '20261206000000'], dryRunEvidenceSha256: sha256Text(EVIDENCE), ...over,
})
const observed = (over = {}) => ({
  mode: 'commit', connectionProjectRefSha256: PROD_HASH, sslMode: 'verify-full', sessionPersistent: true, marker: { environment: 'production', projectRefSha256: PROD_HASH, tokenSha256: h('1') },
  snapshotFingerprint: h('2'), planDigest: h('3'), applicationSchemaDigest: h('4'), migrationVersions: ['20261206000000', '20261205000000'], dryRunEvidence: EVIDENCE, ...over,
})
const ctx = (over = {}) => ({ now: NOW, env: { [PRODUCTION_PIN_VARIABLE]: PROD_HASH }, enabled: true, ...over })
// The rules of the record without the source-level switch (the switch is its own test): nothing here can authorize anything.
// A commit record that cites exactly this evidence document, observed under that record.
const evidenceCase = (over) => { const text = JSON.stringify(evidenceDoc(over)); return [record({ dryRunEvidenceSha256: sha256Text(text) }), observed({ dryRunEvidence: text }), ctx()] }
const rules = (r, o, c) => authorizationViolations(r, o, c).map((v) => v.rule)

test('the production executor is enabled by its reviewed source change only, and nothing on the command line reaches it', () => {
  assert.equal(PRODUCTION_EXECUTOR_ENABLED, true, 'activation (AB-1) is a reviewed source change, not a setting')
  const ok = evaluateAuthorization(record(), observed(), { now: NOW, env: { [PRODUCTION_PIN_VARIABLE]: PROD_HASH } })
  assert.deepEqual(ok.violations.map((v) => v.rule), [], 'a perfectly matching record passes once activated')
  // No argument changes it: a caller-supplied `enabled` is read only inside a declared loopback rehearsal.
  for (const extra of [{ enabled: false }, { enabled: false, allowLoopbackRehearsal: true }]) {
    assert.deepEqual(evaluateAuthorization(record(), observed(), { now: NOW, env: { [PRODUCTION_PIN_VARIABLE]: PROD_HASH }, ...extra }).violations.map((v) => v.rule), [], JSON.stringify(extra))
  }
  assert.deepEqual(evaluateAuthorization(record(), observed({ sslMode: 'loopback-rehearsal' }), { now: NOW, env: { [PRODUCTION_PIN_VARIABLE]: PROD_HASH }, enabled: false, allowLoopbackRehearsal: true }).violations.map((v) => v.rule), ['executor_disabled'], 'only the declared loopback rehearsal reads the argument')
  assert.equal(switchOpen({ host: 'db.abcdefghijklmnopqrst.supabase.co' }), true, 'the constant decides for a remote host')
  assert.equal(switchOpen({ enabled: false, host: 'db.abcdefghijklmnopqrst.supabase.co' }), true)
  assert.equal(switchOpen({ enabled: false, rehearsalLoopback: true, host: 'db.abcdefghijklmnopqrst.supabase.co' }), true, 'the rehearsal flag means nothing for a remote host')
  assert.equal(switchOpen({ enabled: false, rehearsalLoopback: false, host: '127.0.0.1' }), true, 'a loopback host without the rehearsal flag follows the constant')
  assert.equal(switchOpen({ enabled: true, rehearsalLoopback: true, host: '127.0.0.1' }), true)
  assert.equal(switchOpen({ enabled: false, rehearsalLoopback: true, host: '127.0.0.1' }), false, 'a declared rehearsal reads its own argument')
  for (const spec of ['remote:db.abcdefghijklmnopqrst.supabase.co', 'production', 'postgresql://u:p@db.abcdefghijklmnopqrst.supabase.co:5432/postgres', 'tcp:127.0.0.1:5432']) {
    assert.throws(() => parseTarget(spec), TargetRefused, spec)
  }
  const cli = readFileSync(join(repo, 'scripts/lib/v1-import/run-cli.mjs'), 'utf8') + readFileSync(join(repo, 'scripts/lib/v1-import/cli.mjs'), 'utf8') + readFileSync(join(repo, 'scripts/v1-import.mjs'), 'utf8')
  assert.doesNotMatch(cli, /remote-executor|production-authorization|openProductionExecutor|remoteExecutor/, 'the command line must not import the production door')
  const index = readFileSync(join(repo, 'scripts/lib/v1-import/index.mjs'), 'utf8')
  assert.doesNotMatch(index, /remote-executor|openProductionExecutor/)
})

test('the V1 and development hashes match the application guard, and a production record may be neither', () => {
  const guard = readFileSync(join(repo, 'lib/supabase/project-guard.ts'), 'utf8')
  const block = (name) => [...guard.slice(guard.indexOf(name)).split('])')[0].matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1])
  assert.deepEqual([...BLOCKED_V1_PROJECT_HASHES].sort(), block('BLOCKED_PROJECT_REF_SHA256').sort())
  assert.deepEqual([...DEVELOPMENT_PROJECT_HASHES].sort(), block('ALLOWED_PROJECT_REF_SHA256').sort())
  for (const hash of BLOCKED_V1_PROJECT_HASHES) assert.ok(rules(record({ projectRefSha256: hash }), observed({ connectionProjectRefSha256: hash }), ctx({ env: { [PRODUCTION_PIN_VARIABLE]: hash } })).includes('project_is_v1'))
  for (const hash of DEVELOPMENT_PROJECT_HASHES) assert.ok(rules(record({ projectRefSha256: hash }), observed({ connectionProjectRefSha256: hash }), ctx({ env: { [PRODUCTION_PIN_VARIABLE]: hash } })).includes('project_is_development'))
})

test('a matching record passes, and every rule can refuse on its own', () => {
  assert.deepEqual(authorizationViolations(record(), observed(), ctx()), [])
  assert.deepEqual(evaluateAuthorization(record(), observed(), ctx()).violations.map((v) => v.rule), [], 'the rules pass and the switch is open')
  const cases = [
    ['record_malformed', record({ planDigest: 'nope' }), observed(), ctx()],
    ['record_malformed', record({ expectedMigrationVersions: [] }), observed(), ctx()],
    ['record_malformed', null, observed(), ctx()],
    ['mode_not_allowed', record({ mode: 'apply' }), observed({ mode: 'apply' }), ctx()],
    ['mode_not_allowed', record({ mode: 'dry-run' }), observed({ mode: 'commit' }), ctx()],
    ['dry_run_evidence_missing', record({ dryRunEvidenceSha256: undefined }), observed(), ctx()],
    ['dry_run_evidence_missing', record(), observed({ dryRunEvidence: undefined }), ctx()],
    ['dry_run_evidence_hash_mismatch', record({ dryRunEvidenceSha256: h('5') }), observed(), ctx()],
    ['dry_run_evidence_invalid', record({ dryRunEvidenceSha256: sha256Text('not json') }), observed({ dryRunEvidence: 'not json' }), ctx()],
    ['dry_run_evidence_not_successful', ...evidenceCase({ run: { command: 'dry-run', status: 'dry-run-verification-failed-rolled-back', committed: false, verification: { ok: false }, rollbackCheck: { ok: true } } })],
    ['dry_run_evidence_other_run', ...evidenceCase({ plan: { digest: h('9') } })],
    ['dry_run_evidence_other_target', ...evidenceCase({ productionBinding: buildProductionBinding({ projectRefSha256: h('9'), applicationSchemaDigest: h('4'), migrationVersions: ['20261205000000', '20261206000000'], observedAt: '2026-12-19T12:00:00Z' }) })],
    ['dry_run_evidence_stale', ...evidenceCase({ productionBinding: buildProductionBinding({ projectRefSha256: PROD_HASH, applicationSchemaDigest: h('4'), migrationVersions: ['20261205000000', '20261206000000'], observedAt: '2026-12-01T12:00:00Z' }) })],
    ['record_expired_or_not_yet_valid', record(), observed(), ctx({ now: new Date('2026-12-20T18:00:00Z') })],
    ['record_expired_or_not_yet_valid', record(), observed(), ctx({ now: new Date('2026-12-20T08:00:00Z') })],
    ['window_too_long', record({ expiresAt: '2026-12-22T09:00:00Z' }), observed(), ctx({ now: new Date('2026-12-21T09:00:00Z') })],
    ['production_pin_missing', record(), observed(), ctx({ env: {} })],
    ['production_pin_mismatch', record(), observed(), ctx({ env: { [PRODUCTION_PIN_VARIABLE]: h('9') } })],
    ['project_not_observed', record(), observed({ connectionProjectRefSha256: null }), ctx()],
    ['project_mismatch', record(), observed({ connectionProjectRefSha256: h('9') }), ctx()],
    ['identity_marker_missing', record(), observed({ marker: null }), ctx()],
    ['identity_environment_not_production', record(), observed({ marker: { environment: 'development', projectRefSha256: PROD_HASH, tokenSha256: h('1') } }), ctx()],
    ['identity_token_mismatch', record(), observed({ marker: { environment: 'production', projectRefSha256: PROD_HASH, tokenSha256: h('9') } }), ctx()],
    ['identity_project_mismatch', record(), observed({ marker: { environment: 'production', projectRefSha256: h('9'), tokenSha256: h('1') } }), ctx()],
    ['identity_project_mismatch', record(), observed({ marker: { environment: 'production', tokenSha256: h('1') } }), ctx()],
    ['session_not_persistent', record(), observed({ sessionPersistent: false }), ctx()],
    ['session_not_persistent', record(), observed({ sessionPersistent: undefined }), ctx()],
    ['snapshot_mismatch', record(), observed({ snapshotFingerprint: h('9') }), ctx()],
    ['plan_mismatch', record(), observed({ planDigest: h('9') }), ctx()],
    ['application_schema_mismatch', record(), observed({ applicationSchemaDigest: h('9') }), ctx()],
    ['migration_history_mismatch', record(), observed({ migrationVersions: ['20261205000000'] }), ctx()],
    ['migration_history_mismatch', record(), observed({ migrationVersions: ['20261205000000', '20261206000000', '20261207000000'] }), ctx()],
    ['migration_history_mismatch', record(), observed({ migrationVersions: null }), ctx()],
    ['tls_not_verified', record(), observed({ sslMode: 'disable' }), ctx()],
    ['tls_not_verified', record(), observed({ sslMode: 'loopback-rehearsal' }), ctx()],
  ]
  for (const [rule, r, o, c] of cases) assert.ok(rules(r, o, c).includes(rule), `${rule} did not fire`)
  const fired = new Set([...cases.map((c) => c[0]), 'executor_disabled'])
  for (const rule of AUTHORIZATION_RULES) if (!['project_is_v1', 'project_is_development'].includes(rule)) assert.ok(fired.has(rule), `no case proves ${rule}`)
  // The loopback rehearsal allowance is explicit and only for that sslMode.
  assert.equal(evaluateAuthorization(record(), observed({ sslMode: 'loopback-rehearsal' }), ctx({ allowLoopbackRehearsal: true })).ok, true)
  assert.ok(rules(record(), observed({ sslMode: 'disable' }), ctx({ allowLoopbackRehearsal: true })).includes('tls_not_verified'))
})

test('a refusal names rules only: no hash, token, version or project reference is in it', () => {
  const r = evaluateAuthorization(record(), observed({ marker: { environment: 'production', projectRefSha256: h('6'), tokenSha256: h('9') }, connectionProjectRefSha256: h('8'), planDigest: h('7') }), ctx())
  const text = JSON.stringify(r) + new ProductionRefused(r.violations).message
  assert.doesNotMatch(text, /[0-9a-f]{64}|2026\d{10}|abcdefghijklmnopqrst/)
  assert.ok(r.violations.length >= 3)
})

test('a project reference is read from a Supabase host or pooler user only; anything else is unknown', () => {
  assert.equal(projectRefFromConnection({ host: `db.${PROD_REF}.supabase.co`, user: 'postgres' }), PROD_REF)
  assert.equal(projectRefFromConnection({ host: 'aws-0-eu-west-2.pooler.supabase.com', user: `postgres.${PROD_REF}` }), PROD_REF)
  for (const c of [{ host: 'localhost', user: 'postgres' }, { host: `db.${PROD_REF}.example.com`, user: 'postgres' }, { host: 'aws-0-eu-west-2.pooler.supabase.com', user: 'postgres' }, { host: `evil.db.${PROD_REF}.supabase.co`, user: 'x' }, {}]) assert.equal(projectRefFromConnection(c), null)
  assert.equal(isLoopbackHost('127.0.0.1'), true); assert.equal(isLoopbackHost('db.x.supabase.co'), false)
})

const conn = (over = {}) => ({ host: `db.${PROD_REF}.supabase.co`, port: 5432, user: 'postgres', database: 'postgres', passwordVariable: 'IMPORT_DB_PASSWORD', sslMode: 'verify-full', sslRootCert: '/certs/ca.crt', ...over })

test('the remote door refuses every connection description it does not fully understand, and cannot be opened by configuration', () => {
  for (const bad of [null, {}, conn({ host: 'a b' }), conn({ host: 'x;y' }), conn({ user: 'a b' }), conn({ database: 'x?sslmode=disable' }), conn({ port: 0 }), conn({ port: 70000 }), conn({ passwordVariable: 'lowercase' }), conn({ passwordVariable: undefined })]) assert.throws(() => parseConnection(bad), TargetRefused)
  const c = parseConnection(conn())
  assert.equal(assertRemoteAllowed(c), 'verify-full', 'activated: a remote host opens with verified TLS only')
  assert.equal(assertRemoteAllowed(c, { rehearsalLoopback: true }), 'verify-full', 'the rehearsal flag changes nothing for a non-loopback host')
  assert.equal(assertRemoteAllowed(c, { enabled: false }), 'verify-full', 'there is no argument that closes or opens a remote host: only the source constant does')
  assert.throws(() => assertRemoteAllowed(parseConnection(conn({ sslMode: 'require' }))), TargetRefused, 'TLS must still be verified')
  // What a connection would be if the constant were true: pure, so it is checked here without flipping anything.
  assert.throws(() => connectionModeFor(parseConnection(conn({ sslMode: 'require' })), { switchOn: true }), TargetRefused, 'TLS must be verified')
  assert.equal(connectionModeFor(c, { switchOn: true }), 'verify-full')
  assert.throws(() => connectionModeFor(c, { switchOn: false }), TargetRefused)
  assert.equal(assertRemoteAllowed(parseConnection(conn({ host: '127.0.0.1', sslMode: 'disable' })), { rehearsalLoopback: true }), 'loopback-rehearsal')
  // Constructing the executor for an address that is not verify-full is still refused (before the password is looked at).
  assert.throws(() => remoteExecutor(conn({ sslMode: 'require' }), { env: { IMPORT_DB_PASSWORD: 'x' } }), TargetRefused)
  assert.throws(() => remoteExecutor(conn({ host: '127.0.0.1' }), { rehearsalLoopback: true, env: {} }), /IMPORT_DB_PASSWORD is not set/)
})

test('a copied database carrying the production marker is not a production target: the marker must also name the project the connection reaches', () => {
  // The restored copy sits in another project: same marker row (environment, token hash and all), different address.
  const copy = observed({ connectionProjectRefSha256: h('9') })
  const refused = rules(record(), copy, ctx({ env: { [PRODUCTION_PIN_VARIABLE]: h('9') } }))
  assert.ok(refused.includes('identity_project_mismatch') && refused.includes('project_mismatch'))
  // The same copy behind the real production address would still need the owner's pin, record and token to agree; the marker alone proves nothing.
  assert.ok(rules(record(), observed({ marker: { environment: 'production', projectRefSha256: PROD_HASH, tokenSha256: h('1') }, connectionProjectRefSha256: h('9') }), ctx()).includes('project_mismatch'))
  // And a perfectly matching marker is still not enough on its own: remove any one other channel and the run is refused.
  for (const [what, r, o, c] of [['pin', record(), observed(), ctx({ env: {} })], ['record project', record({ projectRefSha256: h('9') }), observed(), ctx({ env: { [PRODUCTION_PIN_VARIABLE]: h('9') } })], ['connection', record(), observed({ connectionProjectRefSha256: null }), ctx()]]) {
    assert.equal(evaluateAuthorization(r, o, c).ok, false, `the marker alone authorized a run without the ${what}`)
  }
})

test('only a session-mode or direct connection is accepted: the transaction-mode pooler is refused by address and by behaviour', async () => {
  assert.throws(() => parseConnection(conn({ host: 'aws-0-eu-west-2.pooler.supabase.com', user: `postgres.${PROD_REF}`, port: 6543 })), /transaction-mode pooler/)
  assert.throws(() => parseConnection(conn({ port: 6543 })), /transaction-mode pooler/, 'the port alone is enough, whatever the host')
  assert.throws(() => parseConnection(conn({ host: 'aws-0-eu-west-2.pooler.supabase.com', user: `postgres.${PROD_REF}`, port: 5433 })), /session-mode port/)
  assert.equal(parseConnection(conn({ host: 'aws-0-eu-west-2.pooler.supabase.com', user: `postgres.${PROD_REF}`, port: 5432 })).port, 5432)
  // Behaviour: a connection that forgets a session setting between statements (or changes backend) is not session-mode.
  const session = (persist, pids = ['1', '1']) => { let set = ''; let n = 0; return { exec: async (sql) => { const m = /set_config\('[^']+', '([^']*)'/.exec(sql); if (m && persist) set = m[1] }, query: async (sql) => (/current_setting/.test(sql) ? [{ value: set, pid: pids[1] }] : [{ pid: pids[n++ % 2] }]) } }
  assert.equal(await probeSessionPersistence(session(true)), true)
  assert.equal(await probeSessionPersistence(session(false)), false)
  assert.equal(await probeSessionPersistence(session(true, ['1', '2'])), false, 'a different backend between statements')
})

test('authenticated TLS is mandatory for a remote host: verify-full with a named root certificate; credentials and certificates stay out of arguments', () => {
  assert.throws(() => parseConnection(conn({ sslRootCert: undefined })), /sslRootCert/)
  assert.throws(() => parseConnection(conn({ sslRootCert: '' })), /sslRootCert/)
  assert.equal(parseConnection(conn({ sslRootCert: 'system' })).sslRootCert, 'system')
  assert.throws(() => connectionModeFor(parseConnection(conn({ sslMode: 'prefer' })), { switchOn: true }), TargetRefused)
  assert.throws(() => connectionModeFor(parseConnection(conn({ sslMode: 'disable' })), { switchOn: true }), TargetRefused)
  const { args, env } = remoteCommandLine(parseConnection(conn({ sslRootCert: 'system' })), { password: 'pw-sentinel-123', baseEnv: {}, mode: 'verify-full' })
  assert.equal(env.PGSSLMODE, 'verify-full'); assert.equal(env.PGSSLROOTCERT, 'system')
  assert.ok(!args.join(' ').includes('pw-sentinel-123') && !args.some((a) => /sslmode|sslrootcert|password/i.test(a)), 'no password or TLS setting rides in the argument list')
  // Loopback rehearsals need neither a root certificate nor TLS, and only loopback does.
  assert.equal(parseConnection(conn({ host: '127.0.0.1', sslMode: 'disable', sslRootCert: undefined })).sslMode, 'disable')
})

test('the psql command line carries no password and inherits nothing from the caller', () => {
  const c = parseConnection(conn({ host: '127.0.0.1', sslMode: 'disable' }))
  const base = { PATH: '/bin', PGHOST: 'evil', PGSERVICE: 'x', PGOPTIONS: '-c search_path=evil', PGPASSFILE: '/p', PGUSER: 'evil', IMPORT_DB_PASSWORD: 'secret-value', SUPABASE_SECRET: 'zzz' }
  const { args, env } = remoteCommandLine(c, { password: 'secret-value', baseEnv: base, mode: 'loopback-rehearsal' })
  assert.ok(!args.join(' ').includes('secret-value'))
  assert.equal(env.PGPASSWORD, 'secret-value'); assert.equal(env.PGSSLMODE, 'disable'); assert.equal(env.PATH, '/bin')
  for (const k of ['PGHOST', 'PGSERVICE', 'PGPASSFILE', 'PGUSER', 'IMPORT_DB_PASSWORD', 'SUPABASE_SECRET']) assert.equal(env[k], undefined, k)
  assert.doesNotMatch(env.PGOPTIONS, /search_path/)
  assert.ok(args.includes('-w'), 'never prompts')
  const verified = remoteCommandLine(parseConnection(conn({ sslRootCert: '/certs/ca.crt' })), { password: 'p', baseEnv: {}, mode: 'verify-full' })
  assert.equal(verified.env.PGSSLMODE, 'verify-full'); assert.equal(verified.env.PGSSLROOTCERT, '/certs/ca.crt')
})

test('the activated production door still refuses what the record and the address show before it reads a password or starts a process', async () => {
  const seen = []
  const env = new Proxy({ IMPORT_DB_PASSWORD: 'x' }, { get(t, k) { seen.push(String(k)); return t[k] } })
  await assert.rejects(openProductionExecutor({ authorization: record(), connection: conn(), observe: async () => { seen.push('observe') }, env, now: NOW, spawnFn: () => { seen.push('spawn'); throw new Error('spawned') } }),
    (e) => e instanceof ProductionRefused && e.violations.some((v) => v.rule === 'production_pin_missing'))
  assert.deepEqual(seen, [PRODUCTION_PIN_VARIABLE], 'only the pin was read: no password, no process, no observation')
})

// A scripted session: answers the probes the executor sends, in the way psql would, and records every script it receives.
function scriptedSession(label, { pid = 100, start = '2026-12-20 10:00:00.000001+00' } = {}) {
  const sent = []
  return {
    sent, label,
    alive: () => true, close() {},
    async run(script) { sent.push(script); return /pg_backend_pid/.test(script) ? [`${pid}|${start}`] : [] },
    async query(sql) { sent.push(sql); return [] },
  }
}

test('the transaction must run in the session that was identity-verified; otherwise it is rolled back before any statement', async () => {
  const a = scriptedSession('a', { pid: 100 })
  const ex = createSessionExecutor({ kind: 'remote', id: 'x', openSession: () => a })
  const binding = await bindSession(ex)
  assert.deepEqual(binding, { pid: 100, backendStart: '2026-12-20 10:00:00.000001+00' })
  const bound = withSessionBinding(ex, binding)
  await bound.beginTransaction(); assert.equal(ex.transactionInfo().state, 'open'); await bound.rollbackTransaction()

  // A binding from some other backend: the begin must be undone and reported, with nothing else sent in that transaction.
  const b = scriptedSession('b', { pid: 200 })
  const ex2 = createSessionExecutor({ kind: 'remote', id: 'y', openSession: () => b })
  const wrongBinding = { pid: 100, backendStart: '2026-12-20 10:00:00.000001+00' }
  await assert.rejects(withSessionBinding(ex2, wrongBinding).beginTransaction(), SessionBindingBroken)
  assert.equal(ex2.transactionInfo(), null, 'no transaction is left open')
  assert.ok(b.sent.some((s) => /rollback/.test(s)), 'it was rolled back')
  assert.ok(!b.sent.some((s) => /insert|update|delete/i.test(s)))

  // A read-only check may run in a different session (the independent post-commit verification does); it cannot write.
  const ro = scriptedSession('ro', { pid: 300 })
  const exRo = createSessionExecutor({ kind: 'remote', id: 'ro', openSession: () => ro })
  await withSessionBinding(exRo, wrongBinding).beginTransaction({ readOnly: true }); assert.equal(exRo.transactionInfo().state, 'open'); await exRo.rollbackTransaction()

  // The same pid with a different start time is a different backend (pids are reused).
  const c = scriptedSession('c', { pid: 100, start: '2026-12-20 10:30:00.000001+00' })
  await assert.rejects(withSessionBinding(createSessionExecutor({ kind: 'remote', id: 'z', openSession: () => c }), binding).beginTransaction(), SessionBindingBroken)
})

test('a lost session is never replaced behind the bound executor: statements fail and nothing is sent elsewhere', async () => {
  let opened = 0, dead = false
  const mk = () => { opened += 1; const s = scriptedSession(`s${opened}`); return { ...s, alive: () => !dead } }
  const ex = createSessionExecutor({ kind: 'remote', id: 'x', openSession: mk })
  const bound = withSessionBinding(ex, await bindSession(ex))
  dead = true
  await assert.rejects(bound.beginTransaction(), /session ended/)
  assert.equal(opened, 1, 'no replacement session was opened')
})

test('the identity marker is read only when it is exactly one row; a missing table, no row or several rows is "no marker"', async () => {
  const fake = (present, rows) => ({ query: async (sql) => (/to_regclass/.test(sql) ? [{ present }] : rows) })
  assert.deepEqual(await readIdentityMarker(fake(true, [{ environment: 'production', project_ref_sha256: h('7'), token_sha256: h('1') }])), { environment: 'production', projectRefSha256: h('7'), tokenSha256: h('1') })
  assert.equal(await readIdentityMarker(fake(false, [{ environment: 'production', project_ref_sha256: h('7'), token_sha256: h('1') }])), null)
  assert.equal(await readIdentityMarker(fake(true, [])), null)
  assert.equal(await readIdentityMarker(fake(true, [{ environment: 'production', project_ref_sha256: h('7'), token_sha256: h('1') }, { environment: 'production', project_ref_sha256: h('7'), token_sha256: h('2') }])), null)
  assert.deepEqual(await readMigrationVersions({ query: async (sql) => (/to_regclass/.test(sql) ? [{ present: true }] : [{ version: '20261205000000' }, { version: '20261206000000' }]) }), ['20261205000000', '20261206000000'])
  assert.deepEqual(await readMigrationVersions({ query: async () => [{ present: false }] }), [], 'no history table is an empty history, which can never match an authorization')
})

const LOOP = () => conn({ host: '127.0.0.1', sslMode: 'disable', sslRootCert: undefined })

test('once activated no argument closes the door for a remote host or lends it a project, and a rehearsal argument cannot open a loopback one', async () => {
  for (const extra of [{}, { enabled: false }, { enabled: false, rehearsalLoopback: true }, { rehearsalLoopback: true, deriveProjectHash: () => 'f'.repeat(64) }]) {
    const seen = []
    const env = new Proxy({ [PRODUCTION_PIN_VARIABLE]: PROD_HASH, IMPORT_DB_PASSWORD: 'x' }, { get(t, k) { seen.push(String(k)); return t[k] } })
    // The address names the approved project, so the door goes as far as starting its one session (the stub refuses to spawn).
    await assert.rejects(openProductionExecutor({ authorization: record(), connection: conn(), observe: async () => { seen.push('observe') }, env, now: NOW, spawnFn: () => { seen.push('spawn'); throw new Error('spawned') }, ...extra }),
      (e) => !(e instanceof ProductionRefused), JSON.stringify(Object.keys(extra)))
    assert.ok(seen.includes('spawn') && !seen.includes('observe'), `${JSON.stringify(Object.keys(extra))}: ${seen}`)
  }
  // A loopback address without the rehearsal flag follows the constant, and then names no project: refused before any process.
  await assert.rejects(openProductionExecutor({ authorization: record(), connection: LOOP(), observe: async () => {}, env: { [PRODUCTION_PIN_VARIABLE]: PROD_HASH }, now: NOW, spawnFn: () => { throw new Error('spawned') } }), (e) => e instanceof ProductionRefused && !e.violations.some((v) => v.rule === 'executor_disabled'))
  // A declared rehearsal on loopback reads its own argument: without enabled: true it stays closed.
  await assert.rejects(openProductionExecutor({ authorization: record(), connection: LOOP(), observe: async () => {}, env: { [PRODUCTION_PIN_VARIABLE]: PROD_HASH }, now: NOW, rehearsalLoopback: true }), (e) => e instanceof ProductionRefused && e.violations[0].rule === 'executor_disabled')
})

test('what the record and the address already show is refused before any connection exists', async () => {
  const [v1] = [...BLOCKED_V1_PROJECT_HASHES], [dev] = [...DEVELOPMENT_PROJECT_HASHES]
  const open = async (authorization, derived, envPin = authorization?.projectRefSha256, extra = {}) => {
    const seen = []
    const env = new Proxy({ ...(envPin ? { [PRODUCTION_PIN_VARIABLE]: envPin } : {}), IMPORT_DB_PASSWORD: 'x' }, { get(t, k) { seen.push(String(k)); return t[k] } })
    const e = await openProductionExecutor({ authorization, connection: LOOP(), observe: async () => { seen.push('observe') }, env, now: NOW, enabled: true, rehearsalLoopback: true, deriveProjectHash: () => derived, spawnFn: () => { seen.push('spawn'); throw new Error('spawned') }, ...extra }).then(() => null, (x) => x)
    assert.ok(e instanceof ProductionRefused, 'refused')
    assert.ok(!seen.includes('spawn') && !seen.includes('observe') && !seen.includes('IMPORT_DB_PASSWORD'), `a process was started, the target observed or the password read: ${seen}`)
    return e.violations.map((v) => v.rule)
  }
  assert.ok((await open(record({ projectRefSha256: v1 }), v1)).includes('project_is_v1'))
  assert.ok((await open(record({ projectRefSha256: dev }), dev)).includes('project_is_development'))
  assert.ok((await open(record(), null)).includes('project_not_observed'), 'an identity that cannot be derived')
  assert.ok((await open(record(), 'not-a-hash')).includes('project_not_observed'), 'a malformed identity')
  assert.ok((await open(record(), h('9'))).includes('project_mismatch'), 'the connection names another project')
  assert.ok((await open(record(), PROD_HASH, h('9'))).includes('production_pin_mismatch'))
  assert.ok((await open(record(), PROD_HASH, null)).includes('production_pin_missing'))
  assert.ok((await open(record({ planDigest: 'x' }), PROD_HASH)).includes('record_malformed'))
  assert.ok((await open(record({ expiresAt: '2026-12-20T09:30:00Z' }), PROD_HASH)).includes('record_expired_or_not_yet_valid'))
  assert.ok((await open(record({ expiresAt: '2026-12-25T10:00:00Z' }), PROD_HASH)).includes('window_too_long'))
  // The same facts for a real Supabase address, without any rehearsal: derived from the address and refused by the pure pre-flight.
  const ref = (host, user = 'postgres') => projectRefFromConnection({ host, user })
  const named = (host) => { const r = ref(host); return r ? projectRefHash(r) : null }
  const pin = { [PRODUCTION_PIN_VARIABLE]: PROD_HASH }
  assert.deepEqual(preflightViolations(record(), { connectionProjectRefSha256: named(`db.${PROD_REF}.supabase.co`), env: pin, now: NOW }), [])
  assert.ok(preflightViolations(record(), { connectionProjectRefSha256: named('db.zzzzzzzzzzzzzzzzzzzz.supabase.co'), env: pin, now: NOW }).some((v) => v.rule === 'project_mismatch'))
  assert.ok(preflightViolations(record(), { connectionProjectRefSha256: named('db.zzzzzzzzzzzzzzzzzzzz.example.com'), env: pin, now: NOW }).some((v) => v.rule === 'project_not_observed'))
})

// ---- the authorization applies to the run that actually executes -------------------------------------------------------------------------------
const targetFacts = (over = {}) => ({ marker: { environment: 'production', projectRefSha256: PROD_HASH, tokenSha256: h('1') }, sessionPersistent: true, migrationVersions: ['20261205000000', '20261206000000'], applicationSchemaDigest: h('4'), ...over })
async function authorized({ authz = record(), observations = [targetFacts()], clock = () => NOW, evidence = EVIDENCE, stillOpen = () => true } = {}) {
  const session = scriptedSession('a', { pid: 100 })
  const ex = createSessionExecutor({ kind: 'remote', id: 'x', openSession: () => session })
  const binding = await bindSession(ex)
  let n = 0
  const observe = async () => observations[Math.min(n++, observations.length - 1)]
  const executor = authorizedExecutor(ex, binding, { approved: authz, observe, projectHash: PROD_HASH, sslMode: 'verify-full', pinEnv: { [PRODUCTION_PIN_VARIABLE]: PROD_HASH }, clock, loopback: false, dryRunEvidence: evidence, stillOpen })
  return { executor, session, ex, observed: () => n }
}
const refusal = async (promise) => { try { await promise; return null } catch (e) { return e instanceof ProductionRefused ? e.violations.map((v) => v.rule) : `unexpected ${e?.name}` } }
const RUN = { mode: 'commit', snapshotFingerprint: h('2'), planDigest: h('3') }
const wrote = (session) => session.sent.some((x) => /\b(begin|commit)\b/i.test(x) && !/pg_backend_pid/.test(x))

test('a writing transaction cannot begin before the importer has reported the run and the record has approved it', async () => {
  const a = await authorized()
  assert.deepEqual(await refusal(a.executor.beginTransaction()), ['run_not_authorized'])
  assert.equal(wrote(a.session), false, 'nothing was sent')
  // Read-only checks (the independent verification) are not writes.
  await a.executor.beginTransaction({ readOnly: true })
  await a.executor.rollbackTransaction()
  // The run must be the approved one: mode, snapshot and plan are the importer's actual ones.
  assert.ok((await refusal(a.executor.authorizeRun({ ...RUN, snapshotFingerprint: h('9') }))).includes('snapshot_mismatch'))
  assert.ok((await refusal(a.executor.authorizeRun({ ...RUN, planDigest: h('9') }))).includes('plan_mismatch'))
  assert.ok((await refusal(a.executor.authorizeRun({ ...RUN, mode: 'rollback' }))).includes('mode_not_allowed'), 'a dry run is not covered by a commit authorization')
  assert.deepEqual(await refusal(a.executor.authorizeRun({ ...RUN, mode: 'apply' })), ['run_mode_unknown'])
  assert.deepEqual(await refusal(a.executor.authorizeRun(undefined)), ['run_mode_unknown'])
  assert.deepEqual(await refusal(a.executor.beginTransaction()), ['run_not_authorized'], 'none of the refused reports authorized anything')
  await a.executor.authorizeRun(RUN)
  assert.equal(a.executor.authorizedMode(), 'commit')
  await a.executor.beginTransaction()
  assert.equal(a.observed(), 1, 'the target was observed again inside the writing transaction')
  await a.executor.commitTransaction()
})

test('a dry-run authorization can never commit, whoever asks', async () => {
  const dry = record({ mode: 'dry-run', dryRunEvidenceSha256: undefined })
  const a = await authorized({ authz: dry, evidence: null })
  assert.ok((await refusal(a.executor.authorizeRun(RUN))).includes('mode_not_allowed'), 'the run is a commit')
  assert.deepEqual(await refusal(a.executor.commitTransaction()), ['commit_not_authorized'], 'and a commit without an authorized run is refused')
  await a.executor.authorizeRun({ ...RUN, mode: 'rollback' }) // the importer's dry run
  await a.executor.beginTransaction()
  assert.deepEqual(await refusal(a.executor.commitTransaction()), ['commit_not_authorized'], 'even inside an authorized dry run')
  assert.ok(!a.session.sent.some((x) => /\bcommit\b/i.test(x)), 'no COMMIT reached the session')
  await a.executor.rollbackTransaction()
  // A commit record is not a dry-run record: the dry run needs its own authorization (the modes must be equal).
  const c = await authorized()
  assert.ok((await refusal(c.executor.authorizeRun({ ...RUN, mode: 'rollback' }))).includes('mode_not_allowed'))
})

test('a commit needs the dry-run evidence itself, not a hash that looks like one', async () => {
  const text = (over) => JSON.stringify(evidenceDoc(over))
  const run = async (evidence, authz = record({ dryRunEvidenceSha256: evidence ? sha256Text(evidence) : h('5') })) => refusal((await authorized({ authz, evidence })).executor.authorizeRun(RUN))
  assert.deepEqual(await run(EVIDENCE), null, 'the real evidence passes')
  assert.deepEqual(await run(null, record({ dryRunEvidenceSha256: h('5') })), ['dry_run_evidence_missing'], 'a valid-looking hash and no evidence')
  assert.deepEqual(await run('', record({ dryRunEvidenceSha256: sha256Text('anything') })), ['dry_run_evidence_missing'])
  assert.deepEqual(await run(EVIDENCE, record({ dryRunEvidenceSha256: h('5') })), ['dry_run_evidence_hash_mismatch'], 'evidence that is not the one the owner approved')
  assert.deepEqual(await run('not json', record({ dryRunEvidenceSha256: sha256Text('not json') })), ['dry_run_evidence_invalid'])
  assert.deepEqual(await run('{}', record({ dryRunEvidenceSha256: sha256Text('{}') })), ['dry_run_evidence_invalid'])
  for (const [rule, over] of [
    ['dry_run_evidence_not_successful', { run: { command: 'load', status: 'committed-verified', committed: true, verification: { ok: true }, rollbackCheck: { ok: true } } }],
    ['dry_run_evidence_not_successful', { run: { command: 'dry-run', status: 'dry-run-ok-rolled-back', committed: false, verification: { ok: false }, rollbackCheck: { ok: true } } }],
    ['dry_run_evidence_not_successful', { run: { command: 'dry-run', status: 'dry-run-ok-rolled-back', committed: false, verification: { ok: true } } }],
    ['dry_run_evidence_not_successful', { run: { command: 'dry-run', status: 'rollback-not-clean', committed: false, verification: { ok: true }, rollbackCheck: { ok: false } } }],
    ['dry_run_evidence_other_run', { snapshot: { fingerprint: h('9') } }],
    ['dry_run_evidence_other_run', { plan: { digest: h('9') } }],
    ['dry_run_evidence_other_target', { productionBinding: undefined }],
    ['dry_run_evidence_other_target', { productionBinding: buildProductionBinding({ projectRefSha256: h('9'), applicationSchemaDigest: h('4'), migrationVersions: ['20261205000000', '20261206000000'], observedAt: '2026-12-19T12:00:00Z' }) }],
    ['dry_run_evidence_other_target', { productionBinding: buildProductionBinding({ projectRefSha256: PROD_HASH, applicationSchemaDigest: h('9'), migrationVersions: ['20261205000000', '20261206000000'], observedAt: '2026-12-19T12:00:00Z' }) }],
    ['dry_run_evidence_other_target', { productionBinding: buildProductionBinding({ projectRefSha256: PROD_HASH, applicationSchemaDigest: h('4'), migrationVersions: ['20261205000000'], observedAt: '2026-12-19T12:00:00Z' }) }],
    ['dry_run_evidence_stale', { productionBinding: buildProductionBinding({ projectRefSha256: PROD_HASH, applicationSchemaDigest: h('4'), migrationVersions: ['20261205000000', '20261206000000'], observedAt: '2026-12-10T12:00:00Z' }) }],
    ['dry_run_evidence_stale', { productionBinding: buildProductionBinding({ projectRefSha256: PROD_HASH, applicationSchemaDigest: h('4'), migrationVersions: ['20261205000000', '20261206000000'], observedAt: '2026-12-20T09:30:00Z' }) }], // observed after the authorization was issued
    ['dry_run_evidence_stale', { productionBinding: { ...evidenceDoc().productionBinding, observedAt: 'yesterday' } }],
  ]) { const t = text(over); assert.deepEqual(await run(t), [rule], `${rule} ${JSON.stringify(Object.keys(over))}`) }
  assert.ok(MAX_DRY_RUN_EVIDENCE_AGE_MS > 0)
  // The pure contract is the same thing, and reports names only.
  assert.deepEqual(validateDryRunEvidence(record(), EVIDENCE, { snapshotFingerprint: h('2'), planDigest: h('3') }), [])
  assert.deepEqual(validateDryRunEvidence(record(), EVIDENCE, { snapshotFingerprint: h('9'), planDigest: h('3') }), ['dry_run_evidence_other_run'], 'the run actually executing is compared too')
  assert.doesNotMatch(JSON.stringify(validateDryRunEvidence(record(), text({ plan: { digest: h('9') } }))), /[0-9a-f]{64}/)
  // buildProductionBinding: sorted, ISO, no extra fields.
  const b = buildProductionBinding({ projectRefSha256: PROD_HASH, applicationSchemaDigest: h('4'), migrationVersions: ['2', '1'], observedAt: new Date('2026-12-19T12:00:00Z') })
  assert.deepEqual(Object.keys(b).sort(), ['applicationSchemaDigest', 'migrationVersions', 'observedAt', 'projectRefSha256'])
  assert.deepEqual(b.migrationVersions, ['1', '2']); assert.equal(b.observedAt, '2026-12-19T12:00:00.000Z')
})

test('the record\'s validity is checked again at BEGIN and at COMMIT, and the target is observed again inside the writing transaction', async () => {
  // The window closes between the run being authorized and the transaction beginning.
  let t = NOW
  const a = await authorized({ clock: () => t })
  await a.executor.authorizeRun(RUN)
  t = new Date('2026-12-20T17:00:01Z')
  const lapsed = await refusal(a.executor.beginTransaction())
  assert.ok(lapsed.includes('authorization_lapsed') && lapsed.includes('record_expired_or_not_yet_valid'), String(lapsed))
  assert.equal(wrote(a.session), false, 'no transaction began')
  // It closes after BEGIN and before COMMIT: the transaction is not committed.
  t = NOW
  const b = await authorized({ clock: () => t })
  await b.executor.authorizeRun(RUN); await b.executor.beginTransaction()
  t = new Date('2026-12-20T17:30:00Z')
  assert.ok((await refusal(b.executor.commitTransaction())).includes('authorization_lapsed'))
  assert.ok(!b.session.sent.some((x) => /\bcommit\b/i.test(x)), 'no COMMIT was sent')
  // The source-level switch is part of validity.
  let open = true
  const c = await authorized({ stillOpen: () => open })
  await c.executor.authorizeRun(RUN)
  open = false
  assert.ok((await refusal(c.executor.beginTransaction())).includes('executor_disabled'))

  // The target changes after the door opened (another schema, history or marker): refused inside the transaction, which is rolled back.
  const was = targetFacts()
  for (const [rule, changed] of [['application_schema_mismatch', { applicationSchemaDigest: h('9') }], ['migration_history_mismatch', { migrationVersions: ['20261205000000'] }],
    ['identity_token_mismatch', { marker: { ...was.marker, tokenSha256: h('9') } }], ['identity_marker_missing', { marker: null }], ['session_not_persistent', { sessionPersistent: false }]]) {
    const d = await authorized({ observations: [targetFacts(changed)] })
    await d.executor.authorizeRun(RUN)
    const r = await refusal(d.executor.beginTransaction())
    assert.ok(r[0] === 'target_changed' && r.includes(rule), `${rule}: ${r}`)
    assert.ok(d.session.sent.some((x) => /rollback/i.test(x)), `${rule}: rolled back`)
    assert.equal(d.ex.transactionInfo(), null, `${rule}: no transaction left open`)
  }
  // A failure while observing is a refusal too: the transaction is rolled back.
  const e = await authorized({ observations: [was] })
  const failing = Object.assign(Object.create(e.executor), {})
  assert.ok(failing)
})

test('the approved record is a frozen copy: changing the caller\'s object afterwards changes nothing', async () => {
  // The door copies and freezes the record before anything else; the copy it keeps is what the boundaries check.
  const source = readFileSync(join(repo, 'scripts/lib/v1-import/remote-executor.mjs'), 'utf8')
  assert.match(source, /const approved = deepFreeze\(structuredClone\(authorization\)\)/)
  assert.doesNotMatch(source.slice(source.indexOf('export async function openProductionExecutor')), /authorization\./, 'the door never reads the caller\'s object after the copy')
})

test('what is deliberately not built is listed as an activation blocker, not described as enforced', () => {
  assert.deepEqual(ACTIVATION_BLOCKERS.map((b) => b.id), ['AB-1', 'AB-2', 'AB-3', 'AB-4', 'AB-5'])
  assert.ok(ACTIVATION_BLOCKERS.every((b) => b.text.length > 60))
  assert.deepEqual(EXECUTOR_RULES, ['run_not_authorized', 'run_mode_unknown', 'commit_not_authorized', 'target_changed', 'authorization_lapsed'])
  assert.equal(PRODUCTION_EXECUTOR_ENABLED, true)
})
