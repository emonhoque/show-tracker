// One way to make a large picture smaller in the browser, each kind of picture with its own limits: poster and merchandise uploads
// keep transparency and try six sizes, Bulk Import writes a JPEG on white and tries four. The canvas is a stand-in that records what
// is asked of it; how the result looks is the browser's work.
import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import '../helpers/app/load-app-typescript.mjs'

const { prepareImageForUpload } = await import('../../lib/image-upload-client.ts')
const { loadPoster, preparePosterUpload } = await import('../../lib/show-import/client.ts')

const picture = (channels, format) => sharp({ create: { width: 5000, height: 2500, channels, background: { r: 200, g: 60, b: 40, alpha: 0.5 } } })[format]().toBuffer()
const jpeg = await picture(3, 'jpeg')
const clearPng = await picture(4, 'png')
/** The same picture as a file over the 4,000,000 bytes an upload may have. */
const heavy = (bytes) => Buffer.concat([bytes, Buffer.alloc(4_000_001)])

/** A browser whose encoder needs `bytesFor(width, type)` bytes. Reports every encoded step and what is still held at the end. */
function browser(t, bytesFor, { transparent = false, damaged = false, writesWebp = true } = {}) {
  const seen = { steps: [], bitmaps: [], held: 0, canvases: [] }
  const saved = { document: globalThis.document, Image: globalThis.Image, createImageBitmap: globalThis.createImageBitmap }
  t.after(() => { for (const [name, value] of Object.entries(saved)) if (value === undefined) delete globalThis[name]; else globalThis[name] = value })
  globalThis.document = {
    createElement() {
      const canvas = {
        width: 300, height: 150,
        getContext: () => ({
          clearRect() {}, drawImage() {},
          fillRect() { canvas.white = this.fillStyle === '#fff' },
          getImageData: () => ({ data: new Uint8ClampedArray([1, 1, 1, transparent ? 9 : 255]) }),
        }),
        toBlob(done, type) {
          const written = type === 'image/webp' && !writesWebp ? 'image/png' : type
          seen.steps.push(`${canvas.width}x${canvas.height} ${written.slice(6)}${canvas.white ? ' on white' : ''}`)
          canvas.white = false
          done(new Blob([new Uint8Array(bytesFor(canvas.width, written))], { type: written }))
        },
      }
      seen.canvases.push(canvas)
      return canvas
    },
  }
  globalThis.Image = class {
    naturalWidth = 5000
    naturalHeight = 2500
    set src(value) { seen.held++; queueMicrotask(() => this.onload()) }
    removeAttribute() { seen.held-- }
  }
  globalThis.createImageBitmap = async (_blob, options) => {
    seen.bitmaps.push(options)
    if (damaged) throw new DOMException('damaged', 'InvalidStateError')
    return { width: 1, height: 1, close() {} }
  }
  return seen
}
const upload = (bytes, type) => prepareImageForUpload(new File([heavy(bytes)], 'IMG_1.jpg', { type }))
const freed = (seen) => { assert.equal(seen.held, 0, 'the decoded picture is let go'); for (const canvas of seen.canvases) assert.equal(canvas.width, 0, 'the canvas is let go') }

test('a large poster or merchandise photo becomes the first JPEG that fits', async (t) => {
  const seen = browser(t, (width) => (width > 2560 ? 4_000_001 : 4_000_000))
  const { file, processed } = await upload(jpeg, 'image/jpeg')
  assert.deepEqual(seen.steps, ['4096x2048 jpeg on white', '3200x1600 jpeg on white', '2560x1280 jpeg on white'])
  assert.deepEqual([processed, file.name, file.type, file.size], [true, 'image.jpg', 'image/jpeg', 4_000_000])
  freed(seen)
})

test('transparency survives an upload: WebP, or PNG in a browser that cannot write WebP', async (t) => {
  const seen = browser(t, () => 1000, { transparent: true })
  assert.equal((await upload(clearPng, 'image/png')).file.name, 'image.webp')
  assert.deepEqual(seen.steps, ['4096x2048 webp'])
  const old = browser(t, () => 1000, { transparent: true, writesWebp: false })
  assert.equal((await upload(clearPng, 'image/png')).file.name, 'image.png')
  assert.deepEqual(old.steps, ['4096x2048 png', '4096x2048 png'])
})

test('an upload that never fits is refused after six sizes, and a damaged one at once', async (t) => {
  const seen = browser(t, () => 4_000_001)
  await assert.rejects(upload(jpeg, 'image/jpeg'), { code: 'cannot-reduce' })
  assert.deepEqual(seen.steps.map((step) => step.split('x')[0]), ['4096', '3200', '2560', '2048', '1600', '1280'])
  freed(seen)
  const damaged = browser(t, () => 1, { damaged: true })
  await assert.rejects(upload(jpeg, 'image/jpeg'), { code: 'unreadable' })
  assert.deepEqual(damaged.steps, [])
})

test('Bulk Import writes a JPEG on white, also from a transparent picture, and never holds the full-size picture twice', async (t) => {
  t.mock.method(URL, 'createObjectURL', () => 'blob:poster')
  const seen = browser(t, (width) => (width > 3200 ? 4_000_001 : 900), { transparent: true })
  const poster = await preparePosterUpload(loadPoster('p', 'posters/a.png', new Uint8Array(clearPng)))
  assert.deepEqual(seen.steps, ['4096x2048 jpeg on white', '3200x1600 jpeg on white'])
  assert.deepEqual([poster.key, poster.type, poster.bytes.length, poster.resized], ['p', 'image/jpeg', 900, true])
  assert.match(poster.sha256, /^[0-9a-f]{64}$/)
  assert.deepEqual(seen.bitmaps, [{ resizeWidth: 1, resizeHeight: 1 }], 'on an iPhone a full-size bitmap can end the page')
  freed(seen)

  const small = await sharp(jpeg).resize(400).jpeg().toBuffer()
  const unchanged = await preparePosterUpload(loadPoster('s', 'posters/s.jpg', new Uint8Array(small)))
  assert.deepEqual([unchanged.resized, Buffer.from(unchanged.bytes).equals(small)], [false, true], 'a small poster is sent as it is')
})

test('Bulk Import names the poster that cannot be prepared', async (t) => {
  t.mock.method(URL, 'createObjectURL', () => 'blob:poster')
  const poster = loadPoster('p', 'posters/a.jpg', new Uint8Array(jpeg))
  const seen = browser(t, () => 4_000_001)
  await assert.rejects(preparePosterUpload(poster), { message: 'posters/a.jpg could not be made small enough to upload.' })
  assert.equal(seen.steps.length, 4)
  browser(t, () => 1, { damaged: true })
  await assert.rejects(preparePosterUpload(poster), { message: 'posters/a.jpg could not be read by this browser.' })
})
