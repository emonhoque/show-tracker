import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { skips } from '../../scripts/vercel-ignore.mjs'

const previous = 'a'.repeat(40)
const on = (branch, files, env = {}) =>
  skips({ VERCEL_GIT_COMMIT_REF: branch, VERCEL_GIT_PREVIOUS_SHA: previous, ...env }, () => files)

test('vercel.json uses the rule', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))
  assert.equal(config.ignoreCommand, 'node scripts/vercel-ignore.mjs')
})

test('a push that changes only files no build reads makes no deployment', () => {
  assert.equal(on('main', ['tests/a.test.mjs', '.github/workflows/ci.yml', 'README.md', 'gateway/calendar-feed/x.js']), true)
  assert.equal(on('preview/x', ['tests/a.test.mjs']), true)
})

test('anything the application or a release check needs is built', () => {
  for (const file of ['app/page.tsx', 'package.json', 'CHANGELOG.md', 'vercel.json', 'supabase/migrations/x.sql', 'scripts/update-version.mjs', 'content/a.md', 'app/README.md']) {
    assert.equal(on('main', ['tests/a.test.mjs', file]), false, file)
  }
})

test('on any doubt it builds: no earlier deployment, an unreadable one, a redeploy of the same commit, the Demo', () => {
  assert.equal(on('main', ['tests/a.test.mjs'], { VERCEL_GIT_PREVIOUS_SHA: '' }), false)
  assert.equal(skips({ VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_PREVIOUS_SHA: previous }, () => { throw new Error('shallow') }), false)
  assert.equal(on('main', []), false)
  assert.equal(on('demo-release', ['tests/a.test.mjs']), false)
})

test('a branch that is never deployed is never built', () => {
  assert.equal(on('feat/x', ['app/page.tsx']), true)
  assert.equal(on('', ['app/page.tsx']), true)
})
