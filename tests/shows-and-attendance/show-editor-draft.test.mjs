// The one show form's content (V2.2.5, DEC-941 and DEC-946): its checks, its set times on the venue's clock, and what it sends.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { changedSets, sameDraft, secondSet, showProblems, toEditorArtist, toShowArtists, withStoredSets, NO_VENUE } = await import('../../lib/show-editor/draft.ts')
const { clocksOf, setInstants } = await import('../../lib/show-editor/set-times.ts')
const { emptyPresaleDraft } = await import('../../lib/presale-draft.ts')

const A = '10000000-0000-4000-8000-00000000000a', B = '10000000-0000-4000-8000-00000000000b', ITEM = '20000000-0000-4000-8000-000000000001'
const act = (artist, entry_id, extra = {}) => toEditorArtist({ artist, position: 'Support', artist_id: null, spotify_id: '', spotify_url: '', ...(entry_id ? { entry_id } : {}), ...extra })
const soon = new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10)
const draft = (extra = {}) => ({
  title: 'Night', date: soon, time: '20:00', venue: { kind: 'linked', id: 'v', name: 'Hall', city: 'Boston', time_zone: null }, series_id: '', lineup: [],
  ticket_url: '', ticket_provider: '', presale: emptyPresaleDraft(), poster_url: '', notes: '', google_photos_url: '', ...extra,
})
const ALL = { tickets: true, presale: true, photos: true }
const fields = (value, options = ALL) => showProblems(value, options).map((problem) => problem.field)

test('a set after midnight belongs to the night of the show, on the clock of the venue, also in the night the clocks change', () => {
  const chicago = 'America/Chicago'
  // 9 PM on March 13, 2027 in Chicago; the clocks go forward at 2 AM.
  const start = '2027-03-14T03:00:00.000Z'
  assert.deepEqual(setInstants(start, { start: '23:30', end: '00:45' }, chicago), { starts_at: '2027-03-14T05:30:00.000Z', ends_at: '2027-03-14T06:45:00.000Z' })
  assert.deepEqual(setInstants(start, { start: '01:15', end: '03:30' }, chicago), { starts_at: '2027-03-14T07:15:00.000Z', ends_at: '2027-03-14T08:30:00.000Z' })
  assert.deepEqual(setInstants(start, { start: '', end: '' }, chicago), { starts_at: null, ends_at: null })
  // Without a zone the clock is Eastern, as for the show itself.
  assert.equal(setInstants('2027-03-13T01:00:00.000Z', { start: '21:00', end: '' }, null).starts_at, '2027-03-13T02:00:00.000Z')
})

test('a stored set is shown only as clocks that lead back to the same moment', () => {
  const start = '2027-03-13T01:00:00.000Z'
  const set = { item_id: ITEM, starts_at: '2027-03-13T02:00:00+00:00', ends_at: '2027-03-13T03:15:00+00:00' }
  assert.deepEqual(clocksOf(set, start, null), { start: '21:00', end: '22:15' })
  assert.deepEqual(clocksOf(set, start, 'America/Chicago'), { start: '20:00', end: '21:15' })
  assert.equal(clocksOf({ ...set, starts_at: '2027-03-15T02:00:00+00:00', ends_at: null }, start, null), null, 'a set two days later is not this night')
})

test('only the sets that were changed are sent, and all of them when the show moves', () => {
  const start = '2027-03-13T01:00:00.000Z'
  const items = [{ id: ITEM, kind: 'set', entry_id: A, starts_at: '2027-03-13T02:00:00+00:00', ends_at: null }, { id: 'doors', kind: 'doors', entry_id: null, starts_at: start, ends_at: null }]
  const before = withStoredSets([act('Alpha', A), act('Beta', B)], items, start, null, String)
  assert.deepEqual(before.map(({ start: from, end }) => [from, end]), [['21:00', ''], ['', '']])
  assert.deepEqual(changedSets(before, before, false), [])
  assert.deepEqual(changedSets(before, before, true).map(({ entry_id, item_id, start: from }) => [entry_id, item_id, from]), [[A, ITEM, '21:00']])
  const typed = before.map((entry) => (entry.entry_id === B ? { ...entry, start: '20:00', end: '20:45' } : entry))
  assert.deepEqual(changedSets(typed, before, false), [{ slot: 1, entry_id: B, item_id: null, was: null, start: '20:00', end: '20:45' }])
  const emptied = before.map((entry) => ({ ...entry, start: '' }))
  assert.deepEqual(changedSets(emptied, before, false), [{ slot: 0, entry_id: A, item_id: ITEM, was: { starts_at: '2027-03-13T02:00:00+00:00', ends_at: null }, start: '', end: '' }])
  const replaced = before.map((entry) => (entry.entry_id === A ? { ...entry, same_act: false } : entry))
  assert.equal(changedSets(replaced, before, false).length, 1, 'the set of a replaced act is written for the new one')
})

test('an artist with two sets under one entry keeps them in the timetable editor', () => {
  const items = [2, 4].map((hour, index) => ({ id: `${ITEM.slice(0, -1)}${index}`, kind: 'set', entry_id: A, starts_at: `2027-03-13T0${hour}:00:00+00:00`, ends_at: null }))
  const [entry] = withStoredSets([act('Alpha', A)], items, '2027-03-13T01:00:00.000Z', null, (instant) => instant.slice(11, 16))
  assert.equal(entry.timetable, '02:00, 04:00')
  assert.deepEqual(changedSets([entry], [entry], true), [])
})

test('what only the form needs is never sent with the lineup, and a second set is a new entry', () => {
  const lineup = secondSet([act('Alpha', A, { set_tag: 'Detox', b2b_group: 1, artist_id: 'x' }), act('Beta', B)], A)
  assert.deepEqual(lineup.map((entry) => [entry.artist, entry.entry_id ?? null, entry.set_tag ?? null]), [['Alpha', A, 'Detox'], ['Alpha', null, null], ['Beta', B, null]])
  assert.equal(new Set(lineup.map((entry) => entry.key)).size, 3)
  for (const entry of toShowArtists(lineup)) for (const own of ['key', 'start', 'end', 'stored', 'timetable']) assert.ok(!Object.hasOwn(entry, own), own)
})

test('problems come in the order of the form', () => {
  assert.deepEqual(fields(draft()), [])
  const nameless = act('', null), endless = { ...act('Alpha', null), end: '22:00' }
  assert.deepEqual(fields(draft({ title: '', date: '', time: '', venue: NO_VENUE, lineup: [nameless, endless], ticket_url: 'x y', notes: 'n'.repeat(5000), google_photos_url: 'no link',
    presale: { ...emptyPresaleDraft(), provider: 'AXS' } })),
  ['title', 'date', 'time', 'venue', `lineup:${nameless.key}`, `lineup:${endless.key}`, 'ticket_url', 'presale', 'notes', 'google_photos_url'])
  assert.deepEqual(fields(draft({ ticket_url: 'x y', presale: { ...emptyPresaleDraft(), provider: 'AXS' }, google_photos_url: 'no link' }), { tickets: false, presale: false, photos: false }), [], 'a hidden section holds nobody up')
})

test('typed venue text is no choice, except the text an older show was opened with', () => {
  const venue = { kind: 'text', id: null, name: 'Old Hall', city: 'Boston' }
  assert.deepEqual(fields(draft({ venue })), ['venue'])
  assert.deepEqual(fields(draft({ venue }), { ...ALL, openedVenue: { name: 'Old Hall', city: 'Boston' } }), [])
  assert.deepEqual(fields(draft({ venue: { ...venue, name: 'Old Halls' } }), { ...ALL, openedVenue: { name: 'Old Hall', city: 'Boston' } }), ['venue'])
})

test('a renamed stored artist has to be answered for', () => {
  const saved = [act('Alpha', A)]
  const renamed = { ...saved[0], artist: 'Omega' }
  assert.deepEqual(fields(draft({ lineup: [renamed] }), { ...ALL, savedLineup: saved }), [`lineup:${A}`])
  const linked = [act('Alpha', A, { artist_id: 'x' })]
  assert.deepEqual(fields(draft({ lineup: [{ ...linked[0], artist: 'Omega' }] }), { ...ALL, savedLineup: linked }), [], 'another billed name of the same linked artist asks nothing')
  assert.deepEqual(fields(draft({ lineup: [{ ...renamed, same_act: true }] }), { ...ALL, savedLineup: saved }), [])
})

test('what the form reads by itself is no change, everything a person types is', () => {
  const start = draft({ lineup: [act('Alpha', A)] })
  assert.ok(sameDraft(start, { ...start, venue: { ...start.venue, address: '1 Road', time_zone: 'America/Chicago' } }))
  for (const change of [{ title: 'x' }, { notes: 'x' }, { venue: { ...start.venue, id: 'w' } }, { lineup: [{ ...start.lineup[0], start: '20:00' }] }, { lineup: [{ ...start.lineup[0], set_tag: 'x' }] }, { lineup: [] },
    { presale: { ...start.presale, provider: 'AXS' } }]) assert.ok(!sameDraft(start, { ...start, ...change }), JSON.stringify(change))
})
