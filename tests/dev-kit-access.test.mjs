// The development-only UI Kit (app/dev/ui-kit) must be reachable without a
// session only under `next dev`, and never in a production build or preview.
// Run: npm run test:kit   (Node 24 built-in test runner + type stripping)
import assert from 'node:assert/strict'
import test from 'node:test'

const { isPublicPath } = await import('../lib/supabase/public-paths.ts')

function withNodeEnv(value, fn) {
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = value
  try {
    return fn()
  } finally {
    process.env.NODE_ENV = previous
  }
}

const kitPaths = ['/dev/ui-kit', '/dev/ui-kit/frame/page-header', '/dev/ui-kit/frame/dialog-form']

test('kit and its frames are public under next dev', () => {
  for (const path of kitPaths) assert.equal(withNodeEnv('development', () => isPublicPath(path)), true, path)
})

test('kit and its frames require a session in production and test environments', () => {
  for (const env of ['production', 'test']) {
    for (const path of kitPaths) assert.equal(withNodeEnv(env, () => isPublicPath(path)), false, env + ' ' + path)
  }
})

test('only the kit prefix is opened up, not sibling dev paths', () => {
  for (const path of ['/dev', '/dev/other', '/dev/ui-kitchen', '/dev/ui-kit-extra/x', '/shows', '/my-profile']) {
    assert.equal(withNodeEnv('development', () => isPublicPath(path)), false, path)
  }
})

test('authentication and cron paths stay public in every environment', () => {
  for (const env of ['development', 'production']) {
    for (const path of ['/auth', '/auth/callback', '/api/cron/check-releases']) {
      assert.equal(withNodeEnv(env, () => isPublicPath(path)), true, env + ' ' + path)
    }
  }
})
