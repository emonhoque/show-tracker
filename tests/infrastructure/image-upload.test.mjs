// Bundle 7B (WP-A, WP-B): the poster and merchandise upload contract. Payload budget, browser-side error handling,
// the two upload routes (size, 413, unauthorized, month-prefixed names) and the Blob pathname convention with its
// compatibility with legacy flat objects. Synthetic data only; the Blob store is a test double and nothing reaches a network.
// The real image-processing path (decode, orientation, transparency, re-encode) needs a real browser
// and is not covered here.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_DOROSDSTV5IFOEVU_fixturesecret123'
const root = new URL('../../', import.meta.url)
globalThis.uploadTest = { user: { id: '20000000-0000-4000-8000-000000000002' }, puts: [], count: async () => ({ data: 0, error: null }) }
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
      '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
<<<<<<< HEAD
      '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => ({ user: globalThis.uploadTest.user, supabase: { rpc: (...args) => ({ abortSignal: () => globalThis.uploadTest.count(...args) }) } })',
      '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => { if (globalThis.uploadTest.noteFails) throw new Error("no key"); return { rpc: () => ({ abortSignal: async () => { globalThis.uploadTest.noted += 1; return { error: null } } }) } }',
      '@vercel/blob': 'export const put = async (path, body, options) => globalThis.uploadTest.put(path, body, options)',
=======
      '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => ({ user: globalThis.uploadTest.user })',
      '@vercel/blob': 'export const put = async (path, body, options) => globalThis.uploadTest.put(path, body, options); export const head = async () => { throw new Error("no such file") }',
>>>>>>> origin/fix/v239-merch-pictures-once
      'server-only': '',
    }, specifier)
    if (stubbed) return stubbed
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const trustedHost = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/'
globalThis.uploadTest.put = async (path, body, options) => { globalThis.uploadTest.puts.push({ path, size: body.size, options }); return { url: trustedHost + path } }

const limits = await import('../../lib/image-limits.ts')
const paths = await import('../../lib/blob-paths.ts')
const client = await import('../../lib/image-upload-client.ts')
const blobStore = await import('../../lib/blob-store.ts')
const contract = await import('../../lib/show-import/contract.ts')
const { POST: uploadPoster } = await import('../../app/api/upload-poster/route.ts')
const { POST: uploadMerch } = await import('../../app/api/upload-merch-image/route.ts')

const pngHead = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
/** A complete PNG of exactly this many bytes: the signature, one chunk of filler and the end (the route reads the file's parts, DR-505). */
const sized = (bytes, head = pngHead) => {
  const out = Buffer.alloc(bytes)
  head.copy(out)
  out.writeUInt32BE(bytes - head.length - 24, head.length)
  out.write('IDAT', head.length + 4, 'latin1')
  out.write('IEND', bytes - 8, 'latin1')
  return out
}
const file = (bytes, type = 'image/png', name = 'a.png') => new File([bytes], name, { type })
const form = (body, extraHeaders = {}) => {
  const data = new FormData()
  if (body) data.set('file', body)
  return new Request('http://localhost/api/upload', { method: 'POST', body: data, headers: extraHeaders })
}

// ---- The payload budget -----------------------------------------------------------------------------------------------

test('three limits stay distinct: 20 MiB original, 4,000,000-byte processed image, 4.5 MB platform body', () => {
  assert.equal(limits.MAX_ORIGINAL_IMAGE_BYTES, 20 * 1024 * 1024)
  assert.equal(limits.MAX_UPLOAD_IMAGE_BYTES, 4_000_000)
  assert.equal(limits.PLATFORM_REQUEST_BODY_BYTES, 4_500_000)
  assert.ok(limits.MAX_UPLOAD_IMAGE_BYTES <= 4 * 1024 * 1024, 'at most 4 MB, as the assignment requires')
  // The biggest request a route accepts (file plus multipart envelope) still fits the platform's complete body limit,
  // under the smaller (decimal) reading of "4.5 MB".
  assert.ok(limits.MAX_UPLOAD_REQUEST_BYTES < limits.PLATFORM_REQUEST_BODY_BYTES)
  assert.ok(limits.MAX_UPLOAD_IMAGE_BYTES < limits.MAX_ORIGINAL_IMAGE_BYTES)
})

test('Bulk Import uses the same processed-image budget and pixel bounds', () => {
  assert.equal(contract.IMPORT_LIMITS.uploadBytes, limits.MAX_UPLOAD_IMAGE_BYTES)
  assert.equal(contract.IMPORT_LIMITS.imageSide, limits.MAX_IMAGE_SIDE)
  assert.equal(contract.IMPORT_LIMITS.imagePixels, limits.MAX_IMAGE_PIXELS)
})

// ---- Blob pathnames (WP-B) --------------------------------------------------------------------------------------------

test('new names are <prefix>/YYYY/MM/<unique> using the UPLOAD time in UTC, across month, year, leap and zone boundaries', () => {
  const cases = [
    ['2026-12-11T12:00:00Z', '2026/12'],
    ['2026-12-31T23:59:59.999Z', '2026/12'],
    ['2027-01-01T00:00:00.000Z', '2027/01'],
    ['2026-12-31T19:30:00-05:00', '2027/01'], // 00:30 UTC on 1 January: the UTC clock decides, not the member's zone
    ['2027-01-01T01:00:00+14:00', '2026/12'], // 11:00 UTC on 31 December
    ['2028-02-29T23:00:00Z', '2028/02'],
    ['2028-03-01T00:00:00Z', '2028/03'],
    ['2026-09-05T00:00:00Z', '2026/09'], // zero padded
  ]
  for (const [instant, expected] of cases) {
    assert.equal(paths.uploadMonthSegment(new Date(instant)), expected, instant)
    for (const [kind, prefix] of [['poster', 'posters'], ['merch', 'merch']]) {
      const name = paths.newUploadPath(kind, 'jpg', new Date(instant), () => 0.123456789)
      assert.equal(name, `${prefix}/${expected}/${new Date(instant).getTime()}-${(0.123456789).toString(36).substring(2)}.jpg`)
      assert.deepEqual(paths.parseUploadPath(name), { kind, layout: 'nested' })
    }
  }
})

test('names stay unique and poster and merchandise follow one convention', () => {
  const at = new Date('2026-12-11T12:00:00Z')
  const names = new Set()
  for (let i = 0; i < 500; i++) for (const kind of ['poster', 'merch']) names.add(paths.newUploadPath(kind, 'png', at))
  assert.equal(names.size, 1000, 'same millisecond, same month: the random part keeps every name distinct')
  const shape = (name) => name.replace(/^[a-z]+/, 'X').replace(/\d+-[a-z0-9]+/, 'N')
  assert.equal(shape(paths.newUploadPath('poster', 'webp', at)), shape(paths.newUploadPath('merch', 'webp', at)))
  assert.notEqual(paths.newUploadPath('poster', 'png', at, () => 0.5), paths.newUploadPath('poster', 'png', new Date(at.getTime() + 1), () => 0.5))
})

test('legacy flat names and new nested names are both recognised; avatars, imports and anything odd are not', () => {
  assert.deepEqual(paths.parseUploadPath('posters/1733900000000-abc123.png'), { kind: 'poster', layout: 'legacy' })
  assert.deepEqual(paths.parseUploadPath('/merch/1733900000000-abc123.webp'), { kind: 'merch', layout: 'legacy' })
  assert.deepEqual(paths.parseUploadPath('posters/2026/12/1733900000000-abc123.jpg'), { kind: 'poster', layout: 'nested' })
  assert.deepEqual(paths.parseUploadPath('merch/2027/01/1733900000000-abc123.png'), { kind: 'merch', layout: 'nested' })
  for (const odd of [
    'posters/import-3f2a6a0e-0000-4000-8000-000000000000-0123456789abcdef.png', // Bulk Import objects keep their own flat convention
    `avatars/${'a'.repeat(64)}/3f2a6a0e-0000-4000-8000-000000000000.webp`,
    'posters/2026/13/1-a.png', 'posters/2026/00/1-a.png', 'posters/26/12/1-a.png', 'posters/2026/12/extra/1-a.png',
    'posters/../merch/1-a.png', 'posters//1-a.png', 'other/2026/12/1-a.png', 'posters/2026/12/1-a.gif', 'posters/2026/12/1-a.png?x=1',
  ]) assert.equal(paths.parseUploadPath(odd), null, odd)
})

test('stored URLs in either layout pass every read-side check (host-only trust)', () => {
  for (const pathname of ['posters/1733900000000-abc123.png', 'posters/2026/12/1733900000000-abc123.png', 'merch/2026/12/1733900000000-abc123.jpg']) {
    assert.equal(blobStore.isTrustedBlobUrl(trustedHost + pathname), true, pathname)
  }
  assert.equal(blobStore.isTrustedBlobUrl('https://someoneelse.public.blob.vercel-storage.com/posters/2026/12/1-a.png'), false)
  assert.equal(blobStore.isTrustedBlobUrl(trustedHost + 'posters/2026/12/a b.png'), false)
})

// ---- The routes -------------------------------------------------------------------------------------------------------

test('both routes store under the upload month, never overwrite, and keep the existing validation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T23:59:59.500Z') })
  for (const [route, prefix] of [[uploadPoster, 'posters'], [uploadMerch, 'merch']]) {
    globalThis.uploadTest.puts.length = 0
    const response = await route(form(file(sized(2048), 'image/png', 'evil.png/../../x')))
    assert.equal(response.status, 200)
    const [{ path, options }] = globalThis.uploadTest.puts
    assert.match(path, new RegExp(`^${prefix}/2026/12/\\d+-[a-z0-9]+\\.png$`))
    assert.equal(options.allowOverwrite, false)
    assert.equal(options.access, 'public')
    const body = await response.json()
    assert.deepEqual(body, { url: trustedHost + path, filename: path })

    t.mock.timers.setTime(new Date('2027-01-01T00:00:00.000Z').getTime())
    globalThis.uploadTest.puts.length = 0
    await route(form(file(sized(2048), 'image/png')))
    assert.match(globalThis.uploadTest.puts[0].path, new RegExp(`^${prefix}/2027/01/`))
    t.mock.timers.setTime(new Date('2026-12-31T23:59:59.500Z').getTime())
  }
  // Validation is unchanged and refuses before any Blob call.
  globalThis.uploadTest.puts.length = 0
  for (const route of [uploadPoster, uploadMerch]) {
    assert.equal((await route(form(file(sized(100), 'image/svg+xml', 'a.svg')))).status, 400)
    assert.equal((await route(form(file(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/png')))).status, 400)
    assert.equal((await route(form(file(sized(100), 'image/jpeg')))).status, 400) // PNG bytes declared as JPEG
    assert.equal((await route(form(null))).status, 400)
  }
  assert.deepEqual(globalThis.uploadTest.puts, [])
})

test('the processed-image limit is enforced on the server: 4,000,000 bytes pass, one more is a clear 413, and nothing is stored', async () => {
  globalThis.uploadTest.puts.length = 0
  for (const route of [uploadPoster, uploadMerch]) {
    assert.equal((await route(form(file(sized(limits.MAX_UPLOAD_IMAGE_BYTES))))).status, 200)
    globalThis.uploadTest.puts.length = 0
    const tooBig = await route(form(file(sized(limits.MAX_UPLOAD_IMAGE_BYTES + 1))))
    assert.equal(tooBig.status, 413)
    assert.equal((await tooBig.json()).error, limits.UPLOAD_SERVER_MESSAGES.tooLarge)
    // An old 6 MB request that somehow reaches the route is refused the same way.
    assert.equal((await route(form(file(sized(6_000_000))))).status, 413)
    assert.deepEqual(globalThis.uploadTest.puts, [])
  }
})

test('an oversized request is refused from Content-Length before its body is read', async () => {
  let read = false
  const request = {
    headers: new Headers({ 'content-length': String(limits.MAX_UPLOAD_REQUEST_BYTES + 1) }),
    formData: async () => { read = true; return new FormData() },
  }
  for (const route of [uploadPoster, uploadMerch]) {
    const response = await route(request)
    assert.equal(response.status, 413)
    assert.equal((await response.json()).error, limits.UPLOAD_SERVER_MESSAGES.tooLarge)
  }
  assert.equal(read, false)
})

test('a body that did not arrive says so, never "too large", and a signed-out caller is refused before anything is read or stored', async () => {
  // What an iPhone sent (WebKit bug 319985): the multipart header, and no body at all.
  const empty = () => new Request('http://localhost/api/upload', { method: 'POST', body: '', headers: { 'content-type': 'multipart/form-data; boundary=----WebKitFormBoundaryx' } })
  const cutOff = () => new Request('http://localhost/api/upload', { method: 'POST', body: '------WebKitFormBoundaryx\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\n', headers: { 'content-type': 'multipart/form-data; boundary=----WebKitFormBoundaryx' } })
  const warn = console.warn
  const logged = []
  console.warn = (...args) => logged.push(args)
  try {
    for (const route of [uploadPoster, uploadMerch]) for (const request of [empty(), cutOff()]) {
      const response = await route(request)
      assert.equal(response.status, 400)
      assert.deepEqual(await response.json(), { error: limits.UPLOAD_SERVER_MESSAGES.notReceived })
    }
  } finally {
    console.warn = warn
  }
  assert.equal(logged.length, 4)
  assert.deepEqual(Object.keys(logged[0][1]), ['kind', 'contentLength', 'reason'], 'the log names no file and no content')
  const user = globalThis.uploadTest.user
  globalThis.uploadTest.user = null
  try {
    globalThis.uploadTest.puts.length = 0
    let read = false
    for (const route of [uploadPoster, uploadMerch]) {
      const response = await route({ headers: new Headers(), formData: async () => { read = true; return new FormData() } })
      assert.equal(response.status, 401)
      assert.equal((await response.json()).error, 'Unauthorized')
      assert.equal((await route(form(file(sized(100))))).status, 401)
    }
    assert.equal(read, false)
    assert.deepEqual(globalThis.uploadTest.puts, [])
  } finally {
    globalThis.uploadTest.user = user
  }
})

test('a Blob failure is a generic 500 and the route never leaks the exception', async () => {
  const put = globalThis.uploadTest.put
  globalThis.uploadTest.put = async () => { throw new Error('vercel blob: token abc secret-looking detail') }
  const quiet = console.error
  console.error = () => {}
  try {
    for (const route of [uploadPoster, uploadMerch]) {
      const response = await route(form(file(sized(100))))
      assert.equal(response.status, 500)
      assert.doesNotMatch(JSON.stringify(await response.json()), /token|secret|vercel/i)
    }
  } finally {
    console.error = quiet
    globalThis.uploadTest.put = put
  }
})

// ---- The browser-side workflow: messages and responses ---------------------------------------------------------------------

const UNSAFE = /json|unexpected token|syntax|<\/?html|<!doctype|stack|at \w+ \(|undefined|null|\[object|request en/i
const respond = (body, init = {}) => async () => new Response(body, init)

test('selection checks: supported type and the 20 MB original limit, with plain messages', () => {
  assert.equal(client.checkPickedImage({ type: 'image/jpeg', size: limits.MAX_ORIGINAL_IMAGE_BYTES }), null)
  assert.equal(client.checkPickedImage({ type: 'image/webp', size: 1 }), null)
  assert.match(client.checkPickedImage({ type: 'image/jpeg', size: limits.MAX_ORIGINAL_IMAGE_BYTES + 1 }), /larger than 20 MB/)
  assert.equal(client.checkPickedImage({ type: 'image/jpeg', size: 12_000_000 }), null, 'a phone photo iOS converted from HEIC')
  assert.match(client.checkPickedImage({ type: 'image/heic', size: 10 }), /JPEG, PNG and WebP/)
  assert.match(client.checkPickedImage({ type: 'image/gif', size: 10 }), /JPEG, PNG and WebP/)
  assert.match(client.checkPickedImage({ type: 'application/pdf', size: 10 }), /JPEG, PNG and WebP/)
})

test('an image within the budget is sent unchanged: the very same File reaches the route', async () => {
  const original = file(sized(3_000_000), 'image/png')
  const prepared = await client.prepareImageForUpload(original)
  assert.equal(prepared.file, original)
  assert.equal(prepared.processed, false)
  let sent
  const url = await client.uploadImage('poster', original, async (route, init) => {
    sent = { route, body: init.body, method: init.method }
    return Response.json({ url: trustedHost + 'posters/2026/12/1-a.png', filename: 'posters/2026/12/1-a.png' })
  })
  assert.equal(url, trustedHost + 'posters/2026/12/1-a.png')
  assert.deepEqual([sent.route, sent.method], ['/api/upload-poster', 'POST'])
  assert.equal(sent.body.get('file').size, 3_000_000)
  await client.uploadImage('merch', original, async (route) => { sent = { route }; return Response.json({ url }) })
  assert.equal(sent.route, '/api/upload-merch-image')
})

test('selection problems are refused before any request; a larger image outside a browser fails with a friendly message', async () => {
  let requests = 0
  const send = async () => { requests++; return Response.json({ url: trustedHost + 'a.png' }) }
  for (const [input, code] of [
    [file(sized(100), 'image/gif'), 'unsupported-type'],
    [file(sized(limits.MAX_ORIGINAL_IMAGE_BYTES + 1)), 'original-too-large'],
    [file(sized(5_000_000)), 'processing-failed'], // no canvas here: the real path is run in a browser
  ]) {
    await assert.rejects(client.uploadImage('poster', input, send), (error) => {
      assert.equal(error.name, 'ImageUploadError')
      assert.equal(error.code, code)
      assert.doesNotMatch(error.message, UNSAFE)
      return true
    })
  }
  assert.equal(requests, 0)
})

test('an unexpected exception while preparing an image is replaced by a fixed message, never shown', async () => {
  const hostile = { type: 'image/png', get size() { throw new RangeError('Offset is outside the bounds of the DataView (internal)') } }
  await assert.rejects(client.uploadImage('poster', hostile, async () => Response.json({ url: trustedHost + 'a.png' })), (error) => {
    assert.equal(error.name, 'ImageUploadError')
    assert.equal(error.code, 'processing-failed')
    assert.doesNotMatch(error.message, /offset|bounds|dataview|internal/i)
    return true
  })
})

test('every failed response becomes a short, safe message: no JSON error, HTML, stack or server text', async () => {
  const small = file(sized(2048))
  const expectations = [
    // The hosting platform's own 413 is plain text or HTML, not JSON.
    ['plain-text 413', respond('Request Entity Too Large', { status: 413, headers: { 'content-type': 'text/plain' } }), 'too-large'],
    ['html 413', respond('<html><body>413 Request Entity Too Large</body></html>', { status: 413, headers: { 'content-type': 'text/html' } }), 'too-large'],
    ['empty 413', respond(null, { status: 413 }), 'too-large'],
    ['401', respond('{"error":"Unauthorized"}', { status: 401 }), 'unauthorized'],
    ['401 html', respond('<html>login</html>', { status: 401 }), 'unauthorized'],
    ['403', respond('Forbidden', { status: 403 }), 'forbidden'],
    ['429', respond('Too Many Requests', { status: 429 }), 'rate-limited'],
    ['500 with a stack', respond('Error: boom\n    at handler (/var/task/x.js:1:1)', { status: 500 }), 'server'],
    ['502 html', respond('<html>Bad Gateway</html>', { status: 502 }), 'server'],
    ['503 json', respond('{"error":"Uploads are unavailable right now"}', { status: 503 }), 'server'],
    ['504', respond('', { status: 504 }), 'server'],
    ['400 with an unknown server text', respond('{"error":"ECONNRESET at 10.0.0.1 token=abc"}', { status: 400 }), 'rejected'],
    ['400 html', respond('<html>Bad Request</html>', { status: 400 }), 'rejected'],
    ['200 html', respond('<html><body>Sign in</body></html>', { status: 200 }), 'bad-reply'],
    ['200 malformed json', respond('{"url": ', { status: 200 }), 'bad-reply'],
    ['200 empty', respond('', { status: 200 }), 'bad-reply'],
    ['200 json without a url', respond('{"ok":true}', { status: 200 }), 'bad-reply'],
    ['200 json array', respond('[1,2]', { status: 200 }), 'bad-reply'],
    ['200 url that is not text', respond('{"url":42}', { status: 200 }), 'bad-reply'],
    ['200 url outside the store', respond('{"url":"https://evil.example/x.png"}', { status: 200 }), 'bad-reply'],
    ['200 javascript url', respond('{"url":"javascript:alert(1)"}', { status: 200 }), 'bad-reply'],
    ['network failure', async () => { throw new TypeError('Failed to fetch') }, 'network'],
    ['interrupted body', async () => ({ ok: true, status: 200, text: async () => { throw new TypeError('terminated') } }), 'bad-reply'],
  ]
  const quiet = console.warn
  console.warn = () => {}
  try {
    for (const [label, send, code] of expectations) {
      await assert.rejects(client.uploadImage('poster', small, send), (error) => {
        assert.equal(error.name, 'ImageUploadError', label)
        assert.equal(error.code, code, label)
        assert.doesNotMatch(error.message, UNSAFE, label)
        assert.ok(error.message.length > 10 && error.message.length < 120, label)
        return true
      })
    }
  } finally {
    console.warn = quiet
  }
})

test('the route\'s own validation messages are shown; any other 4xx text is replaced', async () => {
  const quiet = console.warn
  console.warn = () => {}
  try {
    for (const message of Object.values(limits.UPLOAD_SERVER_MESSAGES)) {
      await assert.rejects(client.uploadImage('poster', file(sized(2048)), respond(JSON.stringify({ error: message }), { status: 400 })), { message })
    }
    await assert.rejects(client.uploadImage('poster', file(sized(2048)), respond(JSON.stringify({ error: 'Invalid file type. Only JPEG, PNG, and WebP images are allowed. (internal 0xdead)' }), { status: 400 })),
      { code: 'rejected', message: 'That image could not be uploaded. Try a different image.' })
  } finally {
    console.warn = quiet
  }
})

test('the diagnostics for a failure carry only the status and a code: no URL, body or token', async () => {
  const seen = []
  const warn = console.warn
  console.warn = (...args) => seen.push(args)
  try {
    await assert.rejects(client.uploadImage('poster', file(sized(2048)), respond('secret-body https://signed.example/?sig=abc', { status: 500 })))
  } finally {
    console.warn = warn
  }
  assert.deepEqual(seen, [['Image upload refused', { status: 500, code: 'server' }]])
})

test('the request carries bytes the page read, not the picked file itself; a file that cannot be read is never sent', async () => {
  const picked = file(sized(133_000), 'image/png', 'IMG_0001.png')
  let sent
  const send = async (_route, init) => { sent = init.body.get('file'); return Response.json({ url: trustedHost + 'posters/2026/12/1-a.png' }) }
  let reads = 0
  const read = picked.arrayBuffer.bind(picked)
  picked.arrayBuffer = () => { reads++; return read() }
  await client.uploadImage('poster', picked, send)
  assert.equal(reads, 1)
  assert.notEqual(sent, picked)
  assert.deepEqual([sent.name, sent.type, sent.size], ['IMG_0001.png', 'image/png', 133_000])
  assert.deepEqual(Buffer.from(await sent.arrayBuffer()), sized(133_000), 'the same bytes')

  sent = undefined
  for (const broken of [async () => { throw new DOMException('gone', 'NotReadableError') }, async () => new ArrayBuffer(0)]) {
    const lost = file(sized(133_000))
    lost.arrayBuffer = broken
    await assert.rejects(client.uploadImage('poster', lost, send), { code: 'unreadable' })
  }
  assert.equal(sent, undefined)
})

// ---- Phones ------------------------------------------------------------------------------------------------------------

test('no image picker accepts image/*: an iPhone would hand over the original HEIC photo instead of a JPEG', () => {
  assert.equal(limits.IMAGE_ACCEPT, 'image/jpeg,image/png,image/webp')
  for (const name of ['ui/image-dropzone', 'MerchFormFields']) {
    const inputs = readFileSync(new URL(`components/${name}.tsx`, root), 'utf8').match(/<input\b[^>]*?type="file"[^>]*/g)
    assert.ok(inputs?.length, name)
    for (const input of inputs) assert.match(input, /accept=\{IMAGE_ACCEPT\}/, name)
  }
  for (const entry of readdirSync(new URL('components/', root), { recursive: true })) {
    if (String(entry).endsWith('.tsx')) assert.doesNotMatch(readFileSync(new URL(`components/${String(entry).replaceAll('\\', '/')}`, root), 'utf8'), /accept="image\/\*"/, String(entry))
  }
})

test('a large photo is drawn from an <img>, never from a full-size bitmap; a damaged one is refused; nothing leaks', async (t) => {
  const { decodeImage } = await import('../../lib/image-decode.ts')
  const bitmaps = []
  let closed = 0
  let damaged = false
  const revoked = []
  class FakeImage {
    naturalWidth = 4284
    naturalHeight = 5712
    set src(value) { this.url = value; queueMicrotask(() => this.onload()) }
    removeAttribute() { this.url = null }
  }
  globalThis.Image = FakeImage
  globalThis.createImageBitmap = async (_blob, options) => {
    bitmaps.push(options)
    if (damaged) throw new DOMException('The source image could not be decoded.', 'InvalidStateError')
    return { close: () => { closed++ } }
  }
  t.after(() => { delete globalThis.Image; delete globalThis.createImageBitmap })
  t.mock.method(URL, 'createObjectURL', () => 'blob:photo')
  t.mock.method(URL, 'revokeObjectURL', (url) => revoked.push(url))

  const image = await decodeImage(new Uint8Array(8), 'image/jpeg')
  assert.ok(image.source instanceof FakeImage)
  assert.deepEqual([image.width, image.height], [4284, 5712])
  assert.deepEqual(bitmaps, [{ resizeWidth: 1, resizeHeight: 1 }], 'the check keeps one pixel, not the photo')
  assert.equal(closed, 1)
  assert.deepEqual(revoked, [], 'the photo stays readable until drawing is finished')
  image.release()
  assert.deepEqual(revoked, ['blob:photo'])

  damaged = true
  await assert.rejects(decodeImage(new Uint8Array(8), 'image/jpeg'))
})

// ---- Callers -------------------------------------------------------------------------------------------------------------

test('every poster and merchandise dialog uses the shared upload; none keeps its own fetch, size limit or JSON parsing of the upload', () => {
  // The merchandise dialogs reach the upload through the one form they share (MerchFormFields, DR-374).
  const dialogs = ['show-editor/use-show-form.ts', 'show-editor/use-poster-picker.ts', 'EntityDialogs', 'SeriesDialog', 'MerchFormFields', 'AddMerchModal', 'EditMerchModal']
  const sharedUpload = new Set(['AddMerchModal', 'EditMerchModal'])
  for (const name of dialogs) {
    const source = readFileSync(new URL(`components/${name.endsWith('.ts') ? name : `${name}.tsx`}`, root), 'utf8')
    if (sharedUpload.has(name)) assert.match(source, /from '@\/components\/MerchFormFields'/, name)
    else assert.match(source, /from '@\/lib\/image-upload-client'/, name)
    assert.doesNotMatch(source, /\/api\/upload-(?:poster|merch-image)/, `${name} must not call the upload routes itself`)
    assert.doesNotMatch(source, /10 \* 1024 \* 1024|max 10MB|under 10MB/, `${name} must not carry its own size limit`)
  }
  // Bulk Import has its own database-pinned pipeline and shares the budget through its contract.
  assert.match(readFileSync(new URL('lib/show-import/limits.ts', root), 'utf8'), /uploadBytes: MAX_UPLOAD_IMAGE_BYTES/)
})

// ---- How much a member uploads (MIG-182) ------------------------------------------------------------------------------

/** Runs `work` with the counting answered in turn by `answers` (the last one again and again), and says what was asked. */
async function counted(answers, work) {
  const store = globalThis.uploadTest
  const wrong = console.error
  const asked = []
  store.count = async (name, args) => { asked.push({ name, operation: args?.p_operation, stored: store.puts.length }); return answers[Math.min(asked.filter((one) => one.name === name).length, answers.length) - 1] }
  store.noted = 0
  store.puts.length = 0
  console.error = () => {}
  try { return { result: await work(), asked, noted: store.noted, stored: store.puts.length } } finally {
    console.error = wrong
    store.count = async () => ({ data: 0, error: null })
    delete process.env.USAGE_LIMITS_ENFORCED
  }
}
const lostAnswer = { data: null, error: { code: '', message: 'AbortError' } }
const place = { data: 0, error: null }
const picture = () => form(file(sized(2000)))

test('an upload is counted once, just before it is stored, and a file that is refused anyway takes no place', async () => {
  const good = await counted([place], () => uploadPoster(picture()))
  assert.equal(good.result.status, 200)
  assert.deepEqual(good.asked.map(({ name, stored }) => [name, stored]), [['begin_upload', 0]])
  assert.match(good.asked[0].operation, /^[0-9a-f-]{36}$/)
  const bad = await counted([place], () => uploadPoster(form(file(Buffer.from('not an image')))))
  assert.deepEqual([bad.result.status, bad.asked.length], [400, 0])
})

test('an answer that got lost is asked for again with the same number, and the next upload has another', async () => {
  const lost = await counted([lostAnswer, place], () => uploadPoster(picture()))
  assert.deepEqual([lost.result.status, lost.asked.length, lost.noted, lost.stored], [200, 2, 0, 1])
  assert.equal(lost.asked[0].operation, lost.asked[1].operation)
  const next = await counted([place], () => uploadPoster(picture()))
  assert.notEqual(next.asked[0].operation, lost.asked[0].operation)
})

test('while the limits observe, an upload that cannot be counted is stored, and the day is told', async () => {
  for (const answer of [lostAnswer, { data: null, error: { code: 'PGRST202' } }, { data: null, error: null }]) {
    const { result, asked, noted, stored } = await counted([answer], () => uploadMerch(picture()))
    assert.deepEqual([result.status, asked.length, noted, stored], [200, 2, 1, 1])
  }
  globalThis.uploadTest.noteFails = true
  try { assert.equal((await counted([lostAnswer], () => uploadMerch(picture()))).result.status, 200, 'also when that cannot be told either') } finally { globalThis.uploadTest.noteFails = false }
  const left = await counted([{ data: null, error: { code: '42501' } }], () => uploadMerch(picture()))
  assert.deepEqual([left.result.status, left.asked.length, left.noted], [200, 1, 0], 'somebody who is no active member is an answer, not a failure of the counting')
})

test('once the limits are on, an upload over them waits, and one that cannot be counted is refused for the moment, in words for the member', async () => {
  const over = await counted([{ data: 1200, error: null }], () => uploadPoster(picture()))
  assert.deepEqual([over.result.status, over.result.headers.get('retry-after'), over.stored], [429, '1200', 0])
  const failed = await counted([{ data: null, error: { code: 'PT503' } }], () => uploadPoster(picture()))
  assert.deepEqual([failed.result.status, failed.asked.length, failed.stored], [503, 1, 0], 'the database has tried twice itself')
  const silent = await counted([lostAnswer], () => { process.env.USAGE_LIMITS_ENFORCED = '1'; return uploadPoster(picture()) })
  assert.deepEqual([silent.result.status, silent.asked.length, silent.stored, silent.noted], [503, 2, 0, 0])
  const back = await counted([lostAnswer, place], () => { process.env.USAGE_LIMITS_ENFORCED = '1'; return uploadPoster(picture()) })
  assert.deepEqual([back.result.status, back.stored], [200, 1])

  const answer = (status, body) => async () => new Response(JSON.stringify(body), { status })
  const [waits, later] = [(await over.result.json()).error, (await silent.result.json()).error]
  assert.match(later, /Nothing was uploaded\. Try again in a moment\./)
  await assert.rejects(client.uploadImage('poster', file(sized(2000)), answer(429, { error: waits })), { code: 'rate-limited', message: waits })
  await assert.rejects(client.uploadImage('poster', file(sized(2000)), answer(503, { error: later })), { code: 'server', message: later })
  await assert.rejects(client.uploadImage('poster', file(sized(2000)), answer(503, { error: 'Anything else' })), { code: 'server', message: 'The upload could not be completed right now. Try again in a moment.' })
})

test('the hourly check tells the database where it runs and what the application does, and a problem fails the run', async () => {
  const { checkUsageCounting } = await import('../../lib/usage-limits.server.ts')
  const asked = []
  const db = (answer) => ({ rpc: async (name, args) => { asked.push([name, args]); return answer } })
  const before = process.env.VERCEL_ENV
  try {
    process.env.VERCEL_ENV = 'preview'
    assert.deepEqual(await checkUsageCounting(db({ data: { healthy: true, verified_days: 3 }, error: null })), { healthy: 1, verified_days: 3 })
    process.env.VERCEL_ENV = 'production'; process.env.USAGE_LIMITS_ENFORCED = '1'
    assert.deepEqual(await checkUsageCounting(db({ data: { busy: true }, error: null })), { busy: 1 })
    assert.deepEqual(asked, [['check_usage_counting', { p_production: false, p_refuses: false }], ['check_usage_counting', { p_production: true, p_refuses: true }]])
    await assert.rejects(checkUsageCounting(db({ data: { healthy: false, problems: ['trigger_off'] }, error: null })), /found a problem/)
    await assert.rejects(checkUsageCounting(db({ data: null, error: { code: 'PGRST202' } })), /unavailable/)
  } finally { delete process.env.USAGE_LIMITS_ENFORCED; if (before === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = before }
})
