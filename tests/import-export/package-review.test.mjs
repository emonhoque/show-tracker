// The review of a show package (V2.2.5): what a package becomes, the shared show form on a package show, what survives a reload, and shows written as
// a package. Everything here is pure; made-up data.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

// The server's own schema is used to read what the review sends; what it would call is not needed.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/server') return next('next/server.js', context)
    if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true }
    if (specifier === '@/lib/spotify') return { url: 'data:text/javascript,' + encodeURIComponent('export const isSpotifyConfigured = false; export const getArtist = async () => { throw new Error() }'), shortCircuit: true }
    return next(specifier, context)
  },
})

const { parseManifest, EXAMPLE_MANIFEST } = await import('../../lib/show-import/contract.ts')
const review = await import('../../lib/show-import/review.ts')
const flow = await import('../../lib/show-import/review-state.ts')
const form = await import('../../lib/show-import/editor-draft.ts')
const recovery = await import('../../lib/show-import/recovery.ts')
const { buildPackage } = await import('../../lib/show-import/export.ts')
const { packageFileName } = await import('../../lib/show-import/package-words.ts')
const { batchSchema } = await import('../../lib/show-import/batch.server.ts')
const { buildUpdate } = await import('../../lib/show-import/enrichment.ts')
const { toEditorArtist } = await import('../../lib/show-editor/draft.ts')

const id = (n) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOW = new Date('2027-01-05T12:00:00Z')
const open = (manifest) => { const parsed = parseManifest(JSON.stringify(manifest)); assert.equal(parsed.ok, true, JSON.stringify(parsed.issues)); return parsed.manifest }
const nothing = (manifest, more = {}) => ({
  venues: Object.fromEntries(manifest.venues.map(({ ref }) => [ref, []])), groups: Object.fromEntries((manifest.groups ?? []).map(({ ref }) => [ref, []])),
  artists: Object.fromEntries(manifest.artists.map(({ ref }) => [ref, { candidates: [], spotify: null }])), shows: [], ...more,
})
const start = (manifest = EXAMPLE_MANIFEST, more) => { const opened = open(manifest); return flow.startReview(opened, nothing(opened, more)) }
const context = (state) => flow.reviewContext(state, new Map(), NOW)
const show = (state, name) => context(state).shows.find(({ import_id }) => import_id === name)
const decidedAll = (state) => flow.createWithoutSpotify(flow.acceptSuggestions(state), state.manifest.artists.map(({ ref }) => ref))

// ---- The review --------------------------------------------------------------------------------------------------------------

test('Every show of a package is chosen from the start, and none is ready before its artists are decided', () => {
  const state = start()
  assert.ok(state.shows.every(({ selected }) => selected))
  assert.deepEqual(flow.planShows(context(state), state.matches).map(({ ready }) => ready), [false, false, false, false])
  const done = decidedAll(state)
  const plans = flow.planShows(context(done), done.matches)
  assert.deepEqual(plans.map(({ do: what, ready }) => [what, ready]), [['create', true], ['create', true], ['create', true], ['create', false]], 'the show without a time waits')
  assert.deepEqual(flow.planWords(plans[3]).map(({ text, tone }) => [text, tone]), [['No start time', 'wrong'], ['Note from the package', 'open']])
  const { creates, open: waiting } = flow.chosen(plans)
  assert.deepEqual([creates.length, waiting], [3, 1])
  const batch = review.buildBatch(flow.createContext(context(done), plans), new Map())
  assert.deepEqual(batch.shows.map(({ import_id }) => import_id), ['show-001', 'fest-day-1', 'fest-day-2'], 'what is still open stays out')
  assert.deepEqual(batchSchema.safeParse(batch).error?.issues ?? [], [], 'the server reads what the review sends')
  assert.deepEqual(batch.shows[1].lineup.map(({ artist, starts, b2b, set_label }) => [artist, starts, b2b, set_label]),
    [['example-headliner', '2027-06-12T21:30', null, null], ['example-headliner', '2027-06-13T00:30', 1, 'Late set'], ['local-opener', null, 1, null]])
  assert.deepEqual(batch.shows.map(({ presales }) => presales.length), [0, 0, 0], 'a presale stays off until it is ticked')
})

test('A ticked presale goes along; its code only when it may be shared', () => {
  const manifest = structuredClone(EXAMPLE_MANIFEST)
  manifest.shows[0].presales[0].code = 'HARBOR'
  const done = decidedAll(start(manifest))
  const sent = (patch) => {
    const state = flow.changeShow(done, 'show-001', { presales: [{ ...show(done, 'show-001').presales[0], ...patch }] })
    return review.buildBatch(context(state), new Map()).shows[0].presales
  }
  assert.deepEqual(sent({}), [])
  assert.deepEqual(sent({ selected: true }).map(({ code, shareable, time_zone }) => [code, shareable, time_zone]), [[null, false, 'America/New_York']])
  assert.deepEqual(sent({ selected: true, shareable: true }).map(({ code }) => code), ['HARBOR'])
})

const stored = (over = {}) => ({
  id: id(1), slug: 'spring', title: 'The Example Headliners: Spring Tour', date: '2027-04-10', time_local: '19:30', venue: 'Harbor Hall', city: 'Boston', venue_id: id(9), poster_url: null, group_name: null,
  artists: [{ name: 'The Example Headliners', artist_id: null, billing: 'Headliner', entry_id: id(20) }],
  enrichment: { date_time: '2027-04-10T23:30:00+00:00', series_id: null, lineup_revision: 2, ticket_url: null, ticket_provider: null, google_photos_url: null, zone: 'America/New_York', schedule: [], presales: [] }, ...over,
})
const harbor = { id: id(9), name: 'Harbor Hall', city: 'Boston', address: null, slug: null, region: null, country: 'US', time_zone: null, aliases: [], reason: 'exact' }

test('The show there is already becomes an update by itself: empty fields are filled, everything else waits, nothing is overwritten', () => {
  const state = flow.acceptSuggestions(start(EXAMPLE_MANIFEST, { venues: { 'harbor-hall': [harbor], lakeside: [] }, shows: [stored()] }))
  const [plan] = flow.planShows(context(state), state.matches)
  assert.deepEqual([plan.do, plan.suggested, plan.target.id], ['update', true, id(1)])
  assert.deepEqual(plan.approved.filter((key) => key.startsWith('ticket')), ['ticket_url', 'ticket_provider'])
  const kept = { ...stored().enrichment, ticket_url: 'https://tickets.example.com/own', ticket_provider: 'dice' }
  const held = flow.acceptSuggestions(start(EXAMPLE_MANIFEST, { venues: { 'harbor-hall': [harbor], lakeside: [] }, shows: [stored({ enrichment: kept })] }))
  const [other] = flow.planShows(context(held), held.matches)
  assert.deepEqual(other.approved.filter((key) => key.startsWith('ticket')), [], 'a stored value is replaced only when it is ticked')
  const update = buildUpdate(context(held), other.show, other.target, other.proposals.filter(({ key }) => other.approved.includes(key)), new Map())
  assert.deepEqual(update?.patch ?? {}, {})
  // "Not that show" makes it a new one again, and then the duplicate rule stops it.
  const denied = flow.planShows(context(state), new Map([['show-001', null]]))[0]
  assert.deepEqual([denied.do, denied.ready, denied.assessment.status], ['create', false, 'blocked'])
})

test('Two entries cannot update one show, and a past show keeps its lineup and timetable', () => {
  const manifest = structuredClone(EXAMPLE_MANIFEST)
  manifest.shows = [manifest.shows[0], { ...manifest.shows[0], import_id: 'again', title: 'Another title', ticket_url: 'https://www.ticketmaster.com/event/two' }]
  const state = flow.acceptSuggestions(start(manifest, { venues: { 'harbor-hall': [harbor], lakeside: [] }, shows: [stored()] }))
  const both = new Map(['show-001', 'again'].map((name) => [name, { targetId: id(1), approved: ['ticket_url'], flagsChecked: false }]))
  assert.deepEqual(flow.planShows(context(state), both).map(({ twice, ready }) => [twice, ready]), [[true, false], [true, false]])
  const later = { ...context(state), now: new Date('2027-05-01T12:00:00Z') }
  assert.deepEqual([...new Set(flow.planShows(later, both)[0].proposals.map(({ kind }) => kind))].sort(), ['ticket_provider', 'ticket_url'])
})

test('Comparing again keeps the decisions and the records that were found by searching', () => {
  let state = start()
  state = flow.pickRecord(state, 'venue', 'harbor-hall', { ...harbor, reason: 'picked' })
  state = flow.decide(state, 'artist', 'local-opener', { mode: 'unlinked' })
  const again = flow.startReview(state.manifest, nothing(state.manifest), state)
  assert.deepEqual(again.entities.get('venue:harbor-hall').resolution, { mode: 'existing', id: id(9) })
  assert.equal(review.effectiveVenue(context(again), 'harbor-hall').id, id(9), 'the picked venue is still known')
  assert.equal(again.entities.get('artist:local-opener').resolution.mode, 'unlinked')
})

test('A venue that exists keeps its time zone, whatever the package or an old answer says, and the summary can name it', () => {
  const state = flow.pickRecord(start(), 'venue', 'harbor-hall', harbor)
  const changes = review.detailChanges(context(state), { venues: ['harbor-hall'], artists: [] })
  assert.deepEqual(changes.map(({ field, type }) => [field, type]), [['region', 'fill']])
  assert.equal(review.effectiveVenue(context(state), 'harbor-hall').zone, null)
  const ticked = { ...state, details: new Map([['venue:harbor-hall:time_zone', true]]) }
  assert.equal(review.effectiveVenue(context(ticked), 'harbor-hall').zone, null, 'an answer kept by an earlier version')
  assert.deepEqual(review.keptZones(context(state), ['harbor-hall']), [], 'no zone is read as Eastern, which the package names too')
  const elsewhere = flow.pickRecord(start(), 'venue', 'harbor-hall', { ...harbor, time_zone: 'America/Chicago' })
  assert.deepEqual(review.keptZones(context(elsewhere), ['harbor-hall']), [{ name: 'Harbor Hall', asked: 'America/New_York', kept: 'America/Chicago' }])
  assert.equal(review.effectiveVenue(context(start()), 'lakeside').zone, 'America/Chicago', 'a new venue takes its own')
})

test('A venue whose clock is unknown or does not fit its city waits for an answer, which stays with the review', () => {
  const manifest = structuredClone(EXAMPLE_MANIFEST)
  const first = manifest.shows[0]
  const place = manifest.venues.find(({ ref }) => ref === first.venue)
  Object.assign(place, { city: 'Chicago', region: 'IL', country: 'US', time_zone: 'America/New_York' })
  let state = decidedAll(start(manifest))
  const words = (now) => flow.planWords(flow.planShows(context(now), now.matches)[0]).map(({ text }) => text)
  const question = () => review.zoneQuestion(state, place.ref)
  assert.deepEqual([question().why, question().zone, question().others], ['place', 'America/New_York', ['America/Chicago']])
  assert.ok(words(state).includes('Time zone to confirm'))

  const kept = flow.confirmZone(state, place.ref, question().zone)
  assert.equal(words(kept).includes('Time zone to confirm'), false)
  assert.ok(kept.asked.has(review.entityKey('venue', place.ref)), 'it stays listed, so the answer can be changed')
  assert.deepEqual(batchSchema.safeParse(review.buildBatch(context(kept), new Map())).error?.issues ?? [], [])
  assert.deepEqual(review.plannedEntities(context(kept), context(kept).shows).venues.find(({ key }) => key === place.ref).zones, { package: 'America/New_York', confirmed: 'America/New_York' })

  const store = new Map()
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) }
  recovery.saveReview(storage, 'package.zip', kept)
  const back = recovery.readSavedReview(storage).state
  assert.deepEqual([...back.zones], [[place.ref, 'America/New_York']])
  assert.deepEqual([...flow.startReview(back.manifest, nothing(back.manifest), back).zones], [[place.ref, 'America/New_York']])
  const saved = JSON.parse(store.get(recovery.REVIEW_KEY)); delete saved.zones; store.set(recovery.REVIEW_KEY, JSON.stringify(saved))
  assert.equal(recovery.readSavedReview(storage).state.zones.size, 0, 'a review of an earlier release is asked again')

  state = flow.takeZone(state, place.ref, 'America/Chicago')
  assert.equal(question(), null)
  assert.equal(review.effectiveVenue(state, place.ref).zone, 'America/Chicago')
})

test('An update that takes times of the package waits too, when the venue is on another clock than the package says', () => {
  const manifest = structuredClone(EXAMPLE_MANIFEST)
  const day = manifest.shows.find(({ lineup }) => lineup.some(({ starts }) => starts))
  const place = manifest.venues.find(({ ref }) => ref === day.venue)
  place.time_zone = 'America/Los_Angeles'
  const record = { id: id(1), name: place.name, city: place.city, address: null, slug: null, time_zone: 'America/New_York', region: null, country: null, reason: 'exact' }
  const target = { id: id(2), slug: null, title: day.title, date: day.date, time_local: day.time, venue: place.name, city: place.city, venue_id: id(1), artists: [], poster_url: null, group_name: null,
    enrichment: { date_time: `${day.date}T23:00:00Z`, series_id: null, lineup_revision: 1, ticket_url: null, ticket_provider: null, zone: 'America/New_York' } }
  const opened = open(manifest)
  const found = nothing(opened, { shows: [target] })
  found.venues[place.ref] = [record]
  let state = decidedAll(flow.startReview(opened, found))
  state = { ...state, matches: new Map([[day.import_id, { targetId: id(2), approved: [], flagsChecked: true }]]) }
  const plan = () => flow.planShows(context(state), state.matches).find(({ show: one }) => one.import_id === day.import_id)
  assert.deepEqual([plan().do, plan().ready, flow.planWords(plan())[0].text], ['update', false, 'Time zone to confirm'])
  state = flow.confirmZone(state, place.ref, 'America/New_York')
  assert.deepEqual([plan().ready, plan().zoneOpen], [true, false])
})

test('Clocks that do not exist, sets on the wrong day and presales in the past are named', () => {
  const manifest = structuredClone(EXAMPLE_MANIFEST)
  manifest.shows[1].lineup[1].starts = '2027-06-12T00:30'
  manifest.shows[2] = { ...manifest.shows[2], date: '2027-03-14', time: '02:30', group: undefined }
  manifest.shows[0].presales[0].starts = '2026-02-03T10:00'
  const state = decidedAll(start(manifest))
  const issues = (name) => review.assessShow(context(state), show(state, name)).issues.map(({ level, message }) => `${level}: ${message}`).join('\n')
  assert.match(issues('fest-day-1'), /review: The Example Headliners: the set is long before the show/)
  assert.match(issues('fest-day-2'), /error: Time: the clocks change that night, and this time does not exist/)
  assert.deepEqual(flow.planShows(context(state), state.matches)[0].presales, [], 'a presale that has started is not offered')
})

// ---- The shared show form ----------------------------------------------------------------------------------------------------

const edit = (state, name, change, { notes = form.emptyNotes(), extras } = {}) => {
  const ctx = context(state)
  const own = show(state, name)
  const before = form.toEditorDraft(ctx, own)
  return form.applyEditorDraft(state, ctx, own, before, change(before), notes, { ...form.extrasOf(own), ...extras })
}

test('Opening a package show in the form and saving it changes nothing', () => {
  const state = decidedAll(start())
  for (const { import_id } of state.shows) {
    const after = edit(state, import_id, (draft) => draft)
    assert.deepEqual(after.show, show(state, import_id), import_id)
    assert.deepEqual(after.state.manifest, state.manifest)
    assert.deepEqual([...after.state.entities], [...state.entities])
  }
})

test('A changed title, lineup order, billing and set time reach the review; sets stay in the night of the show', () => {
  const state = decidedAll(start())
  const { show: day } = edit(state, 'fest-day-1', (draft) => ({ ...draft, title: 'Lakeside: Saturday', lineup: [{ ...draft.lineup[2], position: 'Support' }, { ...draft.lineup[0], start: '01:15', end: '02:00' }, draft.lineup[1]] }))
  assert.equal(day.title, 'Lakeside: Saturday')
  assert.equal(day.edited, true)
  assert.deepEqual(day.lineup.map(({ artist, billing, starts, ends, stage }) => [artist, billing, starts, ends, stage]), [
    ['local-opener', 'support', '', '', ''], ['example-headliner', 'headliner', '2027-06-13T01:15', '2027-06-13T02:00', 'Main'], ['example-headliner', 'headliner', '2027-06-13T00:30', '', 'Tent'],
  ])
})

test('Another date moves the sets and the doors with the show', () => {
  const state = decidedAll(start())
  const { show: moved } = edit(state, 'fest-day-1', (draft) => ({ ...draft, date: '2027-06-19' }))
  assert.deepEqual(moved.lineup.map(({ starts }) => starts), ['2027-06-19T21:30', '2027-06-20T00:30', ''])
  assert.deepEqual(edit(state, 'show-001', (draft) => ({ ...draft, date: '2027-04-11' })).show.schedule.map(({ starts }) => starts), ['2027-04-11T18:30'])
})

test('Sets written on the wrong day go to the night of the show, or stay as written', () => {
  const manifest = structuredClone(EXAMPLE_MANIFEST)
  manifest.shows[1].lineup[1].starts = '2027-06-12T00:30'
  const state = decidedAll(start(manifest))
  assert.equal(edit(state, 'fest-day-1', (d) => d, { extras: { early: 'night' } }).show.lineup[1].starts, '2027-06-13T00:30')
  const kept = edit(state, 'fest-day-1', (d) => d, { extras: { early: 'written' } }).show
  assert.deepEqual([kept.lineup[1].starts, kept.times_checked], ['2027-06-12T00:30', true])
})

test('An artist and a venue added in the form exist in the review only; one found by searching is linked for this show', () => {
  const state = decidedAll(start())
  const notes = form.emptyNotes()
  notes.artists.set('added-1', { ref: 'added-1', name: 'Late Addition', note: 'UK', spotify: { id: 'S'.repeat(22), name: 'Late Addition', image: null } })
  notes.artists.set('added-2', { ref: 'added-2', name: 'Never Used', note: '', spotify: null })
  notes.venues.set('added-1', { name: 'Pier Six', city: 'Baltimore', region: 'MD', country: 'US', time_zone: 'America/New_York', address: '' })
  notes.knownArtists.set(id(3), { id: id(3), artist_name: 'Known Act', disambiguation: null, spotify_id: null, slug: null, image_url: null })
  const row = (artist, artist_id) => toEditorArtist({ artist, position: 'Support', artist_id, spotify_id: '', spotify_url: '' })
  const { state: next, show: changed } = edit(state, 'show-001', (draft) => ({ ...draft, venue: form.newVenueChoice('added-1', notes.venues.get('added-1')), lineup: [...draft.lineup, row('Late Addition', form.packageId('added-1')), row('Known Act', id(3)), row('Just A Name', null)] }), { notes })
  assert.equal(changed.venue, 'added-1')
  assert.deepEqual(changed.lineup.slice(2).map(({ artist }) => next.entities.get(`artist:${artist}`).resolution.mode), ['spotify', 'existing', 'unlinked'])
  assert.equal(next.manifest.artists.some(({ name }) => name === 'Never Used'), false, 'what the form noted but did not use is dropped')
  assert.deepEqual(next.manifest.artists.find(({ ref }) => ref === 'added-1'), { ref: 'added-1', name: 'Late Addition', disambiguation: 'UK' })
  assert.equal(next.shows.find(({ import_id }) => import_id === 'fest-day-1').venue, 'lakeside', 'the other shows keep their venue')
  open(next.manifest)
  const batch = review.buildBatch(context({ ...next, shows: next.shows.map((item) => ({ ...item, selected: item.import_id === 'show-001' })) }), new Map())
  assert.deepEqual(batch.venues.map(({ create }) => create.name), ['Pier Six'])
  assert.deepEqual(batchSchema.safeParse(batch).error?.issues ?? [], [])
  assert.deepEqual(state.manifest, open(EXAMPLE_MANIFEST), 'the review the form was opened from is untouched')
})

test('An undecided artist or venue of the package is decided for every show that names it', () => {
  const state = flow.startReview(open(EXAMPLE_MANIFEST), nothing(EXAMPLE_MANIFEST, { venues: { 'harbor-hall': [{ ...harbor, reason: 'similar' }], lakeside: [] } }))
  const notes = form.emptyNotes()
  notes.knownVenues.set(id(9), harbor)
  const { state: next } = edit(state, 'show-001', (draft) => {
    assert.equal(draft.venue.kind, 'text')
    return { ...draft, venue: { kind: 'linked', id: id(9), name: 'Harbor Hall', city: 'Boston', time_zone: null }, lineup: draft.lineup.map((entry, i) => (i ? entry : { ...entry, artist_id: id(3) })) }
  }, { notes })
  assert.deepEqual([next.entities.get('venue:harbor-hall').resolution, next.entities.get('artist:example-headliner').resolution], [{ mode: 'existing', id: id(9) }, { mode: 'existing', id: id(3) }])
  assert.equal(show(next, 'show-004').venue, 'harbor-hall')
})

test('A version 1 time follows the clock of a venue chosen in the form, until a time is typed', () => {
  const manifest = { schema_version: 1, venues: [{ ref: 'v', name: 'Old Hall', city: 'Somewhere' }], artists: [{ ref: 'a', name: 'Act' }], shows: [{ import_id: 's', title: 'An Evening', date: '2027-04-10', time: '21:00', venue: 'v', lineup: [{ artist: 'a', billing: 'headliner' }] }] }
  const state = decidedAll(start(manifest))
  const before = form.toEditorDraft(context(state), show(state, 's'))
  const chosen = { ...before, venue: { kind: 'linked', id: id(8), name: 'Chicago Hall', city: 'Chicago', time_zone: 'America/Chicago' } }
  const followed = form.followVenue(show(state, 's'), before, chosen)
  assert.deepEqual([followed.date, followed.time], ['2027-04-10', '20:00'], '9 PM Eastern is 8 PM in Chicago')
  assert.equal(form.followVenue(show(state, 's'), before, { ...chosen, time: '19:00' }).time, '19:00', 'a typed time stays')
  const notes = form.emptyNotes()
  const saved = edit(state, 's', () => followed, { notes })
  assert.deepEqual([show(saved.state, 's').time, saved.show.package_clock], ['20:00', { date: '2027-04-10', time: '21:00' }])
  assert.equal(edit(state, 's', () => ({ ...followed, time: '19:00' }), { notes }).show.package_clock, null)
})

// ---- After a reload ----------------------------------------------------------------------------------------------------------

const memory = () => { const kept = new Map(); return { kept, getItem: (key) => kept.get(key) ?? null, setItem: (key, text) => { kept.set(key, text) }, removeItem: (key) => { kept.delete(key) } } }

test('An unfinished review comes back with its decisions, edits, picked records and answers', () => {
  let state = decidedAll(start())
  state = flow.pickRecord(state, 'venue', 'harbor-hall', { ...harbor, reason: 'picked' })
  state = edit(state, 'show-001', (draft) => ({ ...draft, title: 'Spring, edited' })).state
  state = { ...flow.changeShow(state, 'fest-day-2', { selected: false, poster: 'file:1' }), matches: new Map([['show-004', null]]), details: new Map([['venue:harbor-hall:time_zone', true]]) }
  const store = memory()
  recovery.saveReview(store, 'package.zip', state, 1_000_000)
  const back = recovery.readSavedReview(store, 1_000_000 + 86_400_000)
  assert.equal(back.name, 'package.zip')
  const again = flow.startReview(back.state.manifest, nothing(back.state.manifest), back.state)
  assert.equal(show(again, 'show-001').title, 'Spring, edited')
  assert.deepEqual([show(again, 'fest-day-2').selected, show(again, 'fest-day-2').poster], [false, 'posters/lakeside-fest.png'], 'an image chosen here falls back to the one of the package')
  assert.equal(review.effectiveVenue(context(again), 'harbor-hall').id, id(9))
  assert.deepEqual([[...again.matches], [...again.details]], [[['show-004', null]], [['venue:harbor-hall:time_zone', true]]])
  assert.deepEqual([...again.entities].map(([key, entry]) => [key, entry.resolution]), [...state.entities].map(([key, entry]) => [key, entry.resolution]))
})

test('A review that is too old, damaged or from another version is dropped, and a full storage is no error', () => {
  const store = memory()
  recovery.saveReview(store, 'a', start(), 0)
  assert.equal(recovery.readSavedReview(store, 8 * 86_400_000), null)
  assert.equal(store.kept.size, 0)
  for (const text of ['{', '{"v":2}', '{"v":1,"at":1,"manifest":{}}', '[]']) { store.kept.set(recovery.REVIEW_KEY, text); assert.equal(recovery.readSavedReview(store, 2), null, text); assert.equal(store.kept.size, 0) }
  const full = { ...memory(), setItem: () => { throw new Error('QuotaExceededError') } }
  recovery.saveReview(full, 'a', start())
  recovery.saveReview(null, 'a', start())
  assert.equal(recovery.readSavedReview(null), null)
  assert.equal(recovery.samePackage(EXAMPLE_MANIFEST, structuredClone(EXAMPLE_MANIFEST)), true)
  assert.equal(recovery.samePackage(EXAMPLE_MANIFEST, { ...EXAMPLE_MANIFEST, shows: EXAMPLE_MANIFEST.shows.slice(1) }), false)
})

// ---- Shows as a package --------------------------------------------------------------------------------------------------------

const place = { id: id(40), name: 'Lakeside Grounds', city: 'Chicago', address: '1 Lake Road', region: 'IL', country: 'US', time_zone: 'America/Chicago' }
const act = (n, name, over = {}) => ({ id: id(50 + n), artist_name: name, spotify_id: null, apple_music_url: null, soundcloud_url: null, disambiguation: null, ...over })
const line = (slot, name, billing, artist, over = {}) => ({ id: id(60 + slot), slot, billed_name: name, billing, set_tag: null, b2b_group: null, artist, ...over })
const rowOf = (over = {}) => ({ title: 'Tiësto: Prismatic', date_time: '2027-06-12T20:00:00+00:00', city: 'Chicago', venue: 'Lakeside Grounds', ticket_url: 'https://www.ticketmaster.com/event/1', ticket_provider: 'ticketmaster',
  notes: 'All ages', poster_url: 'https://store.example/posters/abc.PNG?v=1', google_photos_url: null, place, group: { id: id(70), name: 'Lakeside Fest', type: 'festival', description: null },
  lineup: [line(2, 'Opener Live', 'Support', act(2, 'Opener', { disambiguation: 'UK', soundcloud_url: 'https://soundcloud.com/opener' }), { b2b_group: 1 }), line(1, 'Headline', 'Headliner', act(1, 'Headline', { spotify_id: 'A'.repeat(22) })), line(3, 'Home Act', 'Local', null, { b2b_group: 1, set_tag: 'Sunset' })],
  items: [{ kind: 'set', label: null, entry_id: id(61), stage: 'Main', starts_at: '2027-06-13T05:30:00+00:00', ends_at: null }, { kind: 'set', label: null, entry_id: id(61), stage: null, starts_at: '2027-06-13T01:00:00+00:00', ends_at: '2027-06-13T02:00:00+00:00' }, { kind: 'doors', label: 'Doors', entry_id: null, stage: null, starts_at: '2027-06-12T19:00:00+00:00', ends_at: null }], ...over })

test('Exported shows are a package the importer reads: venue clocks, every set, groups, links; no ids and no presales', () => {
  const manifest = buildPackage([rowOf(), rowOf({ title: 'Second Day', date_time: '2027-06-13T20:00:00+00:00', items: [] })])
  open(manifest)
  const [one, two] = manifest.shows
  assert.deepEqual([manifest.schema_version, one.date, one.time, one.poster, two.poster], [2, '2027-06-12', '15:00', 'posters/tiesto-prismatic.png', 'posters/tiesto-prismatic.png'], 'one image is one file')
  assert.deepEqual(one.lineup.map(({ billing, starts, ends, stage, b2b, set_label, billed_name }) => [billing, starts, ends, stage, b2b, set_label, billed_name]), [
    ['headliner', '2027-06-12T20:00', '2027-06-12T21:00', undefined, undefined, undefined, undefined], ['headliner', '2027-06-13T00:30', undefined, 'Main', undefined, undefined, undefined],
    ['support', undefined, undefined, undefined, 1, undefined, 'Opener Live'], ['local', undefined, undefined, undefined, 1, 'Sunset', undefined],
  ])
  assert.deepEqual(one.schedule, [{ kind: 'doors', label: 'Doors', starts: '2027-06-12T14:00' }])
  assert.deepEqual([manifest.venues.length, manifest.artists.length, manifest.groups.length], [1, 3, 1])
  const text = JSON.stringify(manifest)
  assert.equal(text.includes('c0000000-'), false, 'no record id leaves')
  assert.ok(manifest.shows.every((item) => !('presales' in item)))
  // And back: the start is the same instant.
  const state = decidedAll(start(manifest))
  const batch = review.buildBatch(context(state), new Map())
  assert.deepEqual([batch.shows[0].date, batch.shows[0].time, batch.shows[0].zone], ['2027-06-12', '15:00', 'America/Chicago'])
})

test('A show without a venue record, group or poster is exported; a venue without a zone outside Eastern time carries a note; a long lineup is cut with one', () => {
  const bare = buildPackage([rowOf({ place: null, group: null, poster_url: null, lineup: [], items: [], venue: 'Harbor Hall', city: 'Boston' })])
  assert.deepEqual([bare.venues[0].name, bare.groups, bare.shows[0].poster, bare.shows[0].review_flags, bare.shows[0].time], ['Harbor Hall', undefined, undefined, undefined, '16:00'])
  assert.match(buildPackage([rowOf({ place: { ...place, time_zone: null, city: 'Chicago, IL' } })]).shows[0].review_flags[0], /Eastern Time/)
  const many = buildPackage([rowOf({ items: [], lineup: Array.from({ length: 230 }, (_, i) => line(i, `Act ${i}`, 'Support', null)) })])
  assert.equal(many.shows[0].lineup.length, 200)
  assert.match(many.shows[0].review_flags[0], /230 entries/)
  assert.deepEqual([packageFileName(['A/B: "C"?'], '2027-01-05'), packageFileName(['a', 'b'], '2027-01-05')], ['show-a-b-c.json', 'show-package-2027-01-05.json'])
})
