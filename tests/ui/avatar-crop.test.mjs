// FC-048 (QA-005): profile photo optimization and editing. A phone photo over the 4 MB upload limit is accepted, edited
// in a circle (position, zoom, rotation) and only the small square result is saved; Cancel saves nothing; the server's
// own limits are unchanged. Synthetic files only; decoding and encoding are supplied by the test (jsdom has no canvas).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const stubs = {
  'next/image': `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}
    export default function Image({ src, alt, width, height, ...rest }) { return createElement('img', { src, alt, width, height, ...rest }) }`,
}
registerHooks({
  resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? next(
    specifier.startsWith('@/components/') ? new URL(`${specifier.slice(2)}.tsx`, root).href : specifier, context),
  load: (url, context, next) => (url.startsWith(new URL('components/', root).href) && url.endsWith('.tsx')
    ? transpileTsx(url, { es2022: true }) : next(url, context)),
})

const crop = await import(new URL('lib/avatar-crop.ts', root).href)
const { maxAvatarBytes } = await import(new URL('lib/profile-avatar.ts', root).href)

test('avatar crop geometry: the photo always covers the circle, zoom stays in range, quarter turns swap the sides', () => {
  const { clampCrop, coverScale, rotatedSize, checkAvatarPick, MAX_AVATAR_ORIGINAL_BYTES } = crop
  // A 4000 x 3000 landscape photo at zoom 1 fills the square's height; it may move sideways by its overhang only.
  const fitted = clampCrop(4000, 3000, { rotation: 0, zoom: 1, x: 5, y: 5 })
  assert.equal(fitted.y, 0, 'no vertical room at zoom 1')
  assert.ok(Math.abs(fitted.x - (4000 / 3000 - 1) / 2) < 1e-9, 'horizontal room is half the overhang')
  assert.deepEqual(clampCrop(4000, 3000, { rotation: 0, zoom: 9, x: 0, y: 0 }).zoom, 4)
  assert.deepEqual(clampCrop(4000, 3000, { rotation: 0, zoom: 0.2, x: 0, y: 0 }).zoom, 1)
  assert.deepEqual(rotatedSize(4000, 3000, 90), { width: 3000, height: 4000 })
  const turned = clampCrop(4000, 3000, { rotation: 90, zoom: 1, x: 5, y: 5 })
  assert.equal(turned.x, 0)
  assert.ok(turned.y > 0)
  assert.ok(Math.abs(coverScale(4000, 3000, { rotation: 0, zoom: 2, x: 0, y: 0 }) - 2 / 3000) < 1e-12)

  // Picking: larger than the upload limit is fine; the original limit is a full phone photo; types are unchanged.
  assert.equal(checkAvatarPick({ type: 'image/jpeg', size: 8 * 1024 * 1024 }), null)
  assert.equal(checkAvatarPick({ type: 'image/jpg', size: 1024 }), null)
  assert.equal(checkAvatarPick({ type: 'image/jpeg', size: MAX_AVATAR_ORIGINAL_BYTES + 1 }), 'size')
  assert.equal(checkAvatarPick({ type: 'image/gif', size: 1024 }), 'type')
  assert.equal(checkAvatarPick({ type: 'image/heic', size: 1024 }), 'type')
  assert.equal(checkAvatarPick({ type: 'image/png', size: 0 }), 'type')

  // The server keeps its own limit and checks; the browser output is far below it.
  assert.equal(maxAvatarBytes, 4 * 1024 * 1024)
  const route = readFileSync(new URL('app/api/profile/avatar/route.ts', root), 'utf8')
  assert.match(route, /maxAvatarBytes/)
  assert.ok(crop.AVATAR_OUTPUT_SIZE >= 384, 'at least the server\'s own size')
})

test('profile photo: a large photo opens the editor; Use photo saves only the edited square; Cancel saves nothing', async (t) => {
  const { dom, window, restore } = installDom({
    extraGlobals: { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } },
  })
  for (const [key, value] of Object.entries({
    CustomEvent: window.CustomEvent, NodeFilter: window.NodeFilter, HTMLInputElement: window.HTMLInputElement,
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  })) Object.defineProperty(globalThis, key, { value, configurable: true })
  t.mock.method(window.HTMLCanvasElement.prototype, 'getContext', () => null)
  let objectUrls = 0
  t.mock.method(URL, 'createObjectURL', () => `blob:avatar-${++objectUrls}`)
  t.mock.method(URL, 'revokeObjectURL', () => {})

  const saved = []
  const rendered = []
  const decode = async () => ({ width: 4000, height: 3000 })
  const render = async (source, state) => {
    rendered.push(state)
    return new File([new Uint8Array(40_000)], 'profile-photo.webp', { type: 'image/webp' })
  }
  const save = async (file) => { saved.push(file); return 'https://blob.example.test/avatar.webp' }
  const changes = []

  const { ProfileAvatar } = await import(new URL('components/ProfileAvatar.tsx', root).href)
  const { createRoot } = await import('react-dom/client')
  const reactRoot = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await act(() => reactRoot.unmount())
    restore()
  })
  await act(() => reactRoot.render(createElement(ProfileAvatar, { name: 'Fixture Member', url: null, save, decode, render, onChange: (url) => changes.push(url) })))
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  const doc = window.document
  const button = (name) => [...doc.querySelectorAll('button')].find((node) => node.textContent.trim() === name || node.getAttribute('aria-label') === name)
  const click = async (node) => { await act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }); await settle() }
  const pick = async (file) => {
    const input = doc.querySelector('input[type="file"]')
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => { input.dispatchEvent(new window.Event('change', { bubbles: true })) })
    await settle()
  }
  const photo = (bytes, type = 'image/jpeg') => new File([new Uint8Array(bytes)], 'phone-photo.jpg', { type })

  assert.match(doc.body.textContent, /up to 20 MB · you can crop it before saving/)

  // A 6 MB phone photo is no longer refused: the editor opens with a circle, zoom and rotation.
  await pick(photo(6 * 1024 * 1024))
  assert.doesNotMatch(doc.body.textContent, /4 MB or smaller/)
  assert.match(doc.querySelector('[role="dialog"]').textContent, /Adjust your photo/)
  assert.ok(doc.querySelector('.avatar-crop-ring'), 'the circle the avatar will show')
  assert.ok(doc.querySelector('input[type="range"]'), 'zoom')
  await click(button('Rotate right'))
  await click(button('Zoom in'))
  await click(button('Use photo'))
  assert.equal(saved.length, 1)
  assert.deepEqual([saved[0].name, saved[0].type], ['profile-photo.webp', 'image/webp'])
  assert.ok(saved[0].size <= maxAvatarBytes)
  assert.deepEqual([rendered[0].rotation, rendered[0].zoom], [90, 1.25])
  assert.deepEqual(changes, ['https://blob.example.test/avatar.webp'])
  assert.equal(doc.querySelector('[role="dialog"]'), null)

  // Cancel keeps the current photo: nothing is saved.
  await pick(photo(2 * 1024 * 1024))
  await click(button('Cancel'))
  assert.equal(saved.length, 1)
  assert.equal(doc.querySelector('[role="dialog"]'), null)

  // Larger than a full phone photo, or not an allowed type: refused before the editor.
  await pick(photo(21 * 1024 * 1024))
  assert.match(doc.body.textContent, /Choose an image that is 20 MB or smaller\./)
  await pick(photo(1024, 'image/gif'))
  assert.match(doc.body.textContent, /Choose a JPEG, PNG, or WebP image\./)
  assert.equal(doc.querySelector('[role="dialog"]'), null)
  assert.equal(saved.length, 1)
})
