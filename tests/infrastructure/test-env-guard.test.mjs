// WP-01: the fail-closed test environment. Synthetic values only; nothing here names a real project or key.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  hostedCredentialNames, assertTestEnvironment, scrubApplicationEnvironment, isLocalOrReservedHost, guardedFetch,
} from '../helpers/env/test-env-policy.mjs'

const HOSTED_URL = 'https://abcdefghijklmnopqrst.supabase.co'
const SECRET = 'sb_secret_' + 'x'.repeat(24)
const JWT = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from('{"role":"service_role"}').toString('base64url') + '.signature'

test('a hosted Supabase address, key, JWT, Blob token or connection string stops the run, by name only', () => {
  const env = {
    SUPABASE_URL: HOSTED_URL, NEXT_PUBLIC_SUPABASE_URL: HOSTED_URL, SUPABASE_SECRET_KEY: SECRET,
    SUPABASE_SERVICE_ROLE_KEY: JWT, BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_ABCDEFGHIJKL_synthetic',
    DATABASE_URL: 'postgresql://postgres:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres',
  }
  assert.deepEqual(hostedCredentialNames(env), Object.keys(env).sort())
  assert.throws(() => assertTestEnvironment(env), (error) => {
    assert.match(error.message, /Refusing to run the test suite/)
    for (const value of Object.values(env)) assert.ok(!error.message.includes(value), 'a value is never printed')
    return true
  })
})

test('local and synthetic values pass, and unrelated variables are ignored', () => {
  assert.doesNotThrow(() => assertTestEnvironment({
    SUPABASE_URL: 'http://127.0.0.1:54421', CRON_SECRET: 'synthetic', TZ: 'UTC', PATH: HOSTED_URL, HOME: SECRET,
  }))
  assert.deepEqual(hostedCredentialNames({}), [])
})

test('application variables are removed from the environment object; others stay', () => {
  const env = { SUPABASE_URL: 'x', NEXT_PUBLIC_SUPABASE_URL: 'x', SPOTIFY_CLIENT_ID: 'x', Songstats_Api_Key: 'fixture', DISCORD_BOT_API_URL: 'x', CRON_SECRET: 'x', VERCEL_ENV: 'x', TZ: 'UTC', PATH: '/bin' }
  assert.deepEqual(scrubApplicationEnvironment(env), ['CRON_SECRET', 'DISCORD_BOT_API_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SPOTIFY_CLIENT_ID', 'SUPABASE_URL', 'Songstats_Api_Key', 'VERCEL_ENV'])
  assert.deepEqual(env, { TZ: 'UTC', PATH: '/bin' })
})

test('only this machine and reserved names are reachable', () => {
  for (const ok of ['http://127.0.0.1:54421/rest', 'http://localhost:3000', 'https://mail.example.test/x', 'https://a.invalid', new URL('http://[::1]:80/')]) assert.equal(isLocalOrReservedHost(ok), true, String(ok))
  for (const bad of [HOSTED_URL, 'https://i.scdn.co/image/x', 'https://api.spotify.com/v1', 'https://example.com', 'not a url', 'https://localhost.evil.com']) assert.equal(isLocalOrReservedHost(bad), false, String(bad))
})

test('the guarded fetch refuses a hosted address before any connection and passes local requests through', async () => {
  const calls = []
  const guarded = guardedFetch(async (input) => { calls.push(String(input)); return new Response('ok') })
  await assert.rejects(guarded(HOSTED_URL + '/rest/v1/'), /Test network guard: refused a request to abcdefghijklmnopqrst\.supabase\.co/)
  await assert.rejects(guarded(new Request('https://api.spotify.com/v1/search')), /refused a request to api\.spotify\.com/)
  assert.deepEqual(calls, [])
  assert.equal(await (await guarded('http://127.0.0.1:54421/health')).text(), 'ok')
  assert.deepEqual(calls, ['http://127.0.0.1:54421/health'])
})

test('the preload stops a test process whose environment holds a hosted credential, and scrubs a clean one', () => {
  const run = (extra) => spawnSync(process.execPath, ['--import', new URL('../helpers/env/test-env-guard.mjs', import.meta.url).href, '-e',
    'console.log(JSON.stringify({ cron: process.env.CRON_SECRET ?? null, provider: process.env.SONGSTATS_API_KEY ?? null, guarded: globalThis.fetch.guarded === true }))'],
  { encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...extra } })
  const refused = run({ SUPABASE_SECRET_KEY: SECRET })
  assert.notEqual(refused.status, 0)
  assert.match(refused.stderr, /Refusing to run the test suite: SUPABASE_SECRET_KEY/)
  assert.ok(!refused.stderr.includes(SECRET) && !refused.stdout.includes(SECRET))
  const clean = run({ CRON_SECRET: 'synthetic', SUPABASE_URL: 'http://127.0.0.1:54421', SONGSTATS_API_KEY: 'synthetic-inherited-value' })
  assert.equal(clean.status, 0, clean.stderr)
  assert.deepEqual(JSON.parse(clean.stdout), { cron: null, provider: null, guarded: true })
})
