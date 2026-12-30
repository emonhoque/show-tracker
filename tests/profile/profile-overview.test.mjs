// FT-0374: the Profile page's lifetime figures and the one fact per section. The rules are pure; the reader runs on a real Supabase
// client against a small stand-in for PostgREST that records what is asked. Synthetic data only.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test, { mock } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { embedPaths, selectRows } from '../helpers/app/postgrest-embeds.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({ resolve: (specifier, context, next) => (specifier === 'server-only' ? { shortCircuit: true, url: 'data:text/javascript,' } : next(specifier, context)) })

const { bucketSummary, goalsSummary, lifetimeFigures, recapYear, sectionFact } = await import('../../lib/profile-overview.ts')
const { AVAILABLE_FEATURES } = await import('../../lib/feature-access.ts')
const { readProfileOverview } = await import('../../lib/profile-overview.server.ts')

const ME = '10000000-0000-4000-8000-000000000001'
const NOW = new Date('2026-12-22T17:00:00Z')
const fact = (id, day, over = {}) => ({ id, day, startsAt: `${day}T20:00:00-05:00`, venue: 'venue:v1', city: 'boston', festival: null, artists: [], artistIds: [], ...over })
const none = { passport: null, badges: null, goals: null, bucketList: null, recap: null, merch: null, journal: null, studio: null }
const say = (key, value) => sectionFact(key, { ...none, [key]: value })
const goal = (over) => ({ id: 'g', kind: 'shows', target: 14, artist_id: null, artist_name: null, period_kind: 'year', period_start: null, period_end: null, created_at: '2026-01-01T00:00:00Z', celebrated_at: null, current: 0, reached: false, state: 'active', ...over })

test('lifetime figures count each attended show, artist and venue once and every set, whatever the year', () => {
  assert.deepEqual(lifetimeFigures([
    fact('a', '2024-05-01', { artists: ['x', 'y'], sets: 3 }), fact('b', '2026-05-01', { artists: ['x'], sets: 1, venue: 'venue:v2' }), fact('c', '2026-06-01', { venue: null }),
  ]), { shows: 3, sets: 4, artists: 2, venues: 2, since: 2024 })
  assert.deepEqual(lifetimeFigures([]), { shows: 0, sets: 0, artists: 0, venues: 0, since: null })
})

test('the Recap row is this year so far, or the latest year with a show, with the artist seen most that year', () => {
  const facts = [fact('a', '2025-03-01', { artistIds: ['old'] }), fact('b', '2026-02-01', { artistIds: ['x', 'y'] }), fact('c', '2026-04-01', { artistIds: ['y'] })]
  assert.deepEqual(recapYear(facts, NOW), { year: 2026, current: true, shows: 2, topArtistId: 'y' })
  assert.deepEqual(recapYear(facts, new Date('2027-01-03T17:00:00Z')), { year: 2026, current: false, shows: 2, topArtistId: 'y' })
  assert.equal(recapYear([], NOW), null)
  assert.equal(say('recap', { year: 2026, current: true, shows: 1, image: null }), '2026 so far: 1 show')
  assert.equal(say('recap', { year: 2026, current: false, shows: 34, image: null }), '2026: 34 shows')
  assert.equal(say('recap', { year: 2026, current: true, shows: 0, image: null }), 'No shows yet')
})

test('the Goals row is the running goal closest to done; ended, upcoming and reached goals are never it', () => {
  const summary = goalsSummary([goal({ current: 7 }), goal({ kind: 'cities', target: 4, current: 3 }), goal({ reached: true, target: 1, current: 1 }), goal({ state: 'ended', target: 10, current: 9 })])
  assert.deepEqual([summary.count, summary.reached, summary.next.kind], [4, 1, 'cities'])
  assert.equal(say('goals', summary), '3 of 4 cities this year')
  assert.equal(say('goals', goalsSummary([goal({ kind: 'artist', target: 2, current: 1, artist_name: 'Sample Act', period_kind: 'lifetime' })])), '1 of 2 shows with Sample Act')
  assert.equal(say('goals', goalsSummary([goal({ target: 1 })])), '0 of 1 show this year')
  assert.equal(say('goals', goalsSummary([])), 'No goals yet')
  assert.equal(say('goals', goalsSummary([goal({ reached: true })])), 'Reached')
  assert.equal(say('goals', goalsSummary([goal({ reached: true }), goal({ reached: true })])), 'All 2 reached')
  assert.equal(say('goals', goalsSummary([goal({ reached: true }), goal({ state: 'ended' })])), '1 of 2 reached')
})

test('the bucket list row names the artist still to see who plays soonest, on the day at the venue', () => {
  const entry = (artist_name, upcoming = [], completed_at = null) => ({ artist_name, image_url: `/${artist_name}.webp`, completed_at, upcoming })
  const later = { date_time: '2027-04-23T17:00:00Z', venue_time_zone: null }, soon = { date_time: '2027-02-06T03:00:00Z', venue_time_zone: 'America/New_York' }
  const summary = bucketSummary({ entries: [entry('A'), entry('B', [later]), entry('C', [soon]), entry('D', [], '2026-01-01T00:00:00Z')], earlier: [] })
  assert.deepEqual([summary.open, summary.seen, summary.image], [3, 1, '/C.webp'])
  assert.equal(say('bucketList', summary), '3 still to see, C on Feb 5')
  assert.equal(say('bucketList', bucketSummary({ entries: [entry('A')], earlier: [] })), '1 still to see')
  assert.equal(say('bucketList', bucketSummary({ entries: [entry('D', [], '2026-01-01T00:00:00Z'), entry('E', [], '2026-01-02T00:00:00Z')], earlier: [] })), 'All 2 seen')
  assert.equal(say('bucketList', bucketSummary({ entries: [], earlier: [] })), 'No artists yet')
  assert.equal(say('bucketList', { open: 1, seen: 0, image: null, next: { artist: 'A', startsAt: soon.date_time, timeZone: 'Not/AZone' } }), '1 still to see, A on Feb 5')
})

test('the other rows say what is there, or that there is nothing yet; a section that could not be read says nothing', () => {
  assert.equal(say('passport', { venues: 5, cities: 1 }), '5 venues, 1 city')
  assert.equal(say('passport', { venues: 0, cities: 0 }), 'No stamps yet')
  assert.equal(say('badges', { discovered: 15, total: 38, latest: { name: 'Dynamic Duo', artKey: 'k', secret: false } }), '15 of 38, latest Dynamic Duo')
  assert.equal(say('badges', { discovered: 0, total: 38, latest: null }), 'Nothing earned yet')
  assert.equal(say('merch', { items: 1, image: null }), '1 item')
  assert.equal(say('merch', { items: 0, image: null }), 'Nothing added yet')
  assert.equal(say('studio', { stubs: 1, festivals: 0 }), '1 ticket stub')
  assert.equal(say('studio', { stubs: 0, festivals: 0 }), 'Nothing made yet')
  assert.equal(sectionFact('studio', { ...none, journal: { cards: 12 }, studio: { stubs: 3, festivals: 2 } }), '12 cards, 3 ticket stubs, 2 festivals', 'the Journal\'s cards are in Studio')
  assert.equal(sectionFact('studio', { ...none, journal: { cards: 0 }, studio: { stubs: 0, festivals: 1 } }), '1 festival')
  for (const key of Object.keys(none)) assert.equal(sectionFact(key, none), null, key)
})

// ---- The reads ------------------------------------------------------------------------------------------------

function stand(store, broken = null) {
  const asked = []
  const client = createClient('http://localhost:54321', 'fixture-key', {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input)), table = url.pathname.replace('/rest/v1/', '')
        asked.push({ table, method: init?.method ?? 'GET', params: url.searchParams })
        const joined = [...embedPaths(url.searchParams.get('select'))]
        if (table === broken || joined.some((path) => path.split('.').at(-1) === broken)) return Response.json({ code: 'XX000', message: 'synthetic failure' }, { status: 500 })
        if (table === 'rpc/my_features') return Response.json(Object.fromEntries(AVAILABLE_FEATURES.map((feature) => [feature, 'on'])))
        const rows = table.startsWith('rpc/') ? [] : selectRows(store, table, url.searchParams)
        if (new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object')) return Response.json(rows[0] ?? null, { status: 200 })
        return Response.json(rows, { headers: { 'Content-Range': `0-${Math.max(rows.length - 1, 0)}/${rows.length}` } })
      },
    },
  })
  return { client, asked, count: (table) => asked.filter((entry) => entry.table === table).length }
}
const SHOW = '20000000-0000-4000-8000-000000000001', OTHER_SHOW = '20000000-0000-4000-8000-000000000002', ARTIST = '30000000-0000-4000-8000-000000000001'
const store = {
  // The attended night, and one of another member's that is never this member's.
  rsvps: [{ id: 'r1', show_id: SHOW, user_id: ME, status: 'going' }, { id: 'r2', show_id: OTHER_SHOW, user_id: 'someone-else', status: 'going' }],
  shows: [{ id: SHOW, slug: 'one', title: 'One', date_time: '2026-05-10T00:00:00Z', venue: 'Sample Hall', city: 'Boston', venue_id: null, series_id: null },
    { id: OTHER_SHOW, slug: 'two', title: 'Two', date_time: '2026-05-11T00:00:00Z', venue: 'Other Hall', city: 'Austin', venue_id: null, series_id: null }],
  show_lineup: [{ id: 'l1', show_id: SHOW, slot: 1, billed_name: 'Sample Act', billing: null, artist_id: ARTIST, added_revision: 0, set_tag: null, b2b_group: null }],
  artists: [{ id: ARTIST, artist_name: 'Sample Act', image_url: '/act.webp' }],
  member_goals: [{ id: 'g1', user_id: ME, kind: 'shows', target: 4, artist_id: null, period_kind: 'year', period_start: '2026-01-01', period_end: '2026-12-31', created_at: '2026-01-01T00:00:00Z', celebrated_at: null }],
  merch_items: [{ id: 'm1', user_id: ME, merch_item_images: [{ image_url: '/second.webp', display_order: 1 }, { image_url: '/first.webp', display_order: 0 }] }],
}

test('wide screens read the lifetime figures alone', async () => {
  const { client, asked } = stand(store)
  assert.deepEqual(await readProfileOverview(client, ME, NOW, false), { figures: { shows: 1, sets: 1, artists: 1, venues: 1, since: 2026 }, sections: null })
  assert.deepEqual([...new Set(asked.map((entry) => entry.table))].sort(), ['shows'])
  const shows = asked.find((entry) => entry.table === 'shows').params
  assert.deepEqual([shows.get('mine.user_id'), shows.get('mine.status')], [`eq.${ME}`, 'eq.going'], 'the member\'s own Going answers find the shows')
})

test('the phone list reads the attended shows once for four sections, only the member\'s own rows, no price, and writes nothing', async () => {
  const { client, asked, count } = stand(store)
  const { figures, sections } = await readProfileOverview(client, ME, NOW, true)
  assert.deepEqual(figures, { shows: 1, sets: 1, artists: 1, venues: 1, since: 2026 })
  assert.deepEqual(sections.passport, { venues: 1, cities: 1 })
  assert.deepEqual(sections.goals.next, { kind: 'shows', target: 4, current: 1, period: 'year', artist: null })
  assert.deepEqual(sections.recap, { year: 2026, current: true, shows: 1, image: '/act.webp' })
  assert.deepEqual(sections.merch, { items: 1, image: '/first.webp' })
  assert.deepEqual([sections.badges.latest, sections.badges.discovered, sections.badges.total > 0], [null, 0, true])
  assert.deepEqual(sections.bucketList, { open: 0, seen: 0, image: null, next: null })
  for (const table of ['shows', 'member_goals', 'user_badges', 'artist_bucket_list', 'merch_items', 'artists']) assert.equal(count(table), 1, `${table} is read once`)
  for (const table of ['show_attendance_selections', 'show_attendance_entries']) assert.equal(count(table), 0, `${table} arrives with the shows it belongs to`)
  assert.equal(asked.find((entry) => entry.table === 'shows').params.get('picks.user_id'), `eq.${ME}`, 'the member\'s own selections')
  for (const table of ['member_goals', 'user_badges', 'artist_bucket_list', 'merch_items']) {
    assert.equal(asked.find((entry) => entry.table === table).params.get('user_id'), `eq.${ME}`, `${table}: the member's own rows`)
  }
  assert.doesNotMatch(asked.find((entry) => entry.table === 'merch_items').params.get('select'), /price|\*/)
  assert.deepEqual(asked.filter((entry) => !['GET', 'HEAD'].includes(entry.method)).map((entry) => entry.table).sort(), ['rpc/my_features'], 'the only POST is one read function: every feature in one question')
})

test('a section that cannot be read is null and leaves the others; without the attended shows there are no figures', async () => {
  const quiet = mock.method(console, 'error', () => {})
  try {
    const merch = await readProfileOverview(stand(store, 'merch_items').client, ME, NOW, true)
    assert.equal(merch.sections.merch, null)
    assert.deepEqual([merch.figures.shows, merch.sections.passport.venues], [1, 1])
    const facts = await readProfileOverview(stand(store, 'rsvps').client, ME, NOW, true)
    assert.deepEqual([facts.figures, facts.sections.passport, facts.sections.goals, facts.sections.recap], [null, null, null, null])
    assert.equal(facts.sections.merch.items, 1)
  } finally { quiet.mock.restore() }
})
