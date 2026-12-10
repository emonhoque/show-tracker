// Tests for lib/supabase/project-guard.ts and lib/supabase/env.ts.
// Run: npm run test:guard   (Node 24 built-in test runner + type stripping)
//
// Uses fake project refs registered through __guardProjectSets so no real
// project reference appears in this repository. Optional tests at the end
// check the real local env files (values are never printed).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import '../helpers/app/load-app-typescript.mjs'

const guard = await import('../../lib/supabase/project-guard.ts')
const envModule = await import('../../lib/supabase/env.ts')

const sha = (v) => createHash('sha256').update(v).digest('hex')
const V1_REF = 'v1fakeprojectref0000' // stands in for the V1 project
const V2_REF = 'v2fakeprojectref0000' // stands in for the V2 project
const OTHER_REF = 'otherprojectref00000' // some unrelated project
guard.__guardProjectSets.blocked.add(sha(V1_REF))
guard.__guardProjectSets.allowed.add(sha(V2_REF))

const url = (ref) => `https://${ref}.supabase.co`
const PUB = 'sb_publishable_' + 'a'.repeat(24)
const SECRET = 'sb_secret_' + 'b'.repeat(24)
const LEGACY_JWT = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from('{"role":"anon"}').toString('base64url') + '.sig'
const NAMES = [
  'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
]

function withEnv(vars, fn) {
  const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]))
  for (const n of NAMES) delete process.env[n]
  for (const [k, v] of Object.entries(vars)) if (v !== undefined) process.env[k] = v
  try { return fn() } finally {
    for (const n of NAMES) { if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n] }
  }
}
const allows = (vars, scope) => withEnv(vars, () => assert.doesNotThrow(() => guard.assertV2SupabaseEnv(scope)))
const blocks = (vars, scope, re) => withEnv(vars, () => assert.throws(() => guard.assertV2SupabaseEnv(scope), re))

const V2_ALL = {
  NEXT_PUBLIC_SUPABASE_URL: url(V2_REF), NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUB,
  SUPABASE_URL: url(V2_REF) + '/', SUPABASE_SECRET_KEY: SECRET,
}

test('real V1 project hash is on the blocklist', () => {
  assert.ok(guard.__guardProjectSets.blocked.has('b0e110efb6cf94f150c234f443b6803402e0b4aed4a3149c58432803ba937b5f'))
})
test('key patterns in env.ts and project-guard.ts are identical', () => {
  assert.equal(envModule.PUBLISHABLE_KEY_PATTERN.source, guard.KEY_PATTERNS.publishable.source)
  assert.equal(envModule.SECRET_KEY_PATTERN.source, guard.KEY_PATTERNS.secret.source)
})
test('allows complete V2 configuration (all scopes)', () => {
  allows(V2_ALL, 'all'); allows(V2_ALL, 'public'); allows(V2_ALL, 'server')
})
test('allows public-only V2 configuration for public scope', () => {
  allows({ NEXT_PUBLIC_SUPABASE_URL: url(V2_REF), NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUB }, 'public')
})
test('blocks V1 URLs', () => {
  blocks({ ...V2_ALL, NEXT_PUBLIC_SUPABASE_URL: url(V1_REF), SUPABASE_URL: url(V1_REF) }, 'all', /V1 production/)
})
test('blocks mixed V2 public / V1 server URL', () => {
  blocks({ ...V2_ALL, SUPABASE_URL: url(V1_REF) }, 'server', /V1 production/)
  blocks({ ...V2_ALL, SUPABASE_URL: url(V1_REF) }, 'public', /V1 production/)
})
test('blocks unknown (non-V2) project URLs', () => {
  blocks({ ...V2_ALL, NEXT_PUBLIC_SUPABASE_URL: url(OTHER_REF), SUPABASE_URL: url(OTHER_REF) }, 'all', /not a known V2 project/)
})
test('blocks legacy key variables even with V2 URLs', () => {
  blocks({ ...V2_ALL, SUPABASE_SERVICE_ROLE_KEY: LEGACY_JWT }, 'all', /legacy variable/)
  blocks({ ...V2_ALL, NEXT_PUBLIC_SUPABASE_ANON_KEY: LEGACY_JWT }, 'public', /legacy variable/)
})
test('blocks missing required credentials', () => {
  blocks({ NEXT_PUBLIC_SUPABASE_URL: url(V2_REF), NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUB }, 'all', /Missing SUPABASE_URL/)
  blocks({ ...V2_ALL, SUPABASE_SECRET_KEY: undefined }, 'server', /Missing SUPABASE_SECRET_KEY/)
  blocks({ NEXT_PUBLIC_SUPABASE_URL: url(V2_REF) }, 'public', /Missing NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/)
})
test('blocks invalid key formats (JWTs, swapped keys)', () => {
  blocks({ ...V2_ALL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LEGACY_JWT }, 'public', /modern publishable key/)
  blocks({ ...V2_ALL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: SECRET }, 'public', /modern publishable key/)
  blocks({ ...V2_ALL, SUPABASE_SECRET_KEY: PUB }, 'server', /modern secret key/)
  blocks({ ...V2_ALL, SUPABASE_SECRET_KEY: LEGACY_JWT }, 'server', /modern secret key/)
})
test('blocks non-https and non-Supabase URLs', () => {
  blocks({ ...V2_ALL, SUPABASE_URL: `http://${V2_REF}.supabase.co` }, 'server', /must be https/)
  blocks({ ...V2_ALL, NEXT_PUBLIC_SUPABASE_URL: 'https://example.com' }, 'public', /must be https/)
})
test('allows a local Supabase stack outside Vercel', () => {
  const local = 'http://127.0.0.1:54321'
  allows({ NEXT_PUBLIC_SUPABASE_URL: local, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUB, SUPABASE_URL: local, SUPABASE_SECRET_KEY: SECRET }, 'all')
})
test('env.ts rejects legacy/malformed publishable keys', () => {
  withEnv({ NEXT_PUBLIC_SUPABASE_URL: url(V2_REF), NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LEGACY_JWT }, () =>
    assert.throws(() => envModule.getSupabasePublicEnv(), /modern publishable key/))
})

// --- Optional checks against the real local env files (skipped if absent) ---
function parseEnvFile(file) {
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }))
}
const pick = (o) => Object.fromEntries(NAMES.filter((n) => o[n]).map((n) => [n, o[n]]))

test('local .env.production (V1), if present, is rejected', { skip: !fs.existsSync('.env.production') }, () => {
  blocks(pick(parseEnvFile('.env.production')), 'all', /.+/)
})
test('local .env.local, if present, passes the public scope', { skip: !fs.existsSync('.env.local') }, () => {
  allows(pick(parseEnvFile('.env.local')), 'public')
})
