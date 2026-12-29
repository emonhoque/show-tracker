// Apple Music artist links: the administrator search and link routes, the Artist Management filters, the member-facing surfaces
// and the source-level security guarantees. Nothing here reaches Apple, Supabase or Blob storage: every one is stubbed.
// Database behaviour is in the canonical database suite (tests/db/features/apple-music-artists-database.mjs).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { reset, t, artistRow, A2, ok, body, PHOEBE, BURNER, A1, SP1 } from '../helpers/app/apple-music-artist-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { chainRel } from '../helpers/database/migration-source.mjs'

const directory = await import('../../lib/artist-directory.ts')
const searchRoute = await import('../../app/api/artists/apple-music/search/route.ts')
const linkRoute = await import('../../app/api/artists/[id]/apple-music/route.ts')

const params = (id) => ({ params: Promise.resolve({ id }) })
const post = (path, payload) => new NextRequest(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
const get = (path) => new NextRequest(`http://localhost${path}`)
const noAppleCall = () => assert.deepEqual(t().fetches, [], 'Apple was not asked')

// ---- The routes --------------------------------------------------------------------------------------------------

test('search route: administrators only; members and signed-out callers never reach Apple or the budget', async () => {
  for (const [who, code] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    const response = await searchRoute.GET(get('/api/artists/apple-music/search?q=Phoebe&kind=interactive'))
    assert.equal(response.status, code)
    noAppleCall()
    assert.deepEqual(t().claims, [])
  }
})

test('search route: validates input, claims one slot of the right kind, calls Apple once and reports who already holds a result', async () => {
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

test('search route: an empty result is a normal answer; a used-up budget is 429 with Retry-After; an unreadable budget is 503; Apple failures are 502', async () => {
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

test('link route: administrators only, validated body and artist id, and the database is never reached otherwise', async () => {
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

test('link: a pasted link is parsed, its identifier is verified with Apple’s fixed lookup in the pasted storefront, and Apple’s link is stored; the pasted link is never requested', async () => {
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

test('link: albums, tracks, other hosts, http and malformed links are refused before Apple or the database is touched, and the record stays as it was', async () => {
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

test('link: Apple not knowing the number (an album id, an unknown id) leaves the artist unchanged', async () => {
  reset()
  t().artists.push(artistRow())
  t().apple = () => ok(body({ wrapperType: 'collection', collectionType: 'Album', artistId: 697833299, collectionId: 1537676681, artistName: 'Phoebe Bridgers' }))
  const response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url: 'https://music.apple.com/us/artist/x/1537676681', expected_apple_music_id: null }), params(A1))
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /no artist with that number/)
  assert.equal(t().rpcCalls.filter(([name]) => name === 'set_artist_apple_music').length, 0)
  assert.equal(t().artists[0].apple_music_artist_id, null)
})

test('link: an identifier another artist holds is refused with that artist named, before Apple is asked', async () => {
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

test('link: a stale request (the artist changed since it was opened) is refused and nothing is written', async () => {
  reset()
  t().artists.push(artistRow({ apple_music_artist_id: '5', apple_music_url: 'https://music.apple.com/us/artist/old/5' }))
  const response = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { apple_music_id: '697833299', expected_apple_music_id: null }), params(A1))
  assert.equal(response.status, 409)
  assert.match((await response.json()).error, /changed since you opened/)
  noAppleCall()
  assert.equal(t().rpcCalls.length, 0)
  assert.equal(t().artists[0].apple_music_artist_id, '5')
})

test('link: choosing a result changes the association and verifies it in the US storefront; choosing the current one is refused', async () => {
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

test('link: unlinking needs no Apple request, clears only the Apple Music identity and leaves Spotify, artwork and tracking alone', async () => {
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

test('link: temporary Apple failures and a used-up budget leave the artist unchanged with a message and the wait', async () => {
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

test('link: the database’s answers map to clear statuses (a race for the same id is a conflict, a denied caller is 403) and never to success', async () => {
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

// ---- Artist Management model ------------------------------------------------------------------------------------------

const dir = (over = {}) => ({ id: 'x', slug: null, artist_name: 'X', disambiguation: null, spotify_id: null, spotify_url: null, apple_music_artist_id: null, apple_music_url: null, image_url: null, is_active: false, created_at: null, show_count: 0, release_count: 0, ...over })

test('directory: Apple Music linked and unlinked are their own filters, independent of Spotify, release tracking and each other', () => {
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
  // The platform tabs choose the platform filters, so they are not offered twice; an address naming one opens its tab.
  assert.deepEqual(directory.GENERAL_FILTERS, ['no-streaming', 'nowhere', 'tracking', 'not-tracking', 'no-artwork', 'conflicts', 'in-lineup', 'unused'])
  const start = (query) => { const { view, links, filters } = directory.directoryStart(new URLSearchParams(query)); return [view, links, [...filters]] }
  assert.deepEqual(start(''), ['all', 'missing', []])
  assert.deepEqual(start('view=apple'), ['apple', 'missing', []])
  assert.deepEqual(start('view=soundcloud&links=linked&filter=in-lineup'), ['soundcloud', 'linked', ['in-lineup']])
  assert.deepEqual(start('filter=unlinked&filter=in-lineup'), ['spotify', 'missing', ['in-lineup']])
  assert.deepEqual(start('filter=no-streaming&filter=in-lineup'), ['all', 'missing', ['no-streaming', 'in-lineup']])
  assert.deepEqual(start('view=nonsense&links=x&filter=y'), ['all', 'missing', []])
})

// ---- And structure: source-level guarantees ---------------------------------------------------------------------------------

const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

test('surfaces: the artist page and the Music page show Apple Music only for a valid linked profile, beside Spotify; nothing else gained a link', () => {
  const page = source('components/ArtistDetail.tsx')
  assert.match(page, /isAppleMusicArtistUrl\(artist\.apple_music_url\) && \(/, 'only a valid stored link renders')
  assert.match(page, /Open on Apple Music/)
  assert.match(page, /isSpotifyArtistUrl\(artist\.spotify_url\) && \(/, 'Spotify is independent')
  // V2.2 WS-G (FT-0349): the dialog moved into Edit Artist's one Streaming profiles section, still administrators only.
  assert.match(source('components/artists/StreamingProfiles.tsx'), /platform === 'apple' && mayManage && <ArtistAppleMusicPanel/, 'the step is offered only to whoever manages artists')
  // FT-0363: the Music page and Artist Management draw the linked platforms with one component, which validates each link.
  assert.match(source('components/TrackedArtistsView.tsx'), /<PlatformLinks artist=\{artist\} className="music-artist-links-beside" \/>/)
  const links = source('components/artists/PlatformLinks.tsx')
  assert.match(links, /isAppleMusicArtistUrl\(artist\.apple_music_url\) \? artist\.apple_music_url : null/)
  assert.match(links, /label=\{`Open \$\{artist\.artist_name\} on \$\{label\}`\}/)
  assert.match(source('app/music/music.css'), /\.music-apple-action[\s\S]*color: var\(--foreground\)/, 'contrast comes from the theme text colour')
  // ReleaseCard carries Apple Music release links (tests/apple-music/release-card.test.mjs); lineups and the Spotify view stay without.
  for (const untouched of ['components/ShowLineup.tsx', 'components/SpotifyArtistDetail.tsx']) {
    assert.doesNotMatch(source(untouched), /apple/i, `${untouched} has no Apple Music link (a lineup chip opens the artist page)`)
  }
})

test('icon: decorative, in the surrounding text colour, with the name carried by its control', () => {
  const icon = source('components/AppleMusicIcon.tsx')
  assert.match(icon, /aria-hidden="true"/)
  assert.match(icon, /fill="currentColor"/)
  assert.match(icon, /fillRule="evenodd"/, 'a cut-out glyph, so it keeps its contrast in every theme')
  assert.doesNotMatch(icon, /#[0-9a-fA-F]{3,6}|rgb\(|hsl\(/, 'no hard-coded colour')
  assert.match(source('components/ShowActions.tsx'), /import \{ AppleMusicIcon \}/, 'the show-level link shares the one icon')
})

test('Artist Management: linked platforms are logos, one button manages all three, and only an artist with no link at all is marked', () => {
  const view = source('components/artists/ArtistManagement.tsx')
  // FT-0363: no per-platform "Find on" buttons or "No Spotify" badges; the Streaming profiles section does the linking.
  assert.doesNotMatch(view, /Find on|Linked to Spotify|No Spotify|No Apple Music/)
  assert.match(view, /<PlatformLinks artist=\{artist\} status/)
  assert.match(view, /<StreamingProfilesDialog/)
  assert.match(view, /!hasStreamingLink\(artist\) && !isNowhere\(artist\) && <Badge variant="outline">No streaming link/)
  assert.match(view, /Match Apple Music/)
  assert.match(view, /disabled=\{!linked\} onSelect=\{onStart\}/, 'starting release tracking still needs Spotify, and Apple Music never enables it')
  const links = source('components/artists/PlatformLinks.tsx')
  assert.deepEqual([...links.matchAll(/id: '([a-z]+)', label/g)].map((m) => m[1]), ['spotify', 'apple', 'soundcloud'])
  assert.match(links, /target="_blank" rel="noopener noreferrer"/)
  assert.doesNotMatch(source('components/ArtistAppleMusicDialog.tsx'), /startTracking|\/tracking|is_active/, 'the dialog never touches release tracking')
})

test('security: every Apple Music route asks for the permission before anything else; the budget and write functions are never granted to anyone else', () => {
  for (const path of ['app/api/artists/apple-music/search/route.ts', 'app/api/artists/[id]/apple-music/route.ts', 'app/api/artists/apple-music/apply/route.ts']) {
    const text = source(path)
    assert.match(text, /await permissionSession\('artists\.manage'\)/, path)
    assert.ok(text.indexOf('permissionSession(') < text.indexOf('safeParse'), `${path}: the permission is checked before the input is read`)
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

test('scope: nothing outside the integration changed (no release tracking, artwork, metadata or Spotify behaviour)', () => {
  for (const path of ['lib/apple-music.ts', 'lib/apple-music.server.ts', 'lib/artist-apple-music.ts', 'lib/apple-music-bulk.ts', 'lib/apple-music-matching.ts']) {
    const text = source(path)
    assert.doesNotMatch(text, /MusicKit|developer-token|process\.env|SPOTIFY/, `${path}: no credentials, MusicKit or Spotify coupling`)
  }
  const writer = source('lib/artist-apple-music.ts')
  assert.doesNotMatch(writer, /\.update\(|\.insert\(|\.delete\(/, 'the artist row is written only through the database functions')
  assert.doesNotMatch(writer, /spotify_id|spotify_url|is_active/, 'Spotify and tracking fields are never written')
})

test('audit: link changes are worded in the log', async () => {
  const audit = source('lib/audit.ts')
  assert.match(audit, /apple_music_artist_id: 'Apple Music ID'/)
  assert.match(audit, /apple_music_url: 'Apple Music link'/)
})
