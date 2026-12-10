// WP-01: the V2 CI workflow can only ever run synthetic checks. The workflow is parsed as text on purpose: this repository
// has no YAML dependency and the checks below are about what the file may mention, not about how Actions evaluates it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const ci = fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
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
  for (const command of ['npm ci', 'npm run typecheck', 'npm run lint', 'npm test', 'node --test tests/migration-integrity.test.mjs', 'npm run art:medals:check', 'npm run build', 'npm run test:auth']) {
    assert.ok(code.includes(`run: ${command}\n`), command)
  }
  assert.match(code, /^ {2}real-auth:\n/m)
  assert.match(code, /version: 3\.5\.0/)
  const local = fs.readFileSync(new URL('./local-auth/localreg.mjs', import.meta.url), 'utf8')
  assert.match(local, /SUPPORTED_CLI_MAJOR = 3/, 'the workflow pin and the suite agree on the CLI major')
})

test('a failed real-Auth job shows the stack logs, without any line that mentions a key or secret', () => {
  const step = code.slice(code.indexOf('- name: Stack diagnostics'))
  assert.match(step, /\n {8}if: failure\(\)\n/, 'it runs only after a failure')
  assert.match(step, /grep -viE 'key\|secret\|jwt\|token\|password'/, 'sensitive-looking lines are dropped before printing')
  assert.ok(code.indexOf('run: npm run test:auth') < code.indexOf('- name: Stack diagnostics'), 'it follows the suite')
})

test('the release workflow is untouched in kind: it still runs only from main', () => {
  const release = fs.readFileSync(new URL('../.github/workflows/check-releases.yml', import.meta.url), 'utf8')
  assert.match(release, /if: github\.ref == 'refs\/heads\/main'/)
})
