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
  PRODUCTION_PIN_VARIABLE, evaluateAuthorization, projectRefHash, projectRefFromConnection, isLoopbackHost, ProductionRefused,
} from '../../scripts/lib/v1-import/production-authorization.mjs'
import {
  parseConnection, assertRemoteAllowed, remoteCommandLine, remoteExecutor, withSessionBinding, bindSession, openProductionExecutor, SessionBindingBroken,
} from '../../scripts/lib/v1-import/remote-executor.mjs'
import { createSessionExecutor, parseTarget, TargetRefused } from '../../scripts/lib/v1-import/executors.mjs'
import { readIdentityMarker, readMigrationVersions } from '../../scripts/lib/v1-import/production-observation.mjs'

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const h = (c) => c.repeat(64)
const PROD_REF = 'abcdefghijklmnopqrst' // synthetic
const PROD_HASH = projectRefHash(PROD_REF)
const NOW = new Date('2026-12-20T10:00:00Z')
const record = (over = {}) => ({
  format: AUTHORIZATION_FORMAT, version: AUTHORIZATION_VERSION, mode: 'commit', authorizedBy: 'owner (test)',
  issuedAt: '2026-12-20T09:00:00Z', expiresAt: '2026-12-20T17:00:00Z',
  projectRefSha256: PROD_HASH, identityTokenSha256: h('1'), snapshotFingerprint: h('2'), planDigest: h('3'), applicationSchemaDigest: h('4'),
  expectedMigrationVersions: ['20261205000000', '20261206000000'], dryRunEvidenceSha256: h('5'), ...over,
})
const observed = (over = {}) => ({
  mode: 'commit', connectionProjectRefSha256: PROD_HASH, sslMode: 'verify-full', marker: { environment: 'production', tokenSha256: h('1') },
  snapshotFingerprint: h('2'), planDigest: h('3'), applicationSchemaDigest: h('4'), migrationVersions: ['20261206000000', '20261205000000'], ...over,
})
const ctx = (over = {}) => ({ now: NOW, env: { [PRODUCTION_PIN_VARIABLE]: PROD_HASH }, enabled: true, ...over })
const rules = (r, o, c) => evaluateAuthorization(r, o, c).violations.map((v) => v.rule)

test('the production executor is disabled, and nothing on the command line reaches it', () => {
  assert.equal(PRODUCTION_EXECUTOR_ENABLED, false, 'activation is a reviewed source change, not a setting')
  const ok = evaluateAuthorization(record(), observed(), { now: NOW, env: { [PRODUCTION_PIN_VARIABLE]: PROD_HASH } })
  assert.deepEqual(ok.violations.map((v) => v.rule), ['executor_disabled'], 'a perfectly matching record is still refused while disabled')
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
  assert.deepEqual(evaluateAuthorization(record(), observed(), ctx()), { ok: true, violations: [] })
  const cases = [
    ['executor_disabled', record(), observed(), ctx({ enabled: false })],
    ['record_malformed', record({ planDigest: 'nope' }), observed(), ctx()],
    ['record_malformed', record({ expectedMigrationVersions: [] }), observed(), ctx()],
    ['record_malformed', null, observed(), ctx()],
    ['mode_not_allowed', record({ mode: 'apply' }), observed({ mode: 'apply' }), ctx()],
    ['mode_not_allowed', record({ mode: 'dry-run' }), observed({ mode: 'commit' }), ctx()],
    ['dry_run_evidence_missing', record({ dryRunEvidenceSha256: undefined }), observed(), ctx()],
    ['record_expired_or_not_yet_valid', record(), observed(), ctx({ now: new Date('2026-12-20T18:00:00Z') })],
    ['record_expired_or_not_yet_valid', record(), observed(), ctx({ now: new Date('2026-12-20T08:00:00Z') })],
    ['window_too_long', record({ expiresAt: '2026-12-22T09:00:00Z' }), observed(), ctx({ now: new Date('2026-12-21T09:00:00Z') })],
    ['production_pin_missing', record(), observed(), ctx({ env: {} })],
    ['production_pin_mismatch', record(), observed(), ctx({ env: { [PRODUCTION_PIN_VARIABLE]: h('9') } })],
    ['project_not_observed', record(), observed({ connectionProjectRefSha256: null }), ctx()],
    ['project_mismatch', record(), observed({ connectionProjectRefSha256: h('9') }), ctx()],
    ['identity_marker_missing', record(), observed({ marker: null }), ctx()],
    ['identity_environment_not_production', record(), observed({ marker: { environment: 'development', tokenSha256: h('1') } }), ctx()],
    ['identity_token_mismatch', record(), observed({ marker: { environment: 'production', tokenSha256: h('9') } }), ctx()],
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
  const fired = new Set(cases.map((c) => c[0]))
  for (const rule of AUTHORIZATION_RULES) if (!['project_is_v1', 'project_is_development'].includes(rule)) assert.ok(fired.has(rule), `no case proves ${rule}`)
  // The loopback rehearsal allowance is explicit and only for that sslMode.
  assert.equal(evaluateAuthorization(record(), observed({ sslMode: 'loopback-rehearsal' }), ctx({ allowLoopbackRehearsal: true })).ok, true)
  assert.ok(rules(record(), observed({ sslMode: 'disable' }), ctx({ allowLoopbackRehearsal: true })).includes('tls_not_verified'))
})

test('a refusal names rules only: no hash, token, version or project reference is in it', () => {
  const r = evaluateAuthorization(record(), observed({ marker: { environment: 'production', tokenSha256: h('9') }, connectionProjectRefSha256: h('8'), planDigest: h('7') }), ctx())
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

const conn = (over = {}) => ({ host: `db.${PROD_REF}.supabase.co`, port: 5432, user: 'postgres', database: 'postgres', passwordVariable: 'IMPORT_DB_PASSWORD', sslMode: 'verify-full', ...over })

test('the remote door refuses every connection description it does not fully understand, and cannot be opened by configuration', () => {
  for (const bad of [null, {}, conn({ host: 'a b' }), conn({ host: 'x;y' }), conn({ user: 'a b' }), conn({ database: 'x?sslmode=disable' }), conn({ port: 0 }), conn({ port: 70000 }), conn({ passwordVariable: 'lowercase' }), conn({ passwordVariable: undefined })]) assert.throws(() => parseConnection(bad), TargetRefused)
  const c = parseConnection(conn())
  assert.throws(() => assertRemoteAllowed(c), TargetRefused, 'default: disabled')
  assert.throws(() => assertRemoteAllowed(c, { enabled: false, rehearsalLoopback: true }), TargetRefused, 'the rehearsal flag does not open a non-loopback host')
  assert.throws(() => assertRemoteAllowed(parseConnection(conn({ sslMode: 'require' })), { enabled: true }), TargetRefused, 'TLS must be verified')
  assert.throws(() => assertRemoteAllowed(parseConnection(conn({ sslMode: undefined, host: '127.0.0.1' })), { enabled: false }), TargetRefused, 'loopback needs the explicit rehearsal flag too')
  assert.equal(assertRemoteAllowed(c, { enabled: true }), 'verify-full')
  assert.equal(assertRemoteAllowed(parseConnection(conn({ host: '127.0.0.1', sslMode: 'disable' })), { rehearsalLoopback: true }), 'loopback-rehearsal')
  // Constructing the executor is also refused (before the password is looked at), with the real environment.
  assert.throws(() => remoteExecutor(conn(), { env: { IMPORT_DB_PASSWORD: 'x' } }), TargetRefused)
  assert.throws(() => remoteExecutor(conn({ host: '127.0.0.1' }), { rehearsalLoopback: true, env: {} }), /IMPORT_DB_PASSWORD is not set/)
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

test('the production door refuses while disabled before it reads a password or starts a process', async () => {
  let touched = 0
  const env = new Proxy({ [PRODUCTION_PIN_VARIABLE]: PROD_HASH }, { get(t, k) { touched += 1; return t[k] } })
  await assert.rejects(openProductionExecutor({ authorization: record(), connection: conn(), observe: async () => { touched += 1 }, env, spawnFn: () => { touched += 1; throw new Error('spawned') } }), (e) => e instanceof ProductionRefused && e.violations[0].rule === 'executor_disabled')
  assert.equal(touched, 0)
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
  assert.deepEqual(await readIdentityMarker(fake(true, [{ environment: 'production', token_sha256: h('1') }])), { environment: 'production', tokenSha256: h('1') })
  assert.equal(await readIdentityMarker(fake(false, [{ environment: 'production', token_sha256: h('1') }])), null)
  assert.equal(await readIdentityMarker(fake(true, [])), null)
  assert.equal(await readIdentityMarker(fake(true, [{ environment: 'production', token_sha256: h('1') }, { environment: 'production', token_sha256: h('2') }])), null)
  assert.deepEqual(await readMigrationVersions({ query: async (sql) => (/to_regclass/.test(sql) ? [{ present: true }] : [{ version: '20261205000000' }, { version: '20261206000000' }]) }), ['20261205000000', '20261206000000'])
  assert.deepEqual(await readMigrationVersions({ query: async () => [{ present: false }] }), [], 'no history table is an empty history, which can never match an authorization')
})
