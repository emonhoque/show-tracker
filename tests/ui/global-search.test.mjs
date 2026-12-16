// Global search (Phase 8A.1): the route's boundary and what it sends to the browser. Matching, ranking and database
// permissions are in the canonical database suite (tests/db/features/search-database.mjs).
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'
import { throughBoundary } from '../helpers/app/app-boundary.mjs'

process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_DOROSDSTV5IFOEVU_fixturesecret123'
const STORE_URL = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com'

const calls = []
let answer
globalThis.searchSession = {
  user: { id: 'fixture-member' },
  supabase: { rpc: async (name, args) => { calls.push([name, args]); return answer } },
}
const stubs = {
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.searchSession',
  '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => { throw Error("Unexpected admin client") }',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const route = await import('../../app/api/search/route.ts')

const request = (query) => new NextRequest(`http://localhost/api/search${query === undefined ? '' : `?q=${encodeURIComponent(query)}`}`)
const none = { shows: [], artists: [], venues: [], series: [], members: [] }

test('search: a request without a session is stopped by the proxy and again by the route, before any query', async () => {
  calls.length = 0
  assert.equal((await throughBoundary(route, request('sabai'))).status, 401)
  const saved = globalThis.searchSession
  globalThis.searchSession = { ...saved, user: null }
  try {
    const response = await route.GET(request('sabai'))
    assert.equal(response.status, 401)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
  } finally {
    globalThis.searchSession = saved
  }
  assert.equal(calls.length, 0)
})

test('search: a query takes 2 to 60 characters after trimming', async () => {
  calls.length = 0
  for (const query of [undefined, '', ' a ', 'x'.repeat(61)]) {
    assert.equal((await route.GET(request(query))).status, 400, String(query))
  }
  assert.equal(calls.length, 0)
  answer = { data: none, error: null }
  assert.equal((await route.GET(request('  ab  '))).status, 200)
  assert.deepEqual(calls, [['global_search', { p_query: 'ab' }]])
})

test('search: results carry a name, one line, a trusted image and a canonical address, privately cached', async () => {
  answer = {
    error: null,
    data: {
      shows: [{ id: 's1', rank: 4, title: 'Night', venue: 'Hall', city: 'Boston', date_time: '2026-03-08T01:00:00Z', poster_url: 'https://evil.example/p.png' }],
      artists: [{ id: 'a1', rank: 0, name: 'Nova', disambiguation: 'UK', on_spotify: true, image_url: 'https://i.scdn.co/image/x', show_count: 1 }],
      venues: [{ id: 'v1', rank: 1, name: 'Nova Hall', city: 'Boston', image_url: `${STORE_URL}/venues/v.png`, show_count: 0 }],
      series: [{ id: 'g1', rank: 1, name: 'Nova Tour', image_url: null, show_count: 3 }],
      members: [{ id: 'm1', rank: 2, name: 'Nova Fan', username: 'nova_fan', image_url: 'https://evil.example/a.png' }],
    },
  }
  const response = await route.GET(request('nova'))
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const { groups } = await response.json()
  // Best match first; equal matches keep the listed order; the show matched only by its venue comes last.
  assert.deepEqual(groups.map((group) => group.type), ['artists', 'venues', 'series', 'members', 'shows'])
  assert.equal(groups.find((group) => group.type === 'series').label, 'Groups')
  assert.deepEqual(Object.fromEntries(groups.map((group) => [group.type, group.results[0]])), {
    shows: { id: 's1', name: 'Night', context: 'Sat Mar 7, 2026 · Hall, Boston', imageUrl: null, href: '/shows/s1' },
    artists: { id: 'a1', name: 'Nova', context: 'UK · 1 show', imageUrl: 'https://i.scdn.co/image/x', href: '/artists/a1' },
    venues: { id: 'v1', name: 'Nova Hall', context: 'Boston · No shows yet', imageUrl: `${STORE_URL}/venues/v.png`, href: '/venues/v1' },
    series: { id: 'g1', name: 'Nova Tour', context: '3 shows', imageUrl: null, href: '/series/g1' },
    members: { id: 'm1', name: 'Nova Fan', context: '@nova_fan', imageUrl: null, href: '/member/nova_fan' },
  })
  assert.ok(groups.every((group) => group.more === false))
})

test('search: RPC failures and thrown errors keep query text out of responses and logs', async (t) => {
  const logged = []
  t.mock.method(console, 'error', (...args) => logged.push(args.join(' ')))
  answer = { data: null, error: { code: '22023', message: 'Invalid value: privatequery', details: 'privatequery' } }
  const response = await route.GET(request('privatequery'))
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), { error: 'Search failed' })

  t.mock.method(globalThis.searchSession.supabase, 'rpc', async () => { throw new Error('Request failed for privatequery') })
  const unexpected = await route.GET(request('privatequery'))
  assert.equal(unexpected.status, 500)
  assert.deepEqual(await unexpected.json(), { error: 'Internal server error' })
  assert.equal(logged.length, 2)
  assert.ok(!logged.join().includes('privatequery'))
})
