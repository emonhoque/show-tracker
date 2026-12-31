// A file store that never answers must not hold a page: the application gives up after a fixed time, although the store's own client
// would repeat the request ten times. Checked with the real client against a local server that stays silent.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { STANDIN_TOKEN } from '../../scripts/blob-standin.mjs'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({ resolve: (specifier, context, next) => stubResolution({ 'server-only': '' }, specifier) ?? next(specifier, context) })
const { STORE_LIMIT_MS, storeProblem, withinStoreLimit } = await import('../../lib/blob-store.server.ts')
const { del, head, put, ...client } = await import('@vercel/blob')

test('a silent store ends in an error after the limit, and the request is not sent again', async (t) => {
  let requests = 0
  const server = createServer(() => { requests++ })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  process.env.VERCEL_BLOB_API_URL = `http://127.0.0.1:${server.address().port}`
  t.after(() => { delete process.env.VERCEL_BLOB_API_URL; server.closeAllConnections(); server.close() })

  const token = STANDIN_TOKEN
  for (const [name, request] of [
    ['put', (abortSignal) => put('posters/a.png', Buffer.from('x'), { access: 'public', token, abortSignal })],
    ['head', (abortSignal) => head('posters/a.png', { token, abortSignal })],
    ['del', (abortSignal) => del('posters/a.png', { token, abortSignal })],
  ]) {
    requests = 0
    // One second, not less: on a busy computer the request must have reached the server before the limit ends it.
    let settled
    await assert.rejects(withinStoreLimit((signal) => (settled = request(signal).catch((error) => error)).then(() => new Promise(() => {})), 1000), { name: 'AbortError' }, name)
    assert.match((await settled).message, /aborted/, `${name}: the client itself gave up as well`)
    assert.equal(requests, 1, name)
  }
})

test('an answer in time passes through unchanged, and so does a failure', async () => {
  assert.equal(await withinStoreLimit(async (signal) => signal.aborted), false)
  const failure = new Error('refused')
  await assert.rejects(withinStoreLimit(async () => { throw failure }), failure)
  assert.equal(STORE_LIMIT_MS, 30_000)
})

test('the sentences of the installed client are still the ones a failure of the store is recognized by', () => {
  const says = (name, ...args) => storeProblem(new client[name](...args))
  for (const name of ['BlobAccessError', 'BlobStoreNotFoundError', 'BlobStoreSuspendedError']) assert.equal(says(name), 'credentials', name)
  assert.equal(says('BlobServiceRateLimited', 60), 'rate_limited')
  for (const name of ['BlobServiceNotAvailable', 'BlobUnknownError']) assert.equal(says(name), 'unavailable', name)
  // About one file, not about the store.
  assert.deepEqual([says('BlobNotFoundError'), says('BlobPreconditionFailedError'), storeProblem(new Error('Vercel Blob: This blob already exists')), storeProblem('x')], [null, null, null, null])
  assert.equal(storeProblem(new DOMException('late', 'AbortError')), 'timeout')
})
