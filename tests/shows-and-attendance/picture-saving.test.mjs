// Making and saving a picture: one canvas, one way to write a file, one way to download it. A phone runs out of memory when a
// large canvas is kept, so it is given back also when drawing or writing fails.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import '../helpers/app/load-app-typescript.mjs'

const { canvasFile, drawToFile, pixelsOf, withCanvas } = await import('../../lib/artwork/canvas.ts')
const { downloadFile } = await import('../../lib/download.ts')

function page(t, { context = {}, file = (type) => new Blob(['x'], { type }) } = {}) {
  const { window, restore } = installDom()
  t.after(restore)
  const canvases = []
  t.mock.method(window.HTMLCanvasElement.prototype, 'getContext', function (_kind, options) { canvases.push(this); return context && { ...context, options } })
  t.mock.method(window.HTMLCanvasElement.prototype, 'toBlob', function (done, type) { done(file(type, this)) })
  return { window, canvases }
}

test('a picture is drawn at its size and written as a PNG; the canvas is given back', async (t) => {
  let written
  const { canvases } = page(t, { file: (type, canvas) => { written = [canvas.width, canvas.height, type]; return new Blob(['x'], { type }) } })
  let options
  const file = await drawToFile({ width: 1080, height: 1920 }, (ctx) => { options = ctx.options })
  assert.deepEqual([written, file.type, options], [[1080, 1920, 'image/png'], 'image/png', { willReadFrequently: true }])
  assert.deepEqual([canvases.length, canvases[0].width, canvases[0].height], [1, 0, 0])
})

test('the canvas is given back when drawing fails, when nothing can be written and when there is no context', async (t) => {
  const broken = page(t, { file: () => null })
  await assert.rejects(drawToFile({ width: 9, height: 9 }, () => { throw new Error('drawing') }), /drawing/)
  await assert.rejects(drawToFile({ width: 9, height: 9 }, () => {}), /Could not encode/)
  await assert.rejects(withCanvas({ width: 9, height: 9 }, async () => { throw new Error('later') }), /later/)
  assert.deepEqual(broken.canvases.map((canvas) => canvas.width), [0, 0, 0])
  const none = page(t, { context: null })
  await assert.rejects(drawToFile({ width: 9, height: 9 }, () => {}), /Canvas is unavailable/)
  assert.equal(none.canvases[0].width, 0)
})

test('a canvas the browser refuses to read gives no file, and its colours cannot be read', async (t) => {
  page(t, { context: { drawImage() {}, getImageData() { throw new DOMException('tainted', 'SecurityError') } }, file: () => { throw new DOMException('tainted', 'SecurityError') } })
  assert.equal(await canvasFile(document.createElement('canvas')), null)
  assert.throws(() => pixelsOf({}, 48), { name: 'SecurityError' })
})

test('a download names the file, leaves nothing in the page and keeps its address until the browser has taken it', (t) => {
  const { window } = page(t)
  const clicked = [], revoked = []
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(URL, 'createObjectURL', () => 'blob:file')
  t.mock.method(URL, 'revokeObjectURL', (url) => revoked.push(url))
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function () { clicked.push([this.download, this.getAttribute('href'), this.isConnected]) })
  downloadFile(new Blob(['x']), 'show.png')
  assert.deepEqual(clicked, [['show.png', 'blob:file', true]])
  assert.equal(document.querySelector('a'), null)
  t.mock.timers.tick(29_999)
  assert.deepEqual(revoked, [])
  t.mock.timers.tick(1)
  assert.deepEqual(revoked, ['blob:file'])
})

test('no other file writes a canvas to a file, reads its colours or builds a download link', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const found = { toBlob: [], getImageData: [], download: [] }
  for (const folder of ['lib', 'app', 'components']) {
    for (const entry of readdirSync(join(root, folder), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue
      const path = join(entry.parentPath, entry.name)
      const code = readFileSync(path, 'utf8')
      const file = relative(root, path).replaceAll('\\', '/')
      if (/\.toBlob\(/.test(code)) found.toBlob.push(file)
      if (/\.getImageData\(/.test(code)) found.getImageData.push(file)
      if (/\.download = /.test(code)) found.download.push(file)
    }
  }
  assert.deepEqual({ toBlob: found.toBlob.sort(), getImageData: found.getImageData.sort(), download: found.download.sort() }, {
    toBlob: ['components/passport/pictures.ts', 'lib/artwork/canvas.ts'], // the booklet draws its stamps in slices between frames
    // The Journal's editor asks whether a tap meets the ink of a piece; its drawing takes colours from a photo and gives photos their looks.
    // The Passport reads the ink of a stamp; the last two read transparency in strips.
    getImageData: ['components/journal/editor/stage.ts', 'components/passport/stamp-art.ts', 'lib/artwork/canvas.ts', 'lib/image-upload-client.ts', 'lib/journal/draw/color.ts', 'lib/journal/draw/photo.ts'],
    download: ['lib/download.ts'],
  })
})
