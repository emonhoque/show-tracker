#!/usr/bin/env node
// Verifies the V2 Supabase configuration in .env.local WITHOUT printing values.
//
//   npm run verify:supabase-env
//
// 1. Static checks (lib/supabase/project-guard.ts): modern keys only, known V2
//    project, never V1, URLs match. Network calls happen only if these pass.
// 2. Non-destructive live checks against that V2 project (read-only GETs):
//    - a deliberately invalid key is rejected by /auth/v1/settings (proves the
//      endpoint validates keys);
//    - the publishable key is accepted by /auth/v1/settings;
//    - the secret key is accepted by /rest/v1/ (schema root; reads no rows).
//    Supabase keys are project-scoped, so acceptance by the V2 URL shows the
//    key belongs to V2. A valid prefix alone proves nothing.

import fs from 'node:fs'

if (fs.existsSync('.env.local')) process.loadEnvFile('.env.local')

// G-47: loading the TypeScript guard from a package without "type" makes some Node 24 releases print
// MODULE_TYPELESS_PACKAGE_JSON. The package format is deliberately not changed for one script, so only that one
// warning is dropped, and only while the guard loads.
const emitWarning = process.emitWarning
process.emitWarning = (warning, ...args) => {
  const code = typeof args[0] === 'object' && args[0] !== null ? args[0].code : args[1]
  return code === 'MODULE_TYPELESS_PACKAGE_JSON' ? undefined : emitWarning.call(process, warning, ...args)
}
let assertV2SupabaseEnv
try { ({ assertV2SupabaseEnv } = await import('../lib/supabase/project-guard.ts')) } finally { process.emitWarning = emitWarning }

const hasSecret = Boolean(process.env.SUPABASE_URL || process.env.SUPABASE_SECRET_KEY)
let failed = false
const report = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) failed = true }

try {
  assertV2SupabaseEnv(hasSecret ? 'all' : 'public')
  report(true, `static guard (${hasSecret ? 'all four variables' : 'public variables only'})`)
} catch (error) {
  report(false, `static guard: ${error.message}`)
  process.exit(1)
}

const base = process.env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/+$/, '')
const get = async (path, key) => {
  const res = await fetch(base + path, { headers: { apikey: key }, signal: AbortSignal.timeout(10000) })
  await res.arrayBuffer()
  return res.status
}

const bogus = await get('/auth/v1/settings', 'sb_publishable_' + 'x'.repeat(30))
report(bogus === 401 || bogus === 403, `invalid key rejected by the V2 project (HTTP ${bogus})`)

const pub = await get('/auth/v1/settings', process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
report(pub === 200, `publishable key accepted by the V2 project (HTTP ${pub})`)

if (hasSecret) {
  const secret = await get('/rest/v1/', process.env.SUPABASE_SECRET_KEY)
  report(secret === 200, `secret key accepted by the V2 project (HTTP ${secret})`)
} else {
  console.log('SKIP  secret key: SUPABASE_URL / SUPABASE_SECRET_KEY not set in .env.local')
}

process.exit(failed ? 1 : 0)
