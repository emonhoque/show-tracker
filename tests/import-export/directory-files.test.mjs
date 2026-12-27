// Directory files (V2.2.5, DEC-951): what an export writes, how a file is read, which record a row means and what an import would change.
// Pure rules only; the database side is tests/db/features/data-transfers-database.mjs. Made-up data.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { readCsv, writeCsv } = await import('../../lib/data-transfer/csv.ts')
const { readTransferFile, writeTransferCsv, writeTransferJson, transferFileName } = await import('../../lib/data-transfer/file.ts')
const { indexRecords, matchRow } = await import('../../lib/data-transfer/match.ts')
const { isApproved, linksToCheck, planTransfer, requestChanges, startApprovals } = await import('../../lib/data-transfer/compare.ts')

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
  assert.deepEqual(request, [{ id: id(1), values: { note: { from: null, to: 'Chicago' }, soundcloud: { from: null, to: 'https://soundcloud.com/novalane' } } }])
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
test('Shows: a changed title, date or venue is named and never taken; an artist the file leaves out stays; lineup and set changes need approval', () => {
  assert.equal(plan(SHOWS, showFile(() => {}), {}, 'shows').unchanged, 1)
  const result = plan(SHOWS, showFile((show) => {
    show.title = 'Changed'; show.date = '2027-06-13'; show.photo_link = 'https://photos.example/a'; show.group = 'night signal tour'
    show.lineup = [{ ...show.lineup[0], billing: 'support', sets: [{ ...show.lineup[0].sets[0], starts: '2027-06-13T00:30' }] }, { artist: 'Halogen Coast', sets: [{ starts: '2027-06-12T20:00' }] }]
  }), { groups: [{ id: id(61), name: 'Night Signal Tour' }] }, 'shows')
  assert.deepEqual(result.changes.map((change) => [change.label, change.kind]), [['Group', 'fill'], ['Billing of Nova Lane', 'replace'], ['Set time of Nova Lane', 'replace'], ['Lineup', 'add']])
  assert.deepEqual([...startApprovals(result)], [`${id(31)}:group`])
  assert.deepEqual(result.left.map((entry) => [entry.label, entry.reason]), [['Photo link', 'Only past shows have a photo link.'], ['Title, Date', 'A file does not change this. Use Edit Show.']])
  // A value that is only old, and a day a spreadsheet wrote in its own way, are not an attempt to change it.
  const csv = writeTransferCsv('shows', SHOWS, new Set(['title', 'date', 'notes']))
  const moved = [{ ...SHOWS[0], values: { ...SHOWS[0].values, title: 'Night Signal Live', date: '2027-06-14' } }]
  assert.deepEqual([plan(moved, csv, {}, 'shows').left, plan(SHOWS, csv.replace('2027-06-12', '6/12/2027'), {}, 'shows').left], [[], []])
  const [request] = requestChanges(result, new Set(result.changes.map((change) => change.key)), indexRecords('shows', SHOWS))
  assert.deepEqual([request.values.group, request.lineup.revision, request.lineup.steps.map((step) => step.do)], [{ from: null, to: id(61) }, 3, ['billing', 'set', 'add']])
})

test('Shows: a lineup changed after the export makes every lineup change a conflict, and a past lineup is never changed', () => {
  const file = showFile((show) => { show.lineup[1].billing = 'local' })
  const later = [{ ...SHOWS[0], lineup: { revision: 4, entries: [...SHOWS[0].lineup.entries, { entry_id: id(43), artist: 'New', artist_id: null, billing: 'support', set_label: null, b2b: null, sets: [] }] } }]
  assert.deepEqual(plan(later, file, {}, 'shows').changes.map((change) => change.kind), ['conflict'])
  const past = plan([{ ...SHOWS[0], past: true }], file, {}, 'shows')
  assert.deepEqual([past.changes.length, past.left[0].reason], [0, 'The lineup of a past show is not changed by a file.'])
})
