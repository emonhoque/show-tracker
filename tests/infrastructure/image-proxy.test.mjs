// G-28 (Bundle 3): the image proxy keeps its SSRF boundary and serves legitimate public images, and now also confirms a member
// session itself, is cacheable by the member's own browser only, returns only raster formats, and does not echo upstream statuses.
// The route runs for real; the session and the upstream network are test doubles. No network is used.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_DOROSDSTV5IFOEVU_fixturesecret123'
const root = new URL('../../', import.meta.url)
globalThis.imageProxySession = { user: { id: '20000000-0000-4000-8000-000000000002' } }
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({ '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.imageProxySession' }, specifier)
    if (stubbed) return stubbed
    if (specifier.startsWith('@/')) return next(new URL(specifier.slice(2) + '.ts', root).href, context)
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const { GET } = await import('../../app/api/image-proxy/route.ts')
const { trustedBlobHosts } = await import('../../lib/blob-store.ts')

const realFetch = globalThis.fetch
const calls = []
let upstream = () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xdb]), { status: 200, headers: { 'content-type': 'image/jpeg' } })
globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return upstream(String(url)) }
const get = (url) => GET({ nextUrl: new URL(`http://localhost/api/image-proxy${url === undefined ? '' : `?url=${encodeURIComponent(url)}`}`) })
const reset = () => { calls.length = 0; globalThis.imageProxySession = { user: { id: 'u' } }; upstream = () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xdb]), { status: 200, headers: { 'content-type': 'image/jpeg' } }) }
const SPOTIFY = 'https://i.scdn.co/image/abcdef'
test.after(() => { globalThis.fetch = realFetch })

test('an unauthenticated, anonymous or revoked caller is refused by the handler itself, before any upstream request', async () => {
  reset(); globalThis.imageProxySession = { user: null }
  const response = await get(SPOTIFY)
  assert.equal(response.status, 401)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(calls.length, 0, 'nothing was fetched for a caller without a session')
})

test('a legitimate public image is served: exact type, a private cache lifetime, nosniff and a sandbox', async () => {
  reset()
  const response = await get(SPOTIFY)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/jpeg')
  assert.equal(response.headers.get('cache-control'), 'private, max-age=86400', 'cacheable by the member\'s browser only, never by a shared cache')
  assert.ok(!/public/.test(response.headers.get('cache-control')))
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.match(response.headers.get('content-security-policy'), /sandbox/)
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [0xff, 0xd8, 0xff, 0xdb])
  assert.equal(calls[0].init.redirect, 'manual')
  // The same applies to the second Spotify host and to the trusted Blob store.
  for (const url of ['https://mosaic.scdn.co/640/x', `https://${trustedBlobHosts()[0]}/posters/a.webp`]) {
    upstream = () => new Response(new Uint8Array([1]), { status: 200, headers: { 'content-type': 'image/webp; charset=binary' } })
    const r = await get(url)
    assert.equal(r.status, 200, url); assert.equal(r.headers.get('content-type'), 'image/webp')
  }
})

test('the trusted-origin boundary is unchanged: only https, only the allow-listed hosts, never an address literal, never a long URL', async () => {
  reset()
  const refused = [
    'http://i.scdn.co/image/a', 'https://evil.example/image.jpg', 'https://i.scdn.co.evil.example/a', 'https://evil.example@i.scdn.co.evil.test/a',
    'https://127.0.0.1/a', 'https://[::1]/a', 'https://2130706433/a', 'https://0x7f000001/a', 'https://169.254.169.254/latest/meta-data',
    'https://someone-elses-store.public.blob.vercel-storage.com/a.png', 'ftp://i.scdn.co/a', 'javascript:alert(1)', 'not a url', `https://i.scdn.co/${'a'.repeat(2100)}`,
  ]
  for (const url of refused) assert.equal((await get(url)).status, 403, url.slice(0, 60))
  assert.equal((await get()).status, 400, 'a missing url is a bad request')
  assert.equal(calls.length, 0, 'no refused URL was ever fetched')
})

test('redirects are followed by hand, each hop re-validated, at most three', async () => {
  reset()
  upstream = (url) => url.startsWith('https://i.scdn.co/') ? new Response(null, { status: 302, headers: { location: 'https://evil.example/x.jpg' } }) : new Response('x', { status: 200, headers: { 'content-type': 'image/jpeg' } })
  assert.equal((await get(SPOTIFY)).status, 403, 'a redirect to a host that is not allowed is refused')
  assert.equal(calls.length, 1, 'the disallowed target was never requested')
  reset()
  upstream = (url) => url.startsWith('https://i.scdn.co/a') ? new Response(null, { status: 301, headers: { location: 'https://mosaic.scdn.co/ok' } }) : new Response(new Uint8Array([1]), { status: 200, headers: { 'content-type': 'image/png' } })
  assert.equal((await get('https://i.scdn.co/a')).status, 200, 'a redirect between allowed hosts works')
  reset()
  upstream = () => new Response(null, { status: 302, headers: { location: 'https://i.scdn.co/again' } })
  assert.equal((await get(SPOTIFY)).status, 502, 'a redirect loop stops after three hops')
  assert.equal(calls.length, 4)
})

test('only raster images are returned: SVG, HTML, text and a missing type are refused, whatever the host', async () => {
  for (const type of ['image/svg+xml', 'image/svg+xml; charset=utf-8', 'text/html', 'application/octet-stream', 'image/x-icon', '']) {
    reset()
    upstream = () => new Response('<svg onload="alert(1)"/>', { status: 200, headers: type ? { 'content-type': type } : {} })
    assert.equal((await get(SPOTIFY)).status, 415, `type "${type}"`)
  }
  for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'IMAGE/JPEG']) {
    reset()
    upstream = () => new Response(new Uint8Array([1]), { status: 200, headers: { 'content-type': type } })
    assert.equal((await get(SPOTIFY)).status, 200, `type "${type}"`)
  }
})

test('upstream failures are reported as 404 or 502, never as the upstream status; oversize images are refused', async () => {
  for (const [status, expected] of [[404, 404], [401, 502], [403, 502], [500, 502], [503, 502], [429, 502]]) {
    reset(); upstream = () => new Response('no', { status })
    assert.equal((await get(SPOTIFY)).status, expected, `upstream ${status}`)
  }
  reset(); upstream = () => new Response(new Uint8Array([1]), { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': String(16 * 1024 * 1024) } })
  assert.equal((await get(SPOTIFY)).status, 413)
  reset(); upstream = () => { throw new Error('network down') }
  assert.equal((await get(SPOTIFY)).status, 500)
})
