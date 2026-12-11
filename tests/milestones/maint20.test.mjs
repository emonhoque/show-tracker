// MAINT-20: Apple Music artist profiles. Component by component: 20A/20B the identifier and URL rules, the parser for Apple's
// answers and the server client (fixed endpoints, shared budget, cache, retry); 20C the administrator routes; 20D the matching
// rules and the bulk runner; 20E the member-facing surfaces. Nothing here reaches Apple, Supabase or Blob storage: every one
// is stubbed. Database behaviour (grants, constraints, audit, the budget function) is in the canonical database suite
// (tests/db/milestones/maint20-database.mjs). Real Apple compatibility is recorded in .local/maint-20/FINAL-REPORT.md.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'
import { chainRel } from '../helpers/database/migration-source.mjs'

const ADMIN = '0d000000-0000-4000-8000-000000000001'
const A1 = '0d000000-0000-4000-8000-000000000a01'
const A2 = '0d000000-0000-4000-8000-000000000a02'
const A3 = '0d000000-0000-4000-8000-000000000a03'
const SP1 = 'AAAAAAAAAAAAAAAAAAAAA1'

// ---- Stubs ---------------------------------------------------------------------------------------------------------------
globalThis.m20 = {
  who: 'admin', // 'admin' | 'member' | 'anonymous'
  artists: [],
  rpcCalls: [],
  claims: [],
  claimWait: 0,      // seconds the budget asks the caller to wait
  claimError: false, // the budget cannot be read
  rpcError: null,
  rpcResult: null,   // overrides the stubbed function result
  fetches: [],
  apple: null,       // (url) => Response
}
const t = () => globalThis.m20
const stubs = {
  'server-only': '',
  '@/lib/admin': `export async function requireAdmin() {
    const t = globalThis.m20
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}' }
  }`,
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.m20
    return { user: t.who === 'anonymous' ? null : { id: '${ADMIN}' }, supabase: globalThis.m20Client() }
  }`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const URL_OK = /^https:\/\/music\.apple\.com\/[a-z]{2}\/artist\/([A-Za-z0-9%._~-]{1,200}\/)?[0-9]{1,15}$/

/** The parts of the PostgREST builder and the three database functions the routes use. */
globalThis.m20Client = () => ({
  from(table) {
    assert.equal(table, 'artists')
    const state = { filters: [], columns: null }
    const matches = () => t().artists.filter((row) => state.filters.every((f) => f(row)))
    const project = (row) => (state.columns ? Object.fromEntries(state.columns.filter((c) => c in row).map((c) => [c, row[c]])) : { ...row })
    const builder = {
      select(columns) { state.columns = columns.split(',').map((c) => c.trim()); return builder },
      eq(column, value) { state.filters.push((row) => row[column] === value); return builder },
      neq(column, value) { state.filters.push((row) => row[column] !== value); return builder },
      in(column, values) { state.filters.push((row) => values.includes(row[column])); return builder },
      async maybeSingle() { const row = matches()[0]; return { data: row ? project(row) : null, error: null } },
      then(resolve, reject) { return Promise.resolve({ data: matches().map(project), error: null }).then(resolve, reject) },
    }
    return builder
  },
  async rpc(name, args) {
    t().rpcCalls.push([name, args])
    if (name === 'claim_apple_music_request') {
      t().claims.push(args.p_kind)
      if (t().claimError) return { data: null, error: { code: 'XX000' } }
      return { data: args.p_kind === 'penalty' ? 60 : t().claimWait, error: null }
    }
    if (t().rpcError) return { data: null, error: t().rpcError }
    if (t().rpcResult) return { data: t().rpcResult, error: null }
    if (name === 'set_artist_apple_music') return { data: setOne(args.p_artist_id, args.p_apple_music_id, args.p_apple_music_url, args.p_expected_id), error: null }
    if (name === 'link_artists_apple_music') {
      return { data: { results: args.p_items.map((item) => ({ artist_id: item.artist_id, ...setOne(item.artist_id, item.apple_music_id, item.apple_music_url, null) })) }, error: null }
    }
    throw new Error(`unexpected rpc ${name}`)
  },
})

/** A JavaScript mirror of private.apply_artist_apple_music, only to exercise the routes' mapping of its answers. */
function setOne(artistId, id, url, expected) {
  const row = t().artists.find((r) => r.id === artistId)
  if (!row) return { status: 'not_found' }
  if ((row.apple_music_artist_id ?? null) !== (expected ?? null)) return { status: 'stale' }
  if (id === null) { if (row.apple_music_artist_id === null) return { status: 'unchanged' }; row.apple_music_artist_id = null; row.apple_music_url = null; return { status: 'unlinked' } }
  if (!/^[1-9][0-9]{0,14}$/.test(id) || !URL_OK.test(url ?? '') || !url.endsWith(`/${id}`)) return { status: 'invalid' }
  const holder = t().artists.find((r) => r.apple_music_artist_id === id && r.id !== artistId)
  if (holder) return { status: 'conflict', holder: { id: holder.id, artist_name: holder.artist_name } }
  row.apple_music_artist_id = id
  row.apple_music_url = url
  return { status: 'linked' }
}

const artistRow = (over = {}) => ({
  id: A1, artist_name: 'Phoebe Bridgers', disambiguation: null, spotify_id: null, spotify_url: null, apple_music_artist_id: null, apple_music_url: null,
  image_url: null, is_active: false, slug: 'phoebe-bridgers', ...over,
})
const reset = (who = 'admin') => {
  Object.assign(t(), { who, artists: [], rpcCalls: [], claims: [], claimWait: 0, claimError: false, rpcError: null, rpcResult: null, fetches: [], apple: null })
}

// ---- A fake of Apple's public API, shaped like the real answers (inspected 2026-12-09) -----------------------------------------
const artistRecord = (id, name, over = {}) => ({
  wrapperType: 'artist', artistType: 'Artist', artistName: name, artistLinkUrl: `https://music.apple.com/us/artist/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}/${id}?uo=4`,
  artistId: id, ...over,
})
const body = (...results) => `\n\n\n{\n "resultCount":${results.length},\n "results": [\n${results.map((r) => JSON.stringify(r)).join(', \n')}]\n}\n\n\n`
const ok = (text) => new Response(text, { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'max-age=86400' } })
const PHOEBE = artistRecord(697833299, 'Phoebe Bridgers', { amgArtistId: 2910279, primaryGenreName: 'Alternative', primaryGenreId: 20 })
const BURNER = artistRecord(6800072306, 'Phoebe Bridgers Burner')
globalThis.fetch = async (input, init) => {
  const url = String(input)
  t().fetches.push(url)
  assert.ok(init?.signal, 'every request has a timeout')
  if (t().apple) return t().apple(url)
  return ok(body())
}

const apple = await import('../../lib/apple-music.ts')
const server = await import('../../lib/apple-music.server.ts')
const matching = await import('../../lib/apple-music-matching.ts')
const bulk = await import('../../lib/apple-music-bulk.ts')
const directory = await import('../../lib/artist-directory.ts')
const searchRoute = await import('../../app/api/artists/apple-music/search/route.ts')
const linkRoute = await import('../../app/api/artists/[id]/apple-music/route.ts')
const applyRoute = await import('../../app/api/artists/apple-music/apply/route.ts')

const params = (id) => ({ params: Promise.resolve({ id }) })
const post = (path, payload) => new NextRequest(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
const get = (path) => new NextRequest(`http://localhost${path}`)
const noAppleCall = () => assert.deepEqual(t().fetches, [], 'Apple was not asked')

// ---- 20A/20B: identifiers and links ---------------------------------------------------------------------------------------

test('20B parse: any storefront, with or without the slug, query and fragment ignored', () => {
  for (const [input, id, storefront] of [
    ['https://music.apple.com/us/artist/phoebe-bridgers/697833299', '697833299', 'us'],
    ['https://music.apple.com/gb/artist/phoebe-bridgers/697833299', '697833299', 'gb'],
    ['https://music.apple.com/JP/artist/x/42/', '42', 'jp'],
    ['https://music.apple.com/us/artist/697833299', '697833299', 'us'],
    ['  https://music.apple.com/us/artist/bj%C3%B6rk/295015?uo=4#top ', '295015', 'us'],
    ['https://music.apple.com/us/artist/phoebe-bridgers/697833299?l=es&ls=1', '697833299', 'us'],
  ]) assert.deepEqual(apple.parseAppleMusicProfileUrl(input), { ok: true, id, storefront }, input)
})

test('20B parse: other hosts, schemes, albums, tracks, malformed ids and non-artist pages are refused with a reason', () => {
  const refused = (input, pattern) => {
    const result = apple.parseAppleMusicProfileUrl(input)
    assert.equal(result.ok, false, input)
    if (pattern) assert.match(result.error, pattern, input)
  }
  refused('', /Paste/)
  refused('not a url', /not a web address/)
  refused('http://music.apple.com/us/artist/x/1', /https/)
  refused('ftp://music.apple.com/us/artist/x/1', /https/)
  refused('javascript:alert(1)', /https/)
  refused('https://open.spotify.com/artist/AAAAAAAAAAAAAAAAAAAAA1', /not an Apple Music link/)
  refused('https://music.apple.com.evil.example/us/artist/x/1', /not an Apple Music link/)
  refused('https://evil.example/music.apple.com/us/artist/x/1', /not an Apple Music link/)
  refused('https://itunes.apple.com/us/artist/x/id1', /not an Apple Music link/)
  refused('https://user:pw@music.apple.com/us/artist/x/1', /plain Apple Music link/)
  refused('https://music.apple.com:8443/us/artist/x/1', /plain Apple Music link/)
  refused('https://music.apple.com/us/album/some-album/1537676681', /album/)
  refused('https://music.apple.com/us/album/some-album/1537676681?i=1537676690', /album/)
  refused('https://music.apple.com/us/song/some-song/1537676690', /song/)
  refused('https://music.apple.com/us/playlist/mix/pl.u-abc', /playlist/)
  refused('https://music.apple.com/us/artist/x/abc', /artist number/)
  refused('https://music.apple.com/us/artist/x/0123', /artist number/)
  refused('https://music.apple.com/us/artist/x/12345678901234567890', /artist number/)
  refused('https://music.apple.com/us/artist/x/1/extra', undefined)
  refused('https://music.apple.com/us/artist', undefined)
  refused('https://music.apple.com/artist/x/1', undefined)
  refused('https://music.apple.com/usa/artist/x/1', undefined)
  refused(`https://music.apple.com/us/artist/${'x'.repeat(600)}/1`, /too long/)
})

test('20B stored link: Apple’s own artistLinkUrl without its query; an odd slug falls back to the slug-less link; never another artist’s', () => {
  assert.equal(apple.normalizeAppleArtistLink('https://music.apple.com/us/artist/phoebe-bridgers/697833299?uo=4', '697833299'), 'https://music.apple.com/us/artist/phoebe-bridgers/697833299')
  assert.equal(apple.normalizeAppleArtistLink('https://music.apple.com/gb/artist/bj%C3%B6rk/295015?uo=4', '295015'), 'https://music.apple.com/gb/artist/bj%C3%B6rk/295015')
  assert.equal(apple.normalizeAppleArtistLink('https://music.apple.com/us/artist/a(b)/295015', '295015'), 'https://music.apple.com/us/artist/295015', 'an odd slug is dropped')
  assert.equal(apple.normalizeAppleArtistLink('https://music.apple.com/us/artist/x/999', '295015'), null, 'a link for another identifier is not accepted')
  assert.equal(apple.normalizeAppleArtistLink(undefined, '295015'), 'https://music.apple.com/us/artist/295015')
  assert.equal(apple.normalizeAppleArtistLink('anything', 'not-an-id'), null)
  for (const url of ['https://music.apple.com/us/artist/phoebe-bridgers/697833299', 'https://music.apple.com/us/artist/1', 'https://music.apple.com/gb/artist/bj%C3%B6rk/295015']) {
    assert.equal(apple.isAppleMusicArtistUrl(url), true, url)
  }
  for (const url of ['https://music.apple.com/us/album/x/1', 'http://music.apple.com/us/artist/1', 'https://music.apple.com/us/artist/x/1?uo=4', 'javascript:alert(1)', 'https://music.apple.com/us/artist/x/1 ', null, 5]) {
    assert.equal(apple.isAppleMusicArtistUrl(url), false, String(url))
  }
  assert.equal(apple.appleMusicUrlMatchesId('https://music.apple.com/us/artist/x/12', '12'), true)
  assert.equal(apple.appleMusicUrlMatchesId('https://music.apple.com/us/artist/x/12', '2'), false, 'the id must be the whole last segment')
})

test('20B Apple’s answers: artists only, numeric ids, names cleaned, no invented fields; albums, tracks and malformed items are dropped', () => {
  const parsed = apple.parseAppleResults(JSON.parse(body(
    PHOEBE, BURNER,
    { wrapperType: 'collection', collectionType: 'Album', artistId: 697833299, collectionId: 1, artistName: 'Phoebe Bridgers' },
    { wrapperType: 'track', artistId: 5, artistName: 'Song' },
    { wrapperType: 'artist', artistId: '123', artistName: 'String Id' },
    { wrapperType: 'artist', artistId: -4, artistName: 'Negative' },
    { wrapperType: 'artist', artistId: 9, artistName: '   ' },
    { wrapperType: 'artist', artistId: 10 },
    { wrapperType: 'artist', artistId: 697833299, artistName: 'Duplicate' },
    null, 'text',
  )))
  assert.deepEqual(parsed, [
    { id: '697833299', name: 'Phoebe Bridgers', genre: 'Alternative', profile_url: 'https://music.apple.com/us/artist/phoebe-bridgers/697833299', show_tracker: null },
    { id: '6800072306', name: 'Phoebe Bridgers Burner', genre: null, profile_url: 'https://music.apple.com/us/artist/phoebe-bridgers-burner/6800072306', show_tracker: null },
  ])
  assert.deepEqual(apple.parseAppleResults({ resultCount: 0, results: [] }), [])
  assert.equal(apple.parseAppleResults({ results: 'nope' }), null)
  assert.equal(apple.parseAppleResults(null), null)
  assert.equal('artwork_url' in parsed[0] || 'image_url' in parsed[0] || 'followers' in parsed[0], false, 'no artwork or popularity is ever fabricated')
})

// ---- 20B: the server client --------------------------------------------------------------------------------------------------

const clientWith = (handler, extra = {}) => {
  const urls = []
  const client = server.createAppleMusicClient({ fetch: async (input) => { urls.push(String(input)); return handler(String(input), urls.length) }, sleep: async () => {}, ...extra })
  return { client, urls }
}
const grant = (log = []) => async (kind) => { log.push(kind); return 0 }

test('20B client: only Apple’s two fixed endpoints are called, with the documented search parameters', async () => {
  const { client, urls } = clientWith(() => ok(body(PHOEBE)))
  const log = []
  const found = await client.searchArtists('  Phoebe   Bridgers ', 'interactive', grant(log))
  assert.equal(found.ok, true)
  assert.equal(found.value[0].id, '697833299')
  const url = new URL(urls[0])
  assert.equal(`${url.origin}${url.pathname}`, 'https://itunes.apple.com/search')
  assert.deepEqual(Object.fromEntries(url.searchParams), { term: 'Phoebe Bridgers', media: 'music', entity: 'musicArtist', country: 'US', limit: '10' })
  const looked = await client.lookupArtist('697833299', 'gb', grant(log))
  assert.equal(looked.ok && looked.value.id, '697833299')
  const lookup = new URL(urls[1])
  assert.equal(`${lookup.origin}${lookup.pathname}`, 'https://itunes.apple.com/lookup')
  assert.deepEqual(Object.fromEntries(lookup.searchParams), { id: '697833299', entity: 'musicArtist', country: 'gb' })
  assert.deepEqual(log, ['interactive', 'interactive'])
})

test('20B client: a term cannot redirect the request (it is only ever a query parameter); control characters and length are cleaned', async () => {
  const { client, urls } = clientWith(() => ok(body()))
  await client.searchArtists('x&country=GB&limit=200#frag\n\u0000//evil.example', 'interactive', grant())
  const url = new URL(urls[0])
  assert.equal(url.hostname, 'itunes.apple.com')
  assert.equal(url.searchParams.get('country'), 'US')
  assert.equal(url.searchParams.get('limit'), '10')
  assert.match(url.searchParams.get('term'), /^x&country=GB&limit=200#frag +\/\/evil\.example$/)
  await client.searchArtists('y'.repeat(500), 'interactive', grant())
  assert.equal(new URL(urls[1]).searchParams.get('term').length, 100)
  const blank = await client.searchArtists('   ', 'interactive', grant())
  assert.deepEqual(blank, { ok: true, value: [], cached: true })
  assert.equal(urls.length, 2, 'an empty term makes no request')
})

test('20B client: identifiers and storefronts that are not well formed are never sent', async () => {
  const { client, urls } = clientWith(() => ok(body(PHOEBE)))
  for (const [id, storefront] of [['abc', 'us'], ['1;2', 'us'], ['697833299', 'usa'], ['697833299', 'U/'], ['697833299', '../x'], ['', 'us']]) {
    assert.deepEqual(await client.lookupArtist(id, storefront, grant()), { ok: true, value: null, cached: true })
  }
  assert.equal(urls.length, 0)
})

test('20B client: a lookup for an album or track id finds no artist; the identifier must be the one asked for', async () => {
  const { client } = clientWith(() => ok(body({ wrapperType: 'collection', collectionType: 'Album', artistId: 697833299, collectionId: 1537676681, artistName: 'Phoebe Bridgers' })))
  assert.deepEqual(await client.lookupArtist('1537676681', 'us', grant()), { ok: true, value: null, cached: false })
  const other = clientWith(() => ok(body(PHOEBE)))
  assert.deepEqual(await other.client.lookupArtist('111', 'us', grant()), { ok: true, value: null, cached: false }, 'Apple answered a different artist')
  const empty = clientWith(() => ok('\n\n\n{\n "resultCount":0,\n "results": []\n}\n\n\n'))
  assert.deepEqual(await empty.client.lookupArtist('1', 'us', grant()), { ok: true, value: null, cached: false })
})

test('20B client: a cached answer and a request already in flight spend no budget', async () => {
  const claims = []
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const { client, urls } = clientWith(async () => { await gate; return ok(body(PHOEBE)) })
  const first = client.searchArtists('Phoebe Bridgers', 'bulk', grant(claims))
  const second = client.searchArtists('Phoebe Bridgers', 'bulk', grant(claims))
  release()
  const [a, b] = await Promise.all([first, second])
  assert.equal(a.ok && b.ok, true)
  assert.equal(urls.length, 1, 'two simultaneous identical searches make one request')
  assert.equal(claims.length, 1, 'and claim one slot')
  const again = await client.searchArtists('Phoebe Bridgers', 'bulk', grant(claims))
  assert.equal(again.cached, true)
  assert.equal(urls.length, 1)
  assert.equal(claims.length, 1)
})

test('20B client: the answer cache expires after a day and is bounded', async () => {
  let now = 1_000_000
  const { client, urls } = clientWith(() => ok(body(PHOEBE)), { now: () => now })
  await client.searchArtists('a', 'interactive', grant())
  now += server.APPLE_SERVER.cacheMs - 1
  await client.searchArtists('a', 'interactive', grant())
  assert.equal(urls.length, 1)
  now += 2
  await client.searchArtists('a', 'interactive', grant())
  assert.equal(urls.length, 2, 'an answer older than a day is fetched again')
  for (let i = 0; i < server.APPLE_SERVER.cacheEntries + 20; i++) await client.searchArtists(`name ${i}`, 'interactive', grant())
  const before = urls.length
  await client.searchArtists('name 0', 'interactive', grant())
  assert.equal(urls.length, before + 1, 'the oldest entries were evicted')
})

test('20B client: a used-up budget answers 429 with the wait, makes no request and caches nothing; an unreadable budget answers 503', async () => {
  const { client, urls } = clientWith(() => ok(body(PHOEBE)))
  assert.deepEqual(await client.searchArtists('q', 'bulk', async () => 17), { ok: false, status: 429, error: 'Apple Music is busy. Try again in a moment.', retry_after: 17 })
  assert.equal(urls.length, 0)
  assert.equal((await client.searchArtists('q', 'bulk', async () => null)).status, 503)
  assert.equal(urls.length, 0)
  assert.equal((await client.searchArtists('q', 'bulk', grant())).ok, true, 'nothing about the failures was cached')
})

test('20B client: Apple’s 403 or 429 reports a penalty to the shared budget and tells the caller when to return', async () => {
  for (const code of [403, 429]) {
    const log = []
    const { client } = clientWith(() => new Response('', { status: code }))
    const result = await client.searchArtists(`rate ${code}`, 'interactive', grant(log))
    assert.deepEqual([result.ok, result.status, result.retry_after], [false, 429, 0 || result.retry_after])
    assert.deepEqual(log, ['interactive', 'penalty'])
    assert.ok(result.retry_after >= 1)
  }
})

test('20B client: a network error or 5xx is retried once, each attempt claiming its own slot; 4xx is not retried; bad bodies are 502', async () => {
  let n = 0
  const log = []
  const flaky = clientWith((url, call) => (call === 1 ? new Response('', { status: 503 }) : ok(body(PHOEBE))))
  const recovered = await flaky.client.searchArtists('flaky', 'interactive', grant(log))
  assert.equal(recovered.ok, true)
  assert.deepEqual(log, ['interactive', 'interactive'], 'the retry claimed its own slot')

  const broken = clientWith(() => { n++; throw new TypeError('network') })
  const failed = await broken.client.searchArtists('down', 'interactive', grant())
  assert.deepEqual([failed.ok, failed.status], [false, 502])
  assert.equal(n, 2, 'exactly one retry')

  const notFound = clientWith(() => new Response('', { status: 404 }))
  assert.equal((await notFound.client.searchArtists('nf', 'interactive', grant())).status, 502)
  assert.equal(notFound.urls.length, 1)
  assert.equal((await clientWith(() => ok('<html>not json</html>')).client.searchArtists('junk', 'interactive', grant())).status, 502)
  assert.equal((await clientWith(() => ok('{"unexpected": true}')).client.searchArtists('shape', 'interactive', grant())).status, 502)
  assert.equal((await clientWith(() => ok('x'.repeat(1_000_001))).client.searchArtists('huge', 'interactive', grant())).status, 502)
})

test('20B budget claim: an administrator’s session claims a slot; an error or an odd answer is "cannot be read", never "go ahead"', async () => {
  const claim = (response) => server.claimThrough({ rpc: async () => response })
  assert.equal(await claim({ data: 0, error: null })('bulk'), 0)
  assert.equal(await claim({ data: 9, error: null })('bulk'), 9)
  assert.equal(await claim({ data: null, error: { code: '42501' } })('bulk'), null)
  assert.equal(await claim({ data: 'now', error: null })('bulk'), null)
  assert.equal(await claim({ data: -1, error: null })('bulk'), null)
})

// ---- 20B/20C: the routes --------------------------------------------------------------------------------------------------

test('20B search route: administrators only; members and signed-out callers never reach Apple or the budget', async () => {
  for (const [who, code] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    const response = await searchRoute.GET(get('/api/artists/apple-music/search?q=Phoebe&kind=interactive'))
    assert.equal(response.status, code)
    noAppleCall()
    assert.deepEqual(t().claims, [])
  }
})

test('20B search route: validates input, claims one slot of the right kind, calls Apple once and reports who already holds a result', async () => {
  reset()
  t().artists.push(artistRow({ id: A2, artist_name: 'Another Artist', apple_music_artist_id: '697833299', apple_music_url: 'https://music.apple.com/us/artist/x/697833299' }))
  t().apple = () => ok(body(PHOEBE, BURNER))
  for (const path of ['/api/artists/apple-music/search', '/api/artists/apple-music/search?q=', `/api/artists/apple-music/search?q=${'x'.repeat(101)}`, '/api/artists/apple-music/search?q=a&kind=other']) {
    assert.equal((await searchRoute.GET(get(path))).status, 400, path)
  }
  noAppleCall()
  const response = await searchRoute.GET(get('/api/artists/apple-music/search?q=Route%20Search%20One&kind=bulk'))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const data = await response.json()
  assert.deepEqual(data.artists.map((a) => [a.id, a.name, a.genre, a.show_tracker?.artist_name ?? null]), [
    ['697833299', 'Phoebe Bridgers', 'Alternative', 'Another Artist'], ['6800072306', 'Phoebe Bridgers Burner', null, null]])
  assert.deepEqual(t().claims, ['bulk'])
  assert.equal(t().fetches.length, 1)
  const again = await searchRoute.GET(get('/api/artists/apple-music/search?q=Route%20Search%20One&kind=interactive'))
  assert.equal((await again.json()).cached, true)
  assert.equal(t().fetches.length, 1, 'the second identical search was answered from the cache')
  assert.deepEqual(t().claims, ['bulk'])
})

test('20B search route: an empty result is a normal answer; a used-up budget is 429 with Retry-After; an unreadable budget is 503; Apple failures are 502', async () => {
  reset()
  t().apple = () => ok(body())
  const empty = await searchRoute.GET(get('/api/artists/apple-music/search?q=Route%20Empty%20Name'))
  assert.deepEqual((await empty.json()).artists, [])

  t().claimWait = 23
  const busy = await searchRoute.GET(get('/api/artists/apple-music/search?q=Route%20Busy%20Name&kind=bulk'))
  assert.equal(busy.status, 429)
  assert.equal(busy.headers.get('retry-after'), '23')
  assert.equal((await busy.json()).retry_after, 23)

  t().claimWait = 0
  t().claimError = true
  assert.equal((await searchRoute.GET(get('/api/artists/apple-music/search?q=Route%20Closed%20Name'))).status, 503)

  t().claimError = false
  t().apple = () => new Response('', { status: 500 })
  const down = await searchRoute.GET(get('/api/artists/apple-music/search?q=Route%20Down%20Name'))
  assert.equal(down.status, 502)
  assert.doesNotMatch(JSON.stringify(await down.json()), /itunes|http/i, 'no upstream detail leaks')
})

test('20C link route: administrators only, validated body and artist id, and the database is never reached otherwise', async () => {
  for (const [who, code] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    t().artists.push(artistRow())
    const response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url: 'https://music.apple.com/us/artist/x/1', expected_apple_music_id: null }), params(A1))
    assert.equal(response.status, code)
    assert.equal(t().rpcCalls.length, 0)
    noAppleCall()
  }
  reset()
  t().artists.push(artistRow())
  for (const payload of [null, {}, { url: 5, expected_apple_music_id: null }, { url: 'x' }, { apple_music_id: 'abc', expected_apple_music_id: null },
    { url: 'https://music.apple.com/us/artist/x/1', expected_apple_music_id: 'abc' }, { unlink: false, expected_apple_music_id: null },
    { url: 'https://music.apple.com/us/artist/x/1', expected_apple_music_id: null, spotify_id: SP1 },
    { apple_music_id: '1', expected_apple_music_id: null, image_url: 'https://example.com/x.png' }]) {
    assert.equal((await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, payload), params(A1))).status, 400, JSON.stringify(payload))
  }
  assert.equal((await linkRoute.POST(post('/api/artists/not-a-uuid/apple-music', { unlink: true, expected_apple_music_id: null }), params('not-a-uuid'))).status, 400)
  assert.equal(t().rpcCalls.length, 0)
  noAppleCall()
})

test('20C link: a pasted link is parsed, its identifier is verified with Apple’s fixed lookup in the pasted storefront, and Apple’s link is stored; the pasted link is never requested', async () => {
  reset()
  t().artists.push(artistRow({ spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, image_url: 'https://i.scdn.co/image/ab6761610000e5eb11111111', is_active: true }))
  t().apple = () => ok(body({ ...PHOEBE, artistLinkUrl: 'https://music.apple.com/gb/artist/phoebe-bridgers/697833299?uo=4' }))
  const response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url: 'https://music.apple.com/gb/artist/whatever-slug/697833299?l=en', expected_apple_music_id: null }), params(A1))
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.outcome, 'linked')
  assert.equal(data.apple_name, 'Phoebe Bridgers')
  assert.equal(data.artist.apple_music_artist_id, '697833299')
  assert.equal(data.artist.apple_music_url, 'https://music.apple.com/gb/artist/phoebe-bridgers/697833299', 'Apple’s own link for the verified storefront, without the query')
  assert.equal(data.artist.spotify_id, SP1, 'Spotify is untouched')
  assert.equal(data.artist.image_url, 'https://i.scdn.co/image/ab6761610000e5eb11111111')
  assert.equal(data.artist.is_active, true)
  assert.equal(t().fetches.length, 1)
  const lookup = new URL(t().fetches[0])
  assert.deepEqual([lookup.origin + lookup.pathname, lookup.searchParams.get('id'), lookup.searchParams.get('country')], ['https://itunes.apple.com/lookup', '697833299', 'gb'])
  assert.equal(t().fetches.some((u) => u.includes('music.apple.com')), false, 'the pasted URL is never fetched')
  assert.deepEqual(t().claims, ['interactive'])
  const [, args] = t().rpcCalls.find(([name]) => name === 'set_artist_apple_music')
  assert.deepEqual(Object.keys(args).sort(), ['p_apple_music_id', 'p_apple_music_url', 'p_artist_id', 'p_expected_id'], 'only the Apple Music identity is written')
})

test('20C link: albums, tracks, other hosts, http and malformed links are refused before Apple or the database is touched, and the record stays as it was', async () => {
  reset()
  t().artists.push(artistRow({ apple_music_artist_id: '5', apple_music_url: 'https://music.apple.com/us/artist/old/5' }))
  for (const url of ['https://music.apple.com/us/album/x/1537676681', 'https://music.apple.com/us/song/x/1', 'https://open.spotify.com/artist/AAAAAAAAAAAAAAAAAAAAA1',
    'http://music.apple.com/us/artist/x/1', 'https://music.apple.com/us/artist/x/abc', 'javascript:alert(1)', 'https://music.apple.com/us/playlist/x/pl.1']) {
    const response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url, expected_apple_music_id: '5' }), params(A1))
    assert.equal(response.status, 400, url)
    assert.ok((await response.json()).error.length > 10)
  }
  noAppleCall()
  assert.equal(t().rpcCalls.length, 0)
  assert.equal(t().artists[0].apple_music_artist_id, '5', 'the existing association is untouched')
})

test('20C link: Apple not knowing the number (an album id, an unknown id) leaves the artist unchanged', async () => {
  reset()
  t().artists.push(artistRow())
  t().apple = () => ok(body({ wrapperType: 'collection', collectionType: 'Album', artistId: 697833299, collectionId: 1537676681, artistName: 'Phoebe Bridgers' }))
  const response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url: 'https://music.apple.com/us/artist/x/1537676681', expected_apple_music_id: null }), params(A1))
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /no artist with that number/)
  assert.equal(t().rpcCalls.filter(([name]) => name === 'set_artist_apple_music').length, 0)
  assert.equal(t().artists[0].apple_music_artist_id, null)
})

test('20C link: an identifier another artist holds is refused with that artist named, before Apple is asked', async () => {
  reset()
  t().artists.push(artistRow(), artistRow({ id: A2, artist_name: 'COSTA', apple_music_artist_id: '697833299', apple_music_url: 'https://music.apple.com/us/artist/x/697833299' }))
  const response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { apple_music_id: '697833299', expected_apple_music_id: null }), params(A1))
  assert.equal(response.status, 409)
  const data = await response.json()
  assert.deepEqual(data.holder, { id: A2, artist_name: 'COSTA' })
  assert.match(data.error, /COSTA/)
  noAppleCall()
  assert.equal(t().artists[0].apple_music_artist_id, null)
})

test('20C link: a stale request (the artist changed since it was opened) is refused and nothing is written', async () => {
  reset()
  t().artists.push(artistRow({ apple_music_artist_id: '5', apple_music_url: 'https://music.apple.com/us/artist/old/5' }))
  const response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { apple_music_id: '697833299', expected_apple_music_id: null }), params(A1))
  assert.equal(response.status, 409)
  assert.match((await response.json()).error, /changed since you opened/)
  noAppleCall()
  assert.equal(t().rpcCalls.length, 0)
  assert.equal(t().artists[0].apple_music_artist_id, '5')
})

test('20C link: choosing a result changes the association and verifies it in the US storefront; choosing the current one is refused', async () => {
  reset()
  t().artists.push(artistRow({ apple_music_artist_id: '5', apple_music_url: 'https://music.apple.com/us/artist/old/5' }))
  t().apple = () => ok(body(PHOEBE))
  const same = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { apple_music_id: '5', expected_apple_music_id: '5' }), params(A1))
  assert.equal(same.status, 409)
  const response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { apple_music_id: '697833299', expected_apple_music_id: '5' }), params(A1))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).artist.apple_music_artist_id, '697833299')
  assert.equal(new URL(t().fetches[0]).searchParams.get('country'), 'us')
})

test('20C link: unlinking needs no Apple request, clears only the Apple Music identity and leaves Spotify, artwork and tracking alone', async () => {
  reset()
  t().artists.push(artistRow({ spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, is_active: true, image_url: 'https://i.scdn.co/image/ab6761610000e5eb22222222', apple_music_artist_id: '5', apple_music_url: 'https://music.apple.com/us/artist/old/5' }))
  const response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { unlink: true, expected_apple_music_id: '5' }), params(A1))
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.outcome, 'unlinked')
  assert.deepEqual([data.artist.apple_music_artist_id, data.artist.apple_music_url], [null, null])
  assert.deepEqual([data.artist.spotify_id, data.artist.is_active, data.artist.image_url], [SP1, true, 'https://i.scdn.co/image/ab6761610000e5eb22222222'])
  noAppleCall()
  assert.deepEqual(t().claims, [], 'no budget is spent')
})

test('20C link: temporary Apple failures and a used-up budget leave the artist unchanged with a message and the wait', async () => {
  reset()
  t().artists.push(artistRow())
  t().claimWait = 31
  let response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url: 'https://music.apple.com/us/artist/x/697833296', expected_apple_music_id: null }), params(A1))
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('retry-after'), '31')
  t().claimWait = 0
  t().apple = () => new Response('', { status: 500 })
  response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url: 'https://music.apple.com/us/artist/x/697833298', expected_apple_music_id: null }), params(A1))
  assert.equal(response.status, 502)
  t().claimError = true
  response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url: 'https://music.apple.com/us/artist/x/697833297', expected_apple_music_id: null }), params(A1))
  assert.equal(response.status, 503)
  assert.equal(t().artists[0].apple_music_artist_id, null)
  assert.equal(t().rpcCalls.filter(([name]) => name === 'set_artist_apple_music').length, 0)
})

test('20C link: the database’s answers map to clear statuses (a race for the same id is a conflict, a denied caller is 403) and never to success', async () => {
  for (const [result, status] of [[{ status: 'conflict', holder: { id: A2, artist_name: 'COSTA' } }, 409], [{ status: 'conflict' }, 409], [{ status: 'stale' }, 409], [{ status: 'invalid' }, 400], [{ status: 'not_found' }, 404], [{ status: 'surprise' }, 400]]) {
    reset()
    t().artists.push(artistRow())
    t().apple = () => ok(body(PHOEBE))
    t().rpcResult = result
    const response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { apple_music_id: '697833299', expected_apple_music_id: null }), params(A1))
    assert.equal(response.status, status, JSON.stringify(result))
    assert.equal(t().artists[0].apple_music_artist_id, null)
  }
  reset()
  t().artists.push(artistRow())
  t().apple = () => ok(body(PHOEBE))
  t().rpcError = { code: '42501' }
  assert.equal((await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { apple_music_id: '697833299', expected_apple_music_id: null }), params(A1))).status, 403)
  t().rpcError = { code: 'XX000' }
  assert.equal((await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { apple_music_id: '697833299', expected_apple_music_id: null }), params(A1))).status, 500)
})

// ---- 20D: bulk apply ------------------------------------------------------------------------------------------------------------

const item = (artist, id, slug = 'x') => ({ artist_id: artist, apple_music_id: id, apple_music_url: `https://music.apple.com/us/artist/${slug}/${id}` })

test('20D apply route: administrators only; the payload is validated per item; nothing reaches the database when it is not', async () => {
  for (const [who, code] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    assert.equal((await applyRoute.POST(post('/api/artists/apple-music/apply', { items: [item(A1, '1')] }))).status, code)
    assert.equal(t().rpcCalls.length, 0)
  }
  reset()
  const bad = [null, {}, { items: [] }, { items: Array.from({ length: 51 }, (_, i) => item(A1, String(i + 1))) }, { items: [item('nope', '1')] },
    { items: [{ ...item(A1, '1'), apple_music_url: 'https://music.apple.com/us/album/x/1' }] },
    { items: [{ ...item(A1, '1'), apple_music_url: 'https://music.apple.com/us/artist/x/2' }] },
    { items: [{ ...item(A1, '1'), apple_music_url: 'https://evil.example/us/artist/x/1' }] },
    { items: [{ ...item(A1, '1'), extra: true }] }, { items: [item(A1, '1')], replace: true }]
  for (const payload of bad) assert.equal((await applyRoute.POST(post('/api/artists/apple-music/apply', payload))).status, 400, JSON.stringify(payload)?.slice(0, 80))
  assert.equal(t().rpcCalls.length, 0)
  noAppleCall()
})

test('20D apply route: one result per item; nothing is reported saved unless the database linked it; an artist changed since the review is never overwritten', async () => {
  reset()
  t().artists.push(artistRow({ id: A1, artist_name: 'One' }), artistRow({ id: A2, artist_name: 'Two', apple_music_artist_id: '9', apple_music_url: 'https://music.apple.com/us/artist/t/9' }), artistRow({ id: A3, artist_name: 'Three' }))
  const response = await applyRoute.POST(post('/api/artists/apple-music/apply', { items: [item(A1, '100'), item(A2, '200'), item(A3, '100')] }))
  assert.equal(response.status, 200)
  const { results } = await response.json()
  assert.deepEqual(results.map((r) => r.status), ['linked', 'stale', 'conflict'], 'the second changed since the review; the third proposed the same identifier as the first')
  assert.equal(results[2].holder.artist_name, 'One')
  assert.equal(t().artists[1].apple_music_artist_id, '9', 'the newer association was not overwritten')
  assert.equal(t().artists[2].apple_music_artist_id, null)
  assert.equal(t().fetches.length, 0, 'no Apple request per item')
  const [, args] = t().rpcCalls[0]
  assert.deepEqual(Object.keys(args), ['p_items'])
  assert.deepEqual(Object.keys(args.p_items[0]).sort(), ['apple_music_id', 'apple_music_url', 'artist_id'], 'no expected id: the bulk writer can only link unlinked artists')
})

test('20D apply route: a database error or an answer of the wrong size is an error, never a success', async () => {
  reset()
  t().artists.push(artistRow())
  t().rpcError = { code: 'XX000' }
  let response = await applyRoute.POST(post('/api/artists/apple-music/apply', { items: [item(A1, '100')] }))
  assert.equal(response.status, 500)
  assert.match((await response.json()).error, /Nothing was reported as saved/)
  t().rpcError = { code: '42501' }
  assert.equal((await applyRoute.POST(post('/api/artists/apple-music/apply', { items: [item(A1, '100')] }))).status, 403)
  t().rpcError = null
  t().rpcResult = { results: [] }
  response = await applyRoute.POST(post('/api/artists/apple-music/apply', { items: [item(A1, '100')] }))
  assert.equal(response.status, 500)
})

// ---- 20D: matching rules ---------------------------------------------------------------------------------------------------------

const cand = (id, name, genre = null, held = null) => ({ id: String(id), name, genre, profile_url: `https://music.apple.com/us/artist/x/${id}`, show_tracker: held })
const ctx = (over = {}) => ({ artistId: A1, sameNameElsewhere: false, holderOf: () => null, ...over })
const artist = (name, disambiguation = null) => ({ artist_name: name, disambiguation })

test('20D matching: exactly one exact-name result is a strong suggestion and is preselected for review; names fold case, accents, "&", punctuation and a leading "The"', () => {
  for (const [ours, theirs] of [['Phoebe Bridgers', 'phoebe bridgers'], ['Bjork', 'Björk'], ['Mumford & Sons', 'Mumford and Sons'], ['The National', 'National'], ['Two/Percent', 'Two Percent'], ['  Boygenius ', 'boygenius']]) {
    const result = matching.classifyMatch(artist(ours), [cand(1, theirs, 'Alternative')], ctx())
    assert.equal(result.kind, 'strong', `${ours} / ${theirs}`)
    assert.equal(result.preselected, '1')
  }
})

test('20D matching: several same-name results are not strong; nothing is preselected; the candidates stay available for a deliberate choice', () => {
  const result = matching.classifyMatch(artist('Phoenix'), [cand(1, 'Phoenix', 'Alternative'), cand(2, 'Phoenix', 'Hip-Hop/Rap'), cand(3, 'Phoenix', 'Rock'), cand(4, 'Phoenix Rising')], ctx())
  assert.equal(result.kind, 'multiple')
  assert.equal(result.preselected, null)
  assert.deepEqual(result.candidates.map((c) => c.id), ['1', '2', '3', '4'], 'exact names first, then close ones')
  assert.match(result.note, /3 Apple Music artists share this name/)
})

test('20D matching: an exact name is not proof (B-91): another Show Tracker artist with the same name, or a disambiguation note, makes it a choice', () => {
  const shared = matching.classifyMatch(artist('Sully'), [cand(1, 'Sully')], ctx({ sameNameElsewhere: true }))
  assert.deepEqual([shared.kind, shared.preselected], ['multiple', null])
  assert.match(shared.note, /Another Show Tracker artist/)
  const noted = matching.classifyMatch(artist('Sully', 'Boston'), [cand(1, 'Sully')], ctx())
  assert.deepEqual([noted.kind, noted.preselected], ['multiple', null])
  assert.match(noted.note, /Boston/)
})

test('20D matching: close names are offered but never preselected; unrelated results are no match', () => {
  const close = matching.classifyMatch(artist('Bjork'), [cand(1, 'Björk Guðmundsdóttir'), cand(2, 'Sugarcubes')], ctx())
  assert.equal(close.kind, 'multiple')
  assert.deepEqual(close.candidates.map((c) => c.id), ['1'])
  assert.equal(close.preselected, null)
  const typo = matching.classifyMatch(artist('Phoebe Bridgers'), [cand(1, 'Phoebe Bridges')], ctx())
  assert.deepEqual([typo.kind, typo.preselected], ['multiple', null])
  const none = matching.classifyMatch(artist('Phoebe Bridgers'), [cand(1, 'Lucy Dacus'), cand(2, 'Julien Baker')], ctx())
  assert.deepEqual([none.kind, none.candidates.length, none.preselected], ['none', 0, null])
  assert.equal(matching.classifyMatch(artist('Phoebe Bridgers'), [], ctx()).note, 'Apple Music returned no artists.')
  assert.equal(matching.classifyMatch(artist('AB'), [cand(1, 'ABBA')], ctx()).kind, 'none', 'short names never count as close')
})

test('20D matching: a profile another artist already holds is never suggested; the matcher says who has it', () => {
  const held = matching.classifyMatch(artist('Phoebe Bridgers'), [cand(1, 'Phoebe Bridgers')], ctx({ holderOf: () => ({ id: A2, artist_name: 'Pheebs' }) }))
  assert.equal(held.kind, 'none')
  assert.match(held.note, /already linked to Pheebs/)
  const byResult = matching.classifyMatch(artist('Phoebe Bridgers'), [cand(1, 'Phoebe Bridgers', null, { id: A2, artist_name: 'Pheebs' })], ctx())
  assert.equal(byResult.kind, 'none')
  const own = matching.classifyMatch(artist('Phoebe Bridgers'), [cand(1, 'Phoebe Bridgers', null, { id: A1, artist_name: 'Phoebe Bridgers' })], ctx())
  assert.equal(own.kind, 'strong', 'its own profile is not "taken"')
  const second = matching.classifyMatch(artist('Phoenix'), [cand(1, 'Phoenix'), cand(2, 'Phoenix')], ctx({ holderOf: (id) => (id === '2' ? { id: A2, artist_name: 'Other' } : null) }))
  assert.deepEqual([second.kind, second.preselected], ['strong', '1'], 'the only unclaimed exact match is strong')
})

// ---- 20D: the bulk runner ----------------------------------------------------------------------------------------------------

function runnerWith(search, extra = {}) {
  const sleeps = []
  const runner = new bulk.AppleBulkRunner({ search, sleep: async (ms) => { sleeps.push(ms) }, now: () => 0, ...extra })
  return { runner, sleeps }
}
const items = (...names) => names.map((name, i) => ({ id: `id${i}`, name }))
const found = (...c) => ({ ok: true, candidates: c, cached: false })

test('20D runner: searches one artist at a time at the bulk pace, with no wait before the first request, and reports incremental progress', async () => {
  const seen = []
  const progress = []
  const { runner, sleeps } = runnerWith(async (name) => { seen.push(name); return found(cand(1, name)) })
  runner.subscribe(() => progress.push(runner.getSnapshot().searched))
  runner.setItems(items('A', 'B', 'C'))
  assert.deepEqual([runner.getSnapshot().total, runner.getSnapshot().remaining, runner.getSnapshot().searched], [3, 3, 0])
  await runner.start()
  assert.deepEqual(seen, ['A', 'B', 'C'])
  assert.deepEqual(sleeps, [apple.APPLE_SEARCH.bulkPaceMs, apple.APPLE_SEARCH.bulkPaceMs], 'a gap between requests, none before the first')
  assert.equal(apple.APPLE_SEARCH.bulkPaceMs >= 5000, true, 'at most 12 a minute')
  assert.deepEqual([runner.getSnapshot().searched, runner.getSnapshot().remaining, runner.getSnapshot().running], [3, 0, false])
  assert.ok(progress.includes(1) && progress.includes(2), 'progress was published as it happened')
})

test('20D runner: answers from the cache cost no request and no wait; an artist linked meanwhile is skipped', async () => {
  const seen = []
  const cache = new Map([['Cached One', [cand(1, 'Cached One')]], ['Cached Two', [cand(2, 'Cached Two')]]])
  const { runner, sleeps } = runnerWith(async (name) => { seen.push(name); return found() }, { peek: (name) => cache.get(name) ?? null })
  runner.setItems(items('Cached One', 'Linked Elsewhere', 'Cached Two'))
  runner.setLinked(new Set(['id1']))
  await runner.start()
  assert.deepEqual(seen, [], 'nothing was searched')
  assert.deepEqual(sleeps, [])
  const rows = runner.getSnapshot().rows
  assert.deepEqual([rows.get('id0').status, rows.get('id1').status, rows.get('id2').status], ['done', 'pending', 'done'])
  assert.equal(rows.get('id0').cached, true)
})

test('20D runner: cancelling stops after the request in flight, keeps finished results and returns the interrupted artist to the queue; continuing resumes without repeating', async () => {
  const seen = []
  let cancelOnB = true
  let runnerRef
  const { runner } = runnerWith(async (name) => {
    seen.push(name)
    if (name === 'B' && cancelOnB) {
      runnerRef.cancel()
      throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    }
    return found(cand(seen.length, name))
  })
  runnerRef = runner
  runner.setItems(items('A', 'B', 'C'))
  await runner.start()
  const snap = runner.getSnapshot()
  assert.deepEqual([snap.rows.get('id0').status, snap.rows.get('id1').status, snap.rows.get('id2').status, snap.running], ['done', 'pending', 'pending', false])
  assert.equal(snap.failed, 0, 'a cancelled search is not a failure')
  cancelOnB = false
  seen.length = 0
  await runner.start()
  assert.deepEqual(seen, ['B', 'C'], 'continuing searches only what was left')
  assert.equal(runner.getSnapshot().searched, 3)
})

test('20D runner: setItems keeps finished results for the same artists, so a re-render never repeats a search', async () => {
  const seen = []
  const { runner } = runnerWith(async (name) => { seen.push(name); return found() })
  runner.setItems(items('A', 'B'))
  await runner.start()
  runner.setItems([...items('A', 'B'), { id: 'new', name: 'C' }])
  await runner.start()
  assert.deepEqual(seen, ['A', 'B', 'C'])
})

test('20D runner: failed searches are marked, counted and retried on request; the run itself continues past them', async () => {
  const outcomes = { A: [{ ok: false, reason: 'timeout', retryAfter: null }, found(cand(1, 'A'))], B: [{ ok: false, reason: 'error', retryAfter: null }], C: [found(cand(3, 'C'))] }
  const seen = []
  const { runner } = runnerWith(async (name) => { seen.push(name); return outcomes[name].shift() })
  runner.setItems(items('A', 'B', 'C'))
  await runner.start()
  let snap = runner.getSnapshot()
  assert.deepEqual([snap.failed, snap.searched, snap.remaining], [2, 3, 0])
  assert.deepEqual([snap.rows.get('id0').reason, snap.rows.get('id1').reason, snap.rows.get('id2').status], ['timeout', 'error', 'done'])
  runner.retryFailed()
  assert.equal(runner.getSnapshot().remaining, 2)
  outcomes.B.push({ ok: false, reason: 'error', retryAfter: null })
  await runner.start()
  snap = runner.getSnapshot()
  assert.deepEqual([snap.rows.get('id0').status, snap.rows.get('id1').status, snap.failed], ['done', 'failed', 1])
  assert.deepEqual(seen, ['A', 'B', 'C', 'A', 'B'], 'only the failed ones were searched again')
})

test('20D runner: a rate limit pauses for the stated time (capped), then repeats the same artist; an unavailable service stops the run with the rest pending', async () => {
  const waits = []
  const answers = [{ ok: false, reason: 'rate-limited', retryAfter: 41 }, found(cand(1, 'A')), { ok: false, reason: 'rate-limited', retryAfter: 100000 }, found(cand(2, 'B'))]
  const seen = []
  const { runner } = runnerWith(async (name) => { seen.push(name); return answers.shift() }, { sleep: async (ms) => { waits.push(ms) } })
  runner.setItems(items('A', 'B'))
  await runner.start()
  assert.deepEqual(seen, ['A', 'A', 'B', 'B'], 'the unanswered artist was searched again after the pause')
  assert.ok(waits.includes(41_000))
  assert.ok(waits.includes(apple.APPLE_SEARCH.maxPauseSeconds * 1000), 'never paused longer than the cap')
  assert.equal(runner.getSnapshot().searched, 2)

  const down = runnerWith(async () => ({ ok: false, reason: 'unavailable', retryAfter: null }))
  down.runner.setItems(items('A', 'B'))
  await down.runner.start()
  const snap = down.runner.getSnapshot()
  assert.deepEqual([snap.unavailable, snap.remaining, snap.failed, snap.running], [true, 2, 0, false])
})

test('20D runner: a representative large catalog (500 artists) is processed without unbounded work: cached answers are instant and every real request is paced', async () => {
  const catalog = Array.from({ length: 500 }, (_, i) => ({ id: `a${i}`, name: `Artist ${i}` }))
  const cachedNames = new Set(catalog.slice(0, 450).map((c) => c.name))
  let requests = 0
  const { runner, sleeps } = runnerWith(async (name) => { requests++; return found(cand(requests, name)) }, { peek: (name) => (cachedNames.has(name) ? [cand(1, name)] : null) })
  runner.setItems(catalog)
  await runner.start()
  assert.equal(requests, 50, 'only the 50 uncached artists were searched')
  assert.equal(sleeps.length, 49)
  assert.equal(runner.getSnapshot().searched, 500)
  assert.equal(bulk.estimateMinutes(50), 5)
  assert.equal(bulk.estimateMinutes(0), 0)
  assert.equal(bulk.estimateMinutes(500), 42)
})

test('20D apply helpers: duplicate proposals are found, chunks stay within the route limit, and the summary only counts what the database reported', () => {
  const m = (artistId, appleId) => ({ artistId, artistName: artistId, appleId, profileUrl: `https://music.apple.com/us/artist/x/${appleId}` })
  const dupes = bulk.duplicateProposals([m('a', '1'), m('b', '1'), m('c', '2'), m('d', '3'), m('e', '3'), m('f', '3')])
  assert.deepEqual([...dupes.keys()].sort(), ['1', '3'])
  assert.deepEqual(dupes.get('3').map((x) => x.artistId), ['d', 'e', 'f'])
  assert.equal(bulk.duplicateProposals([m('a', '1'), m('b', '2')]).size, 0)
  assert.deepEqual(bulk.chunk(Array.from({ length: 120 }, (_, i) => i)).map((c) => c.length), [50, 50, 20])
  assert.deepEqual(bulk.chunk([]), [])
  const all = bulk.summarizeApply([{ artistId: 'a', status: 'linked' }, { artistId: 'b', status: 'linked' }])
  assert.deepEqual([all.tone, all.text], ['success', 'Linked 2 artists to Apple Music.'])
  const mixed = bulk.summarizeApply([{ artistId: 'a', status: 'linked' }, { artistId: 'b', status: 'stale' }, { artistId: 'c', status: 'conflict' }, { artistId: 'd', status: 'invalid' }, { artistId: 'e', status: 'unconfirmed' }])
  assert.equal(mixed.tone, 'warning')
  assert.match(mixed.text, /Linked 1 artist to Apple Music\./)
  assert.match(mixed.text, /1 not changed because the artist was linked or changed since this review \(nothing was overwritten\)/)
  assert.match(mixed.text, /1 refused because the Apple Music profile is already used/)
  assert.match(mixed.text, /1 could not be saved/)
  assert.match(mixed.text, /1 could not be confirmed/)
  const failed = bulk.summarizeApply([{ artistId: 'a', status: 'unconfirmed' }])
  assert.equal(failed.tone, 'danger', 'an unconfirmed request is never reported as success')
  assert.doesNotMatch(failed.text, /Linked/)
})

// ---- 20B: the browser's search client ------------------------------------------------------------------------------------------

const route = (artists) => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ artists }) })
const rawCandidate = (id, name, over = {}) => ({ id: String(id), name, genre: 'Alternative', profile_url: `https://music.apple.com/us/artist/x/${id}`, show_tracker: null, ...over })
const memoryStorage = () => { const data = new Map(); return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) }, removeItem: (k) => { data.delete(k) } } }

test('20B browser client: a repeated search is answered from the cache and duplicate simultaneous searches make one request', async () => {
  let calls = 0
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const client = new apple.AppleSearchClient({ storage: null, fetcher: async (url) => { calls++; await gate; assert.match(url, /^\/api\/artists\/apple-music\/search\?q=Phoebe%20Bridgers&kind=bulk$/); return route([rawCandidate(1, 'Phoebe Bridgers')]) } })
  const a = client.search('Phoebe Bridgers', 'bulk')
  const b = client.search('  phoebe   bridgers ', 'interactive')
  release()
  const [one, two] = await Promise.all([a, b])
  assert.equal(calls, 1)
  assert.equal(one.ok && two.ok, true)
  const third = await client.search('PHOEBE BRIDGERS', 'bulk')
  assert.deepEqual([third.ok, third.cached, calls], [true, true, 1])
  assert.equal((await client.search('Phoebe Bridgers', 'bulk', { fresh: true })).cached, false)
  assert.equal(calls, 2, 'fresh bypasses the cache')
  assert.equal(client.peek('Unknown'), null)
})

test('20B browser client: the global fetch is called unbound (a browser throws "Illegal invocation" when it is a method of the client)', async () => {
  const real = globalThis.fetch
  let calledAs = 'unset'
  globalThis.fetch = function strictFetch() {
    calledAs = this === undefined || this === globalThis ? 'unbound' : 'method'
    if (calledAs === 'method') throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation")
    return Promise.resolve(route([rawCandidate(1, 'Unbound Check')]))
  }
  try {
    const client = new apple.AppleSearchClient({ storage: null })
    const result = await client.search('Unbound Check', 'interactive')
    assert.equal(result.ok, true)
    assert.equal(calledAs, 'unbound')
  } finally { globalThis.fetch = real }
})

test('20B browser client: failures are classified, never cached, and a 429 carries the wait', async () => {
  const responses = [
    { ok: false, status: 429, headers: new Headers({ 'retry-after': '12' }), json: async () => ({ retry_after: 33 }) },
    { ok: false, status: 429, headers: new Headers({ 'retry-after': '12' }), json: async () => ({}) },
    { ok: false, status: 503, headers: new Headers(), json: async () => ({}) },
    { ok: false, status: 500, headers: new Headers(), json: async () => ({}) },
    route([rawCandidate(1, 'X')]),
  ]
  const client = new apple.AppleSearchClient({ storage: null, fetcher: async () => responses.shift() })
  assert.deepEqual(await client.search('X', 'bulk'), { ok: false, reason: 'rate-limited', retryAfter: 33 })
  assert.deepEqual(await client.search('X', 'bulk'), { ok: false, reason: 'rate-limited', retryAfter: 12 })
  assert.deepEqual(await client.search('X', 'bulk'), { ok: false, reason: 'unavailable', retryAfter: null })
  assert.deepEqual(await client.search('X', 'bulk'), { ok: false, reason: 'error', retryAfter: null })
  assert.equal((await client.search('X', 'bulk')).ok, true, 'earlier failures were not cached')
  const timeout = new apple.AppleSearchClient({ storage: null, fetcher: async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }) } })
  assert.equal((await timeout.search('X', 'bulk')).reason, 'timeout')
  const offline = new apple.AppleSearchClient({ storage: null, fetcher: async () => { throw new TypeError('network') } })
  assert.equal((await offline.search('X', 'bulk')).reason, 'error')
  const controller = new AbortController()
  const aborted = new apple.AppleSearchClient({ storage: null, fetcher: async () => { controller.abort(); throw new DOMException('x', 'AbortError') } })
  await assert.rejects(aborted.search('X', 'bulk', { signal: controller.signal }), 'a cancelled search is not reported as a failure')
})

test('20B browser client: answers persist for a day in the browser (never who holds an identifier), resume in a new session, expire, and malformed items are dropped', async () => {
  const storage = memoryStorage()
  let now = 5_000
  let calls = 0
  const make = () => new apple.AppleSearchClient({ storage, now: () => now, fetcher: async () => { calls++; return route([rawCandidate(1, 'Held', { show_tracker: { id: A2, artist_name: 'Someone' } }), { id: 'bad', name: 'Bad' }, rawCandidate(2, 'Ok', { profile_url: 'https://evil.example/x' })]) } })
  const first = make()
  const result = await first.search('Held', 'bulk')
  assert.deepEqual(result.candidates.map((c) => c.id), ['1', '2'], 'a malformed item was dropped')
  assert.equal(result.candidates[0].show_tracker.artist_name, 'Someone', 'in this session the holder is known')
  assert.equal(result.candidates[1].profile_url, 'https://music.apple.com/us/artist/2', 'an untrusted link is replaced by the plain artist link')
  const stored = JSON.parse([...storage.data.values()][0])
  assert.equal(JSON.stringify(stored).includes('Someone'), false, 'holders are not persisted')
  const second = make()
  const resumed = await second.search('Held', 'bulk')
  assert.deepEqual([resumed.cached, calls, resumed.candidates[0].show_tracker], [true, 1, null])
  now += apple.APPLE_SEARCH.cacheMs + 1
  assert.equal(make().peek('Held'), null, 'a day later the stored answer is not used')
  storage.setItem([...storage.data.keys()][0], '{not json')
  assert.equal(make().peek('Held'), null, 'an unreadable store is an empty one')
})

test('20B browser client: the cache is bounded and works without any browser storage', async () => {
  const client = new apple.AppleSearchClient({ storage: null, fetcher: async () => route([]) })
  for (let i = 0; i < apple.APPLE_SEARCH.cacheEntries + 5; i++) await client.search(`artist ${i}`, 'bulk')
  assert.equal(client.size(), apple.APPLE_SEARCH.cacheEntries)
  assert.equal(client.peek('artist 0'), null)
  const full = { getItem: () => null, setItem: () => { throw new Error('quota') }, removeItem: () => {} }
  const tight = new apple.AppleSearchClient({ storage: full, fetcher: async () => route([rawCandidate(1, 'X')]) })
  assert.equal((await tight.search('X', 'bulk')).ok, true, 'a full store does not break searching')
})

test('20B messages: each failure says what happened and what to do', () => {
  assert.match(apple.appleFailureMessage('rate-limited', 30), /Try again in 30 seconds/)
  assert.match(apple.appleFailureMessage('rate-limited', 1), /in 1 second\./)
  assert.match(apple.appleFailureMessage('rate-limited', 0), /Try again in a moment/)
  assert.match(apple.appleFailureMessage('unavailable'), /not available/)
  assert.match(apple.appleFailureMessage('timeout'), /did not answer/)
  assert.match(apple.appleFailureMessage('error'), /failed/)
})

// ---- 20C: Artist Management model ------------------------------------------------------------------------------------------

const dir = (over = {}) => ({ id: 'x', slug: null, artist_name: 'X', disambiguation: null, spotify_id: null, spotify_url: null, apple_music_artist_id: null, apple_music_url: null, image_url: null, is_active: false, created_at: null, show_count: 0, release_count: 0, ...over })

test('20C directory: Apple Music linked and unlinked are their own filters, independent of Spotify, release tracking and each other', () => {
  const rows = [
    dir({ id: 'both', spotify_id: SP1, apple_music_artist_id: '1', is_active: true }),
    dir({ id: 'spotify', spotify_id: SP1 }),
    dir({ id: 'apple', apple_music_artist_id: '2' }),
    dir({ id: 'none' }),
  ]
  const run = (...filters) => directory.filterArtists(rows, { search: '', filters: new Set(filters) }, new Map()).map((a) => a.id).sort().join()
  assert.equal(run('apple-linked'), 'apple,both')
  assert.equal(run('apple-unlinked'), 'none,spotify')
  assert.equal(run('linked'), 'both,spotify', 'the Spotify filters are unchanged')
  assert.equal(run('unlinked'), 'apple,none')
  assert.equal(run('apple-linked', 'unlinked'), 'apple', 'Apple Music only')
  assert.equal(run('apple-linked', 'linked'), 'both')
  assert.equal(run('apple-unlinked', 'unlinked'), 'none')
  assert.equal(run('apple-linked', 'tracking'), 'both')
  assert.equal(run('apple-linked', 'not-tracking'), 'apple')
  assert.deepEqual(directory.DIRECTORY_FILTERS.filter((f) => f.startsWith('apple')), ['apple-linked', 'apple-unlinked'])
  assert.equal(directory.DIRECTORY_FILTER_LABELS['apple-linked'], 'Linked to Apple Music')
  assert.equal(directory.DIRECTORY_FILTER_LABELS.unlinked, 'Not linked to Spotify')
  for (const filter of directory.DIRECTORY_FILTERS) assert.ok(directory.DIRECTORY_FILTER_LABELS[filter], filter)
})

// ---- 20E and structure: source-level guarantees ---------------------------------------------------------------------------------

const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

test('20E surfaces: the artist page and the Music page show Apple Music only for a valid linked profile, beside Spotify; nothing else gained a link', () => {
  const page = source('components/ArtistDetail.tsx')
  assert.match(page, /isAppleMusicArtistUrl\(artist\.apple_music_url\) && \(/, 'only a valid stored link renders')
  assert.match(page, /Open in Apple Music/)
  assert.match(page, /isSpotifyArtistUrl\(artist\.spotify_url\) && \(/, 'Spotify is independent')
  assert.match(page, /profile\?\.is_admin && \(\s*<ArtistAppleMusicDialog/, 'the dialog is offered to administrators only')
  const tracked = source('components/TrackedArtistsView.tsx')
  assert.match(tracked, /isAppleMusicArtistUrl\(artist\.apple_music_url\) && \(/)
  assert.match(tracked, /aria-label=\{`Open \$\{artist\.artist_name\} on Apple Music`\}/)
  assert.match(source('app/music/music.css'), /\.music-apple-action[\s\S]*color: var\(--foreground\)/, 'contrast comes from the theme text colour')
  // MAINT-21 added Apple Music release links to ReleaseCard (tests/milestones/maint21.test.mjs); lineups and the Spotify view stay without.
  for (const untouched of ['components/ShowLineup.tsx', 'components/SpotifyArtistDetail.tsx']) {
    assert.doesNotMatch(source(untouched), /apple/i, `${untouched} has no Apple Music link (a lineup chip opens the artist page)`)
  }
})

test('20E icon: decorative, in the surrounding text colour, with the name carried by its control', () => {
  const icon = source('components/AppleMusicIcon.tsx')
  assert.match(icon, /aria-hidden="true"/)
  assert.match(icon, /fill="currentColor"/)
  assert.match(icon, /fillRule="evenodd"/, 'a cut-out glyph, so it keeps its contrast in every theme')
  assert.doesNotMatch(icon, /#[0-9a-fA-F]{3,6}|rgb\(|hsl\(/, 'no hard-coded colour')
  assert.match(source('components/ShowActions.tsx'), /import \{ AppleMusicIcon \}/, 'the show-level link shares the one icon')
})

test('20C Artist Management: separate platform badges, buttons, filters and a bulk entry point', () => {
  const view = source('components/artists/ArtistManagement.tsx')
  assert.match(view, /Linked to Spotify/)
  assert.match(view, /Linked to Apple Music/)
  assert.match(view, /No Apple Music/)
  assert.match(view, /Find on Apple Music/)
  assert.match(view, /Match Apple Music/)
  assert.match(view, /Open in Apple Music/)
  assert.match(view, /Change or remove Apple Music link/)
  assert.match(view, /disabled=\{!linked\} onSelect=\{onStart\}/, 'starting release tracking still needs Spotify, and Apple Music never enables it')
  assert.doesNotMatch(source('components/ArtistAppleMusicDialog.tsx'), /startTracking|\/tracking|is_active/, 'the dialog never touches release tracking')
})

test('20 security: every Apple Music route checks the administrator before anything else; the budget and write functions are never granted to members, anon or the service role', () => {
  for (const path of ['app/api/artists/apple-music/search/route.ts', 'app/api/artists/[id]/apple-music/route.ts', 'app/api/artists/apple-music/apply/route.ts']) {
    const text = source(path)
    assert.match(text, /await adminSession\(\)/, path)
    assert.ok(text.indexOf('adminSession()') < text.indexOf('safeParse'), `${path}: the administrator is checked before the input is read`)
  }
  const sql = source(chainRel('20261209150000_artist_apple_music.sql'))
  assert.doesNotMatch(sql, /grant\s+(insert|update)\s*\(/i, 'no column grant: members cannot write the Apple Music columns')
  assert.doesNotMatch(sql, /grant\s+execute[^;]*\bto\s+(anon|public|service_role)\b/i)
  assert.equal((sql.match(/grant execute on function/g) ?? []).length, 3)
  assert.equal((sql.match(/security definer set search_path = ''/g) ?? []).length, 4, 'every definer function fixes search_path')
  assert.equal((sql.match(/if not \(select private\.is_admin\(\)\)/g) ?? []).length, 3, 'each public function checks the administrator itself')
  const statements = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n')
  assert.doesNotMatch(statements, /\b(drop|truncate)\b|delete\s+from\s+public/i, 'no destructive statement; the only delete prunes the new budget table')
  assert.doesNotMatch(source('lib/apple-music.server.ts'), /fetch\((?!url|SEARCH|LOOKUP)/, 'only fixed, built URLs are fetched')
})

test('20 scope: nothing outside the integration changed (no release tracking, artwork, metadata or Spotify behaviour)', () => {
  for (const path of ['lib/apple-music.ts', 'lib/apple-music.server.ts', 'lib/artist-apple-music.ts', 'lib/apple-music-bulk.ts', 'lib/apple-music-matching.ts']) {
    const text = source(path)
    assert.doesNotMatch(text, /MusicKit|developer-token|process\.env|SPOTIFY/, `${path}: no credentials, MusicKit or Spotify coupling`)
  }
  const writer = source('lib/artist-apple-music.ts')
  assert.doesNotMatch(writer, /\.update\(|\.insert\(|\.delete\(/, 'the artist row is written only through the database functions')
  assert.doesNotMatch(writer, /spotify_id|spotify_url|is_active/, 'Spotify and tracking fields are never written')
})

test('20 audit: link changes are worded in the log', async () => {
  const audit = source('lib/audit.ts')
  assert.match(audit, /apple_music_artist_id: 'Apple Music ID'/)
  assert.match(audit, /apple_music_url: 'Apple Music link'/)
})
