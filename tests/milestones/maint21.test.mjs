// MAINT-21: Apple Music release links. Component by component: 21A/21G the stored-link rules and the parser for a pasted
// link; 21B Apple's answers, title handling and the matching engine against synthetic answers shaped like the real ones
// (.local/maint-21/api-samples, inspected 2026-12-09); 21B/21D the server client (fixed endpoints, the background share of the
// shared budget, fresh reads); 21C the worker (claims, outcomes, time, budget and rate limits, failures); the cron route; 21E
// the administrator routes; 21G the release card; the non-blocking rule; audit wording; the Release Management entry.
// Nothing here reaches Apple, Supabase or Blob storage: every one is stubbed. Database behaviour (constraints, grants, the
// worker functions, retry schedule, audit, budget) is in tests/db/milestones/maint21-database.mjs, run by tests/db/baseline.test.mjs.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server.js'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react'))
const ADMIN = '0d210000-0000-4000-8000-000000000001'
const R1 = '0d210000-0000-4000-8000-0000000000a1'
const R2 = '0d210000-0000-4000-8000-0000000000a2'
const CLAIM1 = '0d210000-0000-4000-8000-0000000000c1'
const CLAIM2 = '0d210000-0000-4000-8000-0000000000c2'
const SP_ACT = 'AAAAAAAAAAAAAAAAAAAA21'
const SP_GUEST = 'BBBBBBBBBBBBBBBBBBBB21'
process.env.CRON_SECRET = 'maint21-test-secret-value'

// ---- Stubs ---------------------------------------------------------------------------------------------------------------
globalThis.m21 = {
  who: 'admin', rpcCalls: [], fetches: [], apple: null, serviceClients: 0, rpc: null, releases: [], artists: [],
}
const t = () => globalThis.m21
const stubs = {
  'server-only': '',
  '@/lib/admin': `export async function requireAdmin() {
    const t = globalThis.m21
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}' }
  }`,
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.m21
    return { user: t.who === 'anonymous' ? null : { id: '${ADMIN}' }, supabase: globalThis.m21Client('session') }
  }`,
  '@/lib/supabase/admin': `export function createSupabaseAdminClient() { globalThis.m21.serviceClients++; return globalThis.m21Client('service') }`,
  'next/link': `import { createElement } from ${reactUrl}
    export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt }) { return createElement('img', { src: String(src), alt }) }`,
  '@/components/ImageModal': 'export const ImageModal = ({ trigger }) => trigger',
  '@/components/ui/button': `export const ActionButton = ({ children }) => children
    export const Button = ({ children }) => children`,
  '@/components/ui/badge': `import { createElement } from ${reactUrl}
    export const Badge = ({ children }) => createElement('span', null, children)`,
  '@/components/SpotifyIcon': 'export const SpotifyIcon = () => null',
  '@/components/AppleMusicIcon': 'export const AppleMusicIcon = () => null',
}
const tsxModules = [new URL('components/ReleaseCard.tsx', root).href]
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    if (!tsxModules.some((module) => decodeURIComponent(module) === decodeURIComponent(url))) return next(url, context)
    return transpileTsx(url)
  },
})

/** The PostgREST builder parts the routes use, over t().releases and t().artists, and rpc through t().rpc. */
globalThis.m21Client = (kind) => ({
  kind,
  from(table) {
    const rows = table === 'releases' ? t().releases : table === 'artists' ? t().artists : assert.fail(`unexpected table ${table}`)
    const state = { filters: [] }
    const matches = () => rows.filter((row) => state.filters.every((f) => f(row)))
    const builder = {
      select() { return builder },
      eq(column, value) { state.filters.push((row) => row[column] === value); return builder },
      in(column, values) { state.filters.push((row) => values.includes(row[column])); return builder },
      not(column, op, value) { assert.equal(op, 'is'); assert.equal(value, null); state.filters.push((row) => row[column] !== null && row[column] !== undefined); return builder },
      async maybeSingle() { return { data: matches()[0] ?? null, error: null } },
      then(resolve, reject) { return Promise.resolve({ data: matches(), error: null }).then(resolve, reject) },
    }
    return builder
  },
  async rpc(name, args) {
    t().rpcCalls.push([kind, name, args])
    if (!t().rpc) throw new Error(`unexpected rpc ${name}`)
    return t().rpc(name, args, kind)
  },
})

const reset = (who = 'admin') => Object.assign(t(), { who, rpcCalls: [], fetches: [], apple: null, serviceClients: 0, rpc: null, releases: [], artists: [] })

// ---- A fake of Apple's public API, shaped like the real answers ----------------------------------------------------------
const day = (date, hour = '12') => `${date}T${hour}:00:00Z`
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const coll = ({ id, name, artist = 'Example Act', artistId = 5000001, tracks = 1, date = '2026-11-20', explicit = 'explicit', type = 'Album' }) => ({
  wrapperType: 'collection', collectionType: type, artistId, collectionId: id, artistName: artist, collectionName: name,
  collectionCensoredName: name, collectionViewUrl: `https://music.apple.com/us/album/${slug(name)}/${id}?uo=4`, collectionExplicitness: explicit,
  trackCount: tracks, country: 'USA', currency: 'USD', releaseDate: day(date, tracks === 1 ? '12' : '08'), primaryGenreName: 'Pop',
  artworkUrl100: `https://is1-ssl.mzstatic.com/image/thumb/x/${id}/100x100bb.jpg`,
})
const song = ({ id, name, collectionId, collectionName, artist = 'Example Act', artistId = 5000001, tracks = 1, date = '2026-11-20', explicit = 'explicit' }) => ({
  wrapperType: 'track', kind: 'song', artistId, collectionId, trackId: id, artistName: artist, collectionName, trackName: name,
  collectionViewUrl: `https://music.apple.com/us/album/${slug(name)}/${collectionId}?i=${id}&uo=4`,
  trackViewUrl: `https://music.apple.com/us/album/${slug(name)}/${collectionId}?i=${id}&uo=4`,
  releaseDate: day(date), collectionExplicitness: explicit, trackExplicitness: explicit, trackCount: tracks, trackNumber: 1, country: 'USA',
})
const artistRecord = (id, name) => ({ wrapperType: 'artist', artistType: 'Artist', artistName: name, artistId: id, artistLinkUrl: `https://music.apple.com/us/artist/${slug(name)}/${id}?uo=4` })
const body = (...results) => `\n\n\n{\n "resultCount":${results.length},\n "results": [\n${results.map((r) => JSON.stringify(r)).join(', \n')}]\n}\n\n\n`
const ok = (...results) => new Response(body(...results), { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8' } })
globalThis.fetch = async (input, init) => {
  const url = String(input)
  t().fetches.push(url)
  assert.ok(init?.signal, 'every request has a timeout')
  if (t().apple) return t().apple(new URL(url))
  return ok()
}

const engine = await import('../../lib/apple-music-release.ts')
const server = await import('../../lib/apple-music.server.ts')
const matching = await import('../../lib/release-apple-music.server.ts')
const shared = await import('../../lib/release-apple-music.ts')
const audit = await import('../../lib/audit.ts')
const sections = await import('../../lib/settings-sections.ts')
const cronRoute = await import('../../app/api/cron/apple-music-releases/route.ts')
const directoryRoute = await import('../../app/api/releases/apple-music/route.ts')
const matchingRoute = await import('../../app/api/releases/apple-music/matching/route.ts')
const linkRoute = await import('../../app/api/releases/[id]/apple-music/route.ts')
const searchRoute = await import('../../app/api/releases/[id]/apple-music/search/route.ts')
const { ReleaseCard } = await import('../../components/ReleaseCard.tsx')

const source = (path) => readFileSync(new URL(path, root), 'utf8')
const params = (id) => ({ params: Promise.resolve({ id }) })
const req = (path, method = 'GET', payload, headers = {}) => new NextRequest(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json', ...headers }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
})

/** A Spotify-tracked release as the worker or the search sees it. */
const rel = ({ name, type = 'single', date = '2026-11-20', tracks = 1, credits = ['Example Act'], appleArtists = [] }) => ({
  name, release_type: type, release_date: date, total_tracks: tracks, artists: credits.map((n, i) => ({ id: i === 0 ? SP_ACT : SP_GUEST, name: n })),
  artist_name: credits[0], apple_artists: appleArtists,
})
const candidates = (...results) => engine.parseAppleReleaseResults(JSON.parse(body(...results)))
const decide = (release, ...results) => engine.decideMatch(release, candidates(...results))

// ---- 21A/21G: links -----------------------------------------------------------------------------------------------------------

test('21A pasted links: albums, singles and EPs (any storefront, slug optional), songs by ?i= or /song/', () => {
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

test('21A stored links: the kind, identifier and URL must agree (the same rule as the database constraint)', () => {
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

// ---- 21B: Apple's answers and titles ----------------------------------------------------------------------------------------

test('21B answers: collections and songs are read; artists and malformed items are dropped; a song also yields its collection', () => {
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

test('21B titles: Apple suffixes, featured credits, case, accents and punctuation are ignored; version words are kept', () => {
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

// ---- 21B: the matching engine -----------------------------------------------------------------------------------------------

test('21B exact single: the single is linked (explicit over its clean twin), not the song, not the album it is also on', () => {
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

test('21B tolerated differences: capitalization, punctuation, featured-artist formatting, collaborations, EP suffix, a bonus track', () => {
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

test('21B refused: remix, live, acoustic, instrumental, sped up, editions, single versus album, other artists, similar titles, far dates', () => {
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

test('21B uncertain: several plausible releases stay unmatched (ambiguous); the linked Apple artist settles a same-name artist', () => {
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

test('21B song links only where appropriate: a one-track single found only as a song on an album links to that song', () => {
  const result = decide(rel({ name: 'Hidden Track' }), song({ id: 2000040, name: 'Hidden Track', collectionId: 1000040, collectionName: 'Big Album', tracks: 12 }))
  assert.equal(result.decision, 'match')
  assert.equal(result.best.candidate.kind, 'song')
  assert.equal(result.best.candidate.url, 'https://music.apple.com/us/album/hidden-track/1000040?i=2000040')
  const multi = decide(rel({ name: 'Hidden Track', tracks: 3 }), song({ id: 2000041, name: 'Hidden Track', collectionId: 1000041, collectionName: 'Big Album', tracks: 12 }))
  assert.equal(multi.decision, 'none', 'a multi-track release is never linked to one song')
  const album = decide(rel({ name: 'Long Story', type: 'album', tracks: 12 }), song({ id: 2000042, name: 'Long Story', collectionId: 1000042, collectionName: 'Other', tracks: 12 }))
  assert.equal(album.decision, 'none', 'an album is never linked to a song')
})

test('21B queries: the linked artist catalog first, then a song search; albums add an album search; UPC is not required', () => {
  assert.deepEqual(engine.releaseQueries(rel({ name: 'Golden Hour (feat. Guest)', appleArtists: ['5000001'] })), [
    { type: 'catalog', artistId: '5000001' }, { type: 'search', entity: 'song', term: 'example act golden hour' }])
  assert.deepEqual(engine.releaseQueries(rel({ name: 'Long Story (Deluxe Edition)', type: 'album', tracks: 16 })), [
    { type: 'search', entity: 'song', term: 'example act long story deluxe edition' }, { type: 'search', entity: 'album', term: 'example act long story deluxe edition' }])
  assert.doesNotMatch(source('lib/apple-music-release.ts'), /\bupc\b/i, 'no UPC is stored for releases, so none is used')
})

// ---- 21B/21D: the server client ---------------------------------------------------------------------------------------------

test('21D client: only the fixed endpoints, each request claims the given share, fresh reads skip the cache', async () => {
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

test('21E lookup: a pasted number is verified with Apple in its storefront; an artist or unknown number is not a release', async () => {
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

// ---- 21B gathering ------------------------------------------------------------------------------------------------------------

test('21B gathering: stops at the first clear match, reuses a catalog within a run, and reports failures', async () => {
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

// ---- 21C: the worker ------------------------------------------------------------------------------------------------------------

const item = (id, claim, over = {}) => ({ release_id: id, claim, ...rel({ name: 'Golden Hour', ...over }), apple_artists: over.appleArtists ?? [] })
function workerDb({ begin, claimWait = () => 0, recordError = false } = {}) {
  const calls = []
  const claims = []
  return {
    calls, claims,
    async rpc(name, args) {
      calls.push([name, args])
      if (name === 'apple_music_release_worker_begin') return { data: begin, error: null }
      if (name === 'claim_apple_music_worker_request') { claims.push(args.p_kind); return { data: args.p_kind === 'penalty' ? 60 : claimWait(claims.length), error: null } }
      if (name === 'apple_music_release_worker_record') return recordError ? { data: null, error: { code: 'XX000' } } : { data: args.p_outcome === 'matched' ? 'linked' : 'recorded', error: null }
      if (name === 'apple_music_release_worker_finish') return { data: {}, error: null }
      throw new Error(`unexpected rpc ${name}`)
    },
  }
}
const finishArgs = (db) => db.calls.find(([name]) => name === 'apple_music_release_worker_finish')[1]
const records = (db) => db.calls.filter(([name]) => name === 'apple_music_release_worker_record').map(([, a]) => [a.p_release_id, a.p_outcome, a.p_id, a.p_kind])

test('21C worker: matched releases are linked automatically, others recorded for tomorrow, and the run is finished', async () => {
  reset()
  t().apple = (url) => url.searchParams.get('term')?.includes('golden hour') ? ok(song({ id: 2000001, name: 'Golden Hour', collectionId: 1000001, collectionName: 'Golden Hour - Single' }), coll({ id: 1000001, name: 'Golden Hour - Single' })) : ok()
  const db = workerDb({ begin: { status: 'started', run: 7, items: [item(R1, CLAIM1), item(R2, CLAIM2, { name: 'Unknown Song' })] } })
  const summary = await matching.runReleaseMatching(db, 'scheduled', null)
  assert.equal(summary.status, 'finished')
  assert.deepEqual(records(db), [[R1, 'matched', '1000001', 'album'], [R2, 'unmatched', null, null]])
  assert.deepEqual(db.claims, ['background', 'background'], 'the background share of the shared budget')
  const finish = finishArgs(db)
  assert.deepEqual([finish.p_run, finish.p_unprocessed, finish.p_requests, finish.p_stop], [7, [], 2, 'done'])
  const begin = db.calls[0][1]
  assert.deepEqual([begin.p_trigger, begin.p_limit, begin.p_lease_seconds, begin.p_started_by], ['scheduled', 8, 120, null])
})

test('21C worker: switched off or already running does nothing; a bad answer is an error without Apple', async () => {
  reset()
  assert.deepEqual(await matching.runReleaseMatching(workerDb({ begin: { status: 'disabled' } }), 'scheduled', null), { status: 'disabled' })
  assert.deepEqual(await matching.runReleaseMatching(workerDb({ begin: { status: 'busy', until: '2026-12-09T12:00:00Z' } }), 'scheduled', null), { status: 'busy' })
  assert.deepEqual(await matching.runReleaseMatching(workerDb({ begin: { status: 'started', run: 'x' } }), 'scheduled', null), { status: 'error' })
  assert.deepEqual(t().fetches, [], 'Apple was not asked')
})

test('21C worker: the budget and Apple rate limits stop the run and give back what it did not reach, untouched', async () => {
  reset()
  t().apple = () => ok()
  const budget = workerDb({ claimWait: () => 30, begin: { status: 'started', run: 8, items: [item(R1, CLAIM1), item(R2, CLAIM2)] } })
  const summary = await matching.runReleaseMatching(budget, 'scheduled', null, { sleep: async () => assert.fail('a long wait is not slept through') })
  assert.equal(summary.stop, 'budget')
  assert.deepEqual(records(budget), [], 'no outcome is recorded for a release that was not searched')
  assert.deepEqual(finishArgs(budget).p_unprocessed, [{ release_id: R1, claim: CLAIM1 }, { release_id: R2, claim: CLAIM2 }])

  reset()
  t().apple = () => new Response('Too Many Requests', { status: 429 })
  const limited = workerDb({ begin: { status: 'started', run: 9, items: [item(R1, CLAIM1), item(R2, CLAIM2)] } })
  const summary2 = await matching.runReleaseMatching(limited, 'scheduled', null)
  assert.equal(summary2.stop, 'rate_limited')
  assert.ok(limited.claims.includes('penalty'), 'Apple refusing us closes the shared budget for a minute')
  assert.equal(finishArgs(limited).p_unprocessed.length, 2)

  reset()
  t().apple = () => ok()
  const sleeps = []
  const short = workerDb({ claimWait: (n) => (n === 1 ? 5 : 0), begin: { status: 'started', run: 10, items: [item(R1, CLAIM1)] } })
  const summary3 = await matching.runReleaseMatching(short, 'scheduled', null, { sleep: async (ms) => { sleeps.push(ms) } })
  assert.deepEqual(sleeps, [5000], 'a short wait for a slot is slept through')
  assert.equal(summary3.stop, 'done')
})

test('21C worker: Apple failing records a failure (retried with back-off); time and errors end the run cleanly', async () => {
  reset()
  t().apple = () => new Response('oops', { status: 503 })
  const failing = workerDb({ begin: { status: 'started', run: 11, items: [item(R1, CLAIM1)] } })
  await matching.runReleaseMatching(failing, 'scheduled', null, { sleep: async () => {} })
  assert.deepEqual(records(failing), [[R1, 'failed', null, null]])

  reset()
  t().apple = () => ok()
  let clock = 0
  const slow = workerDb({ begin: { status: 'started', run: 12, items: [item(R1, CLAIM1), item(R2, CLAIM2)] } })
  const timed = await matching.runReleaseMatching(slow, 'scheduled', null, { now: () => (clock += 20_000) })
  assert.equal(timed.stop, 'time')
  assert.ok(finishArgs(slow).p_unprocessed.length >= 1)

  reset()
  t().apple = () => ok()
  const broken = workerDb({ recordError: true, begin: { status: 'started', run: 13, items: [item(R1, CLAIM1), item(R2, CLAIM2)] } })
  const errored = await matching.runReleaseMatching(broken, 'scheduled', null)
  assert.equal(errored.stop, 'error')
  assert.deepEqual(finishArgs(broken).p_unprocessed, [{ release_id: R1, claim: CLAIM1 }, { release_id: R2, claim: CLAIM2 }], 'the run still gives back its claims')
})

// ---- 21C: the cron route ------------------------------------------------------------------------------------------------------

test('21C cron route: exactly the CRON_SECRET bearer; without it nothing is read, written or asked', async () => {
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: process.env.CRON_SECRET }]) {
    reset()
    const response = await cronRoute.GET(req('/api/cron/apple-music-releases', 'GET', undefined, headers))
    assert.equal(response.status, 401)
    assert.equal(t().serviceClients, 0, 'no database client before the secret is verified')
    assert.deepEqual(t().fetches, [])
  }
  reset()
  t().rpc = (name) => (name === 'apple_music_release_worker_begin' ? { data: { status: 'disabled' }, error: null } : assert.fail(name))
  const response = await cronRoute.POST(req('/api/cron/apple-music-releases', 'POST', undefined, { authorization: `Bearer ${process.env.CRON_SECRET}` }))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'disabled' })
  assert.equal(t().serviceClients, 1)
  assert.equal(cronRoute.maxDuration, 60)
})

// ---- 21E: administrator routes ------------------------------------------------------------------------------------------------

const releaseRow = { id: R1, name: 'Golden Hour', release_type: 'single', release_date: '2026-11-20', total_tracks: 1, artist_id: 'a1', apple_music_id: null, artists: [{ id: SP_ACT, name: 'Example Act' }] }

test('21E routes: members and visitors are refused before anything is read, written or asked of Apple', async () => {
  for (const [who, status] of [['member', 403], ['anonymous', 401]]) {
    reset(who)
    t().rpc = () => assert.fail('no database function for a non-administrator')
    for (const call of [
      () => directoryRoute.GET(req('/api/releases/apple-music')),
      () => matchingRoute.GET(),
      () => matchingRoute.PATCH(req('/api/releases/apple-music/matching', 'PATCH', { enabled: true })),
      () => matchingRoute.POST(req('/api/releases/apple-music/matching', 'POST', { action: 'run' })),
      () => linkRoute.GET(req(`/api/releases/${R1}/apple-music`), params(R1)),
      () => linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { url: 'https://music.apple.com/us/album/x/1000001', expected_apple_music_id: null }), params(R1)),
      () => searchRoute.GET(req(`/api/releases/${R1}/apple-music/search`), params(R1)),
    ]) {
      assert.equal((await call()).status, status)
    }
    assert.equal(t().serviceClients, 0)
    assert.deepEqual(t().fetches, [])
  }
})

test('21E directory: validated filters go to the database function on the administrator session', async () => {
  reset()
  t().rpc = (name, args) => ({ data: { releases: [], total: 0, offset: args.p_filter.offset, limit: args.p_filter.limit, counts: {} }, error: null })
  const response = await directoryRoute.GET(req('/api/releases/apple-music?search=golden&status=failed&sort=title&offset=50'))
  assert.equal(response.status, 200)
  assert.deepEqual(t().rpcCalls[0], ['session', 'admin_release_apple_music', { p_filter: { search: 'golden', status: 'failed', sort: 'title', offset: 50, limit: 50 } }])
  assert.equal((await directoryRoute.GET(req('/api/releases/apple-music?status=everything'))).status, 400)
})

test('21E matching: switch on the session; "Run a batch now" uses the service role only after the administrator check', async () => {
  reset()
  t().rpc = (name, args, kind) => {
    if (name === 'set_apple_music_release_matching') return { data: { status: 'updated', enabled: args.p_enabled }, error: null }
    if (name === 'apple_music_release_worker_begin') { assert.equal(kind, 'service'); assert.equal(args.p_trigger, 'administrator'); assert.equal(args.p_started_by, ADMIN); return { data: { status: 'busy' }, error: null } }
    if (name === 'retry_failed_release_apple_music') return { data: 3, error: null }
    return assert.fail(name)
  }
  assert.deepEqual(await (await matchingRoute.PATCH(req('/api/releases/apple-music/matching', 'PATCH', { enabled: true }))).json(), { status: 'updated', enabled: true })
  assert.equal(t().rpcCalls[0][0], 'session')
  assert.equal((await matchingRoute.PATCH(req('/api/releases/apple-music/matching', 'PATCH', { enabled: 'yes' }))).status, 400)
  assert.deepEqual(await (await matchingRoute.POST(req('/api/releases/apple-music/matching', 'POST', { action: 'run' }))).json(), { status: 'busy' })
  assert.equal(t().serviceClients, 1)
  assert.deepEqual(await (await matchingRoute.POST(req('/api/releases/apple-music/matching', 'POST', { action: 'retry_failed' }))).json(), { retried: 3 })
})

test('21E manual link: a pasted link is checked with Apple before anything is stored; a failure or a wrong page changes nothing', async () => {
  const row = { id: R1, apple_music_id: '1000001', apple_music_url: 'https://music.apple.com/gb/album/golden-hour/1000001', apple_music_kind: 'album', link_method: 'manual', search_disabled: false }
  const setup = () => {
    reset()
    t().rpc = (name, args) => name === 'claim_apple_music_request' ? (assert.equal(args.p_kind, 'interactive'), { data: 0, error: null })
      : name === 'set_release_apple_music' ? { data: { status: 'linked' }, error: null }
      : name === 'admin_release_apple_music' ? (assert.equal(args.p_filter.release_id, R1), { data: { releases: [row] }, error: null })
      : assert.fail(name)
  }
  setup()
  t().apple = () => ok(coll({ id: 1000001, name: 'Golden Hour - Single' }))
  const linked = await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { url: 'https://music.apple.com/gb/album/golden-hour/1000001?l=en', expected_apple_music_id: null }), params(R1))
  assert.equal(linked.status, 200)
  assert.equal(t().fetches[0], 'https://itunes.apple.com/lookup?id=1000001&country=gb')
  const set = t().rpcCalls.find(([, name]) => name === 'set_release_apple_music')
  assert.deepEqual(set[2], { p_release_id: R1, p_id: '1000001', p_url: 'https://music.apple.com/us/album/golden-hour-single/1000001', p_kind: 'album', p_expected_id: null, p_search_disabled: false })
  assert.equal((await linked.json()).state.link_method, 'manual')

  setup()
  const artist = await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { url: 'https://music.apple.com/us/artist/example-act/5000001', expected_apple_music_id: null }), params(R1))
  assert.equal(artist.status, 400)
  assert.match((await artist.json()).error, /artist profile/)
  assert.deepEqual(t().fetches, [], 'an artist link is refused without asking Apple')

  // Distinct numbers: the shared client remembers a successful answer for a day.
  for (const [answer, status, number] of [[() => ok(artistRecord(5000001, 'Example Act')), 400, '1000051'], [() => new Response('', { status: 503 }), 502, '1000052']]) {
    setup()
    t().apple = answer
    const failed = await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { apple_music_id: number, kind: 'album', expected_apple_music_id: '1000009' }), params(R1))
    assert.equal(failed.status, status)
    assert.ok(!t().rpcCalls.some(([, name]) => name === 'set_release_apple_music'), 'a failed attempt never overwrites the existing link')
  }
})

test('21E unlink and "Don\'t search": the two unlink choices and the switch reach the database functions', async () => {
  reset()
  t().rpc = (name) => name === 'admin_release_apple_music' ? { data: { releases: [{ id: R1, search_disabled: true }] }, error: null } : { data: { status: name === 'set_release_apple_music' ? 'unlinked' : 'updated' }, error: null }
  await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { unlink: true, searches: 'disable', expected_apple_music_id: '1000001' }), params(R1))
  await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { unlink: true, searches: 'allow', expected_apple_music_id: '1000001' }), params(R1))
  await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { search_disabled: true }), params(R1))
  const calls = t().rpcCalls.filter(([, name]) => name !== 'admin_release_apple_music').map(([, name, args]) => [name, args.p_search_disabled ?? args.p_disabled, args.p_id ?? null])
  assert.deepEqual(calls, [['set_release_apple_music', true, null], ['set_release_apple_music', false, null], ['set_release_apple_music_search', true, null]])
  assert.deepEqual(t().fetches, [], 'unlinking asks nothing of Apple')
  assert.equal((await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { unlink: true }), params(R1))).status, 400, 'an unlink must choose what happens next')
})

test('21E search: the same engine as automatic matching, every candidate scored, the best marked, nothing written', async () => {
  reset()
  t().releases = [releaseRow]
  t().artists = [{ id: 'a1', artist_name: 'Example Act', spotify_id: SP_ACT, apple_music_artist_id: '5000001' }]
  t().rpc = (name) => (name === 'claim_apple_music_request' ? { data: 0, error: null } : assert.fail(name))
  t().apple = (url) => url.pathname === '/lookup' ? ok(artistRecord(5000001, 'Example Act'), coll({ id: 1000001, name: 'Golden Hour - Single' }), coll({ id: 1000002, name: 'Golden Hour - Single', explicit: 'cleaned' }))
    : ok(coll({ id: 1000020, name: 'Golden Hour (Remix) - Single' }))
  const response = await searchRoute.GET(req(`/api/releases/${R1}/apple-music/search`), params(R1))
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.decision, 'match')
  assert.deepEqual(data.candidates.map((c) => [c.id, c.recommended, c.rejected]), [['1000001', true, null], ['1000002', false, null], ['1000020', false, 'Different version (remix)']])
  assert.equal(data.candidates[0].type_label, 'Single')
  assert.equal(t().fetches[0], 'https://itunes.apple.com/lookup?id=5000001&entity=album&limit=200&sort=recent&country=US', 'the linked Apple artist is used')
  assert.deepEqual(t().rpcCalls.map(([, name, args]) => [name, args.p_kind]), [['claim_apple_music_request', 'interactive'], ['claim_apple_music_request', 'interactive']])
})

// ---- 21G and the non-blocking rule ------------------------------------------------------------------------------------------

const card = (over = {}) => renderToStaticMarkup(createElement(ReleaseCard, { release: {
  id: R1, artist_id: 'a1', spotify_id: 'x', name: 'Golden Hour', release_type: 'single', release_date: '2026-11-20', total_tracks: 1,
  created_at: '2026-11-20T00:00:00Z', spotify_url: 'https://open.spotify.com/album/x', artists: [{ id: SP_ACT, name: 'Example Act' }], ...over,
} }))

test('21G release card: a stored link is a compact icon-only Apple Music action beside Spotify, with an accessible name', () => {
  const html = card({ apple_music_id: '1000001', apple_music_url: 'https://music.apple.com/us/album/golden-hour/1000001', apple_music_kind: 'album' })
  assert.match(html, /<a href="https:\/\/music\.apple\.com\/us\/album\/golden-hour\/1000001" target="_blank" rel="noopener noreferrer" aria-label="Open Golden Hour on Apple Music" title="Open on Apple Music">/)
  assert.ok(html.indexOf('on Spotify') < html.indexOf('on Apple Music'), 'Spotify first, then Apple Music')
  const song = card({ apple_music_id: '2000001', apple_music_url: 'https://music.apple.com/us/album/golden-hour/1000001?i=2000001', apple_music_kind: 'song' })
  assert.match(song, /\?i=2000001" target="_blank"/)
})

test('21G non-blocking: without a valid stored link the card is exactly as before, with no placeholder or status', () => {
  const before = card()
  assert.doesNotMatch(before, /apple/i)
  for (const over of [
    { apple_music_id: null, apple_music_url: null, apple_music_kind: null },
    { apple_music_id: '1000002', apple_music_url: 'https://music.apple.com/us/album/golden-hour/1000001', apple_music_kind: 'album' },
    { apple_music_id: '5000001', apple_music_url: 'https://music.apple.com/us/artist/example-act/5000001', apple_music_kind: 'album' },
    { apple_music_id: '1000001', apple_music_url: 'javascript:alert(1)//1000001', apple_music_kind: 'album' },
  ]) assert.equal(card(over), before, JSON.stringify(over))
})

test('non-blocking: member pages, Spotify sync, notifications and Discord never call Apple; Home reads stored links only', () => {
  for (const path of ['components/ReleaseCard.tsx', 'components/ReleasesFeed.tsx', 'app/api/releases/route.ts', 'app/api/artists/[id]/route.ts', 'lib/dashboard/queries.ts',
    'lib/release-refresh.ts', 'app/api/cron/check-releases/route.ts']) {
    const text = source(path)
    assert.doesNotMatch(text, /apple-music\.server|release-apple-music\.server|itunes\.apple\.com/, `${path} never asks Apple`)
  }
  for (const path of ['lib/release-refresh.ts', 'app/api/cron/check-releases/route.ts']) {
    assert.doesNotMatch(source(path), /apple/i, `${path}: Spotify sync knows nothing of Apple Music`)
  }
  const home = source('lib/dashboard/queries.ts')
  assert.match(home, /if \(result\.error\?\.code === '42703'\) result = await read\(releaseColumns\)/, 'Home still shows New Music where the Apple columns do not exist yet')
})

// ---- Audit, settings and the shared module ----------------------------------------------------------------------------------

test('audit wording: manual release link changes and the matching switch read as sentences', () => {
  const event = (changes) => ({ id: 1, occurred_at: '2026-12-09T12:00:00Z', actor_kind: 'member', actor_id: ADMIN, actor_name: 'Ada', actor_username: 'ada', actor_is_admin: true, summary: null, changes })
  const change = (entity_type, changes, label = 'Golden Hour') => ({ entity_type, entity_id: R1, entity_label: label, entity_detail: '2026-11-20', operation: 'updated', replaced: null, changes })
  assert.equal(audit.auditHeadline(event([change('release', { apple_music_url: { to: 'https://music.apple.com/us/album/x/1' } })])).title, 'Linked release “Golden Hour” to Apple Music')
  assert.equal(audit.auditHeadline(event([change('release', { apple_music_url: { from: 'a', to: 'b' } })])).title, 'Changed the Apple Music link of release “Golden Hour”')
  const removed = audit.auditHeadline(event([change('release', { apple_music_url: { from: 'a' }, apple_music_search: { from: 'automatic', to: 'off' } })]))
  assert.equal(removed.title, 'Removed the Apple Music link of release “Golden Hour”')
  assert.equal(removed.detail, "Set to Don't search")
  assert.equal(audit.auditHeadline(event([change('release', { apple_music_search: { from: 'automatic', to: 'off' } })])).title, "Set release “Golden Hour” to Don't search")
  assert.equal(audit.auditHeadline(event([change('release_matching', { enabled: { from: false, to: true } }, 'Automatic Apple Music matching')])).title, 'Turned on automatic Apple Music matching')
  assert.deepEqual(audit.auditFieldRows(change('release', { apple_music_search: { from: 'automatic', to: 'off' } })).map((r) => [r.label, r.before?.text, r.after?.text]),
    [['Automatic Apple Music search', 'Automatic', "Don't search"]])
  assert.ok(audit.AUDIT_RECORDS.some(([value]) => value === 'release'))
})

test('Release Management: an administrator destination with its own server check, and the backfill estimate', () => {
  const entry = sections.administrationSections.find((s) => s.id === 'release-management')
  assert.equal(entry.href, '/my-profile/settings/admin/releases')
  assert.match(source('app/my-profile/settings/admin/releases/page.tsx'), /requireSettingsAdmin\('release-management'\)/)
  assert.match(source('components/releases/ReleaseManagement.tsx'), /AdminWorkspaceLayout section="release-management"/)
  assert.equal(shared.estimateBackfill(0), null)
  assert.equal(shared.estimateBackfill(30), 'under an hour')
  assert.equal(shared.estimateBackfill(720), 'about 10 hours')
  assert.equal(shared.estimateBackfill(1227), 'about 18 hours')
  assert.equal(shared.estimateBackfill(5000), 'about 3 days')
  assert.deepEqual([...shared.RELEASE_STATUS_FILTERS], ['all', 'linked', 'automatic', 'manual', 'unmatched', 'failed', 'not_searched', 'disabled'])
})
