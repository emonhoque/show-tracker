// The badge backfill has no member session, so the session proxy lets exactly that path through and the route's
// CRON_SECRET check is its authorization. Every request here goes through the real proxy first (MAINT-09.7).
// The same boundary against real database permissions is checked in the database suite (db/features/badge-permissions).
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import { throughBoundary } from '../helpers/app/app-boundary.mjs'

const calls = []
globalThis.backfillCalls = calls
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      '@/lib/badges': `export const backfillAllUsers = async () => {
        globalThis.backfillCalls.push('backfill')
        return { processed: 2, failed: 0, totalNewBadges: 1, details: [{ user_id: 'fixture-member-id', newBadges: ['first_show'] }] }
      }`,
    }, specifier) ?? next(specifier, context)
  },
})

const route = await import('../../app/api/badges/backfill/route.ts')
const { NextRequest } = await import('next/server.js')
const SECRET = 'synthetic-backfill-secret'
const PATH = '/api/badges/backfill'
const send = (path, { method = 'POST', authorization } = {}) => throughBoundary(route, new NextRequest(`http://localhost${path}`, {
  method, headers: authorization === undefined ? {} : { authorization },
}))

async function withSecret(value, run) {
  const saved = process.env.CRON_SECRET
  if (value === undefined) delete process.env.CRON_SECRET
  else process.env.CRON_SECRET = value
  const log = console.error
  console.error = () => {}
  try { await run() } finally {
    console.error = log
    if (saved === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = saved
  }
}

test('Backfill: the secret alone reaches the job without a session, and the response carries totals only', async () => {
  await withSecret(SECRET, async () => {
    calls.length = 0
    const response = await send(PATH, { authorization: `Bearer ${SECRET}` })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(await response.json(), { processed: 2, failed: 0, totalNewBadges: 1 }, 'no member ids or badge keys')
    assert.deepEqual(calls, ['backfill'])
  })
})

test('Backfill: missing, wrong and malformed credentials are refused before anything privileged runs', async () => {
  const attempts = {
    'no header': [PATH, {}],
    'wrong secret of the same length': [PATH, { authorization: `Bearer ${'x'.repeat(SECRET.length)}` }],
    'shorter secret': [PATH, { authorization: 'Bearer synthetic' }],
    'secret without a scheme': [PATH, { authorization: SECRET }],
    'another scheme': [PATH, { authorization: `Basic ${SECRET}` }],
    'lower-case scheme': [PATH, { authorization: `bearer ${SECRET}` }],
    'doubled scheme': [PATH, { authorization: `Bearer Bearer ${SECRET}` }],
    'empty token': [PATH, { authorization: 'Bearer ' }],
    'secret in the query string': [`${PATH}?secret=${SECRET}`, {}],
  }
  await withSecret(SECRET, async () => {
    calls.length = 0
    for (const [name, [path, options]] of Object.entries(attempts)) {
      const response = await send(path, options)
      assert.equal(response.status, 401, name)
      assert.ok(!(await response.text()).includes(SECRET), name)
    }
    assert.deepEqual(calls, [])
  })
  await withSecret(undefined, async () => {
    for (const authorization of [undefined, 'Bearer ', 'Bearer undefined']) {
      assert.equal((await send(PATH, { authorization })).status, 401, `unconfigured: ${authorization}`)
    }
    assert.deepEqual(calls, [])
  })
})

test('Backfill: only POST runs the job', async () => {
  assert.deepEqual(Object.keys(route), ['POST'])
  await withSecret(SECRET, async () => {
    calls.length = 0
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
      assert.equal((await send(PATH, { method, authorization: `Bearer ${SECRET}` })).status, 405, method)
    }
    assert.deepEqual(calls, [])
  })
})

test('Backfill: every other badge API and every look-alike path still needs a session, secret or not', async () => {
  const base = new URL('../../app/api/badges/', import.meta.url)
  const others = readdirSync(base, { recursive: true })
    .map((file) => String(file).replaceAll('\\', '/'))
    .filter((file) => file.endsWith('route.ts') && file !== 'backfill/route.ts')
    .map((file) => `/api/badges/${file.replace(/\/?route\.ts$/, '')}`.replace(/\/$/, '').replace(/\[[^\]]+\]/g, 'fixture'))
  assert.ok(others.length >= 2, 'the badge routes were found')
  const lookAlikes = [`${PATH}/`, `${PATH}/extra`, `${PATH}-other`, `${PATH}x`, '/api/badges/Backfill', '/api/backfill']
  await withSecret(SECRET, async () => {
    calls.length = 0
    for (const path of [...others, ...lookAlikes]) {
      for (const method of ['GET', 'POST']) {
        const response = await send(path, { method, authorization: `Bearer ${SECRET}` })
        assert.equal(response.status, 401, `${method} ${path}`)
      }
    }
    assert.deepEqual(calls, [], 'the proxy answered; no handler ran')
  })
})
