// V2.3.6 (DEC-1080, independent review): an address that belongs to no switch, or to another one, also leaves out what is off for its member: the profile
// card, Concert Day, the artist's and the venue's page, the offline copy and the Profile. The addresses with a switch of their own:
// feature-switches.test.mjs. The real modules over a made-up session and database.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const state = globalThis.partsTest = { off: [], unknown: false, tables: {}, asked: [], db: null, me: '11111111-1111-4111-8111-111111111111' }
const session = '{ supabase: globalThis.partsTest.db, user: { id: globalThis.partsTest.me } }'
const stubs = {
  'server-only': '',
  'next/headers': `export const headers = async () => new Headers({ host: 'localhost' }); export const cookies = async () => ({ getAll: () => [], get() {} })`,
  '@/lib/supabase/member-get': `export const memberGet = (handler) => (request, context) => handler(${session}, request, context)`,
  '@/lib/supabase/server': `export const claimedMember = async () => ({ supabase: globalThis.partsTest.db, userId: globalThis.partsTest.me }); export const claimedMemberOrUnchecked = claimedMember; export const memberCheckFailed = async () => false
    export const getAuthenticatedUser = async () => (${session}); export const readAsMember = async (read) => ({ ...${session}, value: await read(${session}) })`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const { AVAILABLE_FEATURES } = await import('../../lib/feature-access.ts')
const card = await import('../../app/api/profile/card/route.ts')
const artist = await import(new URL('../../app/api/artists/[id]/route.ts', import.meta.url).href)
const venue = await import(new URL('../../app/api/venues/[id]/route.ts', import.meta.url).href)
const bucketList = await import('../../app/api/bucket-list/route.ts')
const studio = await import('../../app/api/studio/route.ts')
const costs = await import('../../app/api/costs/summary/route.ts')
const { resolveEvidence } = await import('../../lib/achievements/evidence.ts')
const { readCalendarSubscribed } = await import('../../lib/calendar-status.server.ts')
const { readShowCompanions } = await import('../../lib/companion/read.server.ts')
const { buildOfflineSnapshot } = await import('../../lib/offline/snapshot.server.ts')
const { readProfileOverview } = await import('../../lib/profile-overview.server.ts')
const { NextRequest } = (await import('next/server.js')).default

/** Every table answers with its rows, whatever is asked of it: what is tested is whether it is asked at all, and what is handed on. */
function query(name) {
  const rows = () => state.tables[name] ?? []
  const chain = new Proxy(function () {}, {
    get(_, key) {
      if (key === 'then') return (done, failed) => Promise.resolve({ data: rows(), error: null, count: rows().length }).then(done, failed)
      if (key === 'maybeSingle' || key === 'single') return () => ({ then: (done, failed) => Promise.resolve({ data: rows()[0] ?? null, error: null }).then(done, failed), overrideTypes() { return this } })
      return () => chain
    },
  })
  return chain
}
function given({ off = [], unknown = false, tables = {} }) {
  Object.assign(state, { off, unknown, tables, asked: [] })
  state.db = {
    from: (name) => { state.asked.push(name); return query(name) },
    rpc: (name) => {
      state.asked.push(name)
      if (name !== 'my_features') return query(`rpc:${name}`)
      return Promise.resolve(state.unknown ? { data: null, error: { code: '57014' } } : { data: Object.fromEntries(AVAILABLE_FEATURES.map((feature) => [feature, state.off.includes(feature) ? 'off' : 'on'])), error: null })
    },
  }
  return state.db
}
const hush = async (run) => { const { error } = console; console.error = () => {}; try { return await run() } finally { console.error = error } }
const ID = '22222222-2222-4222-8222-222222222222', OTHER = '44444444-4444-4444-8444-444444444444', ITEM = '33333333-3333-4333-8333-333333333333'
const ask = (route, path, params = {}) => hush(async () => { const answer = await route.GET(new NextRequest('http://localhost' + path), { params: Promise.resolve(params) }); return [answer.status, await answer.json()] })
const goal = { id: ID, user_id: state.me, kind: 'artist', artist_id: ID, target: 5, period_kind: 'lifetime', period_start: null, period_end: null, created_at: '2020-01-01T00:00:00Z', artist: { artist_name: 'Goal artist' } }
const people = [{ id: OTHER, display_name: 'Someone' }, { id: state.me, display_name: 'Me' }]
const show = {
  id: ID, slug: 's', title: 'Night', date_time: '2025-03-01T01:00:00Z', time_local: '20:00', venue: 'V', city: 'C', venue_id: ID, lifecycle_status: null, series: null, group: null, show_ticket_private: [], show_ticket_status: [], show_lineup: [], lineup: [],
  companion: null, checklist: [], rsvps: [{ id: ID, user_id: state.me, show_id: ID, status: 'going', name: 'Me' }],
}

test('the profile card reads and names nothing of what is off, and nothing at all when nobody can say', async () => {
  const tables = {
    profiles: [{ display_name: 'Me', username: 'me', avatar_url: null }], member_goals: [goal], artists: [{ id: ID, artist_name: 'Wanted artist' }],
    artist_bucket_list: [{ artist_id: ID, created_at: '2025-01-01T00:00:00Z', alerts: true, artist: { id: ID, artist_name: 'Wanted artist' } }],
  }
  given({ tables })
  const [, whole] = await ask(card, '/api/profile/card')
  assert.ok(whole.passport && whole.badges && whole.bucketList.length === 1, 'with everything on, all of it is there')
  given({ off: ['badges', 'passport', 'goals', 'bucket_list', 'top_picks', 'help_me_choose'], tables })
  const [status, body] = await ask(card, '/api/profile/card')
  assert.deepEqual([status, body.badges, body.passport, body.goals, body.bucketList, body.shows.favorites], [200, null, null, [], [], false])
  for (const name of ['member_badges', 'member_goals', 'artist_bucket_list', 'member_hall_of_fame']) assert.ok(!state.asked.includes(name), `${name} is not even asked`)
  given({ unknown: true, tables })
  assert.equal((await ask(card, '/api/profile/card'))[0], 503)
})

test('an artist’s page has no goals while goals are off, and a venue’s page no stamp while the Passport is off', async () => {
  const tables = { member_goals: [goal], artists: [{ id: ID, artist_name: 'Test artist' }] }
  given({ tables })
  assert.equal((await ask(artist, `/api/artists/${ID}`, { id: ID }))[1].goals.length, 1)
  for (const how of [{ off: ['goals'] }, { unknown: true }]) {
    given({ ...how, tables })
    const [status, body] = await ask(artist, `/api/artists/${ID}`, { id: ID })
    assert.deepEqual([status, body.goals, state.asked.includes('member_goals')], [200, [], false])
  }
  const place = { venues: [{ id: ID, name: 'V', city: 'C', country: 'US', region: 'NY', time_zone: 'America/New_York', stamp_design: 3 }], shows: [show], rsvps: show.rsvps, 'rpc:member_directory': people }
  given({ tables: place })
  assert.ok((await ask(venue, `/api/venues/${ID}?view=page`, { id: ID }))[1].stamp, 'with the Passport on, the stamp is there')
  for (const how of [{ off: ['passport'] }, { unknown: true }]) {
    given({ ...how, tables: place })
    const [status, body] = await ask(venue, `/api/venues/${ID}?view=page`, { id: ID })
    assert.deepEqual([status, body.stamp], [200, null])
  }
})

test('Concert Day says nothing of who plans to see which set while Festival Mode is off', async () => {
  const picks = [OTHER, state.me].map((user_id, i) => ({ user_id, item_id: ITEM, created_at: `2025-01-0${i + 1}T00:00:00Z` }))
  const tables = { shows: [{ ...show, schedule: [{ id: ITEM, show_id: ID, kind: 'set', label: 'Set', entry_id: null, stage: 'A', starts_at: '2025-03-01T01:00:00Z', ends_at: null, picks }] }], 'rpc:member_directory': people, profiles: people }
  const read = () => hush(async () => (await readShowCompanions(state.db, state.me, [ID]))[0])
  given({ tables })
  const whole = await read()
  assert.deepEqual([Object.keys(whole.planners), whole.myPicks], [[ITEM], [ITEM]])
  given({ off: ['festival_mode'], tables })
  const part = await read()
  assert.deepEqual([part.schedule.length, part.planners, part.myPicks], [1, {}, []])
  // "Nobody plans anything" would be kept as the truth, also offline.
  given({ unknown: true, tables })
  await assert.rejects(read(), /what is on/)
})

const ON_AND_NOT = (feature) => [[{}, true], [{ off: [feature] }, false], [{ unknown: true }, false]]
test('the bucket list has no goals while goals are off', async () => {
  const tables = { member_goals: [goal], artists: [{ id: ID, artist_name: 'Test artist' }] }
  for (const [how, there] of ON_AND_NOT('goals')) {
    given({ ...how, tables })
    const [status, body] = await ask(bucketList, '/api/bucket-list')
    assert.deepEqual([status, body.goals.length, state.asked.includes('member_goals')], [200, there ? 1 : 0, there])
  }
})

test('Studio suggests nobody from the bucket list while that is off', async () => {
  const tables = { artist_bucket_list: [{ artist_id: ID, created_at: '2025-01-01T00:00:00Z', alerts: true, artist: { id: ID, artist_name: 'Wanted artist' } }], artists: [{ id: ID, artist_name: 'Wanted artist' }] }
  for (const how of [{}, { off: ['bucket_list'] }]) {
    given({ ...how, tables })
    const [status, body] = await ask(studio, '/api/studio')
    assert.deepEqual([status, body.wanted.length, state.asked.includes('artist_bucket_list')], how.off ? [200, 0, false] : [200, 1, true])
  }
})

test('the spending summary has no merch figures while Merch is off, and a badge does not name the items', async () => {
  const tables = { merch_items: [{ id: ID, name: 'Signed poster', artist_name: 'Test artist', quantity: 3, is_signed: true, is_limited_edition: false, purchase_date: '2026-05-01', show: null }] }
  for (const [how, there] of ON_AND_NOT('merch')) {
    given({ ...how, tables })
    const [status, body] = await ask(costs, '/api/costs/summary?year=2026')
    assert.deepEqual([status, body.merch?.items ?? null, state.asked.includes('merch_items')], [200, there ? 3 : null, there])
    given({ ...how, tables })
    const labels = await hush(() => resolveEvidence(state.db, [{ id: 'x|', evidence: { merch: [ID] } }], {}))
    assert.deepEqual([labels[ID]?.label ?? null, state.asked.includes('merch_items')], [there ? 'Test artist · Signed poster' : null, there])
  }
})

test('Home does not offer a calendar subscription while subscriptions are off', async () => {
  const before = process.env.CALENDAR_FEED_BASE_URL
  process.env.CALENDAR_FEED_BASE_URL = 'https://calendar.example.com'
  try {
    for (const [how, there] of ON_AND_NOT('calendar_feed')) {
      given({ ...how, tables: { 'rpc:get_my_calendar_feed': { active: false } } })
      assert.equal(await hush(() => readCalendarSubscribed(state.db)), there ? false : null)
    }
  } finally { if (before === undefined) delete process.env.CALENDAR_FEED_BASE_URL; else process.env.CALENDAR_FEED_BASE_URL = before }
})

test('nobody can say what is on: the device keeps its offline copy, and the Profile reads no section', async () => {
  const at = new Date('2025-02-28T00:00:00Z'), tables = { shows: [show], 'rpc:member_directory': people, profiles: people }
  given({ off: ['concert_day', 'festival_mode'], tables })
  assert.equal((await hush(() => buildOfflineSnapshot(state.db, state.me, at))).shows.length, 0, 'off: a copy without it')
  given({ unknown: true, tables })
  await assert.rejects(hush(() => buildOfflineSnapshot(state.db, state.me, at)), /what is on/)
  given({ unknown: true, tables: { member_goals: [goal] } })
  const { sections } = await hush(() => readProfileOverview(state.db, state.me, at, true))
  assert.deepEqual([...new Set(Object.values(sections))], [null])
  assert.ok(!state.asked.includes('member_goals') && !state.asked.includes('show_costs'))
})
