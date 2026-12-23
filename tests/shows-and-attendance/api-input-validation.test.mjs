// G-29 (Bundle 3): the older API routes fail predictably on a bad body, before any lookup or write; optional merch identifiers
// are validated as UUIDs; member search text is matched literally. Role checks and business rules are unchanged (the positive
// controls reach the database exactly as before). The route handlers run for real; the session and database are test doubles
// that record every call, so "before persistence" is asserted as "no call was made".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

process.env.SPOTIFY_CLIENT_ID = 'fixture-client'
process.env.SPOTIFY_CLIENT_SECRET = 'fixture-secret'
const root = new URL('../../', import.meta.url)
const MEMBER = '20000000-0000-4000-8000-000000000002'
const SHOW = '10000000-0000-4000-8000-000000000001'
const ARTIST = '30000000-0000-4000-8000-000000000003'

/** A PostgREST-shaped double: every call is recorded; awaiting a chain resolves to `result`. */
function double(result = { data: null, error: null }) {
  const calls = []
  const chain = (path) => new Proxy(function () {}, {
    get: (_, key) => {
      if (key === 'then') return (resolve) => resolve({ ...result, count: 0 })
      return (...args) => { calls.push({ path: [...path, key].join('.'), args }); return chain([...path, key]) }
    },
  })
  return { client: chain([]), calls }
}
const state = globalThis.g29 = { session: null, admin: null }
const setSession = (result) => { const d = double(result); state.session = { supabase: d.client, user: { id: MEMBER } }; state.calls = d.calls; return d.calls }
const setAdmin = () => { const d = double({ data: { user_id: MEMBER }, error: null }); state.admin = d.client; state.adminCalls = d.calls; return d.calls }

registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      'server-only': '',
      // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
      '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
      '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.g29.session; export const createSupabaseServerClient = async () => globalThis.g29.session?.supabase; export const readAsMember = async (read) => { const { supabase, user } = globalThis.g29.session; return user ? { supabase, user, value: await read({ supabase, user }) } : { supabase, user: null } }',
      '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => globalThis.g29.admin',
      '@/lib/discord': 'export const discordService = {}; export const ShowData = undefined',
      '@/lib/badges': 'export const evaluateAndUnlockBadges = async () => []',
      '@/lib/spotify': 'export const isSpotifyConfigured = () => true; export const getArtistAlbums = async () => []',
      // The refresh claim must never be reached by a refused body.
      '@/lib/release-refresh': 'const unreached = () => { throw new Error("claim reached") }; export const storeArtistReleases = unreached; export const claimRefresh = unreached; export const releaseClaim = unreached; export const refreshWaitSeconds = unreached',
      '@/lib/release-credits': 'export const withReleaseCredits = (rows) => rows',
    }, specifier)
    if (stubbed) return stubbed
    if (specifier.startsWith('@/')) return next(new URL(specifier.slice(2) + '.ts', root).href, context)
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const route = (path) => import(`../../app/api/${path}/route.ts`)
const shows = await route('shows'), showCosts = await route('shows/[id]/costs'), costs = await route('costs/[costId]')
const rsvp = await route('rsvp'), rsvpRemove = await route('rsvp/remove'), merch = await route('merch'), merchItem = await route('merch/[id]')
const releases = await route('releases'), invitations = await route('invitations/admin'), mapping = await route('invitations/admin/[id]/legacy-identities')
const legacyAdmin = await route('legacy-identities/admin')

const post = (url, body, method = 'POST') => new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body })
const MALFORMED = ['{not json', '', 'null', '[]', '"text"', '42', '{"a":']
const ctx = (params) => ({ params: Promise.resolve(params) })

const cases = [
  ['POST /api/shows', (b) => shows.POST(post('/api/shows', b))],
  ['POST /api/shows/[id]/costs', (b) => showCosts.POST(post(`/api/shows/${SHOW}/costs`, b), ctx({ id: SHOW }))],
  ['PATCH /api/costs/[costId]', (b) => costs.PATCH(post(`/api/costs/${SHOW}`, b, 'PATCH'), ctx({ costId: SHOW }))],
  ['POST /api/rsvp', (b) => rsvp.POST(post('/api/rsvp', b))],
  ['POST /api/rsvp/remove', (b) => rsvpRemove.POST(post('/api/rsvp/remove', b))],
  ['POST /api/merch', (b) => merch.POST(post('/api/merch', b))],
  ['PUT /api/merch/[id]', (b) => merchItem.PUT(post(`/api/merch/${SHOW}`, b, 'PUT'), ctx({ id: SHOW }))],
  ['POST /api/releases', (b) => releases.POST(post('/api/releases', b))],
]

for (const [name, call] of cases) {
  test(`${name}: a malformed or non-object JSON body is a 400 before any lookup or write`, async () => {
    for (const body of MALFORMED) {
      const calls = setSession(); setAdmin()
      const response = await call(body)
      assert.equal(response.status, 400, `${name} with body ${JSON.stringify(body)} answered ${response.status}`)
      assert.equal(calls.length, 0, `${name}: the database was reached with ${JSON.stringify(body)}`)
    }
  })
}

for (const [name, call] of [
  ['POST /api/invitations/admin', (b) => invitations.POST(post('/api/invitations/admin', b))],
  ['POST /api/invitations/admin/[id]/legacy-identities', (b) => mapping.POST(post(`/api/invitations/admin/${SHOW}/legacy-identities`, b), ctx({ id: SHOW }))],
]) {
  test(`${name}: a malformed body is a 400 (not an unhandled rejection); only the administrator check ran`, async () => {
    for (const body of MALFORMED) {
      setSession(); const adminCalls = setAdmin()
      const response = await call(body)
      assert.equal(response.status, 400, `${name} with body ${JSON.stringify(body)} answered ${response.status}`)
      assert.ok(adminCalls.every((c) => /^from$|^from\.(select|eq|maybeSingle)/.test(c.path)) && adminCalls[0].args[0] === 'app_admins', 'only the app_admins lookup was made')
      assert.ok(!adminCalls.some((c) => /insert|update|delete|upsert/.test(c.path)))
    }
  })
}

test('role checks are unchanged: a non-administrator is still refused before the body is read', async () => {
  setSession(); const d = double({ data: null, error: null }); state.admin = d.client
  assert.equal((await invitations.POST(post('/api/invitations/admin', '{not json'))).status, 403)
  state.session = { supabase: double().client, user: null }
  assert.equal((await merch.POST(post('/api/merch', '{not json'))).status, 401)
  assert.equal((await rsvp.POST(post('/api/rsvp', '{not json'))).status, 401)
})

const merchBody = (extra = {}) => JSON.stringify({ artist_name: 'Tracked One', name: 'Tour shirt', category: 'shirt', quantity: 1, ...extra })
const insertedRow = (calls) => calls.find((c) => c.path.endsWith('insert'))?.args[0][0]
const updatedRow = (calls) => calls.find((c) => c.path.endsWith('update'))?.args[0]

test('merch: optional show and artist ids are UUID-checked; blank means none; a valid one is stored exactly as before', async () => {
  for (const bad of [{ artist_id: 'not-a-uuid' }, { show_id: '123' }, { show_id: 'SHOW; drop table' }, { artist_id: 5 }, { show_id: {} }]) {
    const calls = setSession()
    const response = await merch.POST(post('/api/merch', merchBody(bad)))
    assert.equal(response.status, 400, JSON.stringify(bad))
    assert.match((await response.json()).error, /Invalid (artist|show) ID/)
    assert.equal(calls.length, 0, 'nothing was written')
    const calls2 = setSession()
    assert.equal((await merchItem.PUT(post(`/api/merch/${SHOW}`, merchBody(bad), 'PUT'), ctx({ id: SHOW }))).status, 400, `PUT ${JSON.stringify(bad)}`)
    assert.equal(calls2.length, 0)
  }
  for (const [input, stored] of [[{}, [null, null]], [{ artist_id: '', show_id: null }, [null, null]], [{ artist_id: ARTIST, show_id: SHOW }, [ARTIST, SHOW]]]) {
    let calls = setSession({ data: { id: SHOW }, error: null })
    await merch.POST(post('/api/merch', merchBody(input)))
    assert.deepEqual([insertedRow(calls)?.artist_id, insertedRow(calls)?.show_id], stored, `POST ${JSON.stringify(input)}`)
    calls = setSession({ data: { id: SHOW }, error: null })
    await merchItem.PUT(post(`/api/merch/${SHOW}`, merchBody(input), 'PUT'), ctx({ id: SHOW }))
    assert.deepEqual([updatedRow(calls)?.artist_id, updatedRow(calls)?.show_id], stored, `PUT ${JSON.stringify(input)}`)
  }
})

test('merch list: a malformed show_id filter is a 400 before the query; a valid one filters; the artist filter is literal text', async () => {
  let calls = setSession()
  const bad = await merch.GET(new Request('http://localhost/api/merch?show_id=oops'))
  assert.equal(bad.status, 400); assert.equal(calls.length, 0)
  calls = setSession({ data: [], error: null })
  assert.equal((await merch.GET(new Request(`http://localhost/api/merch?show_id=${SHOW}`))).status, 200)
  assert.ok(calls.some((c) => c.path.endsWith('eq') && c.args[0] === 'show_id' && c.args[1] === SHOW))
  calls = setSession({ data: [], error: null })
  await merch.GET(new Request(`http://localhost/api/merch?artist=${encodeURIComponent('100%_sure\\')}`))
  assert.equal(calls.find((c) => c.path.endsWith('ilike')).args[1], '%100\\%\\_sure\\\\%', '%, _ and \\ in the search text are literal characters, not wildcards')
  calls = setSession({ data: [], error: null })
  await merch.GET(new Request('http://localhost/api/merch?artist=Tracked'))
  assert.equal(calls.find((c) => c.path.endsWith('ilike')).args[1], '%Tracked%', 'an ordinary search is unchanged')
})

test('legacy identity search (administrators): the query text is literal, not a wildcard pattern', async () => {
  setSession(); const adminCalls = setAdmin()
  const response = await legacyAdmin.GET(new Request(`http://localhost/api/legacy-identities/admin?q=${encodeURIComponent('50%_off')}`))
  assert.equal(response.status, 200)
  assert.equal(adminCalls.find((c) => c.path.endsWith('ilike')).args[1], '%50\\%\\_off%')
})

test('valid requests still reach their handlers (the helper is not a new restriction)', async () => {
  let calls = setSession({ data: { id: SHOW, date_time: '2099-01-01T00:00:00Z' }, error: null })
  const r = await rsvp.POST(post('/api/rsvp', JSON.stringify({ show_id: SHOW, status: 'going' })))
  assert.ok(r.status !== 400 || (await r.json()).error !== 'Invalid JSON body')
  assert.ok(calls.length > 0, 'a valid RSVP body reached the database')
  calls = setSession({ data: null, error: null })
  const removed = await rsvpRemove.POST(post('/api/rsvp/remove', JSON.stringify({ show_id: SHOW })))
  assert.notEqual((await removed.json()).error, 'Invalid JSON body')
})
