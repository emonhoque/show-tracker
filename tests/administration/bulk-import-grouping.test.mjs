// Bulk Import grouping of tour stops and festival days. Nothing here reaches Supabase: it is stubbed.
// Database behaviour is in the canonical database suite.
import assert from 'node:assert/strict'
import test from 'node:test'
import { reset, post } from '../helpers/app/spotify-import-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

// ---- Bulk Import Spotify resolution --------------------------------------------------------------------------------

const review = await import('../../lib/show-import/review.ts')
const batchServer = await import('../../lib/show-import/batch.server.ts')

// ---- Grouping -----------------------------------------------------------------------------------------------------

const contract = await import('../../lib/show-import/contract.ts')
const instructionsLib = await import('../../lib/show-import/instructions.ts')

/** shows: [import_id, city, date, group ref | null]. One venue per city; one group "Electric Helix Tour" (tour) unless `type` says otherwise. */
function groupFixture(shows, { type = 'tour', existing = [], extraGroups = [] } = {}) {
  const cities = [...new Set(shows.map(([, city]) => city))]
  const manifest = {
    schema_version: 1,
    venues: cities.map((city) => ({ ref: `v-${city.toLowerCase().replace(/\W+/g, '-')}`, name: `${city} Hall`, city })),
    artists: [{ ref: 'head', name: 'The Headliner' }],
    groups: [{ ref: 'tour', name: 'Electric Helix Tour', type, description: null }, ...extraGroups],
    shows: shows.map(([id, city, date, group]) => ({ import_id: id, title: `The Headliner: Electric Helix Tour`, date, time: '20:00', venue: `v-${city.toLowerCase().replace(/\W+/g, '-')}`, group,
      lineup: [{ artist: 'head', billing: 'headliner' }] })),
  }
  const resolved = { venues: {}, artists: { head: { candidates: [], spotify: null } }, groups: {}, shows: [] }
  for (const v of manifest.venues) resolved.venues[v.ref] = []
  for (const g of manifest.groups) resolved.groups[g.ref] = review.groupCandidates(g, existing)
  const entities = new Map()
  for (const v of manifest.venues) entities.set(review.entityKey('venue', v.ref), { kind: 'venue', ref: v.ref, resolution: { mode: 'new' }, suggestion: null, note: null })
  entities.set(review.entityKey('artist', 'head'), { kind: 'artist', ref: 'head', resolution: { mode: 'new', spotify: false }, suggestion: null, note: null })
  for (const g of manifest.groups) entities.set(review.entityKey('group', g.ref), review.initialEntityState(manifest, 'group', g.ref, resolved))
  const drafts = review.showDraftsFrom(manifest).map((show) => ({ ...show, selected: true }))
  return { manifest, resolved, entities, shows: drafts, posters: new Map(), now: new Date('2027-01-01T12:00:00Z') }
}
const groupState = (f, ref = 'tour') => f.entities.get(review.entityKey('group', ref))
const accept = (f, ref = 'tour') => { const s = groupState(f, ref); f.entities.set(review.entityKey('group', ref), { ...s, resolution: s.resolution ?? s.suggestion }) }
const planned = (f) => Object.fromEntries(f.shows.map((show) => [show.import_id, review.planGroup(f, show)]))
const groupNames = (f) => review.plannedEntities(f, f.shows.filter((s) => s.selected)).groups.map((g) => g.create?.name ?? g.id)
const T = 'tour'

test('one stop of a tour is not grouped: it keeps the tour name in its title and needs no decision', () => {
  const f = groupFixture([['s1', 'Boston', '2027-02-12', T]])
  assert.deepEqual(groupState(f).resolution, { mode: 'none' }, 'no group, decided without the administrator')
  assert.equal(groupState(f).suggestion, null)
  assert.match(groupState(f).note, /Not grouped: only one stop, in Boston\. The tour name stays in the show title\./)
  assert.equal(review.assessShow(f, f.shows[0]).issues.some((i) => /Group: choose/.test(i.message)), false, 'the show does not wait for a decision')
  assert.deepEqual(planned(f), { s1: null })
  assert.deepEqual(groupNames(f), [])
  const batch = review.buildBatch(f, new Map())
  assert.equal(batch.shows[0].group, null)
  assert.deepEqual(batch.groups, [])
  assert.equal(batch.shows[0].title, 'The Headliner: Electric Helix Tour', 'the advertised tour name stays in the title')
  const summary = review.summarize(f, new Map(f.shows.map((s) => [s.import_id, review.assessShow(f, s)])))
  assert.deepEqual(summary.newGroups, [])
  assert.equal(summary.notGrouped.length, 1)
})

test('two stops in the same city are a proposed group: create it or keep the shows separate', () => {
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T]])
  assert.equal(groupState(f).resolution, null, 'a proposal is not created until approved')
  assert.deepEqual(groupState(f).suggestion, { mode: 'new' })
  assert.match(groupState(f).note, /Proposed: 2 stops in Boston \(Mar 31, Apr 1\)\./)
  assert.equal(review.assessShow(f, f.shows[0]).issues.some((i) => /Group: choose/.test(i.message)), true, 'the show waits for the decision')
  accept(f)
  assert.deepEqual(groupNames(f), ['Electric Helix Tour'])
  assert.deepEqual(review.buildBatch(f, new Map()).shows.map((s) => s.group), ['tour', 'tour'])
  f.entities.set(review.entityKey('group', 'tour'), { ...groupState(f), resolution: { mode: 'none' } })
  assert.deepEqual(groupNames(f), [], 'keep the shows separate')
  assert.deepEqual(review.buildBatch(f, new Map()).shows.map((s) => s.group), [null, null])
})

test('a tour with stops in more than one city is not grouped at all: never split, never partly grouped', async () => {
  let f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'New York', '2027-04-02', T]])
  assert.deepEqual(groupState(f).resolution, { mode: 'none' }, 'one Boston and one New York stop: no group, no decision')
  assert.match(groupState(f).note, /Not grouped: the stops are in different cities \(Boston, New York\)\..*Edit Show/)
  f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T], ['s3', 'New York', '2027-04-02', T]])
  assert.deepEqual(groupState(f).resolution, { mode: 'none' }, 'two Boston stops do not make a Boston group while New York is in the tour')
  assert.equal(groupState(f).suggestion, null)
  assert.deepEqual(planned(f), { s1: null, s2: null, s3: null })
  f = groupFixture([['b1', 'Boston', '2027-03-31', T], ['b2', 'Boston', '2027-04-01', T],
    ['n1', 'New York', '2027-04-03', T], ['n2', 'New York', '2027-04-04', T], ['n3', 'New York', '2027-04-05', T], ['c1', 'Chicago', '2027-04-07', T]])
  assert.deepEqual(groupState(f).resolution, { mode: 'none' }, 'several cities that each have two stops: still one decision, no group')
  const batch = review.buildBatch(f, new Map())
  assert.deepEqual(batch.groups, [])
  assert.ok(batch.shows.every((s) => s.group === null))
  const prepared = await batchServer.prepareBatch(globalThis.m18Client(), { venues: batch.venues, artists: batch.artists, groups: batch.groups, shows: batch.shows })
  assert.equal(prepared.ok, true, prepared.error)
  assert.deepEqual(prepared.batch.payload.groups, [])
})

test('there is no cross-city override: "create" on stops in different cities creates nothing', () => {
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'New York', '2027-04-02', T]])
  f.entities.set(review.entityKey('group', 'tour'), { ...groupState(f), resolution: { mode: 'new' } })
  assert.deepEqual(groupNames(f), [])
  assert.deepEqual(review.buildBatch(f, new Map()).shows.map((s) => s.group), [null, null])
  assert.deepEqual(Object.keys(review.analyzeGroup(review.groupInput(f, 'tour', true))).sort(), ['cities', 'dates', 'name', 'qualifies', 'total', 'type', 'unknownCity'], 'no per-city buckets remain')
})

test('a package whose tour plays more than one city is not proposed, even when the other city is deselected', () => {
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T], ['s3', 'New York', '2027-04-02', T]])
  f.shows[2].selected = false
  assert.deepEqual(groupState(f).resolution, { mode: 'none' })
  assert.equal(review.analyzeGroup(review.groupInput(f, 'tour', false)).qualifies, false, 'the review judges the whole package')
  assert.deepEqual(groupNames(f), [], 'nothing is created; the owner groups the Boston nights by hand if wanted')
})

test('a partial selection never leaves a lone show in a new group', () => {
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T]])
  accept(f)
  f.shows[1].selected = false
  assert.deepEqual(planned(f).s1, null, 'only one selected stop is not grouped')
  assert.deepEqual(review.buildBatch(f, new Map()).groups, [])
})

test('a stop with no city cannot be shown to be in one city, so the tour is not grouped', () => {
  const input = { name: 'X', type: 'tour', shows: [{ import_id: 'a', date: '2027-03-31', city: 'Boston' }, { import_id: 'b', date: '2027-04-01', city: '' }] }
  const analysis = review.analyzeGroup(input)
  assert.equal(analysis.qualifies, false)
  assert.match(review.groupNoneNote(analysis), /has no city/)
})

test('festivals: two or more days are a proposed group, one day is not; "other" needs two shows', () => {
  let f = groupFixture([['d1', 'Boston', '2027-06-12', T], ['d2', 'Boston', '2027-06-13', T], ['d3', 'Boston', '2027-06-14', T]], { type: 'festival' })
  assert.deepEqual(groupState(f).suggestion, { mode: 'new' })
  assert.match(groupState(f).note, /Proposed: 3 shows/)
  accept(f)
  assert.deepEqual(groupNames(f), ['Electric Helix Tour'], 'the days stay together in one group')
  f = groupFixture([['d1', 'Boston', '2027-06-12', T]], { type: 'festival' })
  assert.deepEqual(groupState(f).resolution, { mode: 'none' }, 'a single festival day is not grouped')
  assert.match(groupState(f).note, /only one date/)
  f = groupFixture([['r1', 'Boston', '2027-06-12', T]], { type: 'other' })
  assert.deepEqual(groupState(f).resolution, { mode: 'none' })
  f = groupFixture([['r1', 'Boston', '2027-06-12', T], ['r2', 'Cambridge', '2027-06-19', T]], { type: 'other' })
  assert.deepEqual(groupState(f).suggestion, { mode: 'new' }, 'a stated relationship is not a tour: the city rule is for tours')
})

test('an existing group the administrator chose is kept as chosen; the importer never alters one', () => {
  const EXISTING = { id: '0c000000-0000-4000-8000-000000000c01', name: 'Electric Helix Tour', type: 'tour', slug: 'electric-helix-tour' }
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T]], { existing: [EXISTING] })
  f.entities.set(review.entityKey('group', 'tour'), { ...groupState(f), resolution: { mode: 'existing', id: EXISTING.id } })
  assert.deepEqual(review.buildBatch(f, new Map()).shows.map((s) => s.group), ['tour', 'tour'])
  assert.deepEqual(review.buildBatch(f, new Map()).groups, [{ key: 'tour', id: EXISTING.id }], 'used by id; nothing about the group is sent')
})

test('an existing group is offered only where it applies: same city or empty, never for a multi-city tour', () => {
  const EXISTING = { id: '0c000000-0000-4000-8000-000000000c01', name: 'Electric Helix Tour', type: 'tour', slug: 'x' }
  const withStats = (stats, shows = [['s1', 'Boston', '2027-03-31', T]]) => { const f = groupFixture(shows); f.resolved.groups.tour = [{ ...EXISTING, reason: 'exact', ...(stats ? { stats } : {}) }]; return review.initialEntityState(f.manifest, 'group', 'tour', f.resolved) }
  assert.deepEqual(withStats({ count: 2, cities: ['Boston'], first: '2027-03-30', last: '2027-03-31' }).suggestion, { mode: 'existing', id: EXISTING.id }, 'a lone stop joining a same-city group')
  assert.deepEqual(withStats({ count: 0, cities: [], first: null, last: null }).suggestion, { mode: 'existing', id: EXISTING.id })
  assert.deepEqual(withStats(undefined).suggestion, { mode: 'existing', id: EXISTING.id }, 'no stats: the earlier behaviour')
  const cross = withStats({ count: 3, cities: ['New York'], first: '2027-04-01', last: '2027-04-03' })
  assert.deepEqual(cross.resolution, { mode: 'none' }, 'a group in another city is not offered; the lone stop is simply not grouped')
  assert.equal(cross.suggestion, null)
  const multi = withStats(undefined, [['s1', 'Boston', '2027-03-31', T], ['s2', 'New York', '2027-04-02', T]])
  assert.deepEqual(multi.resolution, { mode: 'none' }, 'a multi-city tour is not joined to an existing group either')
  const input = { name: 'Electric Helix Tour', type: 'tour', shows: [{ import_id: 's1', date: '2027-03-31', city: 'Boston' }] }
  assert.equal(review.applicableGroups(input, [{ ...EXISTING, reason: 'exact', stats: { count: 1, cities: ['New York'], first: null, last: null } }]).length, 0)
  assert.equal(review.existingGroupApplies({ ...input, type: 'festival' }, { count: 1, cities: ['New York'], first: null, last: null }), true, 'festival and other groups are not judged by city')
})

test('a repeated import finds the group it created before and creates no second one', () => {
  const EXISTING = { id: '0c000000-0000-4000-8000-000000000c01', name: 'Electric Helix Tour', type: 'tour', slug: 'x' }
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T]], { existing: [EXISTING] })
  assert.deepEqual(groupState(f).suggestion, { mode: 'existing', id: EXISTING.id })
  assert.equal(groupState(f).resolution, null)
})

test('package twins of one group are judged together', () => {
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', 'tour-2']], { extraGroups: [{ ref: 'tour-2', name: 'Electric Helix Tour', type: 'tour', description: null }] })
  assert.deepEqual(groupState(f, 'tour-2').suggestion, { mode: 'same', ref: 'tour' })
  assert.deepEqual(groupState(f, 'tour').suggestion, { mode: 'new' }, 'two stops across the twin refs qualify')
  f.entities.set(review.entityKey('group', 'tour-2'), { ...groupState(f, 'tour-2'), resolution: { mode: 'same', ref: 'tour' } })
  accept(f)
  assert.deepEqual(groupNames(f), ['Electric Helix Tour'])
  assert.deepEqual(review.buildBatch(f, new Map()).shows.map((s) => s.group), ['tour', 'tour'])
})

test('the formatter instructions, JSON Schema and reference state the grouping rule; version 1 and earlier packages are unchanged', () => {
  const text = instructionsLib.aiImportInstructions()
  const schema = JSON.stringify(contract.importJsonSchema())
  const refs = JSON.stringify(instructionsLib.IMPORT_REFERENCE)
  assert.match(text, /Preserve an advertised tour name in the show title/)
  assert.match(text, /does not by itself justify a group/)
  assert.match(text, /at least two shows of the same tour and every one of those shows is in the same city/)
  assert.match(text, /Do not group a lone tour stop/)
  assert.match(text, /in more than one city, do not group any of them, and do not split the tour into separate groups per city/)
  assert.match(text, /A single festival day is not grouped/)
  assert.match(text, /The administrator approves every proposed group/)
  assert.doesNotMatch(text, /Group confirmed tour dates under one tour group when the source identifies the tour/, 'the old wording is gone')
  assert.match(text, /Show Tracker offers Spotify suggestions to the administrator during review/)
  assert.match(text, /Never guess or look one up/, 'the AI still must not guess Spotify IDs')
  assert.match(schema, /two or more shows of one tour, all in the same city/)
  assert.match(schema, /Omit or null for a lone tour stop, a single festival day, or any stop of a tour whose stops are in more than one city/)
  assert.match(schema, /Show Tracker offers Spotify suggestions to the administrator during review/)
  assert.match(refs, /A lone stop is not grouped/)
  assert.match(refs, /all in the same city/)
  assert.equal(contract.IMPORT_SCHEMA_VERSION, 1)
  assert.ok(contract.parseManifest(JSON.stringify(contract.EXAMPLE_MANIFEST)).ok)
  // A package that grouped a lone stop was valid before and still is: only the importer's proposal changes.
  const older = groupFixture([['s1', 'Boston', '2027-02-12', T]]).manifest
  assert.ok(contract.parseManifest(JSON.stringify(older)).ok)
  const crossCity = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'New York', '2027-04-02', T]]).manifest
  assert.ok(contract.parseManifest(JSON.stringify(crossCity)).ok, 'a version-1 package that groups across cities still parses; the importer just does not group it')
  assert.deepEqual(Object.keys(contract.groupSchema.shape), ['ref', 'name', 'type', 'description'])
})

const resolveRoute = await import('../../app/api/show-import/admin/resolve/route.ts')

test('resolve: each candidate group comes back with what it holds now (count, cities, dates), read on the administrator\'s session', async () => {
  reset()
  globalThis.m18.tables = {
    artists: [], venues: [],
    show_series: [{ id: 'a0000000-0000-4000-8000-0000000000e1', name: 'Electric Helix Tour', type: 'tour', slug: 'electric-helix-tour' }, { id: 'a0000000-0000-4000-8000-0000000000e2', name: 'Empty Group', type: null, slug: 'empty-group' }],
    shows: [
      { id: 's1', series_id: 'a0000000-0000-4000-8000-0000000000e1', city: 'New York', date_time: '2027-04-02T00:30:00Z' },
      { id: 's2', series_id: 'a0000000-0000-4000-8000-0000000000e1', city: 'New York', date_time: '2027-04-04T23:30:00Z' },
      { id: 's3', series_id: 'zzzz', city: 'Boston', date_time: '2027-04-05T23:30:00Z' },
    ],
  }
  const body = { venues: [], artists: [], groups: [{ ref: 'a', name: 'Electric Helix Tour' }, { ref: 'b', name: 'Empty Group' }], dates: [] }
  let response = await resolveRoute.POST(post('/api/show-import/admin/resolve', body))
  assert.equal(response.status, 200)
  const result = await response.json()
  assert.deepEqual(result.groups.a[0].stats, { count: 2, cities: ['New York'], first: '2027-04-01', last: '2027-04-04' }, 'Eastern calendar days')
  assert.deepEqual(result.groups.b[0].stats, { count: 0, cities: [], first: null, last: null }, 'an empty group is reported as empty, not as unknown')
  reset('member')
  assert.equal((await resolveRoute.POST(post('/api/show-import/admin/resolve', body))).status, 403)
})
