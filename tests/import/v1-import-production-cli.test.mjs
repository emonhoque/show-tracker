// AB-2 and AB-4 (EX-1): the production command (scripts/v1-import-production.mjs) and the identity-marker setup step. Pure and synthetic: no
// network, no database server. The end-to-end run of the same command through the door over a loopback PostgreSQL 17 target is
// tests/local-auth/import-production-command.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeSyntheticSnapshot } from '../helpers/fixtures/v1-snapshot.mjs'
import { runProductionCli, parseProductionArgs, readConnectionFile, PRODUCTION_COMMANDS } from '../../scripts/lib/v1-import/production-cli.mjs'
import { PRODUCTION_EXECUTOR_ENABLED, AUTHORIZATION_FORMAT, AUTHORIZATION_VERSION, PRODUCTION_PIN_VARIABLE, projectRefHash, sha256Text } from '../../scripts/lib/v1-import/production-authorization.mjs'
import { UsageError } from '../../scripts/lib/v1-import/cli.mjs'
import { markerSetup, READ_BACK_SQL } from '../../scripts/production-identity-marker.mjs'

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const REF = 'abcdefghijklmnopqrst' // synthetic
const HASH = projectRefHash(REF)
const h = (c) => c.repeat(64)

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'ex1-prod-cli-'))
  const snapshot = writeSyntheticSnapshot(join(dir, 'snap'))
  const connection = join(dir, 'connection.json')
  writeFileSync(connection, JSON.stringify({ host: `db.${REF}.supabase.co`, port: 5432, user: 'postgres', database: 'postgres', passwordVariable: 'V2PROD_DB_PASSWORD', sslRootCert: 'system' }))
  const authorization = join(dir, 'authorization.json')
  writeFileSync(authorization, JSON.stringify({
    format: AUTHORIZATION_FORMAT, version: AUTHORIZATION_VERSION, mode: 'dry-run', authorizedBy: 'owner (test)',
    issuedAt: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    projectRefSha256: HASH, identityTokenSha256: h('1'), snapshotFingerprint: h('2'), planDigest: h('3'), applicationSchemaDigest: h('4'), expectedMigrationVersions: ['20261211150000'],
  }))
  return { dir, snapshot, connection, authorization, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}
const capture = () => { const out = [], err = []; return { io: { log: (s) => out.push(String(s)), error: (s) => err.push(String(s)) }, out, err } }

test('the activated production command still refuses a target without the owner\'s pin, before the password is read', async () => {
  assert.equal(PRODUCTION_EXECUTOR_ENABLED, true)
  const w = workspace()
  try {
    for (const command of ['preflight', 'dry-run', 'verify']) {
      const c = capture()
      // No password variable and no pin: the pin must refuse first, so the missing password is never what stops it.
      const code = await runProductionCli([command, '--snapshot', w.snapshot, '--connection', w.connection, '--authorization', w.authorization, ...(command === 'dry-run' ? ['--out', join(w.dir, `out-${command}`)] : [])],
        { repoRoot: repo, env: {}, io: c.io })
      assert.equal(code, 3, command)
      assert.match(c.err.join('\n'), /REFUSED: .*production_pin_missing/, command)
      assert.doesNotMatch(c.err.join('\n'), /executor_disabled|IMPORT_DB_PASSWORD/, command)
    }
  } finally { w.cleanup() }
})

test('the production command never opens the door itself in a rehearsal or with an argument', () => {
  const sources = ['scripts/lib/v1-import/production-cli.mjs', 'scripts/v1-import-production.mjs'].map((p) => readFileSync(join(repo, p), 'utf8'))
  for (const s of sources) {
    assert.doesNotMatch(s, /rehearsalLoopback\s*:|enabled\s*:\s*true|PRODUCTION_EXECUTOR_ENABLED\s*=/, 'the switch is never set or bypassed here')
  }
  // The isolated-target command line still cannot reach the door (the existing invariant): the production command is a separate entry point.
  const cli = ['scripts/lib/v1-import/run-cli.mjs', 'scripts/lib/v1-import/cli.mjs', 'scripts/v1-import.mjs'].map((p) => readFileSync(join(repo, p), 'utf8')).join('\n')
  assert.doesNotMatch(cli, /production-cli|v1-import-production|remote-executor|openProductionExecutor/)
})

test('production arguments are parsed strictly', () => {
  const base = ['--snapshot', 's', '--connection', 'c', '--authorization', 'a']
  assert.deepEqual(Object.keys(PRODUCTION_COMMANDS), ['preflight', 'dry-run', 'load', 'verify'])
  assert.throws(() => parseProductionArgs(['import', ...base]), UsageError)
  assert.throws(() => parseProductionArgs(['load', ...base, '--dry-run-evidence', 'e']), /add --commit/)
  assert.throws(() => parseProductionArgs(['load', ...base, '--commit']), /--dry-run-evidence is required/)
  assert.throws(() => parseProductionArgs(['load', ...base, '--dry-run-evidence', 'e', '--commit=true']), /takes no value/)
  assert.throws(() => parseProductionArgs(['dry-run', ...base]), /--out is required/)
  assert.throws(() => parseProductionArgs(['dry-run', ...base, '--out', 'o', '--commit']), /not an option/)
  assert.throws(() => parseProductionArgs(['verify', ...base, '--target', 'docker:x']), /not an option/)
  assert.throws(() => parseProductionArgs(['verify', ...base, '--snapshot', 'again']), /twice/)
  assert.throws(() => parseProductionArgs(['verify', '--snapshot', 's', '--connection', 'c']), /--authorization is required/)
  assert.throws(() => parseProductionArgs(['preflight', ...base, '--allow-fixture']), /not an option/, 'fixture manifests are never accepted in production')
  assert.equal(parseProductionArgs(['load', ...base, '--dry-run-evidence', 'e', '--commit']).opts.commit, true)
})

test('the connection file may not carry a password or any unknown key', async () => {
  const w = workspace()
  try {
    for (const extra of [{ password: 'x' }, { connectionString: 'postgresql://u:p@h/d' }, { PGPASSWORD: 'x' }]) {
      const f = join(w.dir, 'bad-connection.json')
      writeFileSync(f, JSON.stringify({ host: `db.${REF}.supabase.co`, port: 5432, user: 'postgres', database: 'postgres', passwordVariable: 'V2PROD_DB_PASSWORD', ...extra }))
      assert.throws(() => readConnectionFile(f), /not allowed/)
      const c = capture()
      const code = await runProductionCli(['verify', '--snapshot', w.snapshot, '--connection', f, '--authorization', w.authorization], { repoRoot: repo, env: {}, io: c.io })
      assert.equal(code, 1)
      assert.ok(!c.err.join('\n').includes('postgresql://') && !c.err.join('\n').includes('"x"'), 'the value is never echoed')
    }
  } finally { w.cleanup() }
})

test('a dry run never overwrites earlier evidence', async () => {
  const w = workspace()
  try {
    const out = join(w.dir, 'evidence'); writeFileSync(join(w.dir, 'placeholder'), '')
    const { mkdirSync } = await import('node:fs'); mkdirSync(out); writeFileSync(join(out, 'dry-run-evidence.json'), '{}')
    const c = capture()
    assert.equal(await runProductionCli(['dry-run', '--snapshot', w.snapshot, '--connection', w.connection, '--authorization', w.authorization, '--out', out], { repoRoot: repo, env: {}, io: c.io }), 1)
    assert.match(c.err.join('\n'), /never overwritten/)
  } finally { w.cleanup() }
})

test('AB-4 marker setup: production only, hashes only, V1 and development refused', () => {
  const token = h('a')
  const s = markerSetup({ projectRefSha256: HASH, token })
  assert.equal(s.tokenSha256, sha256Text(token))
  assert.ok(!s.sql.includes(token), 'the token itself never appears in the SQL')
  assert.match(s.sql, new RegExp(`values \\('production', '${HASH}', '${s.tokenSha256}'\\)`))
  assert.match(s.sql, /^begin;$/m); assert.match(s.sql, /^commit;$/m); assert.match(s.sql, /already exists/)
  assert.equal(s.readBackSql, READ_BACK_SQL)
  assert.throws(() => markerSetup({ projectRefSha256: 'b0e110efb6cf94f150c234f443b6803402e0b4aed4a3149c58432803ba937b5f', token }), /V1/)
  assert.throws(() => markerSetup({ projectRefSha256: 'ab165e18b35082278bf1497ac73bbd898eedccaf92042992c9cc7169bce24dd1', token }), /development/)
  assert.throws(() => markerSetup({ projectRefSha256: HASH.slice(0, 12), token }), /64 lowercase hex/)
  assert.throws(() => markerSetup({ projectRefSha256: HASH, token: 'short' }), /64 hex/)
})
