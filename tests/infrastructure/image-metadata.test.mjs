// Camera data does not reach the public file store (DR-505): made-up pictures written by sharp with a position and a camera name, then
// cleaned without decoding. The pixels and the orientation must be what they were.
import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import '../helpers/app/load-app-typescript.mjs'

const { withoutCameraData } = await import('../../lib/image-metadata.ts')
const exif = { IFD0: { Make: 'SecretCam', Copyright: 'Someone' }, IFD3: { GPSLatitude: '51/1 30/1 0/1', GPSLatitudeRef: 'N' } }
const base = () => sharp({ create: { width: 24, height: 16, channels: 3, background: { r: 200, g: 40, b: 90 } } })
const pixels = async (buffer) => (await sharp(buffer).raw().toBuffer()).toString('base64')

for (const format of ['jpeg', 'png', 'webp']) {
  test(`${format}: the camera's data goes, the orientation and every pixel stay`, async () => {
    for (const orientation of [1, 6]) {
      const made = await base()[format]().withExif(exif).withMetadata({ orientation }).toBuffer()
      assert.ok(made.includes('SecretCam'), 'the made-up picture carries the data')
      const clean = Buffer.from(withoutCameraData(new Uint8Array(made), `image/${format}`))
      assert.equal(clean.includes('SecretCam'), false)
      assert.equal(clean.includes('Someone'), false)
      const meta = await sharp(clean).metadata()
      assert.equal(meta.orientation ?? 1, orientation)
      assert.equal(await pixels(clean), await pixels(made))
    }
  })
}

test('what some phones append after the picture goes, and a progressive JPEG keeps all its scans', async () => {
  const made = await base().jpeg({ progressive: true }).withExif(exif).toBuffer()
  const clean = Buffer.from(withoutCameraData(new Uint8Array(Buffer.concat([made, made])), 'image/jpeg'))
  assert.equal(clean.includes('SecretCam'), false)
  assert.ok(clean.length < made.length)
  assert.equal(await pixels(clean), await pixels(made))
})

test('a colour profile stays', async () => {
  const made = await base().jpeg().withIccProfile('p3').toBuffer()
  const clean = Buffer.from(withoutCameraData(new Uint8Array(made), 'image/jpeg'))
  assert.ok((await sharp(clean).metadata()).icc)
})

test('a file that cannot be read through its parts is not stored', () => {
  for (const [type, bytes] of [['image/jpeg', [0xff, 0xd8, 0xff, 0xe0, 0, 0]], ['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]], ['image/webp', [...Buffer.from('RIFF\xff\x00\x00\x00WEBP', 'latin1')]]]) {
    assert.equal(withoutCameraData(new Uint8Array(bytes), type), null, type)
  }
})
