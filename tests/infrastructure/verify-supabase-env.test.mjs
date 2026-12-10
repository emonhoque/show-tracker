// scripts/verify-supabase-env.mjs: the offline paths only (hash printing and the static guard failing before any
// request). Synthetic project references; the child process runs in an empty temporary directory, so it can never
// load a real .env.local, and every case ends before the script's first network request.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../../scripts/verify-supabase-env.mjs', import.meta.url))
const REF = 'prodfakeprojectref00'
const sha = (value) => createHash('sha256').update(value).digest('hex')
const PUB = 'sb_publishable_' + 'a'.repeat(24)

function run(args, env) {
  const cwd = mkdtempSync(join(tmpdir(), 'verify-env-'))
  try {
    const base = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP }
    const result = spawnSync(process.execPath, [script, ...args], { cwd, env: { ...base, ...env }, encoding: 'utf8', timeout: 20000 })
    return { status: result.status, output: `${result.stdout}${result.stderr}` }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

test('--print-hash prints the one-way hash of the project in the address, with no guard and no network', () => {
  const { status, output } = run(['--print-hash'], { NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co` })
  assert.equal(status, 0)
  assert.ok(output.includes(`SUPABASE_PRODUCTION_PROJECT_REF_SHA256=${sha(REF)}`))
  assert.ok(output.includes(`project hash prefix: ${sha(REF).slice(0, 12)}`))
  assert.ok(!output.includes(REF), 'the project reference is never printed')
})

test('--print-hash refuses an address that is not a Supabase project and does not echo it', () => {
  const { status, output } = run(['--print-hash'], { NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid/secret-looking-path' })
  assert.equal(status, 1)
  assert.match(output, /FAIL/)
  assert.ok(!output.includes('secret-looking-path') && !output.includes('example.invalid'))
})

test('--print-hash with no address fails without a stack trace', () => {
  const { status, output } = run(['--print-hash'], {})
  assert.equal(status, 1)
  assert.match(output, /FAIL/)
  assert.ok(!/at .*\.(mjs|ts):\d+/.test(output))
})

test('a production configuration without the pin fails at the static guard and names only the variable', () => {
  const { status, output } = run([], { VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUB })
  assert.equal(status, 1)
  assert.match(output, /FAIL {2}static guard: Missing SUPABASE_PRODUCTION_PROJECT_REF_SHA256/)
  assert.ok(!output.includes(REF) && !output.includes(PUB) && !output.includes(sha(REF)))
})

test('the same project is refused outside production because it is not the development project', () => {
  const { status, output } = run([], { VERCEL_ENV: 'preview', SUPABASE_PRODUCTION_PROJECT_REF_SHA256: sha(REF), NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUB })
  assert.equal(status, 1)
  assert.match(output, /not a known V2 project/)
})

test('G-47: loading the TypeScript project guard prints no module-format warning, and only that warning is filtered', () => {
  const { status, output } = run(['--print-hash'], { NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co` })
  assert.equal(status, 0)
  assert.ok(!/MODULE_TYPELESS_PACKAGE_JSON|Reparsing as ES module/.test(output), `the verifier printed the module-format warning:\n${output}`)
  // The filter is scoped to that one warning code (not a blanket silence) and restored once the guard has loaded.
  const source = readFileSync(script, 'utf8')
  assert.match(source, /code === 'MODULE_TYPELESS_PACKAGE_JSON' \? undefined : emitWarning\.call/)
  assert.match(source, /finally \{ process\.emitWarning = emitWarning \}/)
})
