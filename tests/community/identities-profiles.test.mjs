// Phase 6 (artist and venue identities, E3), MAINT-01 (usernames) and Phase 6A (member profiles): shared rules and the
// route handlers, run for real against a local PostgREST double (same approach as series-calendar.test.mjs). The
// database side of every rule is covered by tests/db/baseline.test.mjs and, with real Auth, tests/local-auth.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { chainFile } from '../helpers/database/migration-source.mjs'

process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_DOROSDSTV5IFOEVU_fixturesecret123'
process.env.SPOTIFY_CLIENT_ID = 'fixture-client'
process.env.SPOTIFY_CLIENT_SECRET = 'fixture-secret'
const root = new URL('../../', import.meta.url)
const me = '20000000-0000-4000-8000-000000000002'
const other = '20000000-0000-4000-8000-000000000003'
const ARTIST = '40000000-0000-4000-8000-000000000004'
const VENUE = '50000000-0000-4000-8000-000000000005'
const RELEASE = '60000000-0000-4000-8000-000000000006'

let handleRequest = () => assert.fail('unexpected database request')
const requests = []
const client = createClient('http://localhost:54321', 'fixture-key', {
  global: { fetch: async (url, init) => { const u = new URL(url); requests.push({ url: u, init }); return handleRequest(u, init) } },
})
globalThis.identityTestSession = { supabase: client, user: { id: me } }
const stubs = {
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.identityTestSession',
  // E3: none of the identity, venue, username or profile routes may reach for the secret-key client.
  '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => { if (globalThis.identityTestAdmin) return globalThis.identityTestAdmin; throw Error("Unexpected admin client") }',
  'next/headers': 'export const cookies = async () => ({ set() {}, get() {}, delete() {} })',
  'next/navigation': 'export function redirect(path) { throw new Error("REDIRECT " + path) } export function notFound() { throw new Error("NOT_FOUND") }',
  '@/components/PressLink': `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}
    export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
  'next/image': `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}
    export default function Image({ src, alt, width, height, ...rest }) { return createElement('img', { src, alt, width, height, ...rest }) }`,
  'server-only': '',
}
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.startsWith('@/') && existsSync(new URL(specifier.slice(2) + '.tsx', root))) {
      return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})

const username = await import('../../lib/username.ts')
const gate = await import('../../lib/username-gate.ts')
const { mapsSearchUrl } = await import('../../lib/maps.ts')
const stats = await import('../../lib/entity-stats.ts')
const entities = await import('../../lib/entities.ts')
const { bioSchema, BIO_MAX } = await import('../../lib/member-profile.ts')
const { parseShowLineup } = await import('../../lib/show-entities.ts')
const { ShowLineup } = await import('../../components/ShowLineup.tsx')
const artistIdentities = await import('../../app/api/artists/identities/route.ts')
const artistOne = await import('../../app/api/artists/[id]/route.ts')
const tracking = await import('../../app/api/artists/[id]/tracking/route.ts')
const spotifySearch = await import('../../app/api/artists/search/route.ts')
const venues = await import('../../app/api/venues/route.ts')
const venueOne = await import('../../app/api/venues/[id]/route.ts')
const tracks = await import('../../app/api/releases/[id]/tracks/route.ts')
const usernameRoute = await import('../../app/api/profile/username/route.ts')
const bioRoute = await import('../../app/api/profile/bio/route.ts')
const { clearTracklistCache } = await import('../../lib/release-tracks.ts')
const { formatBostonDate } = await import('../../lib/time.ts')

const ctx = (params) => ({ params: Promise.resolve(params) })
const json = (method, body, url = 'http://x') => new Request(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const signedOut = async (run) => {
  const session = globalThis.identityTestSession
  globalThis.identityTestSession = { supabase: client, user: null }
  try { return await run() } finally { globalThis.identityTestSession = session }
}
const pgError = (code, message = 'fixture', status = 400, hint = null) => Response.json({ code, message, hint, details: null }, { status })
const body = (init) => (init?.body ? JSON.parse(init.body) : null)

// --- Usernames (MAINT-01) ------------------------------------------------------------------------------------------

test('usernames: 3 to 24 ASCII letters, digits or underscores, stored lowercase, reserved names refused', () => {
  assert.deepEqual(username.normalizeUsername('  Alice_99 '), { ok: true, username: 'alice_99' })
  for (const bad of ['ab', 'a'.repeat(25), 'has space', 'dash-name', 'émile', 'name!', '', null, 42]) {
    assert.equal(username.normalizeUsername(bad).ok, false, String(bad))
  }
  for (const reserved of ['admin', 'Members', 'API', 'settings', 'support', 'show_tracker']) {
    assert.equal(username.normalizeUsername(reserved).reason, 'reserved', reserved)
  }
})

test('the reserved list matches private.is_reserved_username in MIG-020 exactly', () => {
  const sql = readFileSync(chainFile('20261206020000_member_usernames.sql'), 'utf8')
  const body = sql.match(/create function private\.is_reserved_username[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? ''
  const listed = [...body.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]).sort()
  assert.ok(listed.length > 50, 'the migration list was found')
  assert.deepEqual(listed, [...username.RESERVED_USERNAMES].sort())
})

test('username errors never reveal who holds a name, and onboarding never returns to itself', () => {
  for (const error of [{ code: '23505', hint: 'taken' }, { code: '40001' }, { code: '54000', hint: 'limit' }, { code: 'XX000' }]) {
    const message = username.usernameSaveError(error)
    assert.doesNotMatch(message, /@|user_id|[0-9a-f]{8}-/i)
  }
  for (const [next, expected] of [
    ['/shows?tab=past', '/shows?tab=past'], ['/auth/username', '/'], ['/auth/username?next=/x', '/'], ['/auth', '/'],
    ['/api/profile', '/'], ['//evil.example', '/'], ['https://evil.example', '/'], ['/\\evil', '/'], [null, '/'], ['/a\u0000b', '/'],
  ]) assert.equal(username.onboardingReturnPath(next), expected, String(next))
})

test('the onboarding gate applies to page navigations only', () => {
  assert.equal(gate.isUsernameGatedRequest('GET', '/shows'), true)
  assert.equal(gate.isUsernameGatedRequest('GET', '/member/alice'), true)
  for (const [method, path] of [['GET', '/api/profile/username'], ['GET', '/auth/username'], ['GET', '/auth/login'], ['POST', '/shows'], ['GET', '/dev/ui-kit']]) {
    assert.equal(gate.isUsernameGatedRequest(method, path), false, method + ' ' + path)
  }
  assert.equal(gate.usernameGateValue(me), 'v2:' + me)
  assert.equal(gate.usernameGateCookie(me).options.httpOnly, true)
})

test('availability answers only available, yours or taken, and reads nothing but the registry owner', async () => {
  let owner = null
  handleRequest = (url) => {
    assert.equal(url.pathname, '/rest/v1/member_usernames')
    assert.equal(url.searchParams.get('select'), 'user_id')
    assert.equal(url.searchParams.get('username'), 'eq.fixture_name')
    // maybeSingle reads a GET as an array: no row is an empty array.
    return Response.json(owner ? [{ user_id: owner }] : [])
  }
  const check = async (u) => (await usernameRoute.GET(new Request('http://x/api/profile/username?u=' + encodeURIComponent(u)))).json()
  assert.equal((await check('Fixture_Name')).status, 'available')
  owner = me
  assert.equal((await check('fixture_name')).status, 'current')
  owner = other
  const taken = await check('fixture_name')
  assert.deepEqual(Object.keys(taken).sort(), ['message', 'status', 'username'])
  assert.equal(taken.status, 'taken')
  assert.ok(!JSON.stringify(taken).includes(other), 'the holder is never revealed')
  requests.length = 0
  assert.equal((await check('admin')).status, 'reserved')
  assert.equal((await check('no')).status, 'invalid')
  assert.equal(requests.length, 0, 'invalid and reserved names are answered without a query')
})

test('saving a username goes through set_my_username on the session and maps database refusals', async () => {
  const calls = []
  let reply = () => Response.json('fixture_name')
  handleRequest = (url, init) => { calls.push([url.pathname, body(init)]); return reply() }
  const save = (u) => usernameRoute.POST(json('POST', { username: u }))
  let response = await save('Fixture_Name')
  assert.equal(response.status, 200)
  assert.deepEqual(calls.at(-1), ['/rest/v1/rpc/set_my_username', { p_username: 'fixture_name' }])
  // B-63: a member still in profile setup saves the name but is not marked done; setup marks them when it finishes.
  assert.doesNotMatch(response.headers.get('set-cookie') ?? '', /st-username=/)
  globalThis.identityTestSession = { supabase: client, user: { id: me, user_metadata: { profile_setup_complete: true } } }
  response = await save('Fixture_Name')
  globalThis.identityTestSession = { supabase: client, user: { id: me } }
  assert.match(response.headers.get('set-cookie') ?? '', new RegExp('st-username=v2%3A' + me + '|st-username=v2:' + me))
  for (const [error, status] of [[['23505', 'taken'], 409], [['40001', null], 409], [['54000', 'limit'], 429], [['22023', 'reserved'], 400], [['42501', null], 403]]) {
    reply = () => pgError(error[0], 'refused', 400, error[1])
    response = await save('fixture_name')
    assert.equal(response.status, status, error[0])
  }
  calls.length = 0
  assert.equal((await save('bad name')).status, 400)
  assert.equal(calls.length, 0)
})

// --- Biography (Phase 6A) ------------------------------------------------------------------------------------------

test('biography: plain text, at most 280 characters counted as the database counts them, owner row only', async () => {
  assert.equal(bioSchema.parse('  hello\r\nthere  '), 'hello\nthere')
  assert.equal(bioSchema.parse('   '), null)
  assert.equal(bioSchema.safeParse('🎸'.repeat(BIO_MAX)).success, true, 'emoji count once each')
  assert.equal(bioSchema.safeParse('x'.repeat(BIO_MAX + 1)).success, false)
  assert.equal(bioSchema.safeParse('bell\u0007').success, false)
  const calls = []
  handleRequest = (url, init) => { calls.push([url.pathname, url.searchParams.get('id'), init.method, body(init)]); return Response.json({ bio: 'Hi' }) }
  const response = await bioRoute.PUT(json('PUT', { bio: 'Hi', user_id: other }))
  assert.equal(response.status, 200)
  assert.deepEqual(calls, [['/rest/v1/profiles', 'eq.' + me, 'PATCH', { bio: 'Hi' }]], 'only the session member\'s own row, only the bio')
})

// --- Identities, lineups and venues (Phase 6) ---------------------------------------------------------------------

test('paths, Spotify validation and Open in Maps', () => {
  assert.equal(entities.artistPath(ARTIST), '/artists/' + ARTIST)
  assert.equal(entities.venuePath(VENUE), '/venues/' + VENUE)
  assert.equal(entities.memberPath({ userId: me, username: 'alice' }), '/member/alice')
  assert.equal(entities.memberPath({ userId: me, username: null }), '/member/id/' + me)
  assert.equal(entities.isSpotifyArtistUrl('https://open.spotify.com/artist/' + 'A'.repeat(22)), true)
  for (const bad of ['#artist', 'javascript:alert(1)', 'https://open.spotify.com/artist/short', 'https://evil.example/artist/' + 'A'.repeat(22)]) {
    assert.equal(entities.isSpotifyArtistUrl(bad), false, bad)
  }
  assert.equal(mapsSearchUrl({ name: 'The  Hall', address: '1 Main St', city: 'Boston' }),
    'https://www.google.com/maps/search/?api=1&query=The+Hall%2C+1+Main+St%2C+Boston')
  assert.equal(mapsSearchUrl({ name: 'Boston', city: 'Boston' }), 'https://www.google.com/maps/search/?api=1&query=Boston')
})

test('lineup requests: both shapes accepted, billing required, at most 200, absent means unchanged', () => {
  assert.deepEqual(parseShowLineup({}), { ok: true, lineup: null })
  const parsed = parseShowLineup({ show_artists: [
    { artist: 'Legacy Shape', position: 'Headliner', spotify_id: 'x', spotify_url: '', image_url: '' },
    { name: 'Editor Shape', position: 'Local', artist_id: ARTIST },
  ] })
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.lineup.map((e) => [e.name, e.position, e.artist_id]), [['Legacy Shape', 'Headliner', null], ['Editor Shape', 'Local', ARTIST]])
  assert.equal(parseShowLineup({ show_artists: [{ artist: 'X', position: 'Opener' }] }).ok, false)
  assert.equal(parseShowLineup({ show_artists: [{ artist: 'X', position: 'Support', artist_id: 'not-a-uuid' }] }).ok, false)
  const acts = (length) => Array.from({ length }, () => ({ artist: 'X', position: 'Support' }))
  assert.equal(parseShowLineup({ show_artists: acts(200) }).lineup.length, 200)
  assert.equal(parseShowLineup({ show_artists: acts(201) }).ok, false)
  assert.deepEqual(entities.lineupEntryFromShowArtist({ artist: 'Old', position: 'Mystery', spotify_id: '', spotify_url: '' }).position, 'Support')
})

test('lineups link identities in member order; unresolved entries never link to a page that does not exist', () => {
  const html = renderToStaticMarkup(createElement(ShowLineup, { artists: [
    { artist: 'Second Billed', position: 'Headliner', spotify_id: '', spotify_url: '#artist' },
    { artist: 'Linked Act', position: 'Headliner', artist_id: ARTIST, spotify_id: '', spotify_url: '' },
    { artist: 'Spotify Only', position: 'Support', spotify_id: 'B'.repeat(22), spotify_url: 'https://open.spotify.com/artist/' + 'B'.repeat(22), image_url: 'https://evil.example/x.png' },
  ] }))
  assert.ok(html.indexOf('Second Billed') < html.indexOf('Linked Act'), 'stored order is kept within a billing')
  assert.match(html, new RegExp(`<a href="/artists/${ARTIST}"[^>]*>.*Linked Act`))
  assert.doesNotMatch(html, /href="#artist"/)
  assert.match(html, /href="https:\/\/open\.spotify\.com\/artist\/B{22}"[^>]*target="_blank"/)
  assert.doesNotMatch(html, /evil\.example/, 'untrusted artwork is not rendered')
})

test('statistics: attendance is a past Going RSVP, each show once, canonical and unresolved artists', () => {
  const now = new Date('2026-06-01T12:00:00Z')
  const shows = [
    { id: 'a', date_time: '2026-01-01T03:00:00Z', rsvps: [{ user_id: me, status: 'going' }, { user_id: other, status: 'going' }, { user_id: me, status: 'going' }] },
    { id: 'a', date_time: '2026-01-01T03:00:00Z', rsvps: [{ user_id: me, status: 'going' }, { user_id: other, status: 'going' }] },
    { id: 'b', date_time: '2026-03-01T00:00:00Z', rsvps: [{ user_id: other, status: 'maybe' }, { user_id: null, status: 'going' }] },
    { id: 'c', date_time: '2026-07-01T00:00:00Z', rsvps: [{ user_id: me, status: 'going' }] },
    { id: 'd', date_time: '2026-08-01T00:00:00Z', rsvps: [{ user_id: me, status: 'maybe' }, { user_id: other, status: 'not_going' }] },
  ]
  const { community, personal } = stats.entityShowStats(shows, me, now)
  assert.deepEqual(community, { pastShows: 2, upcomingShows: 2, membersAttended: 2, attendances: 2 })
  assert.deepEqual(personal, { attended: 1, firstAttended: '2026-01-01T03:00:00Z', lastAttended: '2026-01-01T03:00:00Z', upcomingGoing: 1, upcomingMaybe: 1 })
  assert.deepEqual(stats.billingBreakdown([
    { show_id: 'a', billing: 'Support' }, { show_id: 'a', billing: 'Headliner' }, { show_id: 'b', billing: null }, { show_id: 'c', billing: 'Local' },
  ]), { Headliner: 1, Support: 0, Local: 1, Unspecified: 1 })

  // 2026-01-01T03:00Z is still 2025 in Eastern time.
  const member = stats.memberAttendanceStats([
    { id: 'a', date_time: '2026-01-01T03:00:00Z', venue_id: 'd0000000-0000-4000-8000-000000000001', lineup: [{ artist_id: 'x', billed_name: 'X' }, { artist_id: null, billed_name: 'Loose' }] },
    { id: 'b', date_time: '2026-03-01T00:00:00Z', venue_id: null, lineup: [{ artist_id: 'x', billed_name: 'X' }, { artist_id: 'y', billed_name: 'Y' }] },
    { id: 'b', date_time: '2026-03-01T00:00:00Z', venue_id: null, lineup: [{ artist_id: 'x', billed_name: 'X' }, { artist_id: 'y', billed_name: 'Y' }] },
  ])
  assert.deepEqual(member.years, [2026, 2025])
  // Each lineup entry here is a set of its own: four sets over the two shows, none back-to-back, labelled or repeated.
  assert.deepEqual(member.allTime, { shows: 2, uniqueArtists: 3, uniqueVenues: 1, showsWithoutVenue: 1, sets: 4, b2bSets: 0, specialtySets: 0, repeatSets: 0, festivalDays: 0 })
  assert.equal(member.byYear[2025].shows, 1)
})

// --- Route authorization (E3) --------------------------------------------------------------------------------------

test('every new route refuses a signed-out caller before reading or writing anything', async () => {
  handleRequest = () => assert.fail('a signed-out request reached the database')
  const calls = [
    () => artistIdentities.GET(new Request('http://x?q=a')), () => artistIdentities.POST(json('POST', { artist_name: 'X' })),
    () => artistOne.GET(new Request('http://x'), ctx({ id: ARTIST })), () => artistOne.PATCH(json('PATCH', { artist_name: 'X' }), ctx({ id: ARTIST })),
    () => artistOne.DELETE(new Request('http://x', { method: 'DELETE' }), ctx({ id: ARTIST })),
    () => tracking.DELETE(new Request('http://x', { method: 'DELETE' }), ctx({ id: ARTIST })),
    () => spotifySearch.GET(new Request('http://x?q=a')),
    () => venues.GET(new Request('http://x?q=a')), () => venues.POST(json('POST', { name: 'V', city: 'C' })),
    () => venueOne.GET(new Request('http://x'), ctx({ id: VENUE })), () => venueOne.PATCH(json('PATCH', { name: 'V' }), ctx({ id: VENUE })),
    () => venueOne.DELETE(new Request('http://x', { method: 'DELETE' }), ctx({ id: VENUE })),
    () => tracks.GET(new Request('http://x'), ctx({ id: RELEASE })),
    () => usernameRoute.GET(new Request('http://x?u=abc')), () => usernameRoute.POST(json('POST', { username: 'abc' })),
    () => bioRoute.PUT(json('PUT', { bio: 'x' })),
  ]
  for (const call of calls) assert.equal((await signedOut(call)).status, 401)
})

test('identity, venue and lineup writes use the member session; only stopping tracking is elevated', async () => {
  const calls = []
  handleRequest = (url, init) => {
    calls.push([init.method, url.pathname, body(init)])
    if (url.pathname.endsWith('/rpc/delete_unused_artist')) return pgError('42501', 'Only administrators can delete an artist.', 403)
    if (init.method === 'POST') return Response.json({ id: ARTIST, artist_name: 'New Act', disambiguation: null, spotify_id: null, spotify_url: null, image_url: null, is_active: false }, { status: 201 })
    return Response.json([{ id: VENUE, name: 'Hall', city: 'Boston', address: null, image_url: null }])
  }
  let response = await artistIdentities.POST(json('POST', { artist_name: 'New Act', disambiguation: 'Boston' }))
  assert.equal(response.status, 201)
  assert.deepEqual(calls.at(-1)[2], { artist_name: 'New Act', disambiguation: 'Boston', spotify_id: null, spotify_url: null, image_url: null, is_active: false },
    'created untracked, never tracking')
  assert.equal((await artistIdentities.POST(json('POST', { artist_name: 'X', is_active: true }))).status, 400, 'tracking cannot be requested')
  assert.equal((await artistIdentities.POST(json('POST', { artist_name: 'X', image_url: 'https://evil.example/a.png' }))).status, 400)

  response = await artistOne.DELETE(new Request('http://x', { method: 'DELETE' }), ctx({ id: ARTIST }))
  assert.equal(response.status, 403, 'the database refuses a member; the route only reports it')
  assert.deepEqual(calls.at(-1).slice(0, 3), ['POST', '/rest/v1/rpc/delete_unused_artist', { p_artist_id: ARTIST }])

  response = await venueOne.PATCH(json('PATCH', { address: '1 Main St' }), ctx({ id: VENUE }))
  assert.equal(response.status, 200)
  assert.deepEqual(calls.at(-1).slice(0, 2), ['PATCH', '/rest/v1/venues'])

  // Stopping tracking writes is_active only, through the secret-key client, after the session check.
  const elevated = []
  globalThis.identityTestAdmin = { from: (table) => ({ update: (values) => ({ eq: (column, value) => ({ select: async () => {
    elevated.push([table, values, column, value]); return { data: [{ id: value }], error: null }
  } }) }) }) }
  try {
    response = await tracking.DELETE(new Request('http://x', { method: 'DELETE' }), ctx({ id: ARTIST }))
    assert.equal(response.status, 200)
    assert.deepEqual(elevated, [['artists', { is_active: false }, 'id', ARTIST]])
  } finally {
    delete globalThis.identityTestAdmin
  }
})

test('venue deletion: only for whoever may merge venues, and the database refuses a used venue', async () => {
  let access = { administrator: false, permissions: ['venues.manage'] }, status = 'deleted'
  const deleted = []
  handleRequest = (url, init) => {
    if (url.pathname.endsWith('/rpc/my_admin_access')) return Response.json(access)
    if (url.pathname.endsWith('/rpc/delete_unused_venue')) { deleted.push(body(init)); return Response.json(status) }
    return Response.json([])
  }
  const remove = async () => (await venueOne.DELETE(new Request('http://x', { method: 'DELETE' }), ctx({ id: VENUE }))).status
  assert.equal(await remove(), 403, 'managing venues is not enough')
  assert.deepEqual(deleted, [], 'and nothing is asked of the database')
  for (const may of [{ administrator: false, permissions: ['venues.manage', 'venues.merge'] }, { administrator: true, permissions: [] }]) {
    access = may
    for (const [answer, expected] of [['deleted', 200], ['in_use', 409], ['not_found', 404]]) { status = answer; assert.equal(await remove(), expected, answer) }
  }
  assert.equal(deleted.length, 6)
  assert.deepEqual(deleted[0], { p_id: VENUE })
})

test('identity search treats LIKE wildcards as text', async () => {
  let pattern
  handleRequest = (url) => { pattern = url.searchParams.get('artist_name'); return Response.json([]) }
  await artistIdentities.GET(new Request('http://x?q=' + encodeURIComponent('100%_a\\b')))
  assert.equal(pattern, 'ilike.%100\\%\\_a\\\\b%')
})

test('tracklists: only a stored release\'s own Spotify ID is fetched, bounded and cached', async () => {
  clearTracklistCache()
  const albumId = 'C'.repeat(22)
  handleRequest = (url) => {
    assert.equal(url.pathname, '/rest/v1/releases')
    return Response.json({ id: RELEASE, spotify_id: albumId })
  }
  const spotifyCalls = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const text = String(url)
    if (text.includes('/api/token')) return Response.json({ access_token: 'fixture-token', expires_in: 3600 })
    spotifyCalls.push(text)
    assert.ok(text.startsWith(`https://api.spotify.com/v1/albums/${albumId}/tracks?limit=50`) || text.startsWith(`https://api.spotify.com/v1/albums/${albumId}/tracks?offset=`), text)
    return Response.json({
      items: [
        { id: 't2', name: 'Second', track_number: 2, disc_number: 1, duration_ms: 61000, external_urls: { spotify: 'https://open.spotify.com/track/' + 'D'.repeat(22) } },
        { id: 't1', name: 'First', track_number: 1, disc_number: 1, duration_ms: 1000, external_urls: { spotify: 'javascript:alert(1)' } },
      ],
      next: `https://api.spotify.com/v1/albums/${albumId}/tracks?offset=50&limit=50`,
    })
  }
  try {
    const response = await tracks.GET(new Request('http://x'), ctx({ id: RELEASE }))
    assert.equal(response.status, 200)
    const data = await response.json()
    assert.equal(spotifyCalls.length, 4, 'at most four pages per album')
    assert.equal(data.truncated, true)
    assert.equal(data.tracks.length, 8)
    assert.deepEqual([data.tracks[0].number, data.tracks[0].name, data.tracks[0].spotifyUrl], [1, 'First', null], 'sorted by track; an unsafe link is dropped')
    assert.equal(data.tracks.at(-1).spotifyUrl, 'https://open.spotify.com/track/' + 'D'.repeat(22))
    assert.ok(data.tracks.every((t) => t.spotifyUrl === null || t.spotifyUrl.startsWith('https://open.spotify.com/track/')), 'only genuine Spotify track links')
    await tracks.GET(new Request('http://x'), ctx({ id: RELEASE }))
    assert.equal(spotifyCalls.length, 4, 'a repeated expansion is served from the cache')
    assert.equal((await tracks.GET(new Request('http://x'), ctx({ id: 'nope' }))).status, 400)
  } finally {
    globalThis.fetch = realFetch
    clearTracklistCache()
  }
})

// --- B-53: Get Artist's Albums returns at most 10 per page ----------------------------------------------------------

test('B-53: artist albums are read 10 at a time by offset, de-duplicated, filtered and bounded', async () => {
  const spotify = await import('../../lib/spotify.ts')
  const artistId = 'E'.repeat(22)
  const album = (id, type = 'single') => ({ id, name: id, album_type: type, release_date: '2030-01-01', external_urls: { spotify: '' }, images: [] })
  const realFetch = globalThis.fetch
  const run = async (pageFor) => {
    const calls = []
    globalThis.fetch = async (url) => {
      const text = String(url)
      if (text.includes('/api/token')) return Response.json({ access_token: 'fixture-token', expires_in: 3600 })
      calls.push(new URL(text))
      return pageFor(calls.length - 1, calls.at(-1))
    }
    try { return { result: await spotify.getArtistAlbums(artistId), calls } } finally { globalThis.fetch = realFetch }
  }
  assert.equal(spotify.ARTIST_ALBUMS_PAGE, 10)

  // 23 entries over three pages; the second page repeats one entry of the first (the catalog shifted between pages)
  // and returns fewer than 10 while still reporting a next page; a compilation is filtered out as before.
  const pages = [
    Array.from({ length: 10 }, (_, i) => album('a' + i, i === 0 ? 'album' : 'single')),
    [album('a9'), ...Array.from({ length: 7 }, (_, i) => album('b' + i))],
    [album('c0'), album('c1', 'compilation'), album('c2'), album('c3'), album('c4')],
  ]
  const full = await run((page) => Response.json({ items: pages[page], total: 23, next: page < 2 ? 'https://evil.example/next' : null }))
  assert.equal(full.calls.length, 3, 'a short page with a next page does not end the read early; no next page ends it')
  assert.ok(full.calls.every((u) => u.origin === 'https://api.spotify.com' && u.pathname === `/v1/artists/${artistId}/albums`), 'only Spotify\'s own endpoint; a returned next URL is never followed')
  assert.deepEqual(full.calls.map((u) => [u.searchParams.get('limit'), u.searchParams.get('offset'), u.searchParams.get('market')]), [['10', '0', 'US'], ['10', '10', 'US'], ['10', '18', 'US']])
  assert.equal(full.result.length, 21, 'the repeated entry appears once and the compilation is filtered out')
  assert.equal(new Set(full.result.map((r) => r.id)).size, full.result.length)

  const endless = await run((page) => Response.json({ items: Array.from({ length: 10 }, (_, i) => album(`p${page}-${i}`)), next: 'https://api.spotify.com/v1/next' }))
  assert.equal(endless.calls.length, spotify.ARTIST_ALBUMS_MAX_PAGES, 'a catalog that never ends is read to the page cap and no further')
  assert.equal(endless.result.length, spotify.ARTIST_ALBUMS_PAGE * spotify.ARTIST_ALBUMS_MAX_PAGES)

  const empty = await run(() => Response.json({ items: [], next: 'https://api.spotify.com/v1/next', total: 50 }))
  assert.equal(empty.calls.length, 1, 'an empty page ends the read even if a next page is claimed')
  const totalReached = await run(() => Response.json({ items: Array.from({ length: 10 }, (_, i) => album('t' + i)), next: 'https://api.spotify.com/v1/next', total: 10 }))
  assert.equal(totalReached.calls.length, 1, 'the reported total ends the read')

  const limited = run((page) => page === 0
    ? Response.json({ items: Array.from({ length: 10 }, (_, i) => album('r' + i)), next: 'https://api.spotify.com/v1/next' })
    : new Response('slow down', { status: 429, statusText: 'Too Many Requests', headers: { 'Retry-After': '5' } }))
  await assert.rejects(limited, /429/, 'a rate-limited page fails the whole read rather than returning a partial catalog')
})

// --- E3: the shared service-role client is gone ---------------------------------------------------------------------

test('E3: lib/db.ts is removed and no application source imports it', () => {
  assert.equal(existsSync(new URL('../lib/db.ts', import.meta.url)), false)
  const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const path = new URL(name, dir)
    if (statSync(path).isDirectory()) return walk(new URL(name + '/', dir))
    return /\.(ts|tsx)$/.test(name) ? [path] : []
  })
  const offenders = ['app/', 'components/', 'lib/'].flatMap((dir) => walk(new URL(dir, root)))
    .filter((path) => /from ['"]@\/lib\/db['"]/.test(readFileSync(path, 'utf8')))
  assert.deepEqual(offenders.map(String), [])
})

test('E3: secret-key use is confined to the documented files', () => {
  const allowed = new Set([
    'lib/supabase/admin.ts', 'lib/admin.ts', 'lib/badges.ts', 'lib/attendance-selection.ts',
    'app/api/releases/route.ts', 'app/api/artists/route.ts',
    // WP-02 (MIG-053): a member can no longer write a Spotify id, so creating an identity from a Spotify profile uses the
    // secret-key client after the session check and the identity guard (a member's choice is recorded with it).
    'app/api/artists/identities/route.ts',
    'app/api/artists/[id]/tracking/route.ts', 'app/api/artists/[id]/spotify/unlink/route.ts' /* FT-0324: administrator only; clears is_active with the actor named */, 'app/api/badges/admin/route.ts', 'app/api/profile/route.ts',
    'app/api/shows/[id]/route.ts', 'app/api/badges/admin/revocation/route.ts', 'app/api/badges/admin/reactivation/route.ts', 'app/api/invitations/admin/route.ts', 'app/api/invitations/admin/[id]/route.ts',
    'app/api/invitations/admin/[id]/legacy-identities/route.ts',
    'app/api/invitations/admin/[id]/legacy-identities/[legacyIdentityId]/route.ts', 'app/api/legacy-identities/admin/route.ts',
    // MAINT-21 (MIG-051): the release-matching worker functions are service-role only; created after the cron secret, or
    // after the administrator check for "Run a batch now".
    // FT-0396 (MIG-119) / FT-0414: the Spotify refresh worker functions are service-role only; created after the cron secret
    // or after the full administrator check for manual runs and retries.
    'app/api/cron/artist-pictures/route.ts', 'app/api/admin/spotify-refresh/route.ts',
    'app/api/cron/apple-music-releases/route.ts', 'app/api/releases/apple-music/matching/route.ts',
    // Bundle 2 (MIG-055): the historical reconciliation runs the evaluator and the service-role-only marker and archive functions
    // for a member who has just claimed an identity, after the session check in the claim route and the badge route.
    'lib/achievements/reconcile.ts',
    // B-122 (MIG-061): invitation emails and new links. The email state, claim, result and regeneration functions are service-role
    // only and require an administrator as the audited actor; both callers run after the administrator check.
    'lib/invitation-email.server.ts', 'app/api/invitations/admin/[id]/link/route.ts',
    // FT-0053: the calendar feed has no session. It is read with a bearer credential, which only the service-role function
    // `calendar_feed_events` can resolve (the stored value is a digest); the route is gated by that credential and the kill switch.
    'app/api/calendar/feed/route.ts',
    // FT-0226/FT-0227: the notification job is service-role only. It runs after the cron secret is verified (app/api/cron/notifications),
    // and as the member's own test send after the active-member check (app/api/notifications/push/test); lib/notifications/runtime.server.ts
    // is the one place the client is created for them.
    'lib/notifications/runtime.server.ts',
    // Performance (2026-12-19): the root layout's account shell reads the verified account's own app_admins row (no authenticated
    // grant, as in app/api/profile/route.ts), so detail pages no longer request /api/profile for the flag. Display only; every
    // administrator action is still checked on the server.
    'lib/auth/account.ts',
    // V2.2 WS-K and WS-Q (Q-21): the Expert award. The award function is service-role only because the guide list that decides it is the
    // application's catalog; the route runs after the session check and the member's own progress (read on their session) must be complete.
    'lib/explore/read.server.ts',
    // V2.2 (FT-0201): a goal's artist picked from Spotify. As in app/api/artists/identities/route.ts, the client is created only after
    // the active-member check and writes through the identity guard, with the member as the audited actor. Its one direct write removes
    // the artist this same request created when the goal could not be saved (tests/artists/identity-guard.test.mjs holds it to that).
    'lib/spotify-identity.server.ts',
    // FT-0297 (MIG-163): after the session check of an upload that could not be counted, one service-role function notes for the day that this happened;
    // it takes no argument and names no member (public.note_uncounted_upload).
    'lib/usage-limits.server.ts',
    // MIG-190: operational alerts to the administrator. A report comes from a scheduled job or follows a save that was already checked, and the
    // three service-role functions take only words of a fixed list and numbers, never a member. Created only when a category is active and Pushover is set up.
    'lib/admin-alerts/index.server.ts',
    // V2.2.6 (FT-0404, MIG-127): the correction of a venue's zone and start times reads every member Going there, after the administrator
    // check of its route, and saves through one service-role function with the administrator as the audited actor.
    'lib/venue-dates/correction.server.ts',
    // V2.3.3 (FT-0389, MIG-165): keeps what Spotify answered about a pasted link, never the browser's words, through one service-role function that
    // names no member. Its one caller, the save of a member's own Top Picks, runs after the session check.
    'lib/music-picks.server.ts',
    // V2.3.1 (FT-0406, MIG-139): before an import changes shows, what that does to the figures, goals and badges of the members Going there.
    // Created after the administrator check of its one route (app/api/data-transfer/admin/run); it only reads.
    'lib/data-transfer/effects.server.ts',
    // V2.3.4 (FT-0293, MIG-152): the same question before a show of the past is postponed, cancelled, moved or restored. Created after the
    // administrator check; it only reads, and the change itself is saved on the administrator's own session.
    'app/api/shows/[id]/lifecycle/route.ts',
    // V2.3.0 (FT-0079, MIG-135): the same job deletes the files the Journal no longer needs, after the cron secret. The list of them comes from
    // a service-role function that names files only, never a member or a card (lib/journal/server/tidying.server.ts).
    'app/api/cron/notifications/route.ts',
    // V2.3.7 (MIG-173 to MIG-175): deletion, appeals and sign-in methods. Each function is service-role only and decides everything itself. The first four
    // run after Auth has verified the member and name their session; the two of the suspended page have nobody signed in and are opened by a code
    // sent to the address, then by a pass of which the database holds only a digest; the administrator's run after the full-administrator check.
    'app/auth/leaving/actions.ts', 'app/auth/methods.ts', 'lib/accounts/connecting.server.ts', 'lib/accounts/export.server.ts',
    'app/auth/suspended/actions.ts', 'app/auth/suspended/page.tsx',
    'app/profile/settings/registration/account-actions.ts',
    // V2.3.7 (MIG-178): after a decision about an account its record, a hash, a state and dates, is copied to the two stores. It asks service-role
    // functions only, and answers nobody.
    'lib/accounts/records.server.ts',
  ])
  const walk = (dir, prefix) => readdirSync(dir).flatMap((name) => {
    const path = new URL(name, dir)
    if (statSync(path).isDirectory()) return walk(new URL(name + '/', dir), prefix + name + '/')
    return /\.(ts|tsx)$/.test(name) ? [[prefix + name, path]] : []
  })
  const users = ['app/', 'components/', 'lib/'].flatMap((dir) => walk(new URL(dir, root), dir))
    .filter(([, path]) => readFileSync(path, 'utf8').includes('createSupabaseAdminClient'))
    .map(([name]) => name)
  assert.deepEqual(users.filter((name) => !allowed.has(name)), [])
})

test('controls inside the Add and Edit Show form never submit it: every button of the lineup, venue and username fields is type="button"', () => {
  // A button without a type submits the surrounding show form (found in the browser: "Link to an artist" closed Edit Show).
  for (const file of ['components/show-editor/LineupEditor.tsx', 'components/show-editor/VenuePicker.tsx', 'components/show-editor/EditorSection.tsx', 'components/UsernameField.tsx']) {
    const source = readFileSync(new URL(file, root), 'utf8')
    const tags = [...source.matchAll(/<(IconButton|ActionButton|Button|button)\b[^>]*>/gs)].map((m) => m[0])
    assert.ok(tags.length > 0 || file.includes('UsernameField'), file)
    for (const tag of tags) {
      if (/\basChild\b/.test(tag)) continue
      assert.match(tag, /type="button"/, `${file}: ${tag.replace(/\s+/g, ' ').slice(0, 90)}`)
    }
  }
})

// --- MAINT-13B: billing derivation, monogram fallback and dated formatter ----------------------------------------

test('artistShowBilling derives highest matching billing for the page artist and ignores unresolved entries', () => {
  const show = {
    show_artists: [
      { artist_id: other, position: 'Headliner' },
      { artist_id: null, position: 'Headliner' },
      { artist_id: ARTIST, position: 'Local' },
      { artist_id: ARTIST, position: 'Support' },
    ],
  }
  assert.equal(entities.artistShowBilling(show, ARTIST), 'Support')
  assert.equal(entities.artistShowBilling({ show_artists: [{ artist_id: ARTIST, position: 'Headliner' }, { artist_id: ARTIST, position: 'Local' }] }, ARTIST), 'Headliner')
  assert.equal(entities.artistShowBilling({ show_artists: [{ artist_id: ARTIST, position: 'Local' }] }, ARTIST), 'Local support')
  assert.equal(entities.artistShowBilling({ show_artists: [{ artist_id: other, position: 'Headliner' }] }, ARTIST), null)
  assert.equal(entities.artistShowBilling({}, ARTIST), null)
})

test('entityMonogram takes up to two initials and ignores a leading "The"', () => {
  assert.equal(entities.entityMonogram('Glass Orchard'), 'GO')
  assert.equal(entities.entityMonogram('The Pier Pavilion'), 'PP')
  assert.equal(entities.entityMonogram('the signal'), 'S')
  assert.equal(entities.entityMonogram('The'), 'T')
  assert.equal(entities.entityMonogram('  '), '?')
})

test('formatBostonDate formats MMM d, yyyy in America/New_York including current year', () => {
  assert.equal(formatBostonDate('2026-02-05T18:00:00Z'), 'Feb 5, 2026')
  assert.equal(formatBostonDate('2026-02-06T02:00:00Z'), 'Feb 5, 2026', '9 PM EST stays on Feb 5')
  assert.equal(formatBostonDate('2024-10-09T12:00:00Z'), 'Oct 9, 2024')
})
