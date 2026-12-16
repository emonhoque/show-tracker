// The development-only UI Kit (app/dev/ui-kit) must be reachable without a
// session only under `next dev`, and never in a production build or preview.
// Run: npm run test:kit   (Node 24 built-in test runner + type stripping)
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { isPublicPath } = await import('../../lib/supabase/public-paths.ts')
const { frameNames } = await import('../../app/dev/ui-kit/frame-names.ts')

function withNodeEnv(value, fn) {
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = value
  try {
    return fn()
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previous
  }
}

const kitPaths = ['/dev/ui-kit', ...frameNames.map((name) => `/dev/ui-kit/frame/${name}`)]

test('kit and its frames are public under next dev', () => {
  for (const path of kitPaths) assert.equal(withNodeEnv('development', () => isPublicPath(path)), true, path)
})

test('kit and its frames are excluded from the public allowlist in production and test', () => {
  for (const env of ['production', 'test']) {
    for (const path of kitPaths) assert.equal(withNodeEnv(env, () => isPublicPath(path)), false, env + ' ' + path)
  }
})

test('only the kit prefix is opened up, not sibling dev paths', () => {
  for (const path of ['/dev', '/dev/other', '/dev/ui-kitchen', '/dev/ui-kit-extra/x', '/shows', '/profile']) {
    assert.equal(withNodeEnv('development', () => isPublicPath(path)), false, path)
  }
})

test('authentication and cron paths stay public in every environment', () => {
  for (const env of ['development', 'production']) {
    for (const path of ['/auth', '/auth/callback', '/api/cron/apple-music-releases']) {
      assert.equal(withNodeEnv(env, () => isPublicPath(path)), true, env + ' ' + path)
    }
  }
})
