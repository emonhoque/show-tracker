// Check for new on an artist's page (FT-0152): one artist, and an honest sentence for every answer. Nothing here reaches Spotify.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { checkArtistReleases, retryWords } = await import('../../lib/artist-release-check.ts')
const ARTIST = '30000000-0000-4000-8000-000000000001'
const answering = (status, body) => { const calls = []; const request = async (...call) => { calls.push(call); return new Response(body === undefined ? 'x' : JSON.stringify(body), { status }) }; return { request, calls } }

test('only this artist is asked for', async () => {
  const { request, calls } = answering(200, { newReleases: 0 })
  await checkArtistReleases(ARTIST, request)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], '/api/releases')
  assert.equal(calls[0][1].method, 'POST')
  assert.deepEqual(JSON.parse(calls[0][1].body), { artistId: ARTIST })
})

test('what came of it: new ones are counted and the list is read again only then', async () => {
  const outcome = async (status, body) => { const { found, toast } = await checkArtistReleases(ARTIST, answering(status, body).request); return [found, toast.title, toast.type] }
  assert.deepEqual(await outcome(200, { newReleases: 1 }), [true, 'One new release', 'success'])
  assert.deepEqual(await outcome(200, { newReleases: 3 }), [true, '3 new releases', 'success'])
  assert.deepEqual(await outcome(200, { newReleases: 0 }), [false, 'Nothing new', 'info'])
  assert.deepEqual(await outcome(200, { message: 'No recent releases found' }), [false, 'Nothing new', 'info'])
  assert.deepEqual(await outcome(429, { retryAfterSeconds: 200 }), [false, 'Already up to date', 'info'])
  for (const status of [409, 500, 503]) assert.deepEqual(await outcome(status, { error: 'no' }), [false, 'Could not check for releases', 'error'], String(status))
})

test('a pause is said in whole minutes, and a lost connection says what to do', async () => {
  assert.deepEqual([undefined, 1, 60, 61, 600].map(retryWords), ['1 minute', '1 minute', '1 minute', '2 minutes', '10 minutes'])
  const { toast } = await checkArtistReleases(ARTIST, async () => { throw new TypeError('Failed to fetch') })
  assert.match(toast.description, /Check your connection/)
})
