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
  'SUPABASE_PRODUCTION_PROJECT_REF_SHA256', 'VERCEL_ENV', 'VERCEL', 'NODE_ENV',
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

// --- Production project-reference guard (Phase 9, IP-1, OA-30) ---
// Synthetic project references only. The pinned production project is deliberately NOT in the allowed set, so these
// tests prove a production deployment never relies on the development allowlist.
const PIN = 'SUPABASE_PRODUCTION_PROJECT_REF_SHA256'
const PROD_REF = 'prodfakeprojectref00' // stands in for the future V2 Prod project
const PROD_ALL = {
  NEXT_PUBLIC_SUPABASE_URL: url(PROD_REF), NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUB,
  SUPABASE_URL: url(PROD_REF), SUPABASE_SECRET_KEY: SECRET,
}
const PRODUCTION = { VERCEL_ENV: 'production', VERCEL: '1', NODE_ENV: 'production', [PIN]: sha(PROD_REF) }
const SCOPES = ['public', 'server', 'all']
// A message must never carry a project reference, a hash, a URL or a key.
const SECRET_STRINGS = [PROD_REF, V1_REF, V2_REF, OTHER_REF, sha(PROD_REF), sha(V1_REF), sha(V2_REF), PUB, SECRET, 'bogus-pin-value']
const refuses = (vars, scope, re) => withEnv(vars, () => {
  let message = ''
  try { guard.assertV2SupabaseEnv(scope) } catch (error) { message = error.message }
  assert.match(message, re)
  for (const value of SECRET_STRINGS) assert.ok(!message.includes(value), 'the message leaks a value')
  for (const value of Object.values(vars)) {
    if (typeof value === 'string' && value.trim().length >= 12) assert.ok(!message.includes(value.trim()), 'the message echoes a configured value')
  }
})

test('production accepts only the project named by the pin, in every scope', () => {
  for (const scope of SCOPES) allows({ ...PROD_ALL, ...PRODUCTION }, scope)
})
test('production does not need the project to be on the development allowlist', () => {
  assert.ok(!guard.__guardProjectSets.allowed.has(sha(PROD_REF)))
  allows({ ...PROD_ALL, ...PRODUCTION }, 'all')
})
test('production without the pin fails closed, even for the development project', () => {
  const noPin = { ...PRODUCTION }
  delete noPin[PIN]
  for (const scope of SCOPES) {
    refuses({ ...PROD_ALL, ...noPin }, scope, /Missing SUPABASE_PRODUCTION_PROJECT_REF_SHA256/)
    refuses({ ...V2_ALL, ...noPin }, scope, /Missing SUPABASE_PRODUCTION_PROJECT_REF_SHA256/)
  }
})
test('an empty or blank pin is the same as a missing pin', () => {
  for (const blank of ['', '   ', '\n']) refuses({ ...PROD_ALL, ...PRODUCTION, [PIN]: blank }, 'all', /Missing SUPABASE_PRODUCTION_PROJECT_REF_SHA256/)
})
test('a malformed pin fails closed without echoing it', () => {
  const malformed = [
    'bogus-pin-value', sha(PROD_REF).slice(0, 63), sha(PROD_REF) + '0', sha(PROD_REF).replace(/./, 'g'),
    PROD_REF, url(PROD_REF), `${sha(PROD_REF)} ${sha(PROD_REF)}`, '0x' + sha(PROD_REF).slice(2),
  ]
  for (const pin of malformed) refuses({ ...PROD_ALL, ...PRODUCTION, [PIN]: pin }, 'all', /must be the 64-character hexadecimal SHA-256/)
})
test('the pin tolerates surrounding whitespace and upper case (a pasted value), nothing else', () => {
  allows({ ...PROD_ALL, ...PRODUCTION, [PIN]: ` ${sha(PROD_REF).toUpperCase()}\n` }, 'all')
})
test('a pin that does not match the project in the URLs is refused', () => {
  refuses({ ...PROD_ALL, ...PRODUCTION, [PIN]: sha(OTHER_REF) }, 'all', /does not point to the project named by SUPABASE_PRODUCTION_PROJECT_REF_SHA256/)
  refuses({ ...PROD_ALL, ...PRODUCTION, [PIN]: '0'.repeat(64) }, 'public', /does not point to the project named by/)
})
test('production refuses the development project and unknown projects, whatever else is configured', () => {
  refuses({ ...V2_ALL, ...PRODUCTION }, 'all', /does not point to the project named by/)
  refuses({ ...V2_ALL, ...PRODUCTION }, 'public', /does not point to the project named by/)
  const other = { NEXT_PUBLIC_SUPABASE_URL: url(OTHER_REF), SUPABASE_URL: url(OTHER_REF) }
  refuses({ ...PROD_ALL, ...other, ...PRODUCTION }, 'all', /does not point to the project named by/)
})
test('production refuses mixed projects between the public and the server URL', () => {
  refuses({ ...PROD_ALL, ...PRODUCTION, SUPABASE_URL: url(V2_REF) }, 'all', /does not point to the project named by/)
  refuses({ ...PROD_ALL, ...PRODUCTION, NEXT_PUBLIC_SUPABASE_URL: url(V2_REF) }, 'server', /does not point to the project named by/)
  refuses({ ...PROD_ALL, ...PRODUCTION, SUPABASE_URL: url(V2_REF) }, 'public', /does not point to the project named by/)
})
test('V1 is refused first in production, whether it is in a URL or in the pin', () => {
  refuses({ ...PROD_ALL, ...PRODUCTION, NEXT_PUBLIC_SUPABASE_URL: url(V1_REF), SUPABASE_URL: url(V1_REF) }, 'all', /V1 production/)
  refuses({ ...PROD_ALL, ...PRODUCTION, SUPABASE_URL: url(V1_REF) }, 'server', /V1 production/)
  refuses({ ...PROD_ALL, ...PRODUCTION, NEXT_PUBLIC_SUPABASE_URL: url(V1_REF), SUPABASE_URL: url(V1_REF), [PIN]: sha(V1_REF) }, 'all', /V1 production/)
  refuses({ ...PROD_ALL, ...PRODUCTION, [PIN]: sha(V1_REF) }, 'public', /names the V1 production Supabase project/)
  refuses({ ...PROD_ALL, ...PRODUCTION, [PIN]: 'B0E110EFB6CF94F150C234F443B6803402E0B4AED4A3149C58432803BA937B5F' }, 'all', /names the V1 production Supabase project/)
})
test('production refuses a local Supabase stack, with or without a pin', () => {
  const local = 'http://127.0.0.1:54321'
  const localAll = { NEXT_PUBLIC_SUPABASE_URL: local, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUB, SUPABASE_URL: local, SUPABASE_SECRET_KEY: SECRET }
  refuses({ ...localAll, ...PRODUCTION }, 'all', /local Supabase stack/)
  refuses({ ...localAll, VERCEL_ENV: 'production', [PIN]: sha(PROD_REF) }, 'all', /local Supabase stack/) // production kind alone, off Vercel
})
test('production still refuses legacy variables, bad key formats and missing credentials', () => {
  refuses({ ...PROD_ALL, ...PRODUCTION, SUPABASE_SERVICE_ROLE_KEY: LEGACY_JWT }, 'all', /legacy variable/)
  refuses({ ...PROD_ALL, ...PRODUCTION, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LEGACY_JWT }, 'public', /modern publishable key/)
  refuses({ ...PROD_ALL, ...PRODUCTION, SUPABASE_SECRET_KEY: PUB }, 'server', /modern secret key/)
  refuses({ ...PROD_ALL, ...PRODUCTION, SUPABASE_SECRET_KEY: undefined }, 'server', /Missing SUPABASE_SECRET_KEY/)
  refuses({ ...PROD_ALL, ...PRODUCTION, NEXT_PUBLIC_SUPABASE_URL: undefined }, 'public', /Missing NEXT_PUBLIC_SUPABASE_URL/)
})

test('a Preview or development deployment accepts only the development project', () => {
  for (const VERCEL_ENV of ['preview', 'development']) {
    for (const scope of SCOPES) allows({ ...V2_ALL, VERCEL_ENV, VERCEL: '1', NODE_ENV: 'production' }, scope)
    refuses({ ...PROD_ALL, VERCEL_ENV, VERCEL: '1' }, 'all', /not a known V2 project/)
    refuses({ ...V2_ALL, VERCEL_ENV, VERCEL: '1', NEXT_PUBLIC_SUPABASE_URL: url(V1_REF), SUPABASE_URL: url(V1_REF) }, 'all', /V1 production/)
  }
})
test('a Preview cannot be redirected to production through the pin, valid or not', () => {
  for (const VERCEL_ENV of ['preview', 'development']) {
    // The pin names the production project and the URLs are the production project: still refused.
    refuses({ ...PROD_ALL, VERCEL_ENV, VERCEL: '1', [PIN]: sha(PROD_REF) }, 'all', /not a known V2 project/)
    refuses({ ...PROD_ALL, VERCEL_ENV, VERCEL: '1', [PIN]: sha(PROD_REF) }, 'public', /not a known V2 project/)
    // The development project keeps working with the pin present, absent or garbled: it is ignored.
    for (const pin of [sha(PROD_REF), 'not-a-hash', '', sha(V1_REF)]) allows({ ...V2_ALL, VERCEL_ENV, VERCEL: '1', [PIN]: pin }, 'all')
  }
})
test('local and automated runs (no VERCEL_ENV outside Vercel) keep the existing restrictions and ignore the pin', () => {
  for (const scope of SCOPES) allows({ ...V2_ALL, [PIN]: sha(PROD_REF) }, scope)
  refuses({ ...PROD_ALL, [PIN]: sha(PROD_REF) }, 'all', /not a known V2 project/)
  refuses({ ...V2_ALL, NEXT_PUBLIC_SUPABASE_URL: url(V1_REF), SUPABASE_URL: url(V1_REF), [PIN]: sha(V1_REF) }, 'all', /V1 production/)
  const local = 'http://localhost:54321'
  allows({ NEXT_PUBLIC_SUPABASE_URL: local, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUB, SUPABASE_URL: local, SUPABASE_SECRET_KEY: SECRET, [PIN]: sha(PROD_REF) }, 'all')
})
test('on Vercel, a missing or unrecognised deployment kind is refused rather than assumed non-production', () => {
  refuses({ ...V2_ALL, VERCEL: '1' }, 'all', /deployment kind is unknown/)
  refuses({ ...V2_ALL, VERCEL: '1', VERCEL_ENV: '' }, 'all', /deployment kind is unknown/)
  refuses({ ...V2_ALL, VERCEL: '1', VERCEL_ENV: 'staging' }, 'all', /deployment kind is unknown/)
  refuses({ ...V2_ALL, VERCEL_ENV: 'Production' }, 'all', /deployment kind is unknown/) // exact, lower-case names only
  refuses({ ...PROD_ALL, VERCEL: '1', [PIN]: sha(PROD_REF) }, 'all', /deployment kind is unknown/)
})
test('a changed deployment kind or pin is never answered from an earlier result (build time and run time agree)', () => {
  const preview = { ...V2_ALL, VERCEL_ENV: 'preview', VERCEL: '1' }
  allows(preview, 'all')
  allows(preview, 'all') // cached
  refuses({ ...preview, VERCEL_ENV: 'production' }, 'all', /Missing SUPABASE_PRODUCTION_PROJECT_REF_SHA256/)
  allows({ ...PROD_ALL, ...PRODUCTION }, 'all')
  refuses({ ...PROD_ALL, ...PRODUCTION, [PIN]: sha(OTHER_REF) }, 'all', /does not point to the project named by/)
  refuses({ ...PROD_ALL, ...PRODUCTION, [PIN]: undefined }, 'all', /Missing SUPABASE_PRODUCTION_PROJECT_REF_SHA256/)
})
test('the rehearsal choice is explicit: pinning production to a known project works, and only that project', () => {
  // A staged production build before cutover sets the pin to the development hash deliberately.
  allows({ ...V2_ALL, ...PRODUCTION, [PIN]: sha(V2_REF) }, 'all')
  refuses({ ...PROD_ALL, ...PRODUCTION, [PIN]: sha(V2_REF) }, 'all', /does not point to the project named by/)
})
test('projectRefHashFromUrl returns the one-way hash for a hosted project and null for a local stack', () => {
  assert.equal(guard.projectRefHashFromUrl(url(PROD_REF)), sha(PROD_REF))
  assert.equal(guard.projectRefHashFromUrl(url(PROD_REF) + '/'), sha(PROD_REF))
  assert.equal(guard.projectRefHashFromUrl('http://127.0.0.1:54321'), null)
  assert.throws(() => guard.projectRefHashFromUrl('https://example.com'), /must be https/)
  assert.throws(() => guard.projectRefHashFromUrl('not a url'), /not a valid URL/)
})
test('isProductionDeployment is true for the production deployment kind only', () => {
  for (const [kind, expected] of [['production', true], ['preview', false], ['development', false], [undefined, false]]) {
    withEnv({ VERCEL_ENV: kind }, () => assert.equal(guard.isProductionDeployment(), expected))
  }
})
test('every place that decides targeting uses this one guard, so build time and run time cannot disagree', () => {
  for (const file of ['next.config.ts', 'lib/supabase/proxy.ts', 'lib/supabase/server.ts', 'lib/supabase/admin.ts']) {
    assert.match(fs.readFileSync(file, 'utf8'), /project-guard/, `${file} must go through lib/supabase/project-guard.ts`)
  }
  // Nothing else may read the pin or branch on the deployment kind to choose a Supabase project.
  for (const file of ['lib/supabase/env.ts', 'lib/supabase/server.ts', 'lib/supabase/admin.ts', 'lib/supabase/proxy.ts', 'next.config.ts', 'proxy.ts']) {
    assert.ok(!fs.readFileSync(file, 'utf8').includes('SUPABASE_PRODUCTION_PROJECT_REF_SHA256'), `${file} must not read the pin`)
  }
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
