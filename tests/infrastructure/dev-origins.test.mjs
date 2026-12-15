// The development server's extra allowed hostnames (B-132): set per machine in the environment, never in the public repository,
// and never a way around the Server Actions origin check.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const config = readFileSync(new URL('../../next.config.ts', import.meta.url), 'utf8')

test('dev origins: allowedDevOrigins comes from NEXT_DEV_ALLOWED_ORIGINS and is empty without it', () => {
  assert.match(config, /process\.env\.NEXT_DEV_ALLOWED_ORIGINS \?\? ""/, 'the list is read from the environment, empty by default')
  assert.match(config, /allowedDevOrigins:\s*devOrigins/, 'the configuration uses that list')
})

test('dev origins: no hostname is written into the public configuration', () => {
  const assigned = config.match(/allowedDevOrigins:\s*\[[^\]]*\]/)
  assert.equal(assigned, null, 'allowedDevOrigins is never a literal list')
  assert.doesNotMatch(config, /\b[a-z0-9-]+\.(xyz|lan|home|internal)\b/i, 'no private host name is committed')
})

test('dev origins: the Server Actions origin check is not weakened', () => {
  assert.doesNotMatch(config, /serverActions\s*:/, 'no serverActions allowedOrigins entry (it would widen the CSRF origin check)')
})
