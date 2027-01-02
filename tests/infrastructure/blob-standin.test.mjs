// The local upload stand-in (scripts/blob-standin.mjs, DR-341), driven by the real @vercel/blob SDK.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import https from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { installRedirect, standinUrl } from '../../scripts/blob-standin-preload.mjs'
import { STANDIN_HOST, STANDIN_TOKEN, assertLocalOnly, standinEnvironment, startStandin } from '../../scripts/blob-standin.mjs'

const { BlobNotFoundError, del, head, list, put } = await import('@vercel/blob')
const { isTrustedBlobUrl, resolveBlobWriteTarget } = await import('../../lib/blob-store.ts')

/** Shaped like the short-lived token a Vercel deployment holds, made up here. */
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const OWN_TOKEN = [part({ alg: 'none' }), part({ exp: 4102444800 }), 'made-up'].join('.')
const dir = mkdtempSync(join(tmpdir(), 'blob-standin-'))
const standin = await startStandin({ dir, port: 0, ownToken: OWN_TOKEN })
process.env.VERCEL_BLOB_API_URL = `${standin.origin}/api`
process.env.VERCEL_BLOB_RETRIES = '0'
test.after(async () => {
  delete process.env.VERCEL_OIDC_TOKEN
  delete process.env.VERCEL_BLOB_API_URL
  delete process.env.VERCEL_BLOB_RETRIES
  await standin.close()
  rmSync(dir, { recursive: true, force: true })
})

const options = { access: 'public', allowOverwrite: false, token: STANDIN_TOKEN, contentType: 'image/png' }
const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
const stored = (url) => fetch(`${standin.origin}/objects${new URL(url).pathname}`)

test('the stand-in token passes the application write guard and names the trusted store', () => {
  const target = resolveBlobWriteTarget({ token: STANDIN_TOKEN })
  assert.equal(target.ok, true)
  assert.equal(target.host, STANDIN_HOST)
})

test('the real SDK stores, describes and deletes an object, and the stored URL has the trusted shape', async () => {
  const blob = await put('posters/2026/12/1-abc.png', bytes, options)
  assert.equal(blob.url, `https://${STANDIN_HOST}/posters/2026/12/1-abc.png`)
  assert.equal(isTrustedBlobUrl(blob.url), true)

  const described = await head(blob.url, { token: STANDIN_TOKEN })
  assert.deepEqual([described.size, described.contentType, described.pathname], [bytes.length, 'image/png', 'posters/2026/12/1-abc.png'])
  const read = await stored(blob.url)
  assert.equal(read.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await read.arrayBuffer()), bytes)

  await del(blob.url, { token: STANDIN_TOKEN })
  await assert.rejects(head(blob.url, { token: STANDIN_TOKEN }), BlobNotFoundError)
  assert.equal((await stored(blob.url)).status, 404)
})

test('an existing object is never replaced, and another token is refused', async () => {
  await put('merch/2026/12/2-abc.png', bytes, options)
  await assert.rejects(put('merch/2026/12/2-abc.png', Buffer.from('other'), options), /already exists/)
  assert.deepEqual(Buffer.from(await (await stored(`https://${STANDIN_HOST}/merch/2026/12/2-abc.png`)).arrayBuffer()), bytes)
  await assert.rejects(put('merch/2026/12/3-abc.png', bytes, { ...options, token: `${STANDIN_TOKEN}x` }))
})

test('objects are listed by page and prefix, each with the cache time it was stored with', async () => {
  for (const n of [1, 2, 3]) await put(`venues/2026/12/${n}-abc.png`, bytes, { ...options, ...(n === 2 && { cacheControlMaxAge: 3600 }) })
  await put('venues-other/1-abc.png', bytes, options)
  const names = []
  let cursor
  do {
    const page = await list({ token: STANDIN_TOKEN, prefix: 'venues/', limit: 2, cursor })
    assert.ok(page.blobs.length <= 2 && page.blobs.every((blob) => blob.url === `https://${STANDIN_HOST}/${blob.pathname}` && blob.size === bytes.length))
    names.push(...page.blobs.map((blob) => blob.pathname))
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor)
  assert.deepEqual(names, [1, 2, 3].map((n) => `venues/2026/12/${n}-abc.png`))
  const cached = async (n) => (await head(`https://${STANDIN_HOST}/venues/2026/12/${n}-abc.png`, { token: STANDIN_TOKEN })).cacheControl
  assert.deepEqual([await cached(1), await cached(2)], ['public, max-age=31536000', 'public, max-age=3600'])
})

test('a pathname cannot leave the stand-in folder', async () => {
  for (const pathname of ['../outside.png', 'posters/../../outside.png', 'posters/./x.png', 'a%2f..%2fb.png', 'posters\\x.png']) {
    await assert.rejects(put(pathname, bytes, options), undefined, pathname)
  }
})

test('server-side reads of the store host, and no other, are answered locally', async (t) => {
  await put('posters/2026/12/4-abc.png', bytes, options)
  const url = `https://${STANDIN_HOST}/posters/2026/12/4-abc.png`
  assert.equal(standinUrl('https://i.scdn.co/image/x', standin.origin), null)
  assert.equal(standinUrl(`https://other.public.blob.vercel-storage.com/x`, standin.origin), null)
  assert.equal(standinUrl(`http://${STANDIN_HOST}/x`, standin.origin), null)

  t.after(installRedirect(standin.origin))
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes)
  // next/image fetches remote images with https.request, not fetch.
  const chunks = await new Promise((resolve, reject) => {
    https.request(new URL(url), { headers: {} }, async (response) => resolve(await response.toArray())).on('error', reject).end()
  })
  assert.deepEqual(Buffer.concat(chunks), bytes)
})

test('it refuses Vercel and any Supabase project that is not on this machine', () => {
  const local = { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_URL: 'http://localhost:54321' }
  assert.doesNotThrow(() => assertLocalOnly(local))
  assert.throws(() => assertLocalOnly({ ...local, VERCEL_ENV: 'preview' }), /Vercel/)
  assert.throws(() => assertLocalOnly({ ...local, VERCEL: '1' }), /Vercel/)
  assert.throws(() => assertLocalOnly({ ...local, SUPABASE_URL: 'https://project.supabase.co' }), /SUPABASE_URL/)
  assert.throws(() => assertLocalOnly({ ...local, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1.example.com' }), /NEXT_PUBLIC_SUPABASE_URL/)
  assert.throws(() => assertLocalOnly({}), /NEXT_PUBLIC_SUPABASE_URL/)
})

test('a command receives the local address and the stand-in token, never a configured real one', () => {
  const env = standinEnvironment(standin.origin, { BLOB_READ_WRITE_TOKEN: 'real', NODE_OPTIONS: '--max-old-space-size=512' })
  assert.equal(env.BLOB_READ_WRITE_TOKEN, STANDIN_TOKEN)
  assert.equal(env.VERCEL_BLOB_API_URL, `${standin.origin}/api`)
  assert.match(env.NODE_OPTIONS, /^--max-old-space-size=512 --import=file:.*blob-standin-preload\.mjs$/)
})

test('without a token the real SDK signs with the credentials of the deployment and names the trusted store; without those it writes nothing', async () => {
  const settings = { storeId: `store_${STANDIN_HOST.split('.')[0]}`, production: true }
  const { storeId } = resolveBlobWriteTarget(settings)
  const own = { access: 'public', allowOverwrite: false, contentType: 'image/png', storeId }
  await assert.rejects(put('posters/own/1.png', bytes, own), /No blob credentials|OIDC|oidc/)
  process.env.VERCEL_OIDC_TOKEN = OWN_TOKEN
  const { url } = await put('posters/own/1.png', bytes, own)
  assert.equal(new URL(url).host, STANDIN_HOST)
  assert.equal((await head(url, { storeId })).size, bytes.length)
  assert.deepEqual((await list({ storeId, prefix: 'posters/own/' })).blobs.map((blob) => blob.url), [url])
  await del(url, { storeId })
  await assert.rejects(head(url, { storeId }), BlobNotFoundError)
  await assert.rejects(put('posters/own/2.png', bytes, { ...own, storeId: 'someoneelsestore' }), 'another store takes nothing')
})
