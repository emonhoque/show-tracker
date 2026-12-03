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
const { login } = await import('../app/auth/actions.ts')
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
