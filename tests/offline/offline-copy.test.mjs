// Offline viewing (FT-0275): the rules of the member's read-only offline copy, and its one route. Pure functions run as they
// are; the route runs with a stubbed session and builder, so nothing here reaches Supabase. The service worker that serves
// the offline page is checked in tests/infrastructure/service-worker.test.mjs; storage in the browser is checked in a real
// browser (the V2.1.2 offline record), because IndexedDB is not part of Node.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const USER = '27500000-0000-4000-8000-0000000000a1'
const OTHER = '27500000-0000-4000-8000-0000000000a2'

globalThis.offlineRoute = { result: { supabase: {}, user: { id: USER }, unavailable: false }, snapshot: null, fail: false, version: null, asked: [] }
const stubs = {
  'server-only': '',
  '@/lib/supabase/server': `export async function readAuthenticatedUser() { return globalThis.offlineRoute.result }`,
  '@/lib/offline/snapshot.server': `export async function readOfflineVersion() {
    globalThis.offlineRoute.asked.push('version')
    return globalThis.offlineRoute.version
  }
  export async function buildOfflineSnapshot(_supabase, userId) {
    globalThis.offlineRoute.asked.push('copy')
    if (globalThis.offlineRoute.fail) throw new Error('database down')
    return { ...globalThis.offlineRoute.snapshot, userId, generatedAt: new Date().toISOString() }
  }`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const offline = await import('../../lib/offline/snapshot.ts')
const { offlineEnvironment } = await import('../../lib/offline/environment.ts')
const allowlist = await import('../../lib/offline/allowlist.ts')
const route = await import('../../app/api/offline/snapshot/route.ts')

const ENV = offlineEnvironment('https://example.supabase.co')
const NOW = new Date('2027-06-12T18:00:00.000Z')

const member = (userId, displayName) => ({ userId, displayName, avatarUrl: null, username: null, email: 'never@example.test' })
const show = (over = {}) => ({
  id: 'show-1', slug: 'bass-night', title: 'Bass Night', date_time: '2027-06-13T00:00:00.000Z', time_local: '20:00', city: 'Boston',
  venue: 'The Hall', created_at: '2027-01-01T00:00:00.000Z', myStatus: 'going', google_photos_url: 'https://photos.example.test/private',
  myTicket: { status: 'secured', providerOverride: null, accessMethod: 'mobile', questionResolved: true, barcode: 'NEVER' },
  rsvps: { going: [member(USER, 'Me')], maybe: [], not_going: [member(OTHER, 'Someone')] },
  ...over,
})
const window = (opensAt, closesAt) => ({ opensAt, closesAt })
const showEntry = (over = {}, showOver = {}) => ({
  viewerId: USER, show: show(showOver), lineup: [], schedule: [], planners: {}, myPicks: [], details: null, autoTab: true,
  venue: null, checklist: [], window: window('2027-06-12T10:00:00.000Z', '2027-06-13T08:00:00.000Z'), festival: null, scheduleEdit: null,
  ...over,
})
const day = (id, date_time, closesAt) => ({ show: show({ id, slug: `fest-${id}`, date_time, series_id: 'fest' }), venue: null, schedule: [], details: null, autoTab: true, window: window(date_time, closesAt) })
const festivalEntry = (over = {}) => ({
  viewerId: USER,
  festival: { id: 'fest', slug: 'bass-canyon', name: 'Bass Canyon', type: 'festival', artwork_url: 'https://art.example.test/fest.png' },
  days: [
    day('d1', '2027-08-20T20:00:00.000Z', '2027-08-21T09:00:00.000Z'),
    day('d2', '2027-08-21T20:00:00.000Z', '2027-08-22T09:00:00.000Z'),
    day('d3', '2027-08-22T20:00:00.000Z', '2027-08-23T09:00:00.000Z'),
  ],
  planners: {}, myPicks: [], checklist: [], window: window('2027-08-20T10:00:00.000Z', '2027-08-23T09:00:00.000Z'),
  ...over,
})
const snapshot = (over = {}) => ({
  schema: offline.OFFLINE_SCHEMA, environment: ENV, userId: USER, generatedAt: NOW.toISOString(), windowDays: 30,
  shows: [showEntry()], festivals: [festivalEntry()], incomplete: [], ...over,
})

// ---- Validation -------------------------------------------------------------------------------------------------------

test('a stored copy is used only when it is whole, of this version, this database and this member', () => {
  assert.equal(offline.isOfflineSnapshot(snapshot(), { userId: USER, environment: ENV }), true)
  assert.equal(offline.isOfflineSnapshot(snapshot(), { userId: OTHER }), false, 'another member')
  assert.equal(offline.isOfflineSnapshot(snapshot(), { environment: offlineEnvironment('https://other.supabase.co') }), false, 'another database')
  assert.equal(offline.isOfflineSnapshot(snapshot({ schema: 0 })), false, 'another version')
  assert.equal(offline.isOfflineSnapshot(snapshot({ shows: [showEntry({ viewerId: OTHER })] })), false, 'a show read for someone else')
  assert.equal(offline.isOfflineSnapshot(snapshot({ festivals: [festivalEntry({ viewerId: OTHER })] })), false, 'a festival read for someone else')
  for (const damaged of [null, 'text', [], {}, snapshot({ shows: 'x' }), snapshot({ generatedAt: 'never' }), snapshot({ shows: [{ viewerId: USER }] })]) {
    assert.equal(offline.isOfflineSnapshot(damaged), false, JSON.stringify(damaged)?.slice(0, 40))
  }
  assert.equal(offlineEnvironment('https://example.supabase.co/'), ENV, 'the label ignores a trailing slash')
  assert.match(ENV, /^db-[0-9a-f]{8}$/)
})

test('a copy older than the limit is expired; ended shows and festivals drop out a day after their window closes', () => {
  assert.equal(offline.isExpired({ syncedAt: '2027-06-01T00:00:00.000Z' }, NOW), false)
  assert.equal(offline.isExpired({ syncedAt: '2027-05-01T00:00:00.000Z' }, NOW), true)
  assert.equal(offline.isExpired({ syncedAt: 'broken' }, NOW), true)
  const ended = showEntry({ window: window('2027-06-09T10:00:00.000Z', '2027-06-10T08:00:00.000Z') }, { id: 'old' })
  const lastNight = showEntry({ window: window('2027-06-11T10:00:00.000Z', '2027-06-12T08:00:00.000Z') }, { id: 'last-night' })
  const pruned = offline.pruneFinished(snapshot({ shows: [ended, lastNight, showEntry()] }), NOW)
  assert.deepEqual(pruned.shows.map((entry) => entry.show.id), ['last-night', 'show-1'], 'the morning after is kept')
  assert.equal(offline.pruneFinished(snapshot(), new Date('2027-08-25T00:00:00.000Z')).festivals.length, 0)
})

// ---- Addresses --------------------------------------------------------------------------------------------------------

test('the offline page answers Home, Shows and Today with the list, saved shows and festivals by id or slug, and nothing else', () => {
  const copy = snapshot()
  for (const path of ['/', '/shows', '/companion', '/offline', '/shows/']) assert.equal(offline.resolveOfflineRoute(path, copy).kind, 'home', path)
  for (const path of ['/shows/bass-night', '/shows/bass-night/day', '/shows/show-1/day']) {
    const found = offline.resolveOfflineRoute(path, copy)
    assert.equal(found.kind, 'show', path)
    assert.equal(found.entry.show.id, 'show-1')
  }
  for (const path of ['/series/bass-canyon', '/series/bass-canyon/festival', '/series/fest/festival']) assert.equal(offline.resolveOfflineRoute(path, copy).kind, 'festival', path)
  const festivalDay = offline.resolveOfflineRoute('/shows/fest-d2/day', copy)
  assert.equal(festivalDay.kind, 'festival', 'a festival day opens its festival')
  assert.equal(festivalDay.dayId, 'd2', 'on that day')
  assert.equal(offline.resolveOfflineRoute('/shows/unknown/day', copy).kind, 'unsaved-show')
  assert.equal(offline.resolveOfflineRoute('/series/unknown/festival', copy).kind, 'unsaved-festival')
  for (const path of ['/music', '/profile', '/profile/settings', '/shows/bass-night/edit', '/venues/the-hall', '/notifications']) {
    assert.equal(offline.resolveOfflineRoute(path, copy).kind, 'online-only', path)
    assert.equal(offline.isOfflinePath(path), false, path)
  }
  assert.equal(offline.resolveOfflineRoute('/shows/bass%20night', snapshot({ shows: [showEntry({}, { slug: 'bass night' })] })).kind, 'show', 'an encoded address')
  assert.equal(offline.resolveOfflineRoute('/shows/bass-night/day', null).kind, 'unsaved-show', 'no copy at all')
})

test('the saved list puts a festival once, never its days as shows, in the order things happen; artwork is listed once', () => {
  const festivalDayShow = showEntry({}, { id: 'd1', slug: 'fest-d1', series_id: 'fest', date_time: '2027-08-20T20:00:00.000Z' })
  const maybe = showEntry({ window: window('2027-07-01T10:00:00.000Z', '2027-07-02T08:00:00.000Z') }, { id: 'later', slug: null, title: 'Later', date_time: '2027-07-01T23:00:00.000Z', myStatus: 'maybe', poster_url: 'https://art.example.test/later.png' })
  const list = offline.offlineList(snapshot({ shows: [maybe, festivalDayShow, showEntry()] }))
  assert.deepEqual(list.map((item) => [item.kind, item.id]), [['show', 'show-1'], ['show', 'later'], ['festival', 'fest']])
  assert.equal(list[1].href, '/shows/later/day', 'no slug: the id')
  assert.equal(list[1].status, 'maybe')
  const skipped = showEntry({}, { id: 'skip', slug: 'skip', title: 'Skip', myStatus: 'not_going' })
  assert.equal(offline.offlineList(snapshot({ shows: [skipped] }))[0].status, 'not_going', 'the member\'s Not going shows are listed too')
  assert.equal(list[2].href, '/series/bass-canyon/festival')
  assert.equal(list[2].end, '2027-08-22T20:00:00.000Z')
  assert.deepEqual(offline.offlineArtwork(snapshot({ shows: [maybe, maybe] })).sort(), ['https://art.example.test/fest.png', 'https://art.example.test/later.png'])
})

test('the last-updated line reads today, yesterday or the date, in the device\'s time', () => {
  const zone = 'America/New_York'
  assert.equal(offline.savedAtText('2027-06-12T18:35:00.000Z', NOW, zone), 'today at 2:35 PM')
  assert.equal(offline.savedAtText('2027-06-11T13:05:00.000Z', NOW, zone), 'yesterday at 9:05 AM')
  assert.equal(offline.savedAtText('2027-06-02T22:00:00.000Z', NOW, zone), 'Jun 2 at 6:00 PM')
  assert.equal(offline.savedAtText('nonsense', NOW, zone), 'at an unknown time')
})

// ---- What the copy may hold ---------------------------------------------------------------------------------------------

test('the allowlist keeps what the offline pages draw and drops everything else', () => {
  const picked = allowlist.pickShowCompanion(showEntry({
    planners: { set1: [member(OTHER, 'Friend')] }, lineup: [{ id: 'l1', slot: 1, billed_name: 'A', billing: 'headliner', secret: 'x' }],
    checklist: [{ id: 'c1', builtin: 'water', label: null, done: true, created_at: NOW.toISOString(), user_id: USER }],
    venue: { name: 'The Hall', address: '1 Main St', city: 'Boston', owner_email: 'x@example.test' }, autoTab: false,
  }, { spotify_url: 'https://spotify.example.test', unknown_field: 'x' }))
  const text = JSON.stringify(picked)
  for (const forbidden of ['never@example.test', 'photos.example.test', 'NEVER', 'spotify.example.test', 'unknown_field', 'secret', 'owner_email', 'user_id']) {
    assert.equal(text.includes(forbidden), false, forbidden)
  }
  assert.deepEqual(picked.show.myTicket, { status: 'secured', providerOverride: null, accessMethod: 'mobile', questionResolved: true })
  assert.deepEqual(picked.show.rsvps.not_going.map((m) => m.displayName), ['Someone'], 'other members\' names are kept, Not going too, as online')
  assert.equal(picked.show.rsvps.going[0].displayName, 'Me')
  assert.equal(picked.planners.set1[0].displayName, 'Friend')
  assert.equal(picked.autoTab, true, 'an administrator switch is not kept')
  const festival = allowlist.pickFestivalCompanion(festivalEntry())
  assert.equal(JSON.stringify(festival).includes('never@example.test'), false)
  assert.equal(festival.days.length, 3, 'every day of the festival is kept')
})

// ---- The route ----------------------------------------------------------------------------------------------------------

const get = (headers = {}) => route.GET(new NextRequest('https://tracker.example.test/api/offline/snapshot', { headers }))

test('the copy route answers only GET, never cached: 401 without a session, 503 when the session cannot be checked', async () => {
  assert.deepEqual(Object.keys(route).filter((name) => /^[A-Z]+$/.test(name)), ['GET'], 'nothing can be sent back from an offline device')
  globalThis.offlineRoute.result = { supabase: {}, user: null, unavailable: false }
  const signedOut = await get()
  assert.equal(signedOut.status, 401)
  assert.equal(signedOut.headers.get('cache-control'), 'private, no-store')
  globalThis.offlineRoute.result = { supabase: {}, user: null, unavailable: true }
  const outage = await get()
  assert.equal(outage.status, 503, 'an Auth outage must not look like a sign-out, or the device would delete its copy')
  globalThis.offlineRoute.result = { supabase: {}, user: { id: USER }, unavailable: false }
  globalThis.offlineRoute.fail = true
  assert.equal((await get()).status, 503)
  globalThis.offlineRoute.fail = false
})

test('the copy route sends the member\'s copy with an ETag, and 304 with no body when the device already has it', async () => {
  globalThis.offlineRoute.result = { supabase: {}, user: { id: USER }, unavailable: false }
  globalThis.offlineRoute.snapshot = snapshot()
  const first = await get()
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('cache-control'), 'private, no-store')
  const etag = first.headers.get('etag')
  assert.match(etag, /^"[A-Za-z0-9_-]{32}"$/)
  assert.equal((await first.json()).userId, USER)
  const again = await get({ 'If-None-Match': etag })
  assert.equal(again.status, 304, 'the moment of reading does not change the tag')
  assert.equal(await again.text(), '')
  assert.equal((await get({ 'If-None-Match': `W/${etag}` })).status, 304, 'a tag a proxy weakened still matches')
  globalThis.offlineRoute.snapshot = snapshot({ shows: [] })
  assert.equal((await get({ 'If-None-Match': etag })).status, 200, 'a change is sent')
})

test('a confirmed copy is recognized by its version, without building it; any doubt builds it', async () => {
  const state = globalThis.offlineRoute
  const [one, two] = ['1'.repeat(32), '2'.repeat(32)]
  const ask = async (tag) => { state.asked = []; const answer = await get(tag ? { 'If-None-Match': tag } : {}); return { status: answer.status, tag: answer.headers.get('etag'), asked: state.asked.join(), cache: answer.headers.get('cache-control') } }
  Object.assign(state, { result: { supabase: {}, user: { id: USER }, unavailable: false }, snapshot: snapshot(), version: one })
  const first = await ask()
  assert.deepEqual([first.status, first.asked], [200, 'copy'], 'a first copy has nothing to compare')
  assert.match(first.tag, /^"[\w-]{32}"$/, 'and is not yet confirmed')
  const second = await ask(first.tag)
  assert.deepEqual([second.status, second.asked, second.tag], [304, 'version,copy', `${first.tag.slice(0, -1)}.${one}"`], 'read a second time and found the same')
  const third = await ask(second.tag)
  assert.deepEqual([third.status, third.asked, third.tag, third.cache], [304, 'version', second.tag, 'private, no-store'])
  assert.deepEqual([(await ask(`W/${second.tag}`)).asked, (await ask(`"x", ${second.tag}`)).status], ['version', 304], 'weakened, or one of several')

  state.version = two
  const moved = await ask(second.tag)
  assert.deepEqual([moved.status, moved.asked, moved.tag], [304, 'version,copy', `${first.tag.slice(0, -1)}.${two}"`], 'something was touched, the copy is the same: only the version is new')
  state.snapshot = snapshot({ shows: [] })
  state.version = one
  assert.equal((await ask(moved.tag)).status, 200, 'a change is sent')

  // What could not be read is asked for again each time, as before.
  state.snapshot = snapshot({ incomplete: [{ kind: 'festival', id: 'fest' }] })
  const partial = await ask()
  const again = await ask(partial.tag)
  assert.deepEqual([again.status, again.asked, again.tag], [304, 'version,copy', partial.tag], 'a copy with something missing never gets a version')
  state.version = null
  state.snapshot = snapshot()
  const unasked = await ask(second.tag)
  assert.deepEqual([unasked.status, unasked.asked, unasked.tag], [304, 'version,copy', first.tag], 'without an answer the copy itself decides')
  assert.equal((await ask('"null.null"')).asked, 'version,copy', 'no answer is never a match')

  state.result = { supabase: {}, user: null, unavailable: false }
  state.version = one
  const signedOut = await ask(second.tag)
  assert.deepEqual([signedOut.status, signedOut.asked], [401, ''], 'without a session the best tag is worth nothing')
  state.result = { supabase: {}, user: { id: USER }, unavailable: false }
})
