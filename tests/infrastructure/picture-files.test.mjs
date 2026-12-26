// The answer every kind of picture file gets, from the one check of its first bytes to what each upload stores. The files are
// made here: no real photo. A phone photo that works today must never be refused, so a new rule is added to this table first.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import sharp from 'sharp'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_DOROSDSTV5IFOEVU_fixturesecret123'
const stored = []
globalThis.pictureFilesPut = async (path, body) => { stored.push(Buffer.from(body)); return { url: `https://dorosdstv5ifoevu.public.blob.vercel-storage.com/${path}` } }
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      '@vercel/blob': 'export class BlobNotFoundError extends Error {}\nexport const put = (...args) => globalThis.pictureFilesPut(...args)\nexport const del = async () => {}\nexport const head = async () => { throw new BlobNotFoundError() }',
      'server-only': '',
    }, specifier) ?? next(specifier, context)
  },
})

const { matchesImageSignature, readImageInfo } = await import('../../lib/image-file.ts')
const { withoutCameraData } = await import('../../lib/image-metadata.ts')
const { processImportPoster } = await import('../../lib/show-import/posters.server.ts')
const { posterProblem } = await import('../../lib/show-import/images.ts')
const { uploadProfilePhoto } = await import('../../lib/profile-photo.server.ts')

const canvas = (width, height, channels = 3) => sharp({ create: { width, height, channels, background: channels === 4 ? { r: 200, g: 60, b: 40, alpha: 0.5 } : { r: 200, g: 60, b: 40 } } })
const photo = (width = 60, height = 40) => canvas(width, height).jpeg()
const jpeg = await photo().toBuffer()
const png = await canvas(60, 40).png().toBuffer()
const webp = await canvas(60, 40).webp().toBuffer()
/** An animated PNG in the only respect the reader looks at: an acTL chunk before the picture data. */
const animatedPng = Buffer.concat([png.subarray(0, 33), Buffer.from([0, 0, 0, 8]), Buffer.from('acTL'), Buffer.alloc(12), png.subarray(33)])
const animatedWebp = await sharp(Buffer.alloc(60 * 80 * 3, 90).fill(200, 60 * 40 * 3), { raw: { width: 60, height: 80, channels: 3, pageHeight: 40 } }).webp({ loop: 0, delay: [100, 100] }).toBuffer()

// [name, file, declared type, header, signature, import, profile photo]; the header is "type width x height" or null.
const FILES = [
  ['a photo', jpeg, 'image/jpeg', 'jpeg 60x40', true, '60x40', true],
  ['the same photo declared as image/jpg', jpeg, 'image/jpg', 'jpeg 60x40', true, 'refused', null],
  // Turned a quarter: the header gives the stored size, everything stored is the way it is seen.
  ['a phone photo held upright', await photo().withMetadata({ orientation: 6 }).toBuffer(), 'image/jpeg', 'jpeg 60x40', true, '40x60', true],
  ['a phone photo with a place', await photo().withExif({ IFD0: { Make: 'Phone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '42/1 21/1 0/1' } }).toBuffer(), 'image/jpeg', 'jpeg 60x40', true, '60x40', true],
  ['a phone photo followed by a second picture', Buffer.concat([jpeg, jpeg]), 'image/jpeg', 'jpeg 60x40', true, '60x40', true],
  ['a progressive photo', await canvas(60, 40).jpeg({ progressive: true }).toBuffer(), 'image/jpeg', 'jpeg 60x40', true, '60x40', true],
  ['an opaque PNG', png, 'image/png', 'png 60x40', true, '60x40', true],
  ['a transparent PNG', await canvas(60, 40, 4).png().toBuffer(), 'image/png', 'png 60x40', true, '60x40', true],
  ['a PNG with a palette', await canvas(60, 40, 4).png({ palette: true }).toBuffer(), 'image/png', 'png 60x40', true, '60x40', true],
  ['a WebP', webp, 'image/webp', 'webp 60x40', true, '60x40', true],
  ['a lossless WebP', await canvas(60, 40).webp({ lossless: true }).toBuffer(), 'image/webp', 'webp 60x40', true, '60x40', true],
  ['a transparent WebP', await canvas(60, 40, 4).webp().toBuffer(), 'image/webp', 'webp 60x40', true, '60x40', true],
  ['an animated PNG', animatedPng, 'image/png', 'png 60x40 animated', true, null, null],
  ['an animated WebP', animatedWebp, 'image/webp', 'webp 60x40 animated', true, 'refused', false],
  ['a PNG named as a photo', png, 'image/jpeg', 'png 60x40', false, 'refused', false],
  ['a photo named as a WebP', jpeg, 'image/webp', 'jpeg 60x40', false, 'refused', false],
  ['a photo cut off after its header', jpeg.subarray(0, jpeg.length - 40), 'image/jpeg', 'jpeg 60x40', true, 'refused', false],
  ['a photo cut off within its header', jpeg.subarray(0, 24), 'image/jpeg', null, true, 'refused', false],
  ['only the first bytes of a PNG', png.subarray(0, 8), 'image/png', null, true, 'refused', false],
  ['a photo wider than the import allows', await photo(10_001, 4).toBuffer(), 'image/jpeg', 'jpeg 10001x4', true, 'refused', true],
  ['a drawing in text', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'), 'image/png', null, false, 'refused', false],
  ['nothing', Buffer.alloc(0), 'image/jpeg', null, false, 'refused', false],
]

test('the first bytes and the header give every file the same answer everywhere', () => {
  for (const [name, bytes, type, header, signature] of FILES) {
    const info = readImageInfo(bytes)
    assert.equal(info && `${info.type.slice(6)} ${info.width}x${info.height}${info.animated ? ' animated' : ''}`, header, name)
    assert.equal(matchesImageSignature(bytes.subarray(0, 16), type), signature, name)
    // The same bytes inside a larger buffer: the reader must not look at what lies around them.
    const around = Buffer.concat([Buffer.alloc(7, 1), bytes, Buffer.alloc(5, 1)])
    assert.deepEqual(readImageInfo(around.subarray(7, 7 + bytes.length)), info, name)
  }
  assert.equal(matchesImageSignature(png, 'image/gif'), false)
  assert.equal(matchesImageSignature(png, '__proto__'), false)
})

test('an imported poster is stored the way up it is seen, without camera data, or refused', async () => {
  for (const [name, bytes, type, , , expected] of FILES) {
    if (expected === null) continue
    const result = await processImportPoster(bytes, type)
    if (expected === 'refused') { assert.equal(result.ok, false, name); continue }
    assert.equal(result.ok, true, `${name}: ${result.error}`)
    const meta = await sharp(result.data).metadata()
    assert.deepEqual([`${meta.width}x${meta.height}`, meta.format, meta.exif], [expected, type.slice(6), undefined], name)
  }
  assert.match(posterProblem(animatedPng, 'a.png'), /animated/, 'the browser refuses an animated PNG, which the server would store as its first picture')
})

test('a profile photo is stored as a 384 pixel WebP without camera data, or refused', async () => {
  for (const [name, bytes, type, , , , expected] of FILES) {
    if (expected === null) continue
    stored.length = 0
    if (!expected) { await assert.rejects(uploadProfilePhoto(bytes, type, 'member'), { status: 400 }, name); assert.equal(stored.length, 0, name); continue }
    await uploadProfilePhoto(bytes, type, 'member')
    const meta = await sharp(stored[0]).metadata()
    assert.deepEqual([meta.width, meta.height, meta.format, meta.exif], [384, 384, 'webp', undefined], name)
  }
})

test('taking out the camera data never changes the picture\'s type, size or turn', async () => {
  for (const [name, bytes, type, header, signature] of FILES) {
    if (!signature || !header || name.includes('cut off')) continue
    const clean = withoutCameraData(bytes, type)
    assert.ok(clean, name)
    assert.deepEqual(readImageInfo(clean), readImageInfo(bytes), name)
    assert.equal((await sharp(clean).metadata()).orientation ?? 1, (await sharp(bytes).metadata()).orientation ?? 1, name)
  }
})
