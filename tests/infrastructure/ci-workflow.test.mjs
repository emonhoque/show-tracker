// WP-01: the V2 CI workflow can only ever run synthetic checks. The workflow is parsed as text on purpose: this repository
// has no YAML dependency and the checks below are about what the file may mention, not about how Actions evaluates it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const ci = fs.readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const code = ci.split('\n').filter((line) => !line.trim().startsWith('#')).join('\n') // comments may explain, never configure

test('CI runs for the V2 development branch only and with read-only permissions', () => {
  assert.match(code, /^on:\n {2}push:\n {4}branches: \[show-tracker-v2\]\n {2}pull_request:\n {4}branches: \[show-tracker-v2\]\n/m)
  assert.match(code, /^permissions:\n {2}contents: read\n/m)
  assert.equal((code.match(/^permissions:/gm) ?? []).length, 1, 'no job widens the read-only default')
  for (const forbidden of ['pull_request_target', 'workflow_run', 'schedule:', 'workflow_dispatch', 'issues:', 'id-token', 'write']) {
    assert.ok(!code.includes(forbidden), `CI must not use ${forbidden}`)
  }
})

test('CI uses no repository secret, token or hosted address', () => {
  assert.ok(!/\bsecrets\./.test(code), 'no secrets context')
  assert.ok(!/\bGITHUB_TOKEN\b|github\.token/.test(code), 'no token')
  assert.ok(!/supabase\.(co|com)|vercel\.(app|com)|blob\.vercel|spotify|discord/i.test(code), 'no hosted address')
  const values = [...code.matchAll(/^\s+([A-Z][A-Z0-9_]+): (.+)$/gm)]
  assert.ok(values.length >= 5, 'the build placeholders are declared')
  for (const [, name, value] of values) {
    assert.ok(/^(http:\/\/127\.0\.0\.1:\d+|sb_(publishable|secret)_ci[a-z0-9]+|ci-placeholder)$/.test(value), `${name} is a local placeholder`)
  }
  assert.ok(!ci.includes('checkout') || code.includes('persist-credentials: false'), 'checkout keeps no credentials')
})

test('every action is pinned to a full commit, and only the three expected actions are used', () => {
  const uses = [...code.matchAll(/^\s+- uses: (\S+)/gm)].map((m) => m[1])
  assert.ok(uses.length >= 5)
  for (const use of uses) assert.match(use, /^[\w-]+\/[\w-]+@[0-9a-f]{40}$/, use)
  assert.deepEqual([...new Set(uses.map((use) => use.split('@')[0]))].sort(), ['actions/checkout', 'actions/setup-node', 'supabase/setup-cli'])
})

test('CI runs every check the foundation requires, and the real-Auth suite is its own job on the supported CLI', () => {
  for (const command of ['npm ci', 'npm run typecheck', 'npm run lint', 'npm test', 'node --test tests/infrastructure/migration-integrity.test.mjs', 'npm run art:medals:check', 'npm run build', 'npm run test:auth']) {
    assert.ok(code.includes(`run: ${command}\n`), command)
  }
  assert.match(code, /^ {2}real-auth:\n/m)
  assert.match(code, /version: 3\.5\.0/)
  const local = fs.readFileSync(new URL('../local-auth/localreg.mjs', import.meta.url), 'utf8')
  assert.match(local, /SUPPORTED_CLI_MAJOR = 3/, 'the workflow pin and the suite agree on the CLI major')
})

test('a failed real-Auth job shows the stack logs, without any line that mentions a key or secret', () => {
  const step = code.slice(code.indexOf('- name: Stack diagnostics'))
  assert.match(step, /\n {8}if: failure\(\)\n/, 'it runs only after a failure')
  assert.match(step, /grep -viE 'key\|secret\|jwt\|token\|password'/, 'sensitive-looking lines are dropped before printing')
  assert.ok(code.indexOf('run: npm run test:auth') < code.indexOf('- name: Stack diagnostics'), 'it follows the suite')
})

test('the release workflow is untouched in kind: it still runs only from main', () => {
  const release = fs.readFileSync(new URL('../../.github/workflows/check-releases.yml', import.meta.url), 'utf8')
  assert.match(release, /if: github\.ref == 'refs\/heads\/main'/)
})

// DEC-336: the first CI run failed at Types because `PageProps` is a global type Next generates into the git-ignored
// `.next/types`, which a fresh clone does not have. The one standard command now generates the types itself.
test('npm run typecheck is reproducible on a fresh clone: it generates the Next types, then compiles, and CI runs exactly that command', () => {
  const scripts = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts
  assert.equal(scripts.typecheck, 'node scripts/typecheck.mjs')
  assert.ok(!/\bnext typegen\b/.test(code), 'CI has no separate type-generation step: local and CI verification are the same command')
  assert.match(code, /- name: Types\n {8}run: npm run typecheck\n/, 'the Types step is the standard command, with no extra environment')

  const script = fs.readFileSync(new URL('../../scripts/typecheck.mjs', import.meta.url), 'utf8')
  const body = script.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n')
  const generate = body.indexOf("['typegen']")
  const compile = body.indexOf("'--noEmit'")
  assert.ok(generate > 0 && compile > generate, 'types are generated before the compiler runs')
  assert.match(body, /require\.resolve\('next\/dist\/bin\/next'\)/)
  assert.match(body, /require\.resolve\('typescript\/bin\/tsc'\)/)
  assert.ok(!/\bshell\b|exec\(|execSync|\bnpx\b/.test(body), 'no shell and no download: the installed tools only')
  assert.ok(!/supabase\.(co|com)|vercel\.(app|com)|blob\.vercel|spotify|discord/i.test(body), 'no hosted address')
})

test('type generation needs no hosted credential: next.config.ts is loaded with loopback placeholders that replace whatever the environment holds', () => {
  const script = fs.readFileSync(new URL('../../scripts/typecheck.mjs', import.meta.url), 'utf8')
  const block = script.slice(script.indexOf('const placeholders = {'), script.indexOf('\n}\n', script.indexOf('const placeholders = {')))
  const entries = [...block.matchAll(/^\s+([A-Z][A-Z0-9_]+): '([^']*)'/gm)]
  assert.deepEqual(entries.map((m) => m[1]).sort(), ['BLOB_READ_WRITE_TOKEN', 'CRON_SECRET', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_URL'])
  for (const [, name, value] of entries) {
    assert.ok(/^(http:\/\/127\.0\.0\.1:\d+|sb_(publishable|secret)_ci[a-z0-9]+|ci-placeholder|)$/.test(value), `${name} is a local placeholder`)
  }
  assert.match(script, /\{ \.\.\.process\.env, \.\.\.placeholders \}/, 'placeholders are applied last, so they win over the shell and .env.local')
  // The placeholders are the ones the CI build uses, so one definition of "local" exists in the repository.
  for (const [, name, value] of entries.filter((m) => m[2] && m[1] !== 'CRON_SECRET')) {
    assert.ok(ci.includes(`${name}: ${value}`), `${name} matches the CI build placeholder`)
  }
})
