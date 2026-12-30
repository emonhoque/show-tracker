// Group Management: the model, its route, removal and its page. Nothing here reaches Supabase: it is stubbed. Group removal
// itself is in the canonical database suite.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { reset } from '../helpers/app/spotify-import-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

// ---- Group Management -----------------------------------------------------------------------------------------------

const groupModel = await import('../../lib/group-directory.ts')
const groupRoute = await import('../../app/api/series/directory/route.ts')
const grp = (id, name, over = {}) => ({
  id, slug: id, name, type: 'tour', description: null, artwork_url: null, show_count: 2, cities: ['Boston'], places: ['Boston, MA'], first_date: '2027-04-01', last_date: '2027-04-02', ...over,
})
const noFilter = { search: '', types: new Set(), sizes: new Set() }

test('model: type and size filters, search by name or city, sorts, and no group is ever selected by the model', () => {
  const list = [
    grp('t1', 'Electric Helix Tour', { cities: ['Boston', 'New York'], show_count: 4, last_date: '2027-05-01' }),
    grp('t2', 'Lone Night', { type: 'other', show_count: 1, last_date: '2027-03-01' }),
    grp('t3', 'Festival X', { type: 'festival', show_count: 3, last_date: '2027-06-01' }),
    grp('t4', 'Old Empty', { type: null, show_count: 0, cities: [], first_date: null, last_date: null }),
    grp('t5', 'Another Single', { show_count: 1, last_date: '2027-02-01' }),
  ]
  const run = (over = {}) => groupModel.filterGroups(list, { ...noFilter, ...over }).map((g) => g.id)
  assert.deepEqual(run(), ['t1', 't2', 't3', 't4', 't5'])
  assert.deepEqual(run({ types: new Set(['tour']) }), ['t1', 't5'])
  assert.deepEqual(run({ types: new Set(['tour', 'festival']) }), ['t1', 't3', 't5'], 'type chips match any chosen type')
  assert.deepEqual(run({ types: new Set(['none']) }), ['t4'], 'a group with no type has its own filter')
  assert.deepEqual(run({ sizes: new Set(['single']) }), ['t2', 't5'])
  assert.deepEqual(run({ sizes: new Set(['empty']) }), ['t4'])
  assert.deepEqual(run({ sizes: new Set(['single', 'empty']) }), ['t2', 't4', 't5'])
  assert.deepEqual(run({ types: new Set(['tour']), sizes: new Set(['single']) }), ['t5'], 'a type and a size narrow together')
  assert.deepEqual(run({ search: 'new york' }), ['t1'], 'cities are searchable')
  assert.deepEqual(run({ search: 'helix' }), ['t1'])
  assert.deepEqual(groupModel.sortGroups(list, 'shows').map((g) => g.id), ['t1', 't3', 't5', 't2', 't4'], 'ties by name')
  assert.deepEqual(groupModel.sortGroups(list, 'recent').map((g) => g.id), ['t3', 't1', 't2', 't5', 't4'], 'empty groups sort last')
  assert.deepEqual(groupModel.sortGroups(list, 'name').map((g) => g.id), ['t5', 't1', 't3', 't2', 't4'])
})

test('model: the confirmation lists every chosen group with its show count and the total', () => {
  const summary = groupModel.removalSummary([grp('a', 'Alpha', { show_count: 1 }), grp('b', 'Beta', { show_count: 0 }), grp('c', 'Gamma', { show_count: 5 })])
  assert.deepEqual(summary.groups.map((g) => [g.name, g.show_count]), [['Alpha', 1], ['Beta', 0], ['Gamma', 5]])
  assert.equal(summary.shows, 6)
  assert.equal(groupModel.showCountText(1), '1 show')
  assert.equal(groupModel.showCountText(0), '0 shows')
})

test('removal: each group goes through the established removal on its own; one failure never stops or hides the rest', async () => {
  const seen = []
  const outcomes = await groupModel.removeGroups([{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }, { id: 'c', name: 'Gamma' }, { id: 'd', name: 'Delta' }], async (id) => {
    seen.push(id)
    if (id === 'b') return { ok: false, error: 'You don’t have permission to delete groups.' }
    if (id === 'c') throw new Error('network')
    return { ok: true }
  })
  assert.deepEqual(seen, ['a', 'b', 'c', 'd'], 'sequential, in the order shown, none skipped after a failure')
  assert.deepEqual(outcomes.map((o) => [o.name, o.ok]), [['Alpha', true], ['Beta', false], ['Gamma', false], ['Delta', true]])
  assert.equal(outcomes[1].error, 'You don’t have permission to delete groups.')
  assert.equal(outcomes[2].error, 'Could not reach Show Tracker.')
  assert.equal(outcomes[0].error, undefined)
})

test('route: administrators only; reports count, cities (sorted, distinct) and Eastern calendar days; an empty group is reported empty; never writes', async () => {
  for (const who of ['anonymous', 'member']) {
    reset(who)
    const response = await groupRoute.GET()
    assert.equal(response.status, who === 'anonymous' ? 401 : 403)
    assert.equal(globalThis.m18.calls.length, 0)
  }
  reset()
  // The stand-in client cannot embed; give the route's select the embedded shape directly.
  globalThis.m18.tables.show_series = [
    { id: 'g1', slug: 'helix', name: 'Helix', description: null, artwork_url: null, type: 'tour', shows: [
      { city: 'New York', date_time: '2027-04-02T00:30:00Z', venue_place: null }, { city: 'Toronto, ON', date_time: '2027-04-04T23:30:00Z', venue_place: { region: 'ON', country: 'CA' } }, { city: 'New York', date_time: '2027-04-05T23:30:00Z', venue_place: null }] },
    { id: 'g2', slug: 'empty', name: 'Empty', description: null, artwork_url: null, type: null, shows: [] },
  ]
  const response = await groupRoute.GET()
  assert.equal(response.status, 200)
  const { groups } = await response.json()
  assert.deepEqual(groups[0], { id: 'g1', slug: 'helix', name: 'Helix', description: null, artwork_url: null, type: 'tour', show_count: 3, cities: ['New York', 'Toronto, ON'], places: ['New York', 'Toronto, Canada'], first_date: '2027-04-01', last_date: '2027-04-05' })
  assert.deepEqual([groups[1].show_count, groups[1].cities, groups[1].first_date], [0, [], null])
  assert.deepEqual(globalThis.m18.calls.filter(([, op]) => op !== 'select'), [])
})

test('page: administration-only; removal reuses DELETE /api/series/[id] (the database asks again), one confirmation with Cancel focused, and nothing is pre-selected', () => {
  const page = readFileSync(new URL('../../app/profile/settings/admin/groups/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /requireSettingsAdmin\('group-management'\)/)
  const ui = readFileSync(new URL('../../components/groups/GroupManagement.tsx', import.meta.url), 'utf8')
  assert.match(ui, /fetch\(`\/api\/series\/\$\{id\}`, \{ method: 'DELETE' \}\)/)
  assert.match(ui, /useState<ReadonlySet<string>>\(new Set\(\)\)/, 'the selection starts empty')
  assert.doesNotMatch(ui, /Select all|select all/, 'there is no select-all shortcut')
  assert.match(ui, /cancelRef\.current\?\.focus\(\)/)
  assert.match(ui, /each show stays, with its RSVPs, attendance, expenses and achievements/)
  assert.match(ui, /type === 'festival'\) \? ' Expenses members recorded for a whole festival are deleted with it/, 'what is lost is said before')
  const route = readFileSync(new URL('../../app/api/series/[id]/route.ts', import.meta.url), 'utf8')
  assert.match(route, /permissionSession\('groups\.delete'\)[\s\S]*rpc\('delete_group'/, 'asked in the route and again in the database')
})
