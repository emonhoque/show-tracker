// MIG-107 (FT-0140): listing an artist again through the routes. The database function closes the earlier listing and starts a new one
// (tests/db/features/bucket-list-database.mjs); here: when the route asks for that, what the page and the goals then read, and that
// everything runs on the member's own session with the member's own rows. Synthetic data only.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server.js'
import { selectRows } from '../helpers/app/postgrest-embeds.mjs'
import '../helpers/app/load-app-typescript.mjs'

const ME = '0e000000-0000-4000-8000-000000000001'
const ACT = '0e000000-0000-4000-8000-000000000a01', NEW = '0e000000-0000-4000-8000-000000000a02'
const NIGHT = '0e000000-0000-4000-8000-000000000b01', CLOSED = '0e000000-0000-4000-8000-000000000c01'

const act = { artist_name: 'Fixture Band', image_url: null }
/** PostgREST as these reads use it: its filters and joins (postgrest-embeds.mjs), one object or a list with its count, and the two functions. */
function stand(tables) {
  const asked = []
  const client = createClient('http://localhost:54321', 'fixture-key', { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input)), table = url.pathname.replace('/rest/v1/', ''), method = init?.method ?? 'GET'
    asked.push({ table, method, params: url.searchParams, body: init?.body ? JSON.parse(init.body) : null })
    if (table === 'rpc/my_features') return Response.json({ goals: 'on' })
    if (table === 'rpc/relist_bucket_artist') return Response.json(tables.relist?.() ?? false)
    const rows = table.startsWith('rpc/') ? [] : selectRows({ artists: [{ id: ACT, ...act }, { id: NEW, artist_name: 'New Band', image_url: null }], ...tables }, table, url.searchParams)
    if (method === 'POST' && !table.startsWith('rpc/')) return new Response(null, { status: 201 })
    if (method === 'DELETE') return new Response(null, { status: 204 })
    if (new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object')) return rows[0] ? Response.json(rows[0]) : Response.json({ code: 'PGRST116', details: 'The result contains 0 rows' }, { status: 406 })
    return Response.json(method === 'HEAD' ? null : rows, { headers: { 'Content-Range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } })
  } } })
  globalThis.relisted = { client, asked }
  return globalThis.relisted
}
const stubs = { 'server-only': '', '@/lib/supabase/server': `export async function getAuthenticatedUser() { return { user: { id: '${ME}' }, supabase: globalThis.relisted.client } }` }
registerHooks({ resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
  return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
} })
const { GET, POST } = await import('../../app/api/bucket-list/route.ts')
const { DELETE } = await import('../../app/api/bucket-list/history/[id]/route.ts')
const { readGoals } = await import('../../lib/goals.server.ts')

const entry = (created_at) => ({ user_id: ME, artist_id: ACT, created_at, alerts: true, artists: act })
const closed = { id: CLOSED, user_id: ME, artist_id: ACT, listed_at: '2026-01-01T00:00:00Z', ended_at: '2026-06-01T00:00:00Z', artists: act }
const attended = {
  shows: [{ id: NIGHT, slug: 'fixture-night', title: 'Fixture Night', date_time: '2026-03-10T20:00:00Z', venue: 'Fixture Hall', city: 'Boston', poster_url: '/p.webp', venue_id: null, series_id: null, series: null, venue_zone: null }],
  show_lineup: [{ id: 'l1', show_id: NIGHT, slot: 0, billing: 'Headliner', artist_id: ACT, billed_name: 'Fixture Band', set_tag: null, b2b_group: null, added_revision: 0 }],
  rsvps: [{ id: 'r1', show_id: NIGHT, user_id: ME, status: 'going' }],
}
const add = async (artist) => { const response = await POST(new NextRequest('http://localhost/api/bucket-list', { method: 'POST', body: JSON.stringify({ artist_id: artist }) })); return [response.status, await response.json()] }
const called = (name) => globalThis.relisted.asked.filter((item) => item.table === `rpc/${name}`)

test('adding an artist who is on the list and seen lists them again, and removes nothing', async () => {
  const { asked } = stand({ ...attended, artist_bucket_list: [entry('2026-01-01T00:00:00Z')], relist: () => true })
  assert.deepEqual(await add(ACT), [201, { message: 'Added', again: true }])
  assert.deepEqual(called('relist_bucket_artist').map((item) => item.body), [{ p_artist_id: ACT }])
  assert.ok(!asked.some((item) => item.method === 'DELETE' || (item.method === 'POST' && item.table === 'artist_bucket_list')), 'the entry is neither removed nor inserted a second time')
})

test('adding an artist who is still to see changes nothing; a new artist is added as before', async () => {
  stand({ ...attended, artist_bucket_list: [entry('2026-06-01T00:00:00Z')] })
  assert.deepEqual(await add(ACT), [200, { message: 'Added' }])
  assert.equal(called('relist_bucket_artist').length, 0, 'the night was before the entry, so it is not complete')
  const { asked } = stand({ artist_bucket_list: [] })
  assert.deepEqual(await add(NEW), [201, { message: 'Added' }])
  assert.deepEqual(asked.filter((item) => item.method === 'POST').map((item) => [item.table, item.body]), [['artist_bucket_list', { artist_id: NEW }]])
})

test('a full list still lets a seen artist be listed again, because the list does not grow', async () => {
  const others = Array.from({ length: 199 }, (_, index) => ({ ...entry('2026-01-01T00:00:00Z'), artist_id: `other-${index}` }))
  stand({ ...attended, artist_bucket_list: [entry('2026-01-01T00:00:00Z'), ...others], relist: () => true })
  assert.equal((await add(ACT))[0], 201)
  stand({ artist_bucket_list: [entry('2026-01-01T00:00:00Z'), ...others] })
  assert.equal((await add(NEW))[0], 409)
})

test('the list then holds the artist to see and the earlier night with its show, its poster and the date they were first listed', async () => {
  const { asked } = stand({ ...attended, artist_bucket_list: [entry('2026-06-01T00:00:00Z')], artist_bucket_history: [closed] })
  const { entries, earlier } = await (await GET(new NextRequest('http://localhost/api/bucket-list'))).json()
  assert.deepEqual([entries.length, entries[0].completed_at, entries[0].alerts, entries[0].times_before], [1, null, true, 1])
  assert.deepEqual(earlier, [{ id: CLOSED, artist_id: ACT, listed_at: '2026-01-01T00:00:00Z', artist_name: 'Fixture Band', image_url: null,
    show: { id: NIGHT, title: 'Fixture Night', date_time: '2026-03-10T20:00:00Z', venue: 'Fixture Hall', city: 'Boston', venue_time_zone: null, slug: 'fixture-night', poster_url: '/p.webp' } }])
  for (const table of ['artist_bucket_list', 'artist_bucket_history', 'member_goals']) {
    for (const item of asked.filter((one) => one.table === table)) assert.equal(item.params.get('user_id'), `eq.${ME}`, `${table}: the member's own rows`)
  }
  const lists = asked.filter((one) => one.table.startsWith('artist_bucket_'))
  assert.equal(lists.length, 2)
  for (const item of lists) assert.deepEqual([item.params.get('artists.billed.show.mine.user_id'), item.params.get('artists.billed.show.picks.user_id')], [`eq.${ME}`, `eq.${ME}`], 'the lineups come through the member\'s own list, with their own answers and selections')
})

test('a bucket list goal keeps what it counted when the artist is listed again, and counts the artist once when they are seen again', async () => {
  const goal = { id: 'g1', kind: 'bucket_list', target: 3, artist_id: null, period_kind: 'year', period_start: '2026-01-01', period_end: '2026-12-31', created_at: '2026-01-01T00:00:00Z', celebrated_at: null }
  const count = async (tables, now = '2026-12-01T00:00:00Z') => (await readGoals(stand(tables).client, ME, new Date(now), [goal]))[0].current
  assert.equal(await count({ ...attended, artist_bucket_list: [entry('2026-01-01T00:00:00Z')] }), 1, 'before')
  assert.equal(await count({ ...attended, artist_bucket_list: [entry('2026-06-01T00:00:00Z')] }), 0, 'removed and added by hand: the earlier listing is gone, as it always was')
  const again = { ...attended, artist_bucket_list: [entry('2026-06-01T00:00:00Z')], artist_bucket_history: [closed] }
  assert.equal(await count(again), 1, 'listed again: nothing earned is taken back')
  const second = 'n2'
  const twice = { ...again, shows: [...attended.shows, { ...attended.shows[0], id: second, date_time: '2026-09-10T20:00:00Z' }], show_lineup: [...attended.show_lineup, { ...attended.show_lineup[0], id: 'l2', show_id: second }], rsvps: [...attended.rsvps, { ...attended.rsvps[0], id: 'r2', show_id: second }] }
  assert.equal(await count(twice), 1, 'the goal is for different artists, so a second completion is not a second one')
  assert.equal(await count({ ...attended, artist_bucket_history: [closed] }), 1, 'taken off the list later: the night still counts until it is removed from Seen')
})

test('an earlier night is removed from Seen by its own id, on the member\'s own rows only', async () => {
  const { asked } = stand({})
  const remove = (id) => DELETE(new NextRequest('http://localhost/api/bucket-list/history/x', { method: 'DELETE' }), { params: Promise.resolve({ id }) })
  assert.equal((await remove(CLOSED)).status, 200)
  assert.deepEqual(asked.map((item) => [item.method, item.table, item.params.get('id'), item.params.get('user_id')]), [['DELETE', 'artist_bucket_history', `eq.${CLOSED}`, `eq.${ME}`]])
  assert.equal((await remove('nope')).status, 400)
})
