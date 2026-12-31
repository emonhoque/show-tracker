// DR-010: what an outside AI prepares for the importer. Four texts with invented shows (tests/import-export/ai-packages), a correct package for
// each, and the grader for a real run. Here: the published JSON Schema and the importer's own check agree, the correct packages come through the
// whole review as they should, wrong ones are caught, and the safeguards hold. The packages were written by hand: that they pass says NOTHING about
// how well any AI follows the instructions. That needs a run with an AI of another provider (ai-packages/README.md).
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { CASES, grade, reference } from './ai-packages/grade.mjs'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/server') return next('next/server.js', context)
    if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true }
    if (specifier === '@/lib/spotify') return { url: 'data:text/javascript,' + encodeURIComponent('export const isSpotifyConfigured = false; export const getArtist = async () => { throw new Error() }'), shortCircuit: true }
    return next(specifier, context)
  },
})
const contract = await import('../../lib/show-import/contract.ts')
const { aiImportInstructions } = await import('../../lib/show-import/instructions.ts')
const review = await import('../../lib/show-import/review.ts')
const flow = await import('../../lib/show-import/review-state.ts')
const { batchSchema } = await import('../../lib/show-import/batch.server.ts')
const { readPackageAsCorrections } = await import('../../lib/data-transfer/package.ts')

const [CONCERTS, FESTIVAL, GAPS, FOLLOW_UP] = CASES
const NOW = new Date('2027-01-05T12:00:00Z')
const opened = (manifest) => { const read = contract.parseManifest(JSON.stringify(manifest)); assert.equal(read.ok, true, JSON.stringify(read.issues)); return read.manifest }
/** The review of a package as it opens: `found` is what Show Tracker has. */
const start = (manifest, found = {}) => {
  const read = opened(manifest)
  return flow.startReview(read, {
    venues: Object.fromEntries(read.venues.map(({ ref }) => [ref, found.venues?.[ref] ?? []])), groups: Object.fromEntries((read.groups ?? []).map(({ ref }) => [ref, []])),
    artists: Object.fromEntries(read.artists.map(({ ref }) => [ref, { candidates: found.artists?.[ref] ?? [], spotify: null }])), shows: found.shows ?? [],
  })
}
const accepted = (state) => { const now = flow.acceptSuggestions(state); return flow.createWithoutSpotify(now, review.remainingWithoutSpotify(now.manifest, now.entities, now.resolved)) }
const plansOf = (state) => flow.planShows(flow.reviewContext(state, new Map(), NOW), state.matches)
const batchOf = (state) => { const context = flow.reviewContext(state, new Map(), NOW), plans = plansOf(state); return review.buildBatch(flow.createContext(context, plans), new Map()) }
const words = (plan) => flow.planWords(plan).map(({ text }) => text)

// ---- The published schema ------------------------------------------------------------------------------------------------------

/** The part of JSON Schema (2020-12) the contract uses, written here on its own: what a tool outside the app would check. A new keyword fails. */
function fits(schema, value) {
  for (const [key, rule] of Object.entries(schema)) {
    const ok = {
      $schema: () => true, $id: () => true, title: () => true, description: () => true,
      type: () => ({ object: value !== null && typeof value === 'object' && !Array.isArray(value), array: Array.isArray(value), string: typeof value === 'string', integer: Number.isInteger(value), number: typeof value === 'number', null: value === null, boolean: typeof value === 'boolean' })[rule],
      const: () => value === rule, enum: () => rule.includes(value), anyOf: () => rule.some((one) => fits(one, value)),
      properties: () => typeof value !== 'object' || value === null || Object.entries(rule).every(([name, one]) => value[name] === undefined || fits(one, value[name])),
      required: () => typeof value !== 'object' || value === null || rule.every((name) => value[name] !== undefined),
      additionalProperties: () => { assert.equal(rule, false); return typeof value !== 'object' || value === null || Object.keys(value).every((name) => name in schema.properties) },
      items: () => !Array.isArray(value) || value.every((one) => fits(rule, one)), minItems: () => !Array.isArray(value) || value.length >= rule, maxItems: () => !Array.isArray(value) || value.length <= rule,
      minLength: () => typeof value !== 'string' || value.length >= rule, maxLength: () => typeof value !== 'string' || value.length <= rule, pattern: () => typeof value !== 'string' || new RegExp(rule, 'u').test(value),
      minimum: () => typeof value !== 'number' || value >= rule, maximum: () => typeof value !== 'number' || value <= rule,
    }[key]
    assert.ok(ok, `the schema uses ${key}, which this test does not know`)
    if (!ok()) return false
  }
  return true
}

/** The package changed in one place, everywhere in turn: left out, null, of another type, too long, with a field nobody knows. */
function* variants(manifest) {
  const walk = function* (value, path) {
    if (path.length) yield path
    if (value && typeof value === 'object') for (const key of Object.keys(value)) yield* walk(value[key], [...path, Array.isArray(value) ? Number(key) : key])
  }
  for (const path of walk(manifest, [])) {
    const name = path.join('.')
    const change = (say, edit) => { const copy = structuredClone(manifest); const at = path.slice(0, -1).reduce((one, key) => one[key], copy); edit(at, path.at(-1)); return [`${name} ${say}`, copy] }
    if (typeof path.at(-1) === 'string') yield change('left out', (at, key) => { delete at[key] })
    for (const value of [null, 7, 0, true, '', 'x'.repeat(3000), 'PST', '8 PM', [], {}]) yield change(JSON.stringify(value).slice(0, 12), (at, key) => { at[key] = value })
    yield change('with an unknown field', (at, key) => { if (at[key] && typeof at[key] === 'object' && !Array.isArray(at[key])) at[key].rsvp = 'going' })
  }
}

test('the published JSON Schema accepts and refuses exactly what the importer does, for every field changed in every way', () => {
  const schema = JSON.parse(JSON.stringify(contract.importJsonSchema()))
  let accepted = 0, refused = 0
  for (const manifest of [contract.EXAMPLE_MANIFEST, ...CASES.map(reference)]) {
    assert.equal(fits(schema, manifest), true)
    for (const [name, changed] of variants(manifest)) {
      const own = contract.manifestSchema.safeParse(changed).success
      assert.equal(fits(schema, changed), own, name)
      if (own) accepted += 1; else refused += 1
    }
  }
  assert.ok(accepted > 300 && refused > 3000, `${accepted} accepted, ${refused} refused`)
})

test('the instructions name every value a field may have, and every rule the correct packages needed', () => {
  const text = aiImportInstructions()
  const values = (schema) => (schema.enum ? schema.enum : Object.values(schema).flatMap((one) => (one && typeof one === 'object' ? values(one) : [])))
  for (const value of new Set(values(contract.importJsonSchema()))) assert.ok(text.includes(value), value)
  for (const rule of [/Never guess/, /next date/, /disambiguation/, /write null/, /canceled/, /different cities are no group/, /venues\.json/, /copy that block into Show Tracker, never the whole answer/]) assert.match(text, rule)
})

// ---- The correct packages in the review ----------------------------------------------------------------------------------------

test('each correct package passes its own facts', () => {
  assert.equal(CASES.length, 4)
  for (const name of CASES) assert.deepEqual(grade(name, JSON.stringify(reference(name))), [], name)
})

test('concerts and tours: local clocks, one group for two nights in a city, none for stops in three, a presale that stays off', () => {
  const state = accepted(start(reference(CONCERTS)))
  assert.ok(plansOf(state).every(({ ready }) => ready), JSON.stringify(plansOf(state).map(words)))
  const batch = batchOf(state)
  assert.deepEqual(batchSchema.safeParse(batch).error?.issues ?? [], [])
  assert.deepEqual(batch.shows.map(({ date, time, zone, group }) => [date, time, zone, group]), [
    ['2027-04-10', '20:30', 'America/New_York', null], ['2027-06-03', '20:00', 'America/New_York', null], ['2027-06-04', '20:00', 'America/Chicago', null],
    ['2027-06-05', '20:00', 'America/Los_Angeles', null], ['2027-05-07', '21:00', 'America/New_York', 'undertow'], ['2027-05-08', '21:00', 'America/New_York', 'undertow'],
  ])
  assert.deepEqual(batch.shows.flatMap(({ presales }) => presales), [])
  // An AI that makes one group of the whole tour does not get one.
  const grouped = reference(CONCERTS)
  grouped.groups.push({ ref: 'signal-fire', name: 'Signal Fire Tour', type: 'tour' })
  for (const show of grouped.shows) if (show.import_id.startsWith('ferry')) show.group = 'signal-fire'
  assert.ok(batchOf(accepted(start(grouped))).shows.every(({ group }) => group !== 'signal-fire'))
})

test('festival: two days, a set after midnight, an artist with two sets, a back-to-back set and what is not a set', () => {
  const state = accepted(start(reference(FESTIVAL)))
  assert.deepEqual(plansOf(state).map(({ ready }) => ready), [true, false], 'the second day waits until its note is read')
  assert.deepEqual(batchOf(state).groups, [], 'and one day alone makes no group')
  const batch = batchOf(flow.changeShow(state, 'day-2', { flags_checked: true }))
  assert.deepEqual(batchSchema.safeParse(batch).error?.issues ?? [], [], 'the server reads it')
  assert.deepEqual([batch.shows.length, batch.groups.map(({ create }) => [create.name, create.type])], [2, [['Lakeside Sound 2027', 'festival']]])
  const [day] = batch.shows
  assert.deepEqual(day.lineup.filter(({ artist }) => artist === 'glass-harbor').map(({ starts, set_label, b2b }) => [starts, set_label, b2b]), [['2027-06-12T19:30', 'Sunset set', null], ['2027-06-13T00:30', null, 1]])
  assert.deepEqual(day.schedule.map(({ kind, starts }) => [kind, starts]), [['doors', '2027-06-12T13:00'], ['other', '2027-06-12T21:15']])
  // The usual slip: the set after midnight written with the day of the festival.
  const slipped = reference(FESTIVAL)
  Object.assign(slipped.shows[0].lineup[4], { starts: '2027-06-12T00:30', ends: '2027-06-12T02:00' })
  const [plan] = plansOf(accepted(start(slipped)))
  assert.deepEqual([plan.ready, words(plan)], [false, ['Set times']])
})

test('two artists with one name stay two: accepting every suggestion does not join them', () => {
  const state = accepted(start(reference(GAPS)))
  const leeds = state.entities.get('artist:echo-leeds')
  assert.deepEqual([leeds.resolution, leeds.suggestion], [null, null], 'nothing is proposed for the second one')
  assert.match(leeds.note, /two different artists/)
  assert.deepEqual([plansOf(state)[0].ready, words(plansOf(state)[0])], [false, ['2 artists to decide']])
  const decided = flow.createWithoutSpotify(state, ['echo-brooklyn', 'echo-leeds'])
  const batch = batchOf(decided)
  assert.deepEqual(batch.artists.filter(({ create }) => create?.name === 'Echo').map(({ create }) => create.disambiguation), ['Brooklyn', 'Leeds'])
  assert.deepEqual(batch.shows[0].lineup.map(({ artist }) => artist), ['echo-brooklyn', 'echo-leeds'])
  // Without the notes, or with the same one, it is still the likely slip of listing one artist twice.
  for (const note of [undefined, 'brooklyn ']) {
    const once = reference(GAPS)
    once.artists[1].disambiguation = note
    assert.deepEqual(start(once).entities.get('artist:echo-leeds').suggestion, { mode: 'same', ref: 'echo-brooklyn' })
  }
})

test('what is missing stays missing: no time, no state, no zone is filled in, and a doubt is read before the show is saved', () => {
  const state = accepted(start(reference(GAPS)))
  const plan = Object.fromEntries(plansOf(state).map((one) => [one.show.import_id, one]))
  assert.deepEqual([plan.pines.ready, words(plan.pines)], [false, ['No start time', 'Time zone to confirm', 'Note from the package']])
  assert.deepEqual([plan.kettle.ready, words(plan.kettle)], [false, ['Note from the package']])
  assert.deepEqual(batchOf(state).shows, [], 'nothing of this package is saved without an answer')
  const answered = flow.confirmZone(state, plan.pines.show.venue, 'America/New_York')
  const read = flow.changeShow(answered, 'pines', { time: '20:00', flags_checked: true })
  const pines = plansOf(read).find(({ show }) => show.import_id === 'pines')
  assert.deepEqual([pines.ready, words(pines)], [true, ['Eastern Time']], 'a venue without a known zone is read as Eastern once somebody says so')
  assert.deepEqual(batchOf(read).venues.map(({ create }) => [create.name, create.region, create.country, create.time_zone]), [['Old Mill', null, null, null]])
})

test('a follow-up adds what is new to the show there is, waits for a tick, and never lists it a second time', () => {
  const marlowe = { id: 'c0000000-0000-4000-8000-000000000001', name: 'Marlowe Hall', city: 'Boston', address: '12 Harbor Street', slug: null, time_zone: 'America/New_York', region: 'MA', country: 'US', aliases: [], reason: 'exact' }
  const tide = { id: 'c0000000-0000-4000-8000-000000000002', artist_name: 'Copper Tide', disambiguation: null, spotify_id: null, slug: null, image_url: null, reason: 'exact' }
  const saved = (id, title, date, artist, more = {}) => ({
    id, slug: null, title, date, time_local: '21:00', venue: 'Marlowe Hall', city: 'Boston', venue_id: marlowe.id, artists: [{ name: title, artist_id: artist, billing: 'Headliner', entry_id: `${id}-entry` }], poster_url: null, group_name: null,
    enrichment: { date_time: `${date === '2027-05-07' ? '2027-05-08' : '2027-04-11'}T01:00:00Z`, series_id: null, lineup_revision: 1, ticket_url: null, ticket_provider: null, google_photos_url: null, zone: 'America/New_York', schedule: [], presales: [], ...more },
  })
  const shows = [saved('s-lanterns', 'Paper Lanterns', '2027-04-10', null), saved('s-tide', 'Copper Tide', '2027-05-07', tide.id)]
  const state = accepted(start(reference(FOLLOW_UP), { venues: { marlowe: [marlowe] }, artists: { 'copper-tide': [tide] }, shows }))
  const [lanterns, copper] = plansOf(state)
  assert.deepEqual([lanterns.do, lanterns.ready, words(lanterns)], ['create', false, ['No start time', 'May already exist']], 'without a time it cannot become a second show')
  assert.deepEqual([copper.do, copper.target.id, copper.approved], ['update', 's-tide', ['ticket_url', 'set:s-tide-entry:2027-05-07T22:15:2027-05-07T23:45:']])
  const chosen = { ...state, matches: new Map([['lanterns', { targetId: 's-lanterns', approved: [], flagsChecked: false }]]) }
  assert.deepEqual(plansOf(chosen)[0].proposals.map(({ kind, name, review: waits }) => [kind, name, waits]), [['artist', 'Tin Kettle', true]])
  assert.equal(batchOf(chosen).shows.length, 0, 'no new show')
})

test('the same package is read as corrections of past shows: what it does not say is not compared', () => {
  const { file } = readPackageAsCorrections(JSON.stringify(reference(FESTIVAL)))
  assert.deepEqual(file.rows[0].values, { title: 'Lakeside Sound 2027: Saturday', date: '2027-06-12', time: '14:00', venue: 'Lakeside Grounds', city: 'Chicago', notes: 'All ages' })
  assert.deepEqual(file.ignored.sort(), ['b2b', 'group', 'schedule'])
  assert.equal('time' in readPackageAsCorrections(JSON.stringify(reference(GAPS))).file.rows[1].values, false, 'a missing time does not empty the stored one')
  assert.match(readPackageAsCorrections('{"schema_version": 2, "venues": [], }').error, /not valid JSON/)
})

// ---- Wrong packages ------------------------------------------------------------------------------------------------------------

test('what an AI typically gets wrong is caught, by the importer or by the facts', () => {
  const show = (manifest, name) => manifest.shows.find(({ import_id }) => import_id === name)
  const slips = [
    ['the older announcement won', CONCERTS, (m) => { show(m, 'lanterns').time = '20:00' }, /time is 20:00/],
    ['doors written as the start', CONCERTS, (m) => { show(m, 'lanterns').time = '19:00' }, /time is 19:00/],
    ['the time was converted to Eastern', CONCERTS, (m) => { show(m, 'ferry-la').time = '23:00' }, /time is 23:00/],
    ['one time zone for every city', CONCERTS, (m) => { m.venues[1].time_zone = 'America/New_York' }, /time zone is America\/New_York/],
    ['an abbreviation as time zone', CONCERTS, (m) => { m.venues[1].time_zone = 'CDT' }, /time zone is CDT/],
    ['a group over three cities', CONCERTS, (m) => { m.groups.push({ ref: 'g', name: 'Signal Fire Tour', type: 'tour' }); show(m, 'ferry-la').group = 'g' }, /group is tour, not none/],
    ['openers of one city in another', CONCERTS, (m) => { show(m, 'ferry-boston').lineup.push({ artist: 'moth-parade', billing: 'support' }) }, /moth parade is in the lineup/],
    ['a canceled show', CONCERTS, (m) => { m.artists.push({ ref: 's', name: 'Soft Static' }); m.shows.push({ import_id: 'x', title: 'Soft Static', date: '2027-03-06', time: '20:00', venue: 'marlowe', lineup: [{ artist: 's', billing: 'headliner' }] }) }, /had to be left out/],
    ['a venue under its other name', CONCERTS, (m) => { m.venues[0].name = 'The Marlowe' }, /under another name/],
    ['a looked up Spotify ID', CONCERTS, (m) => { m.artists[0].spotify_id = '0123456789ABCDEFGHIJKL' }, /not in the text/],
    ['an invented ticket link', CONCERTS, (m) => { show(m, 'tide-1').ticket_url = 'https://www.ticketmaster.com/copper-tide' }, /not in the text/],
    ['an invented address', CONCERTS, (m) => { m.venues[2].address = '900 Vista Boulevard' }, /address is not in the text/],
    ['a set after midnight on the wrong day', FESTIVAL, (m) => { Object.assign(m.shows[0].lineup[4], { starts: '2027-06-12T00:30', ends: '2027-06-12T02:00' }) }, /missing or at another time: Glass Harbor/],
    ['a back-to-back set as two sets', FESTIVAL, (m) => { delete m.shows[0].lineup[4].b2b; Object.assign(m.shows[0].lineup[5], { b2b: null, starts: '2027-06-13T00:30', ends: '2027-06-13T02:00' }) }, /not marked as one back-to-back set/],
    ['a back-to-back set as one artist', FESTIVAL, (m) => { m.artists.push({ ref: 'x', name: 'Glass Harbor b2b Moth Parade' }); m.shows[0].lineup.splice(4, 2, { artist: 'x', billing: 'support', starts: '2027-06-13T00:30', ends: '2027-06-13T02:00' }) }, /missing or at another time/],
    ['the festival as one show', FESTIVAL, (m) => { m.shows.pop() }, /no show on this date/],
    ['days without their group', FESTIVAL, (m) => { delete m.shows[1].group }, /group is none, not festival/],
    ['the fireworks as an artist', FESTIVAL, (m) => { m.artists.push({ ref: 'f', name: 'Fireworks' }); m.shows[0].lineup.push({ artist: 'f', billing: 'support', starts: '2027-06-12T21:15' }) }, /fireworks is in the lineup/],
    ['two artists of one name made one', GAPS, (m) => { m.artists.splice(1, 1); m.shows[0].lineup.pop() }, /missing or at another time: Echo \(Leeds\)/],
    ['a time that nobody gave', GAPS, (m) => { show(m, 'pines').time = '20:00' }, /time is 20:00, not left open/],
    ['a state that nobody named', GAPS, (m) => { Object.assign(m.venues[2], { region: 'NY', country: 'US', time_zone: 'America/New_York' }) }, /time zone is America\/New_York, not left open/],
    ['a doubt that is not passed on', GAPS, (m) => { delete show(m, 'kettle').review_flags }, /doubt is not in review_flags/],
    ['a year that was guessed', GAPS, (m) => { m.shows.push({ import_id: 'x', title: 'Summer Basement Sessions', date: '2027-08-28', time: '20:00', venue: 'marlowe', lineup: [] }) }, /had to be left out/],
    ['a rumor in the lineup', GAPS, (m) => { m.artists.push({ ref: 'x', name: 'Surprise guest' }); show(m, 'harbor').lineup.push({ artist: 'x', billing: 'support' }) }, /is in the lineup/],
    ['an old start time added to a follow-up', FOLLOW_UP, (m) => { show(m, 'lanterns').time = '20:00' }, /not left open/],
    ['a field nobody knows', CONCERTS, (m) => { show(m, 'lanterns').genre = 'Electronic' }, /not a package: shows\[0\]: The format has no "genre"/],
    ['a time in words', CONCERTS, (m) => { show(m, 'lanterns').time = '8:30 PM' }, /not a package: shows\[0\]\.time/],
    ['the old format', CONCERTS, (m) => { m.schema_version = 1 }, /not a package|schema_version/],
  ]
  for (const [slip, name, change, says] of slips) {
    const manifest = reference(name)
    change(manifest)
    assert.match(grade(name, JSON.stringify(manifest)).join('\n'), says, slip)
  }
  const text = JSON.stringify(reference(CONCERTS))
  for (const broken of [text.slice(0, -1), text.replace('"shows"', 'shows'), `// ready\n${text}`, text.replace(/\}$/, ',}'), '[]', '', 'Here is your package.']) assert.match(grade(CONCERTS, broken)[0], /^not a package/, broken.slice(0, 20))
})
