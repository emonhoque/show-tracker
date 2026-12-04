import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'

// Run the actual route handlers and PostgREST client, with a local HTTP double.
// Stub session lookup and integrations unrelated to the assertions.
const root = new URL('../', import.meta.url)
const show = '10000000-0000-4000-8000-000000000001'
const member = '20000000-0000-4000-8000-000000000002'
let handleRequest
const client = createClient('http://localhost:54321', 'fixture-key', {
  global: { fetch: (url, init) => handleRequest(new URL(url), init) },
})
globalThis.routeTestSession = { supabase: client, user: { id: member } }
const stubs = {
  '@/lib/supabase/server': `
    export const getAuthenticatedUser = async () => globalThis.routeTestSession
    export const createSupabaseServerClient = async () => globalThis.routeTestSession.supabase
  `,
  '@/lib/auth/claims': 'export const claimLegacyIdentities = async () => {}',
  '@/lib/badges': 'export const evaluateAndUnlockBadges = async () => {}',
  '@/lib/db': 'export const supabase = { from() { throw Error("Unexpected privileged query") } }',
  '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => { throw Error("Unexpected admin client") }',
  '@/lib/discord': 'export const discordService = {}',
  'server-only': '',
  'next/navigation': 'export function redirect(path) { throw new Error(path) }',
  'next/headers': 'export const cookies = async () => ({ set() {} }); export const headers = async () => new Headers()',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    }
    if (specifier.startsWith('@/')) {
      return next(new URL(specifier.slice(2) + '.ts', root).href, context)
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const { POST } = await import('../app/api/rsvp/route.ts')
const merch = await import('../app/api/merch/[id]/route.ts')
const { PUT } = merch
const calendar = await import('../app/api/calendar/export/[id]/route.ts')
const costs = await import('../app/api/costs/[costId]/route.ts')
const showCosts = await import('../app/api/shows/[id]/costs/route.ts')
const showDetail = await import('../app/api/shows/[id]/route.ts')
const duplicateShow = await import('../app/api/shows/[id]/duplicate/route.ts')
const artist = await import('../app/api/artists/[id]/route.ts')
const rsvps = await import('../app/api/rsvps/[show_id]/route.ts')
const { saveProfile } = await import('../app/auth/setup-profile/actions.ts')
const { profileSetupDestination } = await import('../lib/auth/onboarding.ts')
const { GET: confirmEmail } = await import('../app/auth/confirm/route.ts')
const { GET: callback } = await import('../app/auth/callback/route.ts')
const { login, signOut } = await import('../app/auth/actions.ts')
const preferences = await import('../app/api/profile/preferences/route.ts')
const { GET: getPastShows } = await import('../app/api/shows/past/route.ts')
const { NextRequest } = await import('next/server')
function request(method, body) {
  return new Request('http://localhost', { method, body: JSON.stringify(body) })
}

test('RSVP insert and repeat write use the session owner and only update granted columns', async () => {
  let saved
  const writes = []
  handleRequest = (url, init) => {
    if (url.pathname.endsWith('/shows')) return Response.json({ date_time: '2099-01-01T00:00:00Z' })
    assert.equal(url.pathname, '/rest/v1/rsvps')
    const body = JSON.parse(init.body)
    writes.push(init.method)
    if (init.method === 'POST') {
      assert.match(init.headers.get('prefer'), /resolution=ignore-duplicates/)
      assert.equal(url.searchParams.get('on_conflict'), 'show_id,user_id')
      assert.equal(body.user_id, member)
      assert.equal(body.show_id, show)
      if (saved) return Response.json([])
      saved = { ...body, id: 'fixture-rsvp' }
    } else {
      assert.equal(url.searchParams.get('user_id'), 'eq.' + member)
      assert.equal(url.searchParams.get('show_id'), 'eq.' + show)
      assert.deepEqual(Object.keys(body).sort(), ['status', 'updated_at'])
      Object.assign(saved, body)
    }
    return Response.json([saved])
  }
  for (const status of ['going', 'maybe']) {
    const response = await POST(request('POST', { show_id: show, user_id: 'other', status }))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).status, status)
  }
  assert.deepEqual(writes, ['POST', 'POST', 'PATCH'])
})

test('merchandise update of a missing or RLS-hidden row returns 404', async () => {
  let writes = 0
  handleRequest = (url, init) => {
    assert.equal(init.method, 'PATCH')
    assert.equal(url.pathname, '/rest/v1/merch_items')
    assert.equal(url.searchParams.get('id'), 'eq.' + show)
    writes++
    // PostgREST rejects a singular-object request when no row is visible.
    if (init.headers.get('accept') === 'application/vnd.pgrst.object+json') {
      return Response.json({ code: 'PGRST116' }, { status: 406 })
    }
    return Response.json([])
  }
  const response = await PUT(request('PUT', {
    artist_name: 'Fixture artist', name: 'Fixture shirt', category: 'shirt', quantity: 1,
  }), { params: Promise.resolve({ id: show }) })
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), { error: 'Item not found' })
  assert.equal(writes, 1)
})

test('malformed UUIDs are rejected before route data access', async () => {
  handleRequest = () => assert.fail('Invalid route ID reached PostgREST')
  const routes = [
    [calendar, 'id', ['GET']],
    [costs, 'costId', ['PATCH', 'DELETE']],
    [showCosts, 'id', ['GET', 'POST']],
    [showDetail, 'id', ['PUT', 'DELETE']],
    [duplicateShow, 'id', ['POST']],
    [artist, 'id', ['DELETE']],
    [rsvps, 'show_id', ['GET']],
    [merch, 'id', ['GET', 'PUT', 'DELETE']],
  ]
  for (const [route, field, methods] of routes) {
    for (const method of methods) {
      const response = await route[method](new Request('http://localhost', { method }), {
        params: Promise.resolve({ [field]: 'invalid' }),
      })
      assert.equal(response.status, 400, method + ' ' + field)
    }
  }
})

test('calendar export honors whether the session can read the show', async () => {
  const context = { params: Promise.resolve({ id: show }) }
  const request = new Request('http://localhost')
  handleRequest = () => Response.json({ code: 'PGRST116' }, { status: 406 })
  assert.equal((await calendar.GET(request, context)).status, 404)

  handleRequest = (url) => {
    assert.equal(url.pathname, '/rest/v1/shows')
    assert.equal(url.searchParams.get('id'), 'eq.' + show)
    return Response.json({
      id: show, title: 'Fixture show', date_time: '2030-01-01T00:00:00Z',
      venue: 'Fixture venue', city: 'Boston',
    })
  }
  const response = await calendar.GET(request, context)
  assert.equal(response.status, 200)
  assert.match(await response.text(), /SUMMARY:Fixture show/)
})

test('profile setup saves only the session profile and prompts only until complete', async () => {
  const data = new FormData()
  data.set('display_name', ' Fixture Member ')
  data.set('avatar_url', 'http://example.test/avatar')
  data.set('next', '/my-profile')
  data.set('id', show)
  const session = globalThis.routeTestSession
  session.user.user_metadata = {}
  assert.equal(profileSetupDestination(session.user, '/my-profile'), '/auth/setup-profile?next=%2Fmy-profile')
  assert.equal(profileSetupDestination(session.user, '//example.test'), '/auth/setup-profile?next=%2F')

  handleRequest = () => assert.fail('Invalid input reached PostgREST')
  assert.match(await saveProfile('', data), /HTTPS/)
  data.delete('avatar_url')
  const requests = []
  session.supabase = {
    from: client.from.bind(client),
    auth: {
      updateUser(payload) {
        requests.push('completion')
        assert.deepEqual(payload, { data: { profile_setup_complete: true } })
        return { error: null }
      },
    },
  }
  handleRequest = (url, init) => {
    requests.push(url.pathname)
    assert.equal(url.pathname, '/rest/v1/profiles')
    assert.equal(init.method, 'PATCH')
    assert.equal(url.searchParams.get('id'), 'eq.' + member)
    assert.deepEqual(JSON.parse(init.body), { display_name: 'Fixture Member', avatar_url: null })
    return Response.json([{ id: member }])
  }
  await assert.rejects(saveProfile('', data), { message: '/my-profile' })
  assert.deepEqual(requests, ['/rest/v1/profiles', 'completion'])
  session.user.user_metadata.profile_setup_complete = true
  assert.equal(profileSetupDestination(session.user, '/my-profile'), '/my-profile')
})

test('password sign-in, email confirmation and OAuth callback route first-time members to setup', async () => {
  const session = globalThis.routeTestSession
  const user = { id: member, user_metadata: {} }
  const signedIn = { data: { user }, error: null }
  session.supabase = { auth: {
    signInWithPassword: async () => signedIn,
    verifyOtp: async () => signedIn,
    exchangeCodeForSession: async () => signedIn,
  } }
  const form = new FormData()
  form.set('email', 'member@example.test')
  form.set('password', 'fixture-password')
  form.set('next', '/my-profile')
  const destination = '/auth/setup-profile?next=%2Fmy-profile'
  await assert.rejects(login('', form), { message: destination })
  for (const [handler, path] of [
    [confirmEmail, '/auth/confirm?type=signup&token_hash=fixture&next=%2Fmy-profile'],
    [callback, '/auth/callback?code=fixture&next=%2Fmy-profile'],
  ]) {
    const response = await handler(new NextRequest('http://localhost' + path))
    assert.equal(response.headers.get('location'), 'http://localhost' + destination)
  }
  const recovery = await confirmEmail(new NextRequest('http://localhost/auth/confirm?type=recovery&token_hash=fixture'))
  assert.equal(recovery.headers.get('location'), 'http://localhost/auth/reset-password')
})

test('profile sign-out uses the session-scoped server client', async () => {
  const session = globalThis.routeTestSession
  let signOutCalls = 0
  let error = null
  session.supabase = { auth: { signOut: async () => {
    signOutCalls++
    return { error }
  } } }
  session.user = null
  await assert.rejects(signOut(), { message: '/auth/login' })
  assert.equal(signOutCalls, 0)

  session.user = { id: member }
  error = { message: 'fixture error' }
  assert.match(await signOut(), /Could not sign out/)
  error = null
  await assert.rejects(signOut(), { message: '/auth/login' })
  assert.equal(signOutCalls, 2)
})

test('theme preferences validate the payload and persist only to the session member', async () => {
  const session = globalThis.routeTestSession
  session.supabase = client
  session.user = null
  handleRequest = () => assert.fail('Unauthenticated preferences reached PostgREST')
  assert.equal((await preferences.GET()).status, 401)
  assert.equal((await preferences.PATCH(request('PATCH', { theme_id: 'afterglow' }))).status, 401)

  const other = '20000000-0000-4000-8000-000000000003'
  const records = new Map([
    [member, { theme_id: 'unavailable-theme', appearance_mode: 'system' }],
    [other, { theme_id: 'afterglow', appearance_mode: 'light' }],
  ])
  session.user = { id: member }
  handleRequest = () => assert.fail('Invalid preferences reached PostgREST')
  for (const input of [{ id: other, theme_id: 'monochrome' }, { theme_id: 'unavailable-theme' }, { appearance_mode: 'auto' }, {}]) {
    const response = await preferences.PATCH(request('PATCH', input))
    assert.equal(response.status, 400)
  }

  handleRequest = (url, init) => {
    assert.equal(url.pathname, '/rest/v1/profiles')
    assert.equal(url.searchParams.get('id'), 'eq.' + session.user.id)
    const record = records.get(session.user.id)
    if (init.method === 'PATCH') Object.assign(record, JSON.parse(init.body))
    return Response.json(init.method === 'PATCH' ? record : [record])
  }
  const existing = await preferences.GET()
  assert.deepEqual(await existing.json(), { theme_id: null, appearance_mode: 'system' })
  assert.match(existing.headers.get('cache-control'), /private, no-store/)
  assert.equal(records.get(member).theme_id, 'unavailable-theme')
  const saved = await preferences.PATCH(request('PATCH', { theme_id: 'monochrome', appearance_mode: 'dark' }))
  assert.equal(saved.status, 200)
  assert.deepEqual(await (await preferences.GET()).json(), { theme_id: 'monochrome', appearance_mode: 'dark' })
  session.user = { id: other }
  assert.deepEqual(await (await preferences.GET()).json(), { theme_id: 'afterglow', appearance_mode: 'light' })
  session.user = { id: member }
})

test('past show date sort is validated and applied before pagination', async () => {
  handleRequest = () => assert.fail('Invalid sort reached PostgREST')
  assert.equal((await getPastShows(new NextRequest('http://localhost/api/shows/past?sort=invalid'))).status, 400)
  for (const [input, expected] of [['', 'date_time.desc,id.asc'], ['&sort=soonest', 'date_time.asc,id.asc']]) {
    handleRequest = (url, init) => {
      assert.equal(url.pathname, '/rest/v1/shows')
      assert.equal(url.searchParams.get('order'), expected)
      assert.equal(url.searchParams.get('offset'), '20')
      assert.equal(init.method, 'GET')
      return Response.json([], { headers: { 'Content-Range': '*/20' } })
    }
    const result = await getPastShows(new NextRequest('http://localhost/api/shows/past?page=2' + input))
    assert.equal(result.status, 200)
  }
})

const { GET: getCostsSummary } = await import('../app/api/costs/summary/route.ts')

test('costs summary keeps its response contract, including spend_by_category emoji', async () => {
  handleRequest = (url) => {
    if (url.pathname === '/rest/v1/rsvps') return Response.json([{ show_id: show }])
    if (url.pathname === '/rest/v1/shows') {
      return Response.json([{ id: show, title: 'Fixture show', date_time: '2026-06-01T00:00:00Z', show_artists: [] }])
    }
    assert.equal(url.pathname, '/rest/v1/show_costs')
    return Response.json([
      { show_id: show, category: 'ticket', amount_minor: 5000 },
      { show_id: show, category: 'food_drink', amount_minor: 1500 },
    ])
  }
  const response = await getCostsSummary(new NextRequest('http://localhost/api/costs/summary?year=2026'))
  assert.equal(response.status, 200)
  const summary = await response.json()
  assert.deepEqual(Object.keys(summary).sort(), [
    'average_per_show', 'cheapest_show', 'cost_per_artist', 'most_expensive_show', 'spend_by_category',
    'total_attended_shows', 'total_shows_with_costs', 'total_spend', 'year',
  ])
  // The application UI renders icons, not this field, but API consumers still receive it.
  assert.deepEqual(summary.spend_by_category, [
    { category: 'ticket', label: 'Ticket', emoji: '\u{1F3AB}', total: 50 },
    { category: 'food_drink', label: 'Food & Drink', emoji: '\u{1F354}', total: 15 },
  ])
})
