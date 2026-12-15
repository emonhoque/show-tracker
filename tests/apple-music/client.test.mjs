// The Apple Music client: identifier and URL rules, the parser for Apple's answers, the server client (fixed endpoints, shared
// budget, cache, retry) and the browser's search client. Nothing here reaches Apple, Supabase or Blob storage: every one is
// stubbed. Database behaviour is in the canonical database suite (tests/db/features/apple-music-artists-database.mjs).
import assert from 'node:assert/strict'
import test from 'node:test'
import { body, PHOEBE, BURNER, ok, A2 } from '../helpers/app/apple-music-artist-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const apple = await import('../../lib/apple-music.ts')
const server = await import('../../lib/apple-music.server.ts')

// ---- Identifiers and links ---------------------------------------------------------------------------------------

test('parse: any storefront, with or without the slug, query and fragment ignored', () => {
  for (const [input, id, storefront] of [
    ['https://music.apple.com/us/artist/phoebe-bridgers/697833299', '697833299', 'us'],
    ['https://music.apple.com/gb/artist/phoebe-bridgers/697833299', '697833299', 'gb'],
    ['https://music.apple.com/JP/artist/x/42/', '42', 'jp'],
    ['https://music.apple.com/us/artist/697833299', '697833299', 'us'],
    ['  https://music.apple.com/us/artist/bj%C3%B6rk/295015?uo=4#top ', '295015', 'us'],
    ['https://music.apple.com/us/artist/phoebe-bridgers/697833299?l=es&ls=1', '697833299', 'us'],
  ]) assert.deepEqual(apple.parseAppleMusicProfileUrl(input), { ok: true, id, storefront }, input)
})

test('parse: other hosts, schemes, albums, tracks, malformed ids and non-artist pages are refused with a reason', () => {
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

test('stored link: Apple’s own artistLinkUrl without its query; an odd slug falls back to the slug-less link; never another artist’s', () => {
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

test('Apple’s answers: artists only, numeric ids, names cleaned, no invented fields; albums, tracks and malformed items are dropped', () => {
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

// ---- The server client --------------------------------------------------------------------------------------------------

const clientWith = (handler, extra = {}) => {
  const urls = []
  const client = server.createAppleMusicClient({ fetch: async (input) => { urls.push(String(input)); return handler(String(input), urls.length) }, sleep: async () => {}, ...extra })
  return { client, urls }
}
const grant = (log = []) => async (kind) => { log.push(kind); return 0 }

test('client: only Apple’s two fixed endpoints are called, with the documented search parameters', async () => {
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

test('client: a term cannot redirect the request (it is only ever a query parameter); control characters and length are cleaned', async () => {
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

test('client: identifiers and storefronts that are not well formed are never sent', async () => {
  const { client, urls } = clientWith(() => ok(body(PHOEBE)))
  for (const [id, storefront] of [['abc', 'us'], ['1;2', 'us'], ['697833299', 'usa'], ['697833299', 'U/'], ['697833299', '../x'], ['', 'us']]) {
    assert.deepEqual(await client.lookupArtist(id, storefront, grant()), { ok: true, value: null, cached: true })
  }
  assert.equal(urls.length, 0)
})

test('client: a lookup for an album or track id finds no artist; the identifier must be the one asked for', async () => {
  const { client } = clientWith(() => ok(body({ wrapperType: 'collection', collectionType: 'Album', artistId: 697833299, collectionId: 1537676681, artistName: 'Phoebe Bridgers' })))
  assert.deepEqual(await client.lookupArtist('1537676681', 'us', grant()), { ok: true, value: null, cached: false })
  const other = clientWith(() => ok(body(PHOEBE)))
  assert.deepEqual(await other.client.lookupArtist('111', 'us', grant()), { ok: true, value: null, cached: false }, 'Apple answered a different artist')
  const empty = clientWith(() => ok('\n\n\n{\n "resultCount":0,\n "results": []\n}\n\n\n'))
  assert.deepEqual(await empty.client.lookupArtist('1', 'us', grant()), { ok: true, value: null, cached: false })
})

test('client: a cached answer and a request already in flight spend no budget', async () => {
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

test('client: the answer cache expires after a day and is bounded', async () => {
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

test('client: a used-up budget answers 429 with the wait, makes no request and caches nothing; an unreadable budget answers 503', async () => {
  const { client, urls } = clientWith(() => ok(body(PHOEBE)))
  assert.deepEqual(await client.searchArtists('q', 'bulk', async () => 17), { ok: false, status: 429, error: 'Apple Music is busy. Try again in a moment.', retry_after: 17 })
  assert.equal(urls.length, 0)
  assert.equal((await client.searchArtists('q', 'bulk', async () => null)).status, 503)
  assert.equal(urls.length, 0)
  assert.equal((await client.searchArtists('q', 'bulk', grant())).ok, true, 'nothing about the failures was cached')
})

test('client: Apple’s 403 or 429 reports a penalty to the shared budget and tells the caller when to return', async () => {
  for (const code of [403, 429]) {
    const log = []
    const { client } = clientWith(() => new Response('', { status: code }))
    const result = await client.searchArtists(`rate ${code}`, 'interactive', grant(log))
    assert.deepEqual([result.ok, result.status, result.retry_after], [false, 429, 0 || result.retry_after])
    assert.deepEqual(log, ['interactive', 'penalty'])
    assert.ok(result.retry_after >= 1)
  }
})

test('client: a network error or 5xx is retried once, each attempt claiming its own slot; 4xx is not retried; bad bodies are 502', async () => {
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

test('budget claim: an administrator’s session claims a slot; an error or an odd answer is "cannot be read", never "go ahead"', async () => {
  const claim = (response) => server.claimThrough({ rpc: async () => response })
  assert.equal(await claim({ data: 0, error: null })('bulk'), 0)
  assert.equal(await claim({ data: 9, error: null })('bulk'), 9)
  assert.equal(await claim({ data: null, error: { code: '42501' } })('bulk'), null)
  assert.equal(await claim({ data: 'now', error: null })('bulk'), null)
  assert.equal(await claim({ data: -1, error: null })('bulk'), null)
})

// ---- The browser's search client ------------------------------------------------------------------------------------------

const route = (artists) => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ artists }) })
const rawCandidate = (id, name, over = {}) => ({ id: String(id), name, genre: 'Alternative', profile_url: `https://music.apple.com/us/artist/x/${id}`, show_tracker: null, ...over })
const memoryStorage = () => { const data = new Map(); return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) }, removeItem: (k) => { data.delete(k) } } }

test('browser client: a repeated search is answered from the cache and duplicate simultaneous searches make one request', async () => {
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

test('browser client: the global fetch is called unbound (a browser throws "Illegal invocation" when it is a method of the client)', async () => {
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

test('browser client: failures are classified, never cached, and a 429 carries the wait', async () => {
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

test('browser client: answers persist for a day in the browser (never who holds an identifier), resume in a new session, expire, and malformed items are dropped', async () => {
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

test('browser client: the cache is bounded and works without any browser storage', async () => {
  const client = new apple.AppleSearchClient({ storage: null, fetcher: async () => route([]) })
  for (let i = 0; i < apple.APPLE_SEARCH.cacheEntries + 5; i++) await client.search(`artist ${i}`, 'bulk')
  assert.equal(client.size(), apple.APPLE_SEARCH.cacheEntries)
  assert.equal(client.peek('artist 0'), null)
  const full = { getItem: () => null, setItem: () => { throw new Error('quota') }, removeItem: () => {} }
  const tight = new apple.AppleSearchClient({ storage: full, fetcher: async () => route([rawCandidate(1, 'X')]) })
  assert.equal((await tight.search('X', 'bulk')).ok, true, 'a full store does not break searching')
})

test('messages: each failure says what happened and what to do', () => {
  assert.match(apple.appleFailureMessage('rate-limited', 30), /Try again in 30 seconds/)
  assert.match(apple.appleFailureMessage('rate-limited', 1), /in 1 second\./)
  assert.match(apple.appleFailureMessage('rate-limited', 0), /Try again in a moment/)
  assert.match(apple.appleFailureMessage('unavailable'), /not available/)
  assert.match(apple.appleFailureMessage('timeout'), /did not answer/)
  assert.match(apple.appleFailureMessage('error'), /failed/)
})
