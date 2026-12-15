// Apple Music release matching: the stored-link rules, the parser for a pasted link, title handling, the matching engine against
// synthetic answers shaped like the real ones (inspected 2026-12-09), and the server client (fixed endpoints, the background
// share of the shared budget, fresh reads). Nothing here reaches Apple or Supabase: every one is stubbed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { artistRecord, coll, song, body, SP_ACT, SP_GUEST, root, reset, t, ok } from '../helpers/app/apple-music-release-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const engine = await import('../../lib/apple-music-release.ts')
const server = await import('../../lib/apple-music.server.ts')
const matching = await import('../../lib/release-apple-music.server.ts')

const source = (path) => readFileSync(new URL(path, root), 'utf8')

/** A Spotify-tracked release as the worker or the search sees it. */
const rel = ({ name, type = 'single', date = '2026-11-20', tracks = 1, credits = ['Example Act'], appleArtists = [] }) => ({
  name, release_type: type, release_date: date, total_tracks: tracks, artists: credits.map((n, i) => ({ id: i === 0 ? SP_ACT : SP_GUEST, name: n })),
  artist_name: credits[0], apple_artists: appleArtists,
})
const candidates = (...results) => engine.parseAppleReleaseResults(JSON.parse(body(...results)))
const decide = (release, ...results) => engine.decideMatch(release, candidates(...results))

// ---- Links -----------------------------------------------------------------------------------------------------------

test('pasted links: albums, singles and EPs (any storefront, slug optional), songs by ?i= or /song/', () => {
  const p = engine.parseAppleMusicReleaseUrl
  assert.deepEqual(p('https://music.apple.com/us/album/golden-hour-single/1000001'), { ok: true, id: '1000001', kind: 'album', storefront: 'us' })
  assert.deepEqual(p('  https://music.apple.com/GB/album/1000001?l=en  '), { ok: true, id: '1000001', kind: 'album', storefront: 'gb' })
  assert.deepEqual(p('https://music.apple.com/jp/album/x/1000001?i=2000001&uo=4'), { ok: true, id: '2000001', kind: 'song', storefront: 'jp' })
  assert.deepEqual(p('https://music.apple.com/us/song/golden-hour/2000001'), { ok: true, id: '2000001', kind: 'song', storefront: 'us' })
  for (const [input, message] of [
    ['', /Paste an Apple Music link/],
    ['https://music.apple.com/us/artist/example-act/5000001', /artist profile, not a release/],
    ['https://music.apple.com/us/playlist/x/pl.123', /playlist/],
    ['http://music.apple.com/us/album/x/1000001', /Only https/],
    ['https://music.apple.com.evil.example/us/album/x/1000001', /not an Apple Music link/],
    ['https://open.spotify.com/album/1000001', /not an Apple Music link/],
    ['https://music.apple.com/us/album/x/0123', /does not end with an Apple Music number/],
    ['https://music.apple.com/us/album/x/1000001?i=abc', /song number/],
    ['not a link', /not a web address/],
  ]) {
    const result = p(input)
    assert.equal(result.ok, false, input)
    assert.match(result.error, message, input)
  }
})

test('stored links: the kind, identifier and URL must agree (the same rule as the database constraint)', () => {
  const m = engine.appleReleaseLinkMatches
  assert.ok(m('https://music.apple.com/us/album/golden-hour/1000001', '1000001', 'album'))
  assert.ok(m('https://music.apple.com/us/album/1000001', '1000001', 'album'))
  assert.ok(m('https://music.apple.com/us/album/golden-hour/1000001?i=2000001', '2000001', 'song'))
  assert.ok(!m('https://music.apple.com/us/album/golden-hour/1000001', '1000002', 'album'))
  assert.ok(!m('https://music.apple.com/us/album/golden-hour/1000001?i=2000001', '2000001', 'album'))
  assert.ok(!m('https://music.apple.com/us/artist/example-act/5000001', '5000001', 'album'))
  assert.ok(!m('https://example.com/us/album/x/1000001', '1000001', 'album'))
  assert.ok(!m(null, null, null))
  assert.equal(engine.normalizeAppleReleaseLink('https://music.apple.com/us/album/golden-hour/1000001?uo=4', 'album', '1000001'), 'https://music.apple.com/us/album/golden-hour/1000001')
  assert.equal(engine.normalizeAppleReleaseLink('https://music.apple.com/us/album/golden-hour/1000001?i=2000001&uo=4', 'song', '2000001'), 'https://music.apple.com/us/album/golden-hour/1000001?i=2000001')
  assert.equal(engine.normalizeAppleReleaseLink('https://music.apple.com/us/album/golden-hour/1000001?i=2000001&uo=4', 'album', '1000001'), 'https://music.apple.com/us/album/golden-hour/1000001', 'a song result also names its album')
  assert.equal(engine.normalizeAppleReleaseLink('https://evil.example/us/album/x/1000001', 'album', '1000001'), null)
})

// ---- Apple's answers and titles ----------------------------------------------------------------------------------------

test('answers: collections and songs are read; artists and malformed items are dropped; a song also yields its collection', () => {
  const found = candidates(
    artistRecord(5000001, 'Example Act'),
    coll({ id: 1000001, name: 'Golden Hour - Single' }),
    song({ id: 2000003, name: 'Golden Hour', collectionId: 1000003, collectionName: 'Long Story', tracks: 12, date: '2026-10-01' }),
    { wrapperType: 'collection', collectionType: 'Album', collectionId: 'x', collectionName: 'Bad' },
    { wrapperType: 'track', kind: 'music-video', trackId: 9, trackName: 'Video' },
  )
  assert.deepEqual(found.map((c) => `${c.kind}:${c.id}:${c.appleType}`), ['album:1000001:single', 'album:1000003:album', 'song:2000003:song'])
  assert.equal(found[0].releaseDate, '2026-11-20')
  assert.equal(found[0].url, 'https://music.apple.com/us/album/golden-hour-single/1000001')
  assert.equal(found[1].releaseDate, null, "a song's date does not date a 12-track album")
  assert.equal(found[2].url, 'https://music.apple.com/us/album/golden-hour/1000003?i=2000003')
  assert.equal(engine.parseAppleReleaseResults({ nope: true }), null)
})

test('titles: Apple suffixes, featured credits, case, accents and punctuation are ignored; version words are kept', () => {
  const p = engine.parseTitle
  assert.deepEqual(p('Golden Hour - Single'), { base: 'golden hour', qualifiers: [], tags: [], suffix: 'single' })
  assert.equal(p("DON’T LOOK BACK (feat. Guest) - EP").base, 'dont look back')
  assert.equal(p("Don't Look Back").base, 'dont look back')
  assert.equal(p('Night Drive (with Guest)').base, 'night drive')
  assert.equal(p('Café Nights').base, 'cafe nights')
  assert.equal(p('Salt & Pepper').base, p('Salt and Pepper').base)
  assert.deepEqual(p('Golden Hour - Remix').tags, ['remix'])
  assert.deepEqual(p('Golden Hour (Remix) - Single').tags, ['remix'])
  assert.deepEqual(p('Golden Hour (Live at the Hall)').tags, ['live'])
  assert.deepEqual(p('Long Story (Deluxe Edition)').tags, ['edition'])
  assert.deepEqual(p('Golden Hour (Sped Up)').tags, ['sped'])
})

// ---- The matching engine -----------------------------------------------------------------------------------------------

test('exact single: the single is linked (explicit over its clean twin), not the song, not the album it is also on', () => {
  const release = rel({ name: 'Golden Hour', appleArtists: ['5000001'] })
  const result = decide(release,
    coll({ id: 1000002, name: 'Golden Hour - Single', explicit: 'cleaned' }),
    coll({ id: 1000001, name: 'Golden Hour - Single' }),
    song({ id: 2000001, name: 'Golden Hour', collectionId: 1000001, collectionName: 'Golden Hour - Single' }),
    song({ id: 2000003, name: 'Golden Hour', collectionId: 1000003, collectionName: 'Long Story', tracks: 12, date: '2026-10-01' }))
  assert.equal(result.decision, 'match')
  assert.equal(result.best.candidate.id, '1000001')
  assert.equal(result.best.candidate.kind, 'album')
  assert.equal(result.best.score, 105)
  assert.equal(result.candidates.find((c) => c.candidate.id === '1000003').rejected, 'Different title')
})

test('tolerated differences: capitalization, punctuation, featured-artist formatting, collaborations, EP suffix, a bonus track', () => {
  assert.equal(decide(rel({ name: "Don't Look Back (feat. Guest)", credits: ['Example Act', 'Guest'] }),
    coll({ id: 1000010, name: 'DON’T LOOK BACK (feat. Guest) - Single' })).decision, 'match')
  assert.equal(decide(rel({ name: 'Night Drive', credits: ['Example Act', 'Guest'] }),
    coll({ id: 1000011, name: 'Night Drive (with Guest) - Single', artist: 'Example Act & Guest', artistId: 8000001 })).decision, 'match', 'a joint credit names a credited artist')
  assert.equal(decide(rel({ name: 'Together', credits: ['Example Act', 'Guest'] }),
    coll({ id: 1000012, name: 'Together - Single', artist: 'Guest', artistId: 8000002 })).decision, 'match', 'the guest may be the Apple primary artist')
  const ep = decide(rel({ name: 'Four Corners', tracks: 4 }), coll({ id: 1000013, name: 'Four Corners - EP', tracks: 4 }))
  assert.equal(ep.decision, 'match', 'a 4-track Spotify single is an Apple EP')
  const album = decide(rel({ name: 'Long Story', type: 'album', tracks: 12 }), coll({ id: 1000014, name: 'Long Story', tracks: 13, date: '2026-11-20' }))
  assert.equal(album.decision, 'match', 'one extra track on Apple does not stop an album match (track counts need not be equal)')
  const dated = decide(rel({ name: 'Golden Hour' }), coll({ id: 1000015, name: 'Golden Hour - Single', date: '2026-12-11' }))
  assert.equal(dated.decision, 'match', 'dates three weeks apart only lower the score (dates need not be within three days)')
})

test('refused: remix, live, acoustic, instrumental, sped up, editions, single versus album, other artists, similar titles, far dates', () => {
  const single = rel({ name: 'Golden Hour' })
  for (const name of ['Golden Hour (Remix) - Single', 'Golden Hour (Live) - Single', 'Golden Hour (Acoustic) - Single', 'Golden Hour (Instrumental) - Single', 'Golden Hour (Sped Up) - Single', 'Golden Hours - Single']) {
    const result = decide(single, coll({ id: 1000020, name }))
    assert.equal(result.decision, 'none', name)
  }
  assert.equal(decide(rel({ name: 'Golden Hour (Remix)' }), coll({ id: 1000021, name: 'Golden Hour (Remix) - Single' })).decision, 'match', 'a remix matches the same remix')
  assert.equal(decide(rel({ name: 'Long Story', type: 'album', tracks: 12 }), coll({ id: 1000022, name: 'Long Story (Deluxe Edition)', tracks: 16 })).decision, 'none', 'only the deluxe edition: no match')
  assert.equal(decide(rel({ name: 'Title Track' }), coll({ id: 1000023, name: 'Title Track', tracks: 11 })).candidates[0].rejected, 'An album, not this single')
  assert.equal(decide(rel({ name: 'Long Story', type: 'album', tracks: 12 }), coll({ id: 1000024, name: 'Long Story - Single' })).candidates[0].rejected, 'A single, not this album')
  assert.equal(decide(single, coll({ id: 1000025, name: 'Golden Hour - Single', artist: 'Someone Else', artistId: 9000001 })).candidates[0].rejected, 'Different artist')
  assert.equal(decide(single, coll({ id: 1000026, name: 'Golden Hour - Single', date: '2020-01-01' })).candidates[0].rejected, 'Release dates far apart')
  assert.equal(decide(rel({ name: 'Long Story', type: 'album', tracks: 12 }), coll({ id: 1000027, name: 'Long Story', tracks: 3 })).candidates[0].rejected, 'Track counts conflict')
  assert.equal(decide(single).decision, 'none', 'nothing found')
})

test('uncertain: several plausible releases stay unmatched (ambiguous); the linked Apple artist settles a same-name artist', () => {
  const single = rel({ name: 'Golden Hour' })
  const twoReleases = decide(single, coll({ id: 1000031, name: 'Golden Hour - Single', date: '2026-11-23' }), coll({ id: 1000032, name: 'Golden Hour - Single', date: '2026-11-15' }))
  assert.equal(twoReleases.decision, 'ambiguous')
  assert.equal(twoReleases.best, null)
  const linked = decide(rel({ name: 'Golden Hour', appleArtists: ['5000001'] }),
    coll({ id: 1000033, name: 'Golden Hour - Single', artistId: 7000007, date: '2026-11-21' }), coll({ id: 1000034, name: 'Golden Hour - Single' }))
  assert.equal(linked.decision, 'match')
  assert.equal(linked.best.candidate.id, '1000034')
  const weak = decide(rel({ name: 'Long Story', type: 'album', tracks: 12, date: '2026-01-01' }), coll({ id: 1000035, name: 'Long Story - EP', tracks: 9, date: '2026-09-01' }))
  assert.equal(weak.decision, 'none', 'a weak candidate (EP, dates months apart, fewer tracks) is not linked')
  assert.equal(weak.candidates[0].rejected, null)
  assert.ok(weak.candidates[0].score < engine.MATCH.threshold)
})

test('song links only where appropriate: a one-track single found only as a song on an album links to that song', () => {
  const result = decide(rel({ name: 'Hidden Track' }), song({ id: 2000040, name: 'Hidden Track', collectionId: 1000040, collectionName: 'Big Album', tracks: 12 }))
  assert.equal(result.decision, 'match')
  assert.equal(result.best.candidate.kind, 'song')
  assert.equal(result.best.candidate.url, 'https://music.apple.com/us/album/hidden-track/1000040?i=2000040')
  const multi = decide(rel({ name: 'Hidden Track', tracks: 3 }), song({ id: 2000041, name: 'Hidden Track', collectionId: 1000041, collectionName: 'Big Album', tracks: 12 }))
  assert.equal(multi.decision, 'none', 'a multi-track release is never linked to one song')
  const album = decide(rel({ name: 'Long Story', type: 'album', tracks: 12 }), song({ id: 2000042, name: 'Long Story', collectionId: 1000042, collectionName: 'Other', tracks: 12 }))
  assert.equal(album.decision, 'none', 'an album is never linked to a song')
})

test('queries: the linked artist catalog first, then a song search; albums add an album search; UPC is not required', () => {
  assert.deepEqual(engine.releaseQueries(rel({ name: 'Golden Hour (feat. Guest)', appleArtists: ['5000001'] })), [
    { type: 'catalog', artistId: '5000001' }, { type: 'search', entity: 'song', term: 'example act golden hour' }])
  assert.deepEqual(engine.releaseQueries(rel({ name: 'Long Story (Deluxe Edition)', type: 'album', tracks: 16 })), [
    { type: 'search', entity: 'song', term: 'example act long story deluxe edition' }, { type: 'search', entity: 'album', term: 'example act long story deluxe edition' }])
  assert.doesNotMatch(source('lib/apple-music-release.ts'), /\bupc\b/i, 'no UPC is stored for releases, so none is used')
})

// ---- The server client ---------------------------------------------------------------------------------------------

test('client: only the fixed endpoints, each request claims the given share, fresh reads skip the cache', async () => {
  reset()
  const client = server.createAppleMusicClient()
  const claims = []
  const claim = async (kind) => { claims.push(kind); return 0 }
  t().apple = () => ok(coll({ id: 1000001, name: 'Golden Hour - Single' }))
  const catalog = await client.releaseQuery({ type: 'catalog', artistId: '5000001' }, 'background', claim, { fresh: true })
  assert.equal(catalog.ok, true)
  assert.equal(t().fetches[0], 'https://itunes.apple.com/lookup?id=5000001&entity=album&limit=200&sort=recent&country=US')
  await client.releaseQuery({ type: 'search', entity: 'song', term: 'example act golden hour' }, 'background', claim, { fresh: true })
  assert.equal(t().fetches[1], 'https://itunes.apple.com/search?term=example+act+golden+hour&media=music&entity=song&country=US&limit=25')
  await client.releaseQuery({ type: 'search', entity: 'song', term: 'example act golden hour' }, 'background', claim, { fresh: true })
  assert.equal(t().fetches.length, 3, 'fresh: asked again')
  const cached = await client.releaseQuery({ type: 'search', entity: 'song', term: 'example act golden hour' }, 'interactive', claim)
  assert.equal(cached.cached, true)
  assert.equal(t().fetches.length, 3)
  assert.deepEqual(claims, ['background', 'background', 'background'])
  for (const url of t().fetches) assert.match(url, /^https:\/\/itunes\.apple\.com\/(search|lookup)\?/)
})

test('lookup: a pasted number is verified with Apple in its storefront; an artist or unknown number is not a release', async () => {
  reset()
  const client = server.createAppleMusicClient()
  const claim = async () => 0
  t().apple = (url) => url.searchParams.get('id') === '1000001' ? ok(coll({ id: 1000001, name: 'Golden Hour - Single' }))
    : url.searchParams.get('id') === '2000001' ? ok(song({ id: 2000001, name: 'Golden Hour', collectionId: 1000001, collectionName: 'Golden Hour - Single' }))
    : ok(artistRecord(5000001, 'Example Act'))
  assert.equal((await client.lookupRelease('1000001', 'album', 'gb', claim)).value.id, '1000001')
  assert.equal(t().fetches[0], 'https://itunes.apple.com/lookup?id=1000001&country=gb')
  assert.equal((await client.lookupRelease('2000001', 'song', 'us', claim)).value.kind, 'song')
  assert.equal((await client.lookupRelease('5000001', 'album', 'us', claim)).value, null)
  assert.equal((await client.lookupRelease('1000001', 'song', 'us', claim)).value, null, 'an album number is not a song')
})

// ---- Gathering ------------------------------------------------------------------------------------------------------------

test('gathering: stops at the first clear match, reuses a catalog within a run, and reports failures', async () => {
  const asked = []
  const answers = new Map()
  const query = async (q) => { asked.push(q.type === 'catalog' ? `catalog:${q.artistId}` : `${q.entity}:${q.term}`); return answers.get(q.type) ?? { ok: true, value: [], cached: false } }
  answers.set('catalog', { ok: true, value: candidates(coll({ id: 1000001, name: 'Golden Hour - Single' })), cached: false })
  const catalog = new Map()
  const first = await matching.gatherReleaseCandidates(rel({ name: 'Golden Hour', appleArtists: ['5000001'] }), { query, kind: 'background', claim: async () => 0, catalog, stopAtMatch: true })
  assert.equal(first.status, 'decided')
  assert.equal(first.decision.decision, 'match')
  assert.deepEqual(asked, ['catalog:5000001'])
  assert.equal(first.requests, 1)
  const second = await matching.gatherReleaseCandidates(rel({ name: 'Another Song', appleArtists: ['5000001'] }), { query, kind: 'background', claim: async () => 0, catalog, stopAtMatch: true })
  assert.deepEqual(asked, ['catalog:5000001', 'song:example act another song'], 'the catalog is not asked twice in one run')
  assert.equal(second.decision.decision, 'none')
  assert.equal(second.requests, 1)

  answers.set('search', { ok: false, status: 502, error: 'Apple Music could not be reached. Try again.' })
  const failed = await matching.gatherReleaseCandidates(rel({ name: 'Third Song' }), { query, kind: 'background', claim: async () => 0 })
  assert.equal(failed.status, 'failed')
  answers.set('search', { ok: false, status: 429, error: 'busy', retry_after: 30 })
  asked.length = 0
  const busy = await matching.gatherReleaseCandidates(rel({ name: 'Long Story', type: 'album', tracks: 12 }), { query, kind: 'background', claim: async () => 0 })
  assert.equal(busy.status, 'failed')
  assert.equal(busy.failure.status, 429)
  assert.equal(asked.length, 1, 'a refused budget stops gathering at once')
})
