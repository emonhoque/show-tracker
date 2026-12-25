// WS-P: a member's Going shows and artist selections, which Home needs for its totals and its goals, are read once per request. The memo is
// keyed on the request's own client, so a second client (another request) reads again. All data is synthetic.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({ resolve(specifier, context, next) { const stubbed = stubResolution({ 'server-only': '' }, specifier); return stubbed ?? next(specifier, context) } })
const { readGoingShows, readOwnOverrides, ownSelections } = await import(new URL('../../lib/statistics-read.ts', import.meta.url).href)

/** Answers each table with its rows (or an error), and records what was asked. */
function client(calls, tables) {
  return { from(table) {
    calls.push(table)
    const query = new Proxy({}, { get: (_, name) => name === 'then'
      ? (resolve) => { const rows = tables[table]; resolve(rows instanceof Error ? { data: null, count: null, error: rows } : { data: rows ?? [], count: (rows ?? []).length, error: null }) }
      : () => query })
    return query
  } }
}
const entry = (id, slot, over = {}) => ({ id, slot, artist_id: null, billed_name: `Act ${id}`, billing: null, b2b_group: null, ...over })
const show = (id, date_time, lineup) => ({ id, date_time, lineup })
const NOW = new Date('2026-06-01T00:00:00Z')

test('the Going shows and the selections are read once per request, and again by another one', async () => {
  const calls = [], tables = { shows: [show('s1', '2026-01-01T00:00:00Z', [entry('b', 1), entry('a', 0)])] }
  const db = client(calls, tables)
  const [a, b] = await Promise.all([readGoingShows(db, 'me'), readGoingShows(db, 'me')])
  assert.equal(a, b)
  assert.deepEqual(a[0].lineup.map((one) => one.id), ['a', 'b'], 'in the order of the bill')
  await Promise.all([ownSelections(db, 'me'), readOwnOverrides(db, 'me', readGoingShows(db, 'me'), NOW)])
  assert.deepEqual(calls.sort(), ['show_attendance_entries', 'show_attendance_selections', 'shows'])
  await readGoingShows(client(calls, tables), 'me')
  assert.equal(calls.filter((table) => table === 'shows').length, 2)
})

test('one member\'s shows never answer for another member on the same client', async () => {
  const calls = [], db = client(calls, {})
  await readGoingShows(db, 'me')
  await readGoingShows(db, 'you')
  assert.equal(calls.length, 2)
})

test('a failed read is not kept', async () => {
  const calls = [], tables = { shows: new Error('x') }
  const db = client(calls, tables)
  await assert.rejects(readGoingShows(db, 'me'))
  tables.shows = []
  assert.deepEqual(await readGoingShows(db, 'me'), [])
  assert.equal(calls.length, 2)
})

// The rules of public.attendance_overrides (MIG-035), which answers the same for everyone at a show.
test('the member\'s own selections say what the shared function says', async () => {
  const lineup = [entry('a', 0), entry('b', 1), entry('blank', 2, { billed_name: '  ' })]
  const past = '2026-01-01T00:00:00Z'
  const shows = [show('partial', past, lineup), show('whole', past, lineup), show('nobody', past, lineup), show('outdated', past, lineup), show('ahead', '2026-07-01T00:00:00Z', lineup), show('default', past, lineup)]
  const picks = { partial: ['a'], whole: ['a', 'b'], nobody: [], outdated: ['a', 'removed-entry'], ahead: ['a'] }
  const db = client([], {
    show_attendance_selections: Object.keys(picks).map((show_id) => ({ show_id })),
    show_attendance_entries: Object.entries(picks).flatMap(([show_id, ids]) => ids.map((entry_id) => ({ show_id, entry_id }))),
  })
  const own = await readOwnOverrides(db, 'me', Promise.resolve(shows), NOW)
  assert.deepEqual(Object.fromEntries([...own].map(([id, ids]) => [id, [...ids]])), { partial: ['a'], nobody: [], outdated: ['a'] },
    'every entry chosen is the default, an entry no longer on the bill does not count, and a show ahead has no selection yet')
})
