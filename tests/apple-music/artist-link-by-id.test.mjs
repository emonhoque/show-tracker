// Linking an artist to Apple Music by pasting a link or an artist number: the preview of the matched artist and the checks that
// stand between a pasted string and a saved link. Apple, Supabase and Blob storage are stubbed; nothing is reached.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { reset, t, artistRow, A1, A2, ok, body, PHOEBE } from '../helpers/app/apple-music-artist-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const previewRoute = await import('../../app/api/artists/[id]/apple-music/preview/route.ts')
const linkRoute = await import('../../app/api/artists/[id]/apple-music/route.ts')

const params = (id) => ({ params: Promise.resolve({ id }) })
const post = (path, payload) => new NextRequest(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
const preview = (input, id = A1) => previewRoute.POST(post(`/api/artists/${id}/apple-music/preview`, { input }), params(id))
const noAppleCall = () => assert.deepEqual(t().fetches, [], 'Apple was not asked')

test('preview: administrators only; members and signed-out callers never reach Apple, the budget or the database', async () => {
  for (const [who, code] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    t().artists.push(artistRow())
    assert.equal((await preview('697833299')).status, code)
    noAppleCall()
    assert.deepEqual(t().claims, [])
  }
  const text = readFileSync(new URL('../../app/api/artists/[id]/apple-music/preview/route.ts', import.meta.url), 'utf8')
  assert.ok(text.includes("permissionSession('artists.manage')") && text.indexOf('permissionSession(') < text.indexOf('safeParse'), 'the permission is checked before the body is read')
})

test('preview: a pasted profile link shows the matched artist and saves nothing; the lookup goes to the pasted country with only the number', async () => {
  reset()
  t().artists.push(artistRow())
  t().apple = () => ok(body(PHOEBE))
  const response = await preview('https://music.apple.com/gb/artist/whatever-slug/697833299?l=en&uo=4')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const data = await response.json()
  assert.deepEqual(data.preview, { id: '697833299', name: 'Phoebe Bridgers', genre: 'Alternative', profile_url: 'https://music.apple.com/us/artist/phoebe-bridgers/697833299', show_tracker: null })
  assert.equal(data.storefront, 'gb')
  assert.deepEqual(t().claims, ['interactive'])
  assert.equal(t().fetches.length, 1)
  const lookup = new URL(t().fetches[0])
  assert.deepEqual([lookup.origin + lookup.pathname, lookup.searchParams.get('id'), lookup.searchParams.get('country')], ['https://itunes.apple.com/lookup', '697833299', 'gb'])
  assert.equal(t().fetches.some((u) => u.includes('music.apple.com') || u.includes('whatever-slug')), false, 'the pasted text is never requested')
  assert.deepEqual(t().rpcCalls.filter(([name]) => name !== 'claim_apple_music_request'), [], 'a preview never writes')
  assert.equal(t().artists[0].apple_music_artist_id, null)
})

test('preview: a bare artist number is looked up in the US storefront', async () => {
  reset()
  t().artists.push(artistRow())
  t().apple = () => ok(body(PHOEBE))
  const data = await (await preview(' 697833299 ')).json()
  assert.equal(data.preview.id, '697833299')
  assert.equal(data.storefront, 'us')
  assert.equal(new URL(t().fetches[0]).searchParams.get('country'), 'us')
})

test('preview: the artist that already holds the profile is named, so the dialog can refuse a duplicate', async () => {
  reset()
  t().artists.push(artistRow(), artistRow({ id: A2, artist_name: 'Another Artist', slug: 'another', apple_music_artist_id: '697833299', apple_music_url: 'https://music.apple.com/us/artist/x/697833299' }))
  t().apple = () => ok(body(PHOEBE))
  const data = await (await preview('697833299')).json()
  assert.deepEqual(data.preview.show_tracker, { id: A2, artist_name: 'Another Artist' })
})

test('preview: hostile and malformed input is refused with 400 before Apple, the budget or the database is touched', async () => {
  reset()
  t().artists.push(artistRow())
  for (const input of ['https://evil.example/us/artist/x/1', 'https://music.apple.com.evil.example/us/artist/x/1', 'https://music.apple.com@evil.example/us/artist/x/1',
    'http://music.apple.com/us/artist/x/1', 'https://music.apple.com/us/album/x/1537676681', 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
    'http://169.254.169.254/latest/meta-data/', 'file:///etc/passwd', '0', '12 34', '1e5', 'not a link', '', 'x'.repeat(2000)]) {
    const response = await preview(input)
    assert.equal(response.status, 400, input.slice(0, 60))
    assert.ok((await response.json()).error.length > 10)
  }
  for (const payload of [null, {}, { input: 5 }, { input: '1', extra: true }, { url: '1' }, []]) {
    assert.equal((await previewRoute.POST(post(`/api/artists/${A1}/apple-music/preview`, payload), params(A1))).status, 400, JSON.stringify(payload))
  }
  assert.equal((await preview('1', 'not-a-uuid')).status, 400)
  noAppleCall()
  assert.deepEqual(t().claims, [])
})

test('preview: an unknown artist is 404; a number Apple does not know (an album, an unknown id) is a clear 400', async () => {
  reset()
  t().apple = () => ok(body(PHOEBE))
  assert.equal((await preview('697833299')).status, 404)
  noAppleCall()
  t().artists.push(artistRow())
  t().apple = () => ok(body({ wrapperType: 'collection', collectionType: 'Album', artistId: 697833299, collectionId: 1537676681, artistName: 'Phoebe Bridgers' }))
  const response = await preview('1537676681')
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /no artist with that number/i)
})

test('preview: a used-up budget is 429 with Retry-After, an unreadable budget is 503, Apple failures are 502 with no upstream detail', async () => {
  reset()
  t().artists.push(artistRow())
  t().claimWait = 23
  const busy = await preview('800000001')
  assert.equal(busy.status, 429)
  assert.equal(busy.headers.get('retry-after'), '23')
  noAppleCall()
  t().claimWait = 0
  t().claimError = true
  assert.equal((await preview('800000002')).status, 503)
  t().claimError = false
  t().apple = () => new Response('', { status: 500 })
  const down = await preview('800000003')
  assert.equal(down.status, 502)
  assert.doesNotMatch(JSON.stringify(await down.json()), /itunes|http/i)
})

test('saving: a bare artist number in the link field is verified and stored like a pasted link; a link or text that is not an Apple artist is refused', async () => {
  reset()
  t().artists.push(artistRow())
  t().apple = () => ok(body({ ...PHOEBE, artistId: 697833311, artistLinkUrl: 'https://music.apple.com/us/artist/phoebe-bridgers/697833311?uo=4' }))
  const saved = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url: '697833311', expected_apple_music_id: null }), params(A1))
  assert.equal(saved.status, 200)
  const data = await saved.json()
  assert.equal(data.outcome, 'linked')
  assert.equal(data.artist.apple_music_artist_id, '697833311')
  assert.equal(new URL(t().fetches[0]).searchParams.get('country'), 'us')

  reset()
  t().artists.push(artistRow())
  for (const url of ['0', 'abc', 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb']) {
    assert.equal((await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url, expected_apple_music_id: null }), params(A1))).status, 400, url)
  }
  noAppleCall()
})

test('saving: a profile another artist holds is refused with that artist named, and an artist can be unlinked and then relinked', async () => {
  reset()
  t().artists.push(artistRow(), artistRow({ id: A2, artist_name: 'Another Artist', slug: 'another', apple_music_artist_id: '697833299', apple_music_url: 'https://music.apple.com/us/artist/x/697833299' }))
  const refused = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url: '697833299', expected_apple_music_id: null }), params(A1))
  assert.equal(refused.status, 409)
  assert.deepEqual((await refused.json()).holder, { id: A2, artist_name: 'Another Artist' })

  t().apple = () => ok(body(PHOEBE))
  assert.equal((await linkRoute.POST(post(`/api/artists/${A2}/apple-music`, { unlink: true, expected_apple_music_id: '697833299' }), params(A2))).status, 200)
  assert.equal(t().artists[1].apple_music_artist_id, null)
  const relinked = await linkRoute.POST(post(`/api/artists/${A1}/apple-music`, { url: '697833299', expected_apple_music_id: null }), params(A1))
  assert.equal(relinked.status, 200)
  assert.equal(t().artists[0].apple_music_artist_id, '697833299')
})
