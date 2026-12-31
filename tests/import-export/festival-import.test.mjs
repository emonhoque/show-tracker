// A festival through both importers (FT-0246): what the timetable import saved, a show package recognizes and never doubles; a day that was cancelled
// or postponed is handled as such; and an exported package names what it cannot hold. Pure rules, made-up data.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/server') return next('next/server.js', context)
    if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true }
    return next(specifier, context)
  },
})
const { readTimetable } = await import('../../lib/companion/timetable-text.ts')
const { entriesFor, isSetOf, planImport } = await import('../../lib/companion/timetable-import.ts')
const { parseManifest } = await import('../../lib/show-import/contract.ts')
const flow = await import('../../lib/show-import/review-state.ts')
const { buildUpdate } = await import('../../lib/show-import/enrichment.ts')
const { buildPackage } = await import('../../lib/show-import/export.ts')
const { readPackageAsCorrections } = await import('../../lib/data-transfer/package.ts')
const { indexRecords } = await import('../../lib/data-transfer/match.ts')
const { planTransfer } = await import('../../lib/data-transfer/compare.ts')

const id = (n) => `f0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ZONE = 'America/Chicago'
const NOW = new Date('2027-01-05T12:00:00Z')
const GROUNDS = { id: id(1), name: 'Lakeside Grounds', city: 'Chicago', address: null, slug: null, region: 'IL', country: 'US', time_zone: ZONE, aliases: [], reason: 'exact' }
const ACTS = ['Glass Harbor', 'Copper Tide', 'Moth Parade', 'Tin Kettle']
const known = ACTS.map((name, at) => ({ id: id(10 + at), artist_name: name, disambiguation: null, spotify_id: null, slug: null, image_url: null, reason: 'exact' }))

const pack = (lineup, more = {}) => {
  const read = parseManifest(JSON.stringify({ schema_version: 2, venues: [{ ref: 'grounds', name: 'Lakeside Grounds', city: 'Chicago', time_zone: ZONE }],
    artists: ACTS.map((name, at) => ({ ref: `act-${at}`, name })), shows: [{ import_id: 'day', title: 'Lakeside Sound: Saturday', date: '2027-06-12', time: '14:00', venue: 'grounds', lineup, ...more }] }))
  assert.equal(read.ok, true, JSON.stringify(read.issues))
  return read.manifest
}
const act = (at, billing = 'support', more = {}) => ({ artist: `act-${at}`, billing, ...more })
const billed = (at, more = {}) => ({ name: ACTS[at], artist_id: id(10 + at), billing: 'Support', entry_id: id(20 + at), ...more })
const day = (artists, schedule = [], more = {}, saved = {}) => ({ id: id(2), slug: null, title: 'Lakeside Sound: Saturday', date: '2027-06-12', time_local: '14:00', venue: 'Lakeside Grounds', city: 'Chicago', venue_id: id(1), poster_url: null, group_name: null, artists,
  enrichment: { date_time: '2027-06-12T19:00:00Z', lifecycle_status: null, series_id: null, lineup_revision: 1, ticket_url: null, ticket_provider: null, google_photos_url: null, zone: ZONE, schedule, presales: [], ...saved }, ...more })
/** The one show of the package as the review opens it, with every suggestion accepted. */
const planned = (manifest, shows, now = NOW) => {
  const state = flow.acceptSuggestions(flow.startReview(manifest, { venues: { grounds: [GROUNDS] }, groups: {}, shows, artists: Object.fromEntries(known.map((one, at) => [`act-${at}`, { candidates: [one], spotify: null }])) }))
  const ctx = flow.reviewContext(state, new Map(), now)
  return { ctx, plan: flow.planShows(ctx, state.matches)[0] }
}
/** The entries the timetable import saves for this text, as the timetable then has them. */
const fromTimetable = (text, artists) => {
  const lineup = artists.map(({ name, artist_id, entry_id, b2b }) => ({ artist: name, artist_id, entry_id, position: 'Support', ...(b2b ? { b2b_group: b2b } : {}) }))
  const plan = planImport(readTimetable(text).sets, [{ showId: id(2), start: '2027-06-12T19:00:00Z', zone: ZONE, lineup, schedule: [] }])
  return entriesFor(plan, id(2)).map((entry, at) => ({ id: id(30 + at), ...entry }))
}

// ---- What the timetable import saved --------------------------------------------------------------------------------------------

test('a set of the timetable that stands there by name only is recognized, alone, labelled or back to back', () => {
  for (const [label, artist, same] of [['Copper Tide', 'copper tide', true], ['Copper Tide (Sunset set)', 'Copper Tide', true], ['Glass Harbor b2b Copper Tide', 'Copper Tide', true], ['Glass Harbor (Live) b2b Copper Tide', 'Glass Harbor', true],
    ['Rezonance (US)', 'Rezonance (US)', true], ['Copper Tide', 'Copper', false], ['Copper Tides', 'Copper Tide', false], ['Fireworks', 'Copper Tide', false]]) assert.equal(isSetOf(label, artist), same, `${label} / ${artist}`)
})

test('a late addition: its set came with the timetable, by name; the package adds the artist and not a second set', () => {
  const artists = [billed(0)]
  const schedule = fromTimetable('Main Stage\n7:30 PM - 9:00 PM Glass Harbor\n9:30 PM - 11:00 PM Copper Tide', artists)
  assert.deepEqual(schedule.map(({ label, entry_id }) => [label, entry_id]), [['Glass Harbor', id(20)], ['Copper Tide', null]], 'the timetable import links what the lineup has and saves the rest by name')
  const { ctx, plan } = planned(pack([act(0, 'headliner', { starts: '2027-06-12T19:30', ends: '2027-06-12T21:00', stage: 'Main Stage' }), act(1, 'support', { starts: '2027-06-12T21:30', stage: 'Main Stage' })]), [day(artists, schedule)])
  assert.deepEqual(plan.proposals.map(({ kind, name, entry }) => [kind, name, entry?.starts]), [['artist', 'Copper Tide', '']])
  assert.deepEqual(plan.approved.length, 1, 'the artist itself is still added without a question')
  const update = buildUpdate(ctx, plan.show, plan.target, plan.proposals, new Map())
  assert.deepEqual([update.lineup.map(({ name, starts }) => [name, starts]), update.sets], [[['Copper Tide', null]], []])
  // An artist whose set is not in the timetable yet brings it along, as before.
  const other = planned(pack([act(2, 'support', { starts: '2027-06-12T16:00' })]), [day(artists, schedule)]).plan
  assert.deepEqual(other.proposals.map(({ name, entry }) => [name, entry.starts]), [['Moth Parade', '2027-06-12T16:00']])
})

test('an artist on the lineup whose set stands in the timetable by name gets no second one either', () => {
  const schedule = [{ id: id(30), kind: 'set', label: 'Copper Tide', entry_id: null, stage: null, starts_at: '2027-06-13T02:30:00Z', ends_at: null }]
  const { plan } = planned(pack([act(1, 'support', { starts: '2027-06-12T22:00' })]), [day([billed(1)], schedule)])
  assert.deepEqual(plan.proposals, [])
})

test('a back-to-back set has one time, whichever of its artists the package writes it on', () => {
  const artists = [billed(0, { b2b: 1 }), billed(2, { b2b: 1 })]
  const schedule = fromTimetable('Tent\n12:30 AM - 2:00 AM Glass Harbor b2b Moth Parade', artists)
  assert.deepEqual(schedule.map(({ entry_id }) => entry_id), [id(20)])
  const written = (starts) => pack([act(0, 'support', { b2b: 1 }), act(2, 'support', { b2b: 1, starts })])
  assert.deepEqual(planned(written('2027-06-13T00:30'), [day(artists, schedule)]).plan.proposals, [], 'the same time is no change')
  const [moved] = planned(written('2027-06-13T01:00'), [day(artists, schedule)]).plan.proposals
  assert.deepEqual([moved.kind, moved.entryId, moved.itemId, moved.review], ['set', id(20), schedule[0].id, true], 'another time changes that set, once somebody ticks it')
})

test('under Import, the same package adds no second set: not for a name of the timetable, not for the other half of a back-to-back set', () => {
  const entry = (at, more = {}) => ({ entry_id: id(20 + at), artist: ACTS[at], artist_id: id(10 + at), billing: 'support', set_label: null, b2b: null, sets: [], ...more })
  const record = (entries, by_name) => ({ id: id(2), slug: 'saturday', name: 'Lakeside Sound: Saturday', detail: null, past: true, start: '2027-06-12T19:00:00Z', written_time: '14:00', venue_id: id(1), lineup: { revision: 1, entries, by_name },
    values: { title: 'Lakeside Sound: Saturday', date: '2027-06-12', time: '14:00', time_zone: ZONE, venue: 'Lakeside Grounds', city: 'Chicago', group: null, ticket_link: null, ticket_provider: null, photo_link: null, notes: null, poster: null } })
  const compare = (lineup, entries, byName) => planTransfer(indexRecords('shows', [record(entries, byName)]), readPackageAsCorrections(JSON.stringify(pack(lineup))).file,
    { venues: [{ id: id(1), name: 'Lakeside Grounds', city: 'Chicago', other_names: [], time_zone: ZONE }], artists: known.map((one) => ({ id: one.id, name: one.artist_name })), now: new Date('2027-07-01T00:00:00Z') })
  const at = (starts) => ({ starts })

  const added = compare([act(1, 'support', at('2027-06-12T21:30'))], [], ['Copper Tide']).changes
  assert.deepEqual(added.map(({ step }) => [step.do, step.set]), [['add', null]])
  assert.match(added[0].note, /has this set by its name already/)
  const listed = compare([act(1, 'support', at('2027-06-12T21:30'))], [entry(1)], ['Glass Harbor b2b Copper Tide'])
  assert.deepEqual([listed.changes, listed.left.map(({ reason }) => /by its name already/.test(reason))], [[], [true]])

  const pair = [entry(0, { b2b: 1, sets: [{ item_id: id(30), starts: '2027-06-13T00:30', ends: null, stage: 'Tent' }] }), entry(2, { b2b: 1 })]
  assert.deepEqual(compare([act(0, 'support', { b2b: 1 }), act(2, 'support', { b2b: 1, ...at('2027-06-13T00:30') })], pair).changes, [])
  const [moved] = compare([act(0, 'support', { b2b: 1 }), act(2, 'support', { b2b: 1, ...at('2027-06-13T01:00') })], pair).changes
  assert.deepEqual([moved.kind, moved.step.entry_id, moved.step.item_id], ['replace', id(20), id(30)])
  // Without any stored set nothing changes: the time is filled in where it is written.
  assert.deepEqual(compare([act(1, 'support', at('2027-06-12T21:30'))], [entry(1)]).changes.map(({ kind, step }) => [kind, step.entry_id, step.set.starts]), [['fill', id(21), '2027-06-12T21:30']])
})

// ---- Days that did not happen as planned ----------------------------------------------------------------------------------------

test('a day that was called off keeps its lineup once its date has passed, so that one such day never stops the whole import', () => {
  const manifest = pack([act(0), act(3, 'support', { starts: '2027-06-12T15:00' })], { schedule: [{ kind: 'doors', starts: '2027-06-12T13:00' }], ticket_url: 'https://tickets.example.com/day', photos_url: 'https://photos.example.com/day' })
  const later = new Date('2027-07-01T12:00:00Z')
  for (const lifecycle_status of ['cancelled', 'postponed']) {
    const { plan } = planned(manifest, [day([billed(0)], [], {}, { lifecycle_status })], later)
    assert.deepEqual(plan.proposals.map(({ kind }) => kind), ['ticket_url'], lifecycle_status)
    assert.equal(flow.isPastShow(plan.target, later), true)
  }
  assert.deepEqual(planned(manifest, [day([billed(0)])], later).plan.proposals.map(({ kind }) => kind), ['ticket_url', 'google_photos_url'], 'a day that took place also takes its photos')
  assert.deepEqual(planned(manifest, [day([billed(0)], [], {}, { lifecycle_status: 'cancelled' })]).plan.proposals.map(({ kind }) => kind), ['ticket_url', 'artist', 'schedule'], 'before its date nothing changes')
})

test('the new date of a postponed show is asked about: the package never adds it as a second show unseen', () => {
  const postponed = (more = {}) => day([billed(0, { billing: 'Headliner' })], [], { id: id(3), date: '2027-05-01', ...more }, { date_time: '2027-05-01T19:00:00Z', lifecycle_status: 'postponed' })
  const manifest = pack([act(0, 'headliner')])
  const { ctx, plan } = planned(manifest, [postponed()])
  assert.deepEqual([plan.do, plan.ready, plan.assessment.duplicates.map(({ id: found, kind, postponed: hint }) => [found, kind, hint])], ['create', false, [[id(3), 'possible', true]]])
  assert.deepEqual(flow.possibleTargets(ctx, plan.show), [], 'it is not offered for an update: a file never gives a show its date')
  assert.equal(planned(manifest, [postponed({ title: 'Glass Harbor' })]).plan.ready, false, 'also under another title, at its venue with its artist')
  const separate = flow.planShows({ ...ctx, shows: ctx.shows.map((show) => ({ ...show, separate: [id(3)] })) }, new Map())[0]
  assert.equal(separate.ready, true, 'and goes in as a show of its own once somebody says so')
  // Not a new date: an earlier day, another act at the venue, the same act elsewhere, and a show that goes ahead.
  for (const [why, show] of [['earlier', postponed({ date: '2027-08-01' })], ['another act', postponed({ title: 'Copper Tide', artists: [billed(1)] })], ['elsewhere', postponed({ title: 'Glass Harbor', venue: 'Pier Hall', city: 'Boston', venue_id: id(9) })],
    ['goes ahead', { ...postponed(), enrichment: { ...postponed().enrichment, lifecycle_status: null } }]]) assert.deepEqual(planned(manifest, [show]).plan.assessment.duplicates, [], why)
})

// ---- The export -----------------------------------------------------------------------------------------------------------------

test('an exported package says which sets it leaves out because the timetable has them by name only', () => {
  const row = (items) => ({ title: 'Lakeside Sound: Saturday', date_time: '2027-06-12T19:00:00+00:00', city: 'Chicago', venue: 'Lakeside Grounds', ticket_url: null, ticket_provider: null, notes: null, poster_url: null, google_photos_url: null, place: GROUNDS, group: null,
    lineup: [{ id: id(20), slot: 1, billed_name: 'Glass Harbor', billing: 'Headliner', set_tag: null, b2b_group: null, artist: null }], items })
  const set = (label, entry_id = null) => ({ kind: 'set', label, entry_id, stage: null, starts_at: '2027-06-13T01:00:00+00:00', ends_at: null })
  const flags = (items) => buildPackage([row(items)]).shows[0].review_flags
  assert.equal(flags([set('Glass Harbor', id(20))]), undefined)
  assert.deepEqual(flags([set('Glass Harbor', id(20)), set('Copper Tide')]), ['One set stands in the timetable by name only and is not in this package: Copper Tide'])
  const many = flags(Array.from({ length: 60 }, (_, at) => set(`Surprise act ${at}`)))
  assert.match(many[0], /^60 sets stand in the timetable by name only and are not in this package: Surprise act 0, /)
  assert.equal(many[0].length, 300)
})
