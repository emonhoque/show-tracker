// The same merchandise picture sent twice, at once or again after a lost answer, is one file (T-04); pictures picked on their own stay files
// of their own. The real form helper, the real routes and the real @vercel/blob SDK over the local stand-in store.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { STANDIN_HOST, STANDIN_TOKEN, startStandin } from '../../scripts/blob-standin.mjs'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const ADA = '20000000-0000-4000-8000-000000000001', BEN = '20000000-0000-4000-8000-000000000002'
const session = globalThis.repeatedUpload = { user: { id: ADA }, supabase: { rpc: () => ({ abortSignal: async () => ({ data: 0, error: null }) }) } }
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      '@/lib/feature-gate.server': 'export const whileOn = (_feature, handler) => handler',
      '@/lib/active-member.server': 'export const getActiveMember = async () => globalThis.repeatedUpload',
      '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.repeatedUpload',
      '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => { throw Error("Unexpected admin client") }',
      'server-only': '',
    }, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const dir = mkdtempSync(join(tmpdir(), 'repeated-upload-'))
const standin = await startStandin({ dir, port: 0 })
Object.assign(process.env, { BLOB_READ_WRITE_TOKEN: STANDIN_TOKEN, VERCEL_BLOB_API_URL: `${standin.origin}/api`, VERCEL_BLOB_RETRIES: '0' })
test.after(async () => {
  await standin.close()
  rmSync(dir, { recursive: true, force: true })
})

const { uploadImage } = await import('../../lib/image-upload-client.ts')
const { CREATE_KEY_HEADER } = await import('../../lib/create-once.ts')
const { parseUploadPath } = await import('../../lib/blob-paths.ts')
const routes = {
  '/api/upload-merch-image': (await import('../../app/api/upload-merch-image/route.ts')).POST,
  '/api/upload-poster': (await import('../../app/api/upload-poster/route.ts')).POST,
}

const files = () => { try { return readdirSync(join(dir, 'objects'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length } catch { return 0 } }
/** How many files `work` leaves in the store, with its result. */
const adds = async (work) => { const before = files(); const result = await work(); return [files() - before, result] }
/** A complete small PNG: the signature, a chunk of `fill` and the end. */
const picture = (fill = 1) => {
  const bytes = Buffer.alloc(200, fill)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes)
  bytes.writeUInt32BE(200 - 8 - 24, 8)
  bytes.write('IDAT', 12, 'latin1')
  bytes.writeUInt32BE(0, 188)
  bytes.write('IEND', 192, 'latin1')
  return new File([bytes], 'shirt.png', { type: 'image/png' })
}
const send = (url, init) => routes[url](new Request(`http://localhost${url}`, init))
const key = (n) => `66000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const upload = async (create, file = picture(), url = '/api/upload-merch-image') => {
  const body = new FormData()
  body.set('file', file)
  const response = await send(url, { method: 'POST', body, headers: create ? { [CREATE_KEY_HEADER]: create } : {} })
  return [response.status, (await response.json()).url]
}

test('two equal requests at the same moment, and one more later, store one file and get the same address', async () => {
  const [added, answers] = await adds(async () => [...await Promise.all([upload(key(1)), upload(key(1)), upload(key(1))]), await upload(key(1))])
  assert.equal(added, 1)
  assert.deepEqual(answers.map(([status]) => status), [200, 200, 200, 200])
  const [address, ...others] = new Set(answers.map(([, url]) => url))
  assert.deepEqual(others, [])
  const { host, pathname } = new URL(address)
  assert.equal(host, STANDIN_HOST)
  assert.deepEqual(parseUploadPath(pathname), { kind: 'merch', layout: 'nested' })
  // The form that the database's list of unused pictures knows.
  assert.match(address, /^https:\/\/[a-z0-9.-]+\/merch\/([0-9]{4}\/[0-9]{2}\/)?[0-9]+-[a-z0-9]+\.[a-z]{3,4}$/)
})

test('another picture, key or member, and a request without a key, is a file of its own', async (t) => {
  t.after(() => { session.user = { id: ADA } })
  const [added, answers] = await adds(async () => {
    const mine = [await upload(key(2)), await upload(key(2), picture(2)), await upload(key(3)), await upload(null), await upload(null), await upload('not a key')]
    session.user = { id: BEN }
    return [...mine, await upload(key(2))]
  })
  assert.deepEqual([added, new Set(answers.map(([, url]) => url)).size], [7, 7])
  // Posters are as they were: every request is a new file, with a key or without.
  assert.equal((await adds(() => Promise.all([upload(key(4), picture(), '/api/upload-poster'), upload(key(4), picture(), '/api/upload-poster')])))[0], 2)
})

test('the form: a picture sent twice at once, or again after its answer was lost, is stored once', async () => {
  const twice = picture()
  const [atOnce, urls] = await adds(() => Promise.all([uploadImage('merch', twice, send), uploadImage('merch', twice, send)]))
  assert.deepEqual([atOnce, urls[0]], [1, urls[1]])

  const lost = picture()
  const [again] = await adds(async () => {
    await assert.rejects(uploadImage('merch', lost, async (...request) => { await send(...request); throw new TypeError('Failed to fetch') }), { code: 'network' })
    await uploadImage('merch', lost, send)
  })
  assert.equal(again, 1)
  // The same photo picked a second time belongs to something else, and one may be deleted without the other.
  assert.equal((await adds(() => Promise.all([uploadImage('merch', picture(), send), uploadImage('merch', picture(), send)])))[0], 2)
})

test('a store that fails is an error, also for a request with a key', async (t) => {
  t.mock.method(console, 'error', () => {})
  const api = process.env.VERCEL_BLOB_API_URL
  process.env.VERCEL_BLOB_API_URL = `${standin.origin}/nowhere`
  t.after(() => { process.env.VERCEL_BLOB_API_URL = api })
  const [added, [status, url]] = await adds(() => upload(key(5)))
  assert.deepEqual([added, status, url], [0, 500, undefined])
})
