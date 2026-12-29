// Favorite artists, songs and albums in Top Picks (FT-0389, FT-0158): what a pasted Spotify link may be, what the application already has, and
// what is kept. A link is read for its identifier only, Spotify is asked at one fixed address, and only a save writes: a shared music reference with
// Spotify's own words, never an artist, a release, a follow or anything the browser wrote. Synthetic data, no network.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test, { beforeEach } from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

process.env.SPOTIFY_CLIENT_ID = 'test-client'
process.env.SPOTIFY_CLIENT_SECRET = 'test-secret'
registerHooks({ resolve: (specifier, context, next) => stubResolution({ 'server-only': 'export {}' }, specifier) ?? next(specifier, context) })
const { looksLikeLink, parseSpotifyLink } = await import('../../lib/artist-link-input.ts')
const { clearMusicLookups, isAlbum, keepMusicPicks, LOOKUPS, readMusicLink, readMusicPicks, searchMusic } = await import('../../lib/music-picks.server.ts')
const { getSpotifyItem, SpotifyError } = await import('../../lib/spotify.ts')

const sid = (c) => c.repeat(22)
const uuid = (n) => `f0158000-0000-4000-8000-${String(n).padStart(12, '0')}`
const link = (kind, c) => `https://open.spotify.com/${kind}/${sid(c)}`
beforeEach(clearMusicLookups)

/** A database of the four tables, with what was asked and written. */
function database({ artists = [], releases = [], music_references = [] } = {}) {
  const tables = { artists, releases, music_references }, asked = [], kept = []
  const from = (table) => {
    let rows = tables[table]
    const like = (value) => new RegExp(`^${value.replace(/\\([\\%_])|[%]|[.*+?^${}()|[\]]/g, (match, literal) => (literal ? `\\${literal}` : match === '%' ? '.*' : `\\${match}`))}$`, 'i')
    const query = {
      select: () => query, order: () => query, limit: () => query,
      in: (column, list) => { rows = rows.filter((row) => list.includes(row[column])); return query },
      eq: (column, value) => { rows = rows.filter((row) => row[column] === value); return query },
      ilike: (column, value) => { rows = rows.filter((row) => like(value).test(row[column] ?? '')); return query },
      then: (done, fail) => { asked.push(table); return Promise.resolve({ data: rows, error: null }).then(done, fail) },
    }
    return new Proxy(query, { get: (target, name) => target[name] ?? (() => { throw new Error(`${table}.${String(name)} is not a read`) }) })
  }
  const admin = () => ({ rpc: async (name, { p_items }) => { assert.equal(name, 'keep_music_references'); kept.push(p_items); return { data: p_items.map((item, i) => ({ kind: item.kind, spotify_id: item.spotify_id, id: uuid(900 + i) })), error: null } } })
  return { from, asked, kept, admin }
}
/** Spotify's answers, and every request made of it. */
function spotify(answers = {}) {
  const requests = []
  const answer = async (kind, id) => {
    requests.push(`${kind}:${id}`)
    await null
    const value = answers[`${kind}:${id}`]
    if (value instanceof Error) throw value
    if (!value) throw new SpotifyError({ kind: 'http', status: 404 }, 'catalog')
    return value
  }
  return { requests, configured: true, fetchArtist: (id) => answer('artist', id), fetchItem: (kind, id) => answer(kind, id) }
}
const SONG = { name: 'Glass Tide', artists: [{ name: 'Far Act' }, { name: 'Guest' }], images: [{ url: 'https://i.scdn.co/image/ab67616d0000b273' }] }

test('a link is read strictly: Spotify\'s own site, one artist, song or album, and nothing is opened to find out', () => {
  for (const [input, kind] of [[link('artist', 'a'), 'artist'], [`${link('track', 'a')}?si=abc&context=x`, 'track'], [`https://open.spotify.com/intl-de/album/${sid('a')}`, 'album'], [`open.spotify.com/track/${sid('a')}`, 'track'], [`  spotify:album:${sid('a')} `, 'album']]) {
    assert.deepEqual(parseSpotifyLink(input), { ok: true, kind, id: sid('a') }, input)
    assert.ok(looksLikeLink(input), input)
  }
  for (const [input, why] of [
    [link('playlist', 'a'), /link to a playlist\. Only artists, songs and albums/], [link('episode', 'a'), /podcast episode/], ['https://open.spotify.com/', /names nothing/],
    [`http://open.spotify.com/track/${sid('a')}`, /not a Spotify link/], [`https://open.spotify.com.evil.example/track/${sid('a')}`, /not a Spotify link/], [`https://user:pw@open.spotify.com/track/${sid('a')}`, /not a Spotify link/],
    [`https://open.spotify.com:8443/track/${sid('a')}`, /not a Spotify link/], [`https://evil.example/?u=${link('track', 'a')}`, /not a Spotify link/], ['http://169.254.169.254/latest', /not a Spotify link/], ['file:///etc/passwd', /not a Spotify link/],
    ['https://spotify.link/abc', /shortened/], [`https://music.apple.com/us/album/x/1`, /Apple Music/], ['https://open.spotify.com/track/short', /not complete/], [`https://open.spotify.com/track/${sid('a')}/../../x`, /names nothing|not complete/],
    [`https://open.spotify.com/track/${sid('a').slice(1)}%2F`, /not complete/], ['x'.repeat(600), /too long/], ['', /Paste/], [null, /Paste/],
  ]) {
    const answer = parseSpotifyLink(input)
    assert.equal(answer.ok, false, String(input)); assert.match(answer.error, why, String(input))
  }
  assert.ok(!looksLikeLink('spotify sessions') && !looksLikeLink('Open Season'))
})

test('Spotify is asked at one fixed address with the market named, and the token never goes into an answer', async (t) => {
  const urls = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(String(url))
    return String(url).includes('/api/token') ? Response.json({ access_token: 'secret-token', expires_in: 3600 })
      : Response.json({ name: 'Glass Tide', artists: [{ name: 'Far Act' }], album: { images: [{ url: 'https://i.scdn.co/image/abc' }] }, preview_url: 'x' })
  })
  const item = await getSpotifyItem('track', sid('a'))
  assert.equal(urls.at(-1), `https://api.spotify.com/v1/tracks/${sid('a')}?market=US`)
  assert.deepEqual([item.name, item.images[0].url], ['Glass Tide', 'https://i.scdn.co/image/abc'], 'a song has the cover of its album')
  assert.doesNotMatch(JSON.stringify(item), /secret-token|preview/)
})

test('what the application has is used as it is: its own artist or release first, then a reference; Spotify is not asked', async () => {
  const db = database({
    artists: [{ id: uuid(1), slug: 'own-act', artist_name: 'Own Act', spotify_id: sid('a'), image_url: null }],
    releases: [{ id: uuid(2), name: 'Own Album', spotify_id: sid('b'), image_url: null, release_type: 'album', total_tracks: 9, release_date: '2026-01-01', artists: [{ id: sid('a'), name: 'Own Act' }], artist: null }],
    music_references: [{ id: uuid(3), kind: 'track', spotify_id: sid('c'), name: 'Kept Song', artists: 'Far Act', image_url: null }, { id: uuid(4), kind: 'artist', spotify_id: sid('a'), name: 'Own Act, older', artists: null, image_url: null }],
  })
  const outside = spotify()
  assert.deepEqual((await readMusicLink(db, 'm', 'artists', link('artist', 'a'), outside)).entry, { kind: 'artist', key: `artist:${sid('a')}`, pick: { artist: uuid(1) }, name: 'Own Act', by: null, image: null, href: '/artists/own-act' })
  assert.deepEqual((await readMusicLink(db, 'm', 'albums', link('album', 'b'), outside)).entry.pick, { release: uuid(2) })
  assert.deepEqual((await readMusicLink(db, 'm', 'songs', link('track', 'c'), outside)).entry.pick, { music: uuid(3) })
  assert.deepEqual(outside.requests, [])
})

test('a link to anything else is looked at first, and says plainly why it cannot be chosen', async () => {
  const outside = spotify({ [`track:${sid('s')}`]: SONG, [`album:${sid('x')}`]: { name: 'One', artists: [{ name: 'Far Act' }], album_type: 'single', total_tracks: 1 }, [`artist:${sid('d')}`]: new SpotifyError({ kind: 'http', status: 500 }, 'catalog'),
    [`artist:${sid('q')}`]: new SpotifyError({ kind: 'http', status: 429 }, 'catalog'), [`artist:${sid('i')}`]: { name: 'No Picture', images: [{ url: 'https://evil.example/a.png' }] } })
  const db = database()
  assert.deepEqual(await readMusicLink(db, 'm', 'songs', link('track', 's'), outside), { ok: true, entry: { kind: 'song', key: `song:${sid('s')}`, pick: { spotify: sid('s') }, name: 'Glass Tide', by: 'Far Act, Guest', image: SONG.images[0].url, href: link('track', 's') } })
  assert.equal((await readMusicLink(db, 'm', 'artists', link('artist', 'i'), outside)).entry.image, null, 'a picture only from Spotify\'s own image address')
  const refused = async (category, address) => { const { ok, status, error } = await readMusicLink(db, 'm', category, address, outside); return `${ok} ${status} ${error}` }
  assert.match(await refused('albums', link('track', 's')), /^false 400 That is a link to a song\. Choose it under Songs\./)
  assert.match(await refused('albums', link('album', 'x')), /^false 400 That is a single\. Choose it under Songs/)
  assert.match(await refused('songs', link('track', 'z')), /^false 404 Spotify has no song with that link\./)
  assert.match(await refused('artists', link('artist', 'd')), /^false 502 Spotify could not be reached/)
  assert.match(await refused('artists', link('artist', 'q')), /^false 429 Spotify is busy/)
  assert.match((await readMusicLink(db, 'm', 'songs', link('track', 'w'), { ...outside, configured: false })).error, /cannot be read right now/)
  assert.deepEqual(db.kept, [], 'looking writes nothing')
})

test('the same link asked by many at once is one request, an outage is asked again, and one member cannot ask without end', async () => {
  const answers = { [`track:${sid('s')}`]: SONG }, outside = spotify(answers), db = database()
  await Promise.all(['m1', 'm2', 'm3'].map((member) => readMusicLink(db, member, 'songs', link('track', 's'), outside)))
  await readMusicLink(db, 'm4', 'songs', link('track', 's'), outside)
  assert.equal(outside.requests.length, 1)
  answers[`track:${sid('t')}`] = new SpotifyError({ kind: 'timeout' }, 'catalog')
  assert.equal((await readMusicLink(db, 'm1', 'songs', link('track', 't'), outside)).status, 502)
  answers[`track:${sid('t')}`] = SONG
  assert.equal((await readMusicLink(db, 'm1', 'songs', link('track', 't'), outside)).ok, true)
  clearMusicLookups()
  const id = (n) => `${sid('0').slice(0, 20)}${String(n).padStart(2, '0')}`
  let last
  for (let n = 0; n <= LOOKUPS; n++) last = await readMusicLink(db, 'busy', 'songs', `https://open.spotify.com/track/${id(n)}`, outside)
  assert.equal(last.status, 429)
  assert.equal((await readMusicLink(db, 'other', 'songs', link('track', 's'), outside)).ok, true, 'another member goes on')
})

test('a save keeps what Spotify said, in one write, and turns every new pick into what is stored', async () => {
  const outside = spotify({ [`track:${sid('s')}`]: SONG, [`artist:${sid('f')}`]: { name: 'Far Act', images: [] } })
  const db = database({ artists: [{ id: uuid(1), slug: null, artist_name: 'Own Act', spotify_id: sid('a'), image_url: null }] })
  const choices = { concerts: [{ show: uuid(50) }], artists: [{ spotify: sid('a') }, { artist: uuid(1) }, { spotify: sid('f') }], songs: [{ spotify: sid('s') }] }
  const kept = await keepMusicPicks(db, 'm', choices, { ...outside, admin: db.admin })
  assert.deepEqual(kept, { ok: true, choices: { concerts: [{ show: uuid(50) }], artists: [{ artist: uuid(1) }, { music: uuid(900) }], songs: [{ music: uuid(901) }] } }, 'the same artist twice is one pick, and a list that was not sent is not made up')
  assert.deepEqual(db.kept, [[{ kind: 'artist', spotify_id: sid('f'), name: 'Far Act', artists: null, image_url: null }, { kind: 'track', spotify_id: sid('s'), name: 'Glass Tide', artists: 'Far Act, Guest', image_url: SONG.images[0].url }]])
  const failed = await keepMusicPicks(db, 'm', { songs: [{ spotify: sid('s') }, { spotify: sid('z') }] }, { ...outside, admin: db.admin })
  assert.equal(failed.ok, false)
  assert.equal(db.kept.length, 1, 'one that cannot be read: nothing is written')
  const plain = { concerts: [], songs: [{ music: uuid(7) }] }
  assert.equal((await keepMusicPicks(database(), 'm', plain, outside)).choices, plain, 'without a new pick nothing is asked')
})

test('a search finds artists by name, and songs and albums by their own name or their artist\'s; a short single is a song', async () => {
  const release = (n, name, artist, over = {}) => ({ id: uuid(n), name, spotify_id: sid(String(n)), image_url: null, release_type: 'album', total_tracks: 9, release_date: '2026-01-01', artist_id: artist, artists: [], artist: { artist_name: 'Night Act' }, ...over })
  const db = database({
    artists: [{ id: uuid(1), slug: null, artist_name: 'Night Act', spotify_id: null, image_url: null }, { id: uuid(2), slug: null, artist_name: '100% Real', spotify_id: null, image_url: null }],
    releases: [release(3, 'Tide', uuid(1)), release(4, 'Night Song', uuid(9), { release_type: 'single', total_tracks: 1 }), release(5, 'Long Night EP', uuid(9), { release_type: 'single', total_tracks: 5 })],
    music_references: [{ id: uuid(6), kind: 'track', spotify_id: sid('k'), name: 'Night Drive', artists: 'Far Act', image_url: null }, { id: uuid(7), kind: 'album', spotify_id: sid('l'), name: 'Night Records', artists: 'Far Act', image_url: null }],
  })
  const names = (found) => found.entries.map((entry) => entry.name)
  assert.deepEqual(names(await searchMusic(db, 'artists', 'night')), ['Night Act'])
  assert.deepEqual(names(await searchMusic(db, 'artists', '0%')), ['100% Real'], 'a percent sign is itself')
  assert.deepEqual(names(await searchMusic(db, 'artists', '_ight')), [])
  assert.deepEqual(names(await searchMusic(db, 'albums', 'night')).sort(), ['Long Night EP', 'Night Records', 'Tide'])
  const songs = await searchMusic(db, 'songs', 'night')
  assert.deepEqual([names(songs), songs.releases.map((entry) => entry.name).sort()], [['Night Drive'], ['Long Night EP', 'Night Song', 'Tide']], 'a song is one track: a release only leads to its songs')
  assert.deepEqual([isAlbum('single', 3), isAlbum('single', 4), isAlbum('album', 1), isAlbum(null, null)], [false, true, true, true])
})

test('the stored picks are read by id, and one that names nothing any more is left out', async () => {
  const db = database({ music_references: [{ id: uuid(3), kind: 'track', spotify_id: sid('c'), name: 'Kept Song', artists: 'Far Act', image_url: null }] })
  const found = await readMusicPicks(db, { artists: [{ artist: uuid(1) }], songs: [{ music: uuid(3) }], albums: [] })
  assert.deepEqual([...found.values()].map((entry) => [entry.name, entry.href]), [['Kept Song', link('track', 'c')]])
  const none = database()
  await readMusicPicks(none, { artists: [], songs: [], albums: [] })
  assert.deepEqual(none.asked, [], 'no music picks: no read')
})
