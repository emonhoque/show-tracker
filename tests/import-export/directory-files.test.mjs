// Directory files (V2.2.5, DEC-951): what an export writes, how a file is read, which record a row means and what an import would change.
// Pure rules only; the database side is tests/db/features/data-transfers-database.mjs. Made-up data.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { readCsv, writeCsv } = await import('../../lib/data-transfer/csv.ts')
const { readTransferFile, writeTransferCsv, writeTransferJson, transferFileName } = await import('../../lib/data-transfer/file.ts')
const { indexRecords, matchRow } = await import('../../lib/data-transfer/match.ts')
const { isApproved, linksToCheck, planTransfer, requestChanges, startApprovals } = await import('../../lib/data-transfer/compare.ts')

const { venueNameFile } = await import('../../lib/data-transfer/venue-names.ts')

const id = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const SPOTIFY = (n) => `https://open.spotify.com/artist/${String(n).padStart(22, 'S')}`
const artist = (n, name, values = {}, extra = {}) => ({ id: id(n), slug: name.toLowerCase().replace(/\W+/g, '-') + (values.note ? `-${values.note.toLowerCase()}` : ''), name, detail: values.note ?? null,
  values: { name, note: null, spotify: null, apple_music: null, soundcloud: null, genres: [], followers: null, tracked: 'no', shows: '1', picture: null, ...values }, absent: [], ...extra })
const ARTISTS = [
  artist(1, 'Nova Lane'), artist(2, 'Low Tide', { note: 'Boston', soundcloud: 'https://soundcloud.com/lowtide' }), artist(3, 'Low Tide', { note: 'Berlin' }),
  artist(4, 'Echo Park', { spotify: SPOTIFY(4) }, { absent: ['soundcloud'] }), artist(5, 'Mira Sol', { apple_music: 'https://music.apple.com/us/artist/mira-sol/555' }),
]
const FIELDS = new Set(['name', 'note', 'spotify', 'apple_music', 'soundcloud'])
const read = (text, hint) => { const result = readTransferFile(text, hint); assert.equal(result.ok, true, result.error); return result.file }
const plan = (records, text, options = {}, kind = 'artists') => planTransfer(indexRecords(kind, records), read(text), options)
const kinds = (result) => result.changes.map((change) => `${change.name}/${change.field}:${change.kind}`)

test('CSV: quotes, line breaks, semicolons and a BOM are read; a cell that a spreadsheet would run as a formula is written harmless and read back', () => {
  const rows = [['name', 'note'], ['Nova, "Lane"', 'two\nlines'], ['=1+1', '@home'], ['-5', "'quoted'"]]
  assert.deepEqual(readCsv(writeCsv(rows)).map((row) => row.cells), rows)
  assert.doesNotMatch(writeCsv(rows), /(^|,|")[=@]/m)
  assert.deepEqual(readCsv('\uFEFFa;b\r\n1;"x;y"\r\n').map((row) => row.cells), [['a', 'b'], ['1', 'x;y']])
  assert.equal(readCsv('a,b\n"open,1'), null)
})

test('An exported file that comes back unedited changes nothing, as CSV and as JSON', () => {
  for (const text of [writeTransferCsv('artists', ARTISTS, FIELDS), writeTransferJson('artists', ARTISTS, FIELDS, new Date('2026-12-26T12:00:00Z'))]) {
    const result = plan(ARTISTS, text)
    assert.deepEqual([result.changes, result.creates, result.asks, result.left, result.unchanged, result.newer], [[], [], [], [], 5, 0])
  }
  assert.equal(transferFileName('artists', 'missing-soundcloud', 'csv', '2026-12-26'), 'show-tracker-artists-missing-soundcloud-2026-12-26.csv')
  assert.equal(transferFileName('shows', 'all', 'json', '2026-12-26'), 'show-tracker-shows-2026-12-26.json')
})

test('Files that belong elsewhere, are damaged or do not say what they list are refused with a reason', () => {
  const problem = (text) => { const result = readTransferFile(text); return result.ok ? 'ok' : result.problem }
  assert.equal(problem('{"schema_version":"1.0","shows":[]}'), 'package')
  assert.equal(problem('{"show_tracker_personal_export":{}}'), 'personal')
  assert.equal(problem('title,when\na,b'), 'kind')
  for (const text of ['', '{', '[]', 'artist_id,name\n', 'name,name,spotify\na,b,c', 'name,spotify\na,b,c', '{"show_tracker_export":{"kind":"artists","version":99},"artists":[]}']) assert.equal(problem(text), 'other', text)
  const file = read('Name;Spotify;source\nNova Lane;;web')
  assert.deepEqual([file.kind, file.ignored, file.rows[0].values], ['artists', ['source'], { name: 'Nova Lane' }])
})

test('A row is found by id, address or profile; a name only asks; ids and addresses that disagree are left out', () => {
  const index = indexRecords('artists', ARTISTS, new Map([['old-nova', id(1)]]))
  const row = (values) => read(`artist_id,slug,name,spotify,apple_music\n${values.join(',')}`).rows[0]
  const match = (...values) => { const found = matchRow(index, row(values)); return found.state === 'found' ? found.id : found.state === 'ask' ? found.candidates.length : found.state }
  assert.equal(match(id(1), '', 'Renamed', '', ''), id(1))
  assert.equal(match('', 'old-nova', '', '', ''), id(1))
  assert.equal(match('', '', 'Whatever', SPOTIFY(4), ''), id(4))
  assert.equal(match('', '', 'Whatever', '', 'https://music.apple.com/de/artist/555'), id(5))
  assert.equal(match('', '', 'Low Tide', '', ''), 2)
  assert.equal(match('', '', 'nova  lane', '', ''), 1)
  assert.equal(match('', '', 'Someone New', '', ''), 'new')
  for (const lost of [['A0', '', 'Nova Lane', '', ''], [id(99), '', 'Nova Lane', '', ''], [id(1), 'mira-sol', '', '', ''], ['', '', 'X', SPOTIFY(4), 'https://music.apple.com/us/artist/x/555']]) assert.equal(match(...lost), 'left')
})

test('Only an empty field is filled without asking; replacing, clearing and a link marked as absent need their own approval', () => {
  const result = plan(ARTISTS, `artist_id,name,note,apple_music,soundcloud,spotify
${id(1)},Nova Lane,Chicago,,https://soundcloud.com/novalane,
${id(2)},Low Tide,Boston MA,,https://soundcloud.com/lowtidemusic,
${id(4)},Echo Park,,,https://soundcloud.com/echopark,
${id(5)},Mira Sol,,[clear],,
${id(3)},[clear],,,https://soundcloud.com/lowtide,not a link`)
  assert.deepEqual(kinds(result), ['Nova Lane/note:fill', 'Nova Lane/soundcloud:fill', 'Low Tide/note:replace', 'Low Tide/soundcloud:replace', 'Echo Park/soundcloud:replace', 'Mira Sol/apple_music:clear'])
  assert.deepEqual([...startApprovals(result)], [`${id(1)}:note`, `${id(1)}:soundcloud`])
  assert.deepEqual(result.changes.filter((change) => change.alone).map((change) => change.key), [`${id(2)}:soundcloud`, `${id(4)}:soundcloud`, `${id(5)}:apple_music`])
  assert.deepEqual(result.left.map((entry) => entry.label), ['Name', 'Spotify', 'SoundCloud'])
  const request = requestChanges(result, startApprovals(result), indexRecords('artists', ARTISTS))
  assert.deepEqual(request, [{ id: id(1), row: 2, name: 'Nova Lane', values: { note: { from: null, to: 'Chicago' }, soundcloud: { from: null, to: 'https://soundcloud.com/novalane' } } }])
})

test('A value changed in Show Tracker after the export stays; when the file changed it as well, both are shown', () => {
  const file = writeTransferCsv('artists', ARTISTS, FIELDS)
  const now = ARTISTS.map((record) => (record.id === id(2) ? artist(2, 'Low Tide', { note: 'Boston, MA', soundcloud: null }) : record.id === id(1) ? artist(1, 'Nova Lane', { soundcloud: 'https://soundcloud.com/nova' }) : record))
  const untouched = plan(now, file)
  assert.deepEqual([untouched.changes.length, untouched.newer], [0, 2])
  const edited = plan(now, file.replace('lowtide,', 'lowtide2,').replace(',Boston,', ',Cambridge,'))
  assert.deepEqual(kinds(edited), ['Low Tide/note:conflict', 'Low Tide/soundcloud:conflict'])
  assert.equal(startApprovals(edited).size, 0)
})

test('New records only on request; two rows for one record and one link for two artists are left out', () => {
  const text = `name,spotify,soundcloud\nSomeone New,${SPOTIFY(77)},\nAnother One,,https://soundcloud.com/shared\nThird Act,,https://soundcloud.com/shared`
  assert.deepEqual([plan(ARTISTS, text).creates.length, plan(ARTISTS, text).left.length], [0, 3])
  const made = plan(ARTISTS, text, { create: true })
  assert.deepEqual(made.creates.map((entry) => [entry.name, entry.values.soundcloud ?? null]), [['Someone New', null], ['Another One', null], ['Third Act', null]])
  assert.equal(made.left.length, 2)
  const twice = plan(ARTISTS, `artist_id,note\n${id(1)},a\n${id(1)},b`)
  assert.deepEqual([twice.changes.length, twice.left.length], [0, 2])
  const asked = plan(ARTISTS, 'artist_id,name,note\n,Low Tide,Boston MA', { choices: new Map([[2, { id: id(2) }]]) })
  assert.deepEqual([asked.asks.length, asked.undecided, kinds(asked)], [1, 0, ['Low Tide/note:replace']])
  assert.equal(plan(ARTISTS, 'artist_id,name,note\n,Low Tide,Boston MA').undecided, 1)
})

test('A Spotify profile that does not exist is left out; one with another name or that could not be checked waits for an approval', () => {
  const text = `artist_id,spotify\n${id(1)},${SPOTIFY(11)}\n${id(2)},${SPOTIFY(12)}\n${id(3)},${SPOTIFY(13)}\n${id(5)},${SPOTIFY(15)}`
  assert.deepEqual(linksToCheck(plan(ARTISTS, text), new Map()), [11, 12, 13, 15].map(SPOTIFY))
  const links = new Map([[SPOTIFY(11), { state: 'found', name: 'NOVA LANE', image: 'https://i.scdn.co/image/a' }], [SPOTIFY(12), { state: 'missing' }], [SPOTIFY(13), { state: 'unchecked' }], [SPOTIFY(15), { state: 'found', name: 'Mirage', image: null }]])
  const result = plan(ARTISTS, text, { links })
  assert.deepEqual([...startApprovals(result)], [`${id(1)}:spotify`])
  assert.deepEqual(result.changes.map((change) => Boolean(change.note)), [false, true, true])
  assert.equal(result.left[0].reason, 'Spotify has no artist with this link.')
  assert.equal(requestChanges(result, startApprovals(result), indexRecords('artists', ARTISTS), links)[0].picture, 'https://i.scdn.co/image/a')
})

const venue = (n, name, values) => ({ id: id(n), slug: null, name, detail: values.city, values: { name, address: null, region: null, country: null, time_zone: null, other_names: [], ...values } })
test('Venues: other names are only added without asking, and a region goes together with its country', () => {
  const venues = [venue(21, 'Harbor Hall', { city: 'Boston', other_names: ['The Harbor'] }), venue(22, 'Glass Room', { city: 'Berlin', country: 'DE', region: 'Berlin' })]
  const result = plan(venues, `venue_id,region,country,other_names\n${id(21)},Massachusetts,us,the harbor|Harbor Hall Boston\n${id(22)},,[clear],`, {}, 'venues')
  assert.deepEqual(kinds(result), ['Harbor Hall/region:fill', 'Harbor Hall/country:fill', 'Harbor Hall/other_names:fill'])
  const region = result.changes[0]
  assert.deepEqual([region.needs, isApproved(region, new Set([region.key])), isApproved(region, new Set([region.key, region.needs]))], [`${id(21)}:country`, false, true])
  assert.equal(result.left[0].reason, 'Clear the region as well.')
  assert.deepEqual(kinds(plan(venues, `venue_id,other_names\n${id(21)},Something Else`, {}, 'venues')), ['Harbor Hall/other_names:replace'])
})

test('Venues: a file never moves the clock of a venue that has shows', () => {
  const west = `venue_id,time_zone\n${id(21)},America/Los_Angeles`
  const withShows = (shows, time_zone = null) => [venue(21, 'Canyon Hall', { city: 'Los Angeles', shows, time_zone })]
  assert.deepEqual(kinds(plan(withShows('0'), west, {}, 'venues')), ['Canyon Hall/time_zone:fill'])
  const kept = plan(withShows('4'), west, {}, 'venues')
  assert.deepEqual([kinds(kept), kept.left.length], [[], 1])
  assert.match(kept.left[0].reason, /has shows/)
  assert.deepEqual(kinds(plan(withShows('4'), `venue_id,time_zone\n${id(21)},America/New_York`, {}, 'venues')), ['Canyon Hall/time_zone:fill'], 'it is read on that clock already')
  const eastern = plan(withShows('4'), `venue_id,time_zone\n${id(21)},America/New_York`, {}, 'venues')
  assert.deepEqual([eastern.changes[0].alone, startApprovals(eastern).size, startApprovals(plan(withShows('0'), west, {}, 'venues')).size], [true, 0, 1], 'confirmed by itself where there are shows')
  assert.deepEqual(kinds(plan(withShows('4', 'America/Los_Angeles'), `venue_id,time_zone\n${id(21)},[clear]`, {}, 'venues')), [])
})

test('Venues: a new point takes its source from the file and never loses the old one without the review saying so', () => {
  const placed = venue(21, 'Harbor Hall', { city: 'Boston', coordinates: '42.3501, -71.0602', coordinates_source: 'OpenStreetMap', stations: ['Boylston; 4', 'Park Street; 9'] })
  const point = (row, columns = 'coordinates,coordinates_source', of = placed) => plan([of], `venue_id,${columns}\n${id(21)},${row}`, {}, 'venues')
  const saved = (result) => requestChanges(result, new Set(result.changes.map(({ key }) => key)), indexRecords('venues', [placed]))[0]?.values
  const same = point('"42.3611, -71.0701",OpenStreetMap')
  assert.deepEqual([kinds(same), same.changes[0].note, saved(same).coordinates_source], [['Harbor Hall/coordinates:replace'], 'Source: OpenStreetMap', { from: 'OpenStreetMap', to: 'OpenStreetMap' }])
  const other = point('"42.3611, -71.0701",Wikidata')
  assert.deepEqual([kinds(other), other.changes[0].note, other.changes[0].alone, saved(other).coordinates_source.to], [['Harbor Hall/coordinates:replace'], 'Source: Wikidata, not OpenStreetMap', true, 'Wikidata'])
  for (const none of [point('"42.3611, -71.0701"', 'coordinates'), point('"42.3611, -71.0701",')]) {
    assert.deepEqual([none.changes.length, none.changes[0].alone, saved(none).coordinates_source], [1, true, { from: 'OpenStreetMap', to: null }])
    assert.match(none.changes[0].note, /“OpenStreetMap” is removed/)
  }
  const cleared = point('[clear],OpenStreetMap')
  assert.deepEqual([kinds(cleared), saved(cleared).coordinates_source.to], [['Harbor Hall/coordinates:clear'], null])
  assert.match(cleared.changes[0].note, /is removed with it/)
  assert.deepEqual(kinds(point('"42.3501, -71.0602",Wikidata')), ['Harbor Hall/coordinates_source:replace'])
  const bare = venue(21, 'Harbor Hall', { city: 'Boston' })
  assert.deepEqual(kinds(point('"42.3611, -71.0701",Wikidata', undefined, bare)), ['Harbor Hall/coordinates:fill'])
  assert.deepEqual([kinds(point(',Wikidata', undefined, bare)), point(',Wikidata', undefined, bare).left[0].reason], [[], 'A source needs its coordinates.'])
  const made = plan([placed], 'name,city,country,coordinates_source\nNew Room,Berlin,DE,Wikidata', { create: true }, 'venues')
  assert.deepEqual([made.creates[0].values.coordinates_source, made.left.length], [undefined, 1])
})

test('Venues: stations keep their order; another order needs approval, a new station at the end does not', () => {
  const placed = venue(21, 'Harbor Hall', { city: 'Boston', stations: ['Boylston; 4', 'Park Street; 9'] })
  const stations = (cell) => kinds(plan([placed], `venue_id,stations\n${id(21)},${cell}`, {}, 'venues'))
  assert.deepEqual(stations('Boylston; 4 | Park Street; 9'), [])
  assert.deepEqual(stations('Park Street; 9 | Boylston; 4'), ['Harbor Hall/stations:replace'])
  assert.deepEqual(stations('Boylston; 4 | Park Street; 9 | Arlington; 12'), ['Harbor Hall/stations:fill'])
})

test('Venues: an exported file with a guide comes back unchanged', () => {
  const placed = venue(21, 'Harbor Hall', { city: 'Boston', coordinates: '42.3501, -71.0602', coordinates_source: 'OpenStreetMap', stations: ['Boylston; 4', 'Park Street; 9'], parking: ['Motor Mart; 5'], entry_note: 'Doors on Main St.' })
  const chosen = new Set(['name', 'city', 'coordinates', 'coordinates_source', 'stations', 'parking', 'entry_note'])
  const result = plan([placed], writeTransferCsv('venues', [placed], chosen), {}, 'venues')
  assert.deepEqual([result.changes, result.left, result.unchanged], [[], [], 1])
})

const SHOWS = [{ id: id(31), slug: 'night-signal', name: 'Night Signal', detail: null, past: false, group_id: null, values: { title: 'Night Signal', date: '2027-06-12', notes: null, group: null, ticket_link: null, photo_link: null },
  lineup: { revision: 3, entries: [
    { entry_id: id(41), artist: 'Nova Lane', artist_id: id(1), billing: 'headliner', set_label: null, b2b: null, sets: [{ item_id: id(51), starts: '2027-06-12T22:00', ends: null, stage: 'Main' }] },
    { entry_id: id(42), artist: 'Mira Sol', artist_id: null, billing: 'support', set_label: null, b2b: null, sets: [] }] } }]
const showFile = (edit) => { const raw = JSON.parse(writeTransferJson('shows', SHOWS, new Set(['title', 'date', 'notes', 'group', 'photo_link', 'lineup']), new Date())); edit(raw.shows[0]); return JSON.stringify(raw) }
const VENUES = [
  { id: id(71), name: 'Harbor Pavilion', city: 'Boston', other_names: ['Harborlights'], time_zone: null }, { id: id(72), name: 'Canyon Hall', city: 'Los Angeles, CA', other_names: [], time_zone: 'America/Los_Angeles' },
  { id: id(73), name: 'Twin Room', city: 'Boston', other_names: [], time_zone: null }, { id: id(74), name: 'The Twin Room', city: 'Boston', other_names: ['Twin Room'], time_zone: null }, { id: id(75), name: 'Pier Room', city: 'Boston, MA', other_names: [], time_zone: 'America/New_York' },
]
const NOW = new Date('2027-07-01T12:00:00Z')
/** A show of June 2027: past or ahead by `past`, at the Harbor Pavilion under an older name. */
const placed = (values = {}, extra = {}) => ({ ...SHOWS[0], ...extra, values: { ...SHOWS[0].values, venue: 'Harborlights', city: 'Boston', time: '00:00', time_zone: 'America/New_York', ...values }, past: true, start: '2027-06-12T04:00:00Z', written_time: '00:00', venue_id: id(71), ...extra })
const row = (values, extra) => JSON.stringify({ shows: [{ show_id: id(31), ...values, ...extra }] })
const showPlan = (show, values, options = {}) => plan([show], row(values), { venues: VENUES, now: NOW, ...options }, 'shows')

test('Shows: title, date, lineup and set changes need approval; an artist the file leaves out stays', () => {
  assert.equal(plan(SHOWS, showFile(() => {}), {}, 'shows').unchanged, 1)
  const result = plan(SHOWS, showFile((show) => {
    show.title = 'Changed'; show.date = '2027-06-13'; show.photo_link = 'https://photos.example/a'; show.group = 'night signal tour'
    show.lineup = [{ ...show.lineup[0], billing: 'support', sets: [{ ...show.lineup[0].sets[0], starts: '2027-06-13T00:30' }] }, { artist: 'Halogen Coast', sets: [{ starts: '2027-06-12T20:00' }] }]
  }), { groups: [{ id: id(61), name: 'Night Signal Tour' }], now: new Date('2027-01-01T00:00:00Z') }, 'shows')
  assert.deepEqual(result.changes.map((change) => [change.label, change.kind]), [['Title', 'replace'], ['Group', 'fill'], ['Date and start time', 'replace'], ['Billing of Nova Lane', 'replace'], ['Set time of Nova Lane', 'replace'], ['Lineup', 'add']])
  assert.deepEqual([...startApprovals(result)], [`${id(31)}:group`])
  assert.deepEqual(result.left.map((entry) => [entry.label, entry.reason]), [['Photo link', 'Only past shows have a photo link.']])
  assert.match(result.changes[2].note, /Members who are Going or Maybe are told.*set times stay/)
  // A value that is only old, and a day a spreadsheet wrote in its own way, are not an attempt to change it.
  const csv = writeTransferCsv('shows', SHOWS, new Set(['title', 'date', 'notes']))
  const moved = [{ ...SHOWS[0], values: { ...SHOWS[0].values, title: 'Night Signal Live', date: '2027-06-14' } }]
  assert.deepEqual([plan(moved, csv, {}, 'shows'), plan(SHOWS, csv.replace('2027-06-12', '6/12/2027'), {}, 'shows')].map(({ changes, left }) => [changes, left]), [[[], []], [[], []]])
  const [request] = requestChanges(result, new Set(result.changes.map((change) => change.key)), indexRecords('shows', SHOWS))
  assert.deepEqual([request.values.group, request.lineup.revision, request.lineup.steps.map((step) => step.do), request.start.to], [{ from: null, to: id(61) }, 3, ['billing', 'set', 'add'], { date: '2027-06-13', time: '' }])
})

test('Shows: date and time are one change, compared with both times on record', () => {
  const midnight = placed({ time: '00:00' })
  const [change] = showPlan(midnight, { time: '7:30 PM' }).changes
  assert.deepEqual([change.from, change.to, change.alone, change.note], ['2027-06-12 00:00', '2027-06-12 19:30', false, undefined])
  // An older export still works: its fingerprints are the same as before.
  const exported = JSON.parse(writeTransferJson('shows', [midnight], new Set(['title', 'date', 'time']), new Date()))
  exported.shows[0].time = '19:30'
  assert.equal(plan([midnight], JSON.stringify(exported), { now: NOW }, 'shows').changes[0].kind, 'replace')
  assert.equal(plan([placed({ time: '18:00' })], JSON.stringify(exported), { now: NOW }, 'shows').changes[0].kind, 'conflict')
  // The page says another time than the stored start: the review says so, and a date alone waits for an answer of its own.
  const twice = placed({ time: '00:00' }, { written_time: '20:00' })
  assert.match(showPlan(twice, { time: '20:00' }).changes[0].note, /says this time already/)
  assert.deepEqual([showPlan(twice, { date: '2027-06-11' }).changes[0].alone, /says 20:00, but the stored start is 00:00/.test(showPlan(twice, { date: '2027-06-11' }).changes[0].note)], [true, true])
  // Past or ahead is a change of its own.
  assert.match(showPlan(midnight, { date: '2027-08-12' }).changes[0].note, /becomes an upcoming show again/)
  assert.equal(showPlan(midnight, { date: '2027-08-12' }).changes[0].alone, true)
  for (const [values, reason] of [[{ date: '2027-02-30' }, /exists/], [{ date: 'June 12' }, /exists/], [{ time: '25:00' }, /hours and minutes/], [{ time: '[clear]' }, /cannot be empty/]]) {
    const result = showPlan(midnight, { date: '2027-06-11', ...values })
    assert.deepEqual([result.changes.length, reason.test(result.left[0].reason)], [0, true], JSON.stringify(values))
  }
})

test('Shows: a venue is found by name and city or not at all, and its other name only corrects the text', () => {
  const show = placed()
  const [text] = showPlan(show, { venue: 'Harbor Pavilion' }).changes
  assert.deepEqual([text.from, text.to, text.alone, text.place.venue_id], ['Harborlights, Boston', 'Harbor Pavilion, Boston', false, id(71)])
  const [moved] = showPlan(show, { venue: 'Canyon Hall', city: 'Los Angeles' }).changes
  assert.deepEqual([moved.place, moved.alone], [{ venue_id: id(72), venue: 'Canyon Hall', city: 'Los Angeles, CA' }, true])
  assert.match(moved.note, /moves to another venue.*then read on Los Angeles time/)
  for (const [values, reason] of [[{ venue: 'Canyon Hall' }, /is in Los Angeles, CA, not in Boston/], [{ venue: 'Nowhere' }, /There is no venue “Nowhere” in Boston/], [{ venue: 'Twin Room' }, /2 venues are called/], [{ city: 'Chicago' }, /Harbor Pavilion is in Boston/]]) {
    const result = showPlan(show, values)
    assert.deepEqual([result.changes.length, reason.test(result.left[0]?.reason)], [0, true], JSON.stringify([values, result.left]))
  }
  // Two times on record and a venue with another clock: the start has to be settled first.
  const twice = placed({}, { written_time: '20:00' })
  assert.match(showPlan(twice, { venue: 'Canyon Hall', city: 'Los Angeles' }).left[0].reason, /two start times/)
  assert.equal(showPlan(twice, { venue: 'Canyon Hall', city: 'Los Angeles', time: '20:00' }).changes.length, 2)
  // A show without a venue page gets one; without a record it stays text.
  const loose = placed({ venue: 'Old Barn' }, { venue_id: null })
  assert.deepEqual([showPlan(loose, { venue: 'Pier Room' }).changes[0].place.venue_id, showPlan(loose, { venue: 'New Barn' }).changes[0].place.venue_id, showPlan(loose, { venue: 'New Barn' }).changes[0].alone], [id(75), null, true])
})

test('A city with its state in short or in full is the same city', async () => {
  const { sameCity } = await import('../../lib/entity-names.ts')
  for (const [a, b, same] of [['Boston', 'Boston, MA', true], ['Las Vegas', 'Las Vegas, Nevada', true], ['Portsmouth NH', 'Portsmouth, New Hampshire', true], ['Portland, Oregon', 'Portland ME', false], ['Paris, France', 'Paris', false], ['Toronto, Ontario', 'Toronto ON', true], ['', '', true]]) {
    assert.equal(sameCity(a, b), same, `${a} / ${b}`)
  }
})

test('Shows: the check of venue names lists only shows with another name than their venue, and approves none', () => {
  const present = placed({ venue: 'Harbor Pavilion' }, { id: id(32), slug: 'other' }), gone = placed({}, { id: id(33), slug: 'third', venue_id: null })
  const records = [placed(), present, gone], file = venueNameFile({ kind: 'shows', records, venues: VENUES })
  assert.deepEqual(file.rows.map((entry) => [entry.id, entry.values]), [[id(31), { venue: 'Harbor Pavilion', city: 'Boston' }]])
  const result = planTransfer(indexRecords('shows', records), file, { venues: VENUES, now: NOW })
  assert.deepEqual([result.changes.map((change) => change.to), startApprovals(result).size], [['Harbor Pavilion, Boston'], 0])
})

test('Shows: every change and everything left out carries the date the show has now, also when the date is what changes; other lists have none', () => {
  const [show] = [placed()], day = show.values.date
  const result = planTransfer(indexRecords('shows', [show]), { ...venueNameFile({ kind: 'shows', records: [show], venues: VENUES }), rows: [{ line: 1, id: show.id, values: { date: '2027-06-13', title: 'Another Title', group: 'No Such Group' }, check: new Map() }] }, { venues: VENUES, now: NOW })
  assert.deepEqual([result.changes.map((change) => [change.field, change.day]).sort(), result.left.map((entry) => entry.day)], [[['start', day], ['title', day]], [day]])
  assert.equal(plan([{ id: id(71), slug: 'hall', name: 'Hall', detail: 'Boston', values: { name: 'Hall', city: 'Boston', shows: '0' } }], JSON.stringify({ venues: [{ venue_id: id(71), city: 'Salem' }] }), {}, 'venues').changes[0].day, undefined)
})

test('Shows: a lineup changed after the export makes every lineup change a conflict; a past lineup is corrected with approval, and no entry gets another artist', () => {
  const file = showFile((show) => { show.lineup[1].billing = 'local' })
  const later = [{ ...SHOWS[0], lineup: { revision: 4, entries: [...SHOWS[0].lineup.entries, { entry_id: id(43), artist: 'New', artist_id: null, billing: 'support', set_label: null, b2b: null, sets: [] }] } }]
  assert.deepEqual(plan(later, file, {}, 'shows').changes.map((change) => change.kind), ['conflict'])
  const past = plan([{ ...SHOWS[0], past: true }], file, {}, 'shows')
  assert.deepEqual([past.changes.map((change) => [change.kind, change.past]), startApprovals(past).size], [[['replace', true]], 0])
  const swapped = plan(SHOWS, showFile((show) => { show.lineup[1].artist = 'Somebody Else' }), {}, 'shows')
  assert.deepEqual([swapped.changes.length, /in the place of Mira Sol/.test(swapped.left[0].reason)], [0, true])
})

test('Venues: a rough point is asked about, never refused, and what it marks goes with it', () => {
  const venue = (values) => [{ id: id(71), slug: 'hall', name: 'Hall', detail: 'Boston', values: { name: 'Hall', city: 'Boston', shows: '0', ...values } }]
  const file = (values) => JSON.stringify({ venues: [{ venue_id: id(71), ...values }] })
  const [fine] = plan(venue({}), file({ coordinates: '42.35127, -71.04553', coordinates_point: 'entrance' }), {}, 'venues').changes
  assert.deepEqual([fine.kind, fine.alone, fine.also, fine.note], ['fill', false, { coordinates_point: { from: null, to: 'entrance' } }, 'Marks the entrance'])
  const [short] = plan(venue({}), file({ latitude: 42.351, longitude: -71.05 }), {}, 'venues').changes
  assert.deepEqual([short.to, short.alone, /three|3 decimals/.test(short.note)], ['42.351, -71.05', false, true])
  assert.equal(plan(venue({}), file({ latitude: 42.4, longitude: -71.1 }), {}, 'venues').changes[0].alone, true)
  const [lost] = plan(venue({ coordinates: '42.35127, -71.04553', coordinates_point: 'entrance' }), file({ coordinates: '42.36127, -71.04553' }), {}, 'venues').changes
  assert.deepEqual([lost.also, /marks the entrance is removed/.test(lost.note)], [{ coordinates_point: { from: 'entrance', to: null } }, true])
  const result = plan(venue({}), file({ latitude: 142, longitude: -71.1 }), {}, 'venues')
  assert.deepEqual([result.changes.length, result.left[0].name, result.left[0].line, result.left[0].label], [0, 'Hall', 1, 'Coordinates'])
})

test('A show package is compared with the shows that exist: found by title and date, asked when only one of them fits, never created', async () => {
  const { readPackageAsCorrections } = await import('../../lib/data-transfer/package.ts')
  const listed = (n, title, date, venue, lineup = []) => ({ id: id(n), slug: `s-${n}`, name: title, detail: null, past: true, start: `${date}T23:00:00Z`, written_time: '19:00', venue_id: id(72), lineup: { revision: 1, entries: lineup },
    values: { title, date, time: '19:00', time_zone: 'America/New_York', venue, city: 'Boston', group: null, ticket_link: null, ticket_provider: null, photo_link: null, notes: null, poster: null } })
  const known = [listed(41, 'Nova Lane', '2019-05-04', 'Pier Room'), listed(42, 'Echo Park', '2019-06-01', 'Twin Room', [{ entry_id: id(90), artist: 'E. Park', artist_id: id(4), billing: 'headliner', set_label: null, b2b: null, sets: [] }]), listed(43, 'Mira Sol', '2020-01-02', 'Pier Room')]
  const show = (n, title, date, venue, lineup, more = {}) => ({ import_id: `show-${n}`, title, date, time: '19:00', venue, lineup: lineup.map((artist) => ({ artist, billing: 'headliner' })), ...more })
  const pack = { schema_version: 2, venues: [{ ref: 'pier', name: 'Pier Room', city: 'Boston' }, { ref: 'twin', name: 'Twin Room', city: 'Boston' }],
    artists: [{ ref: 'nova', name: 'Nova Lane' }, { ref: 'tide', name: 'Low Tide' }, { ref: 'park', name: 'Echo Park' }, { ref: 'new', name: 'Unheard Of' }],
    shows: [show(1, 'nova lane', '2019-05-04', 'pier', ['nova', 'tide', 'new'], { poster: 'posters/a.jpg' }), show(2, 'Echo Park', '2019-06-01', 'twin', ['park']), show(3, 'Mira', '2020-01-02', 'pier', []), show(4, 'Elsewhere', '2021-01-01', 'pier', ['nova'])] }
  const opened = readPackageAsCorrections(JSON.stringify(pack))
  assert.equal(opened.ok, true, opened.error)
  assert.deepEqual(opened.file.ignored, ['poster'])
  const venues = [{ id: id(72), name: 'Pier Room', city: 'Boston', other_names: [], time_zone: 'America/New_York' }, { id: id(73), name: 'Twin Room', city: 'Boston', other_names: [], time_zone: 'America/New_York' }]
  const result = planTransfer(indexRecords('shows', known.map((record, at) => ({ ...record, venue_id: at === 1 ? id(73) : id(72) }))), opened.file, { venues, artists: ARTISTS.map((entry) => ({ id: entry.id, name: entry.name })), now: new Date('2027-01-01T00:00:00Z') })
  const added = result.changes.filter((change) => change.step?.do === 'add')
  assert.deepEqual(added.map(({ name, step, note, past }) => [name, step.artist, step.artist_id, note, past]), [
    ['Nova Lane', 'Nova Lane', id(1), 'Linked to the artist of this name', true],
    ['Nova Lane', 'Low Tide', null, '2 artists have this name, so it is added without a profile', true],
    ['Nova Lane', 'Unheard Of', null, 'Without an artist profile', true],
  ], 'an artist billed under another name already is not added twice')
  assert.deepEqual([result.asks.map(({ line, match }) => [line, match.candidates.length, match.canCreate]), result.creates, result.left.map(({ line, reason }) => [line, reason])],
    [[[3, 1, false]], [], [[4, 'No show has this title on 2021-01-01. New shows come through the AI Importer.']]])
  assert.match(readPackageAsCorrections('{"schema_version":2,"shows":[]}').error, /venues/)
  assert.match(readPackageAsCorrections(JSON.stringify({ schema_version: 1, venues: [{ ref: 'a', name: 'A', city: 'B' }], artists: [], shows: [{ import_id: 'x', title: 'T T', date: '2020-01-01', time: '19:00', venue: 'a', lineup: [] }] })).error, /first version/)
})
