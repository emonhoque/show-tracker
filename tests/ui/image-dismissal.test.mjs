// Clicking or tapping outside an enlarged picture closes it (FT-0367), in both viewers: PosterViewer (show posters, release covers) and ImageModal
// (merchandise photos). "Outside" is off the picture as it is drawn: the empty sides of
// the box it is fitted into are backdrop. Rendered with the shared jsdom harness; the picture's box and natural size are given here.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, mount } from '../helpers/ui/route-harness.mjs'

// A 600 x 900 picture fitted into an 800 x 600 box at (100, 100): drawn 400 wide, from x 300 to 700.
const BOX = { left: 100, top: 100, width: 800, height: 600, right: 900, bottom: 700, x: 100, y: 100 }
const ON = [500, 400]
const BESIDE = [150, 400] // inside the image element, beside the picture
const FAR = [40, 40]

async function mountViewer(t, name, props, run) {
  const loadHost = async () => {
    const viewer = (await import(new URL(`components/${name}.tsx`, root).href))[name]
    const { useState } = await import('react')
    const Host = () => {
      const [open, setOpen] = useState(false)
      return createElement('div', null, createElement('button', { type: 'button', onClick: () => setOpen(true) }, 'Enlarge'), createElement(viewer, { open, onOpenChange: setOpen, src: '/a.png', ...props }))
    }
    return { default: Host }
  }
  await mount(t, loadHost, {}, async (view) => {
    const { window } = view, doc = window.document
    window.Element.prototype.setPointerCapture ??= () => {}
    window.HTMLImageElement.prototype.getBoundingClientRect = () => BOX
    for (const [key, value] of [['naturalWidth', 600], ['naturalHeight', 900]]) Object.defineProperty(window.HTMLImageElement.prototype, key, { value, configurable: true })
    const surface = () => doc.querySelector('[data-slot="poster-viewer"]') ?? doc.querySelector('[role="dialog"] img')?.parentElement
    let id = 0
    // What a browser would hit: ImageModal's image element takes presses over its whole box, PosterViewer's lets them through.
    const hit = ([x, y]) => (name === 'ImageModal' && x > BOX.left && x < BOX.right && y > BOX.top && y < BOX.bottom ? doc.querySelector('[role="dialog"] img') : surface())
    const fire = (type, [clientX, clientY], pointerId, target = hit([clientX, clientY])) => act(async () => {
      const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 })
      Object.defineProperties(event, { pointerId: { value: pointerId }, pointerType: { value: 'mouse' } })
      target.dispatchEvent(event)
    })
    const press = async (from, to = from) => {
      const pointer = ++id
      await fire('pointerdown', from, pointer)
      if (to !== from) await fire('pointermove', to, pointer)
      await fire('pointerup', to, pointer)
      await fire('click', to, pointer, hit(from) === hit(to) ? hit(to) : surface())
      await view.settle()
    }
    const isOpen = () => doc.querySelector('[role="dialog"]') !== null
    const open = async () => { if (!isOpen()) await view.click('Enlarge'); assert.ok(isOpen()) }
    await open()
    await run({ view, doc, press, fire, isOpen, open })
    if (isOpen()) await press(FAR)
  })
}

for (const [name, props] of [['PosterViewer', { title: 'Test Night' }], ['ImageModal', { alt: 'Test Shirt' }]]) {
  test(`${name}: a click outside the picture closes it, also in the empty sides of its box, and focus returns`, async (t) => {
    await mountViewer(t, name, props, async ({ press, isOpen, open, doc }) => {
      await press(BESIDE)
      assert.equal(isOpen(), false, 'beside the picture')
      assert.equal(doc.activeElement?.textContent, 'Enlarge')
      await open()
      await press(FAR)
      assert.equal(isOpen(), false, 'far from the picture')
    })
  })

  test(`${name}: a click on the picture and a drag, wherever it starts or ends, leave it open`, async (t) => {
    await mountViewer(t, name, props, async ({ press, isOpen }) => {
      await press(ON)
      assert.equal(isOpen(), true, 'on the picture')
      await press(ON, BESIDE)
      assert.equal(isOpen(), true, 'a drag from the picture to beside it')
      await press(BESIDE, [240, 400])
      assert.equal(isOpen(), true, 'a drag beside the picture')
    })
  })
}

test('PosterViewer: a zoomed poster closes on a click outside it too, and a still two-finger touch never does', async (t) => {
  await mountViewer(t, 'PosterViewer', { title: 'Test Night' }, async ({ view, doc, press, fire, isOpen }) => {
    await fire('pointerdown', BESIDE, 101)
    await fire('pointerdown', FAR, 102)
    await fire('pointerup', BESIDE, 101)
    await fire('pointerup', FAR, 102)
    await fire('click', FAR, 102)
    assert.equal(isOpen(), true, 'two fingers')
    const zoomIn = doc.querySelector('[role="dialog"] button[aria-label="Zoom in"]')
    await act(async () => zoomIn.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })))
    assert.equal(doc.querySelector('[aria-label="Fit to screen"]').disabled, false, 'zoomed')
    await press(ON)
    assert.equal(isOpen(), true)
    await press(BESIDE)
    assert.equal(isOpen(), false)
  })
})

test('PosterViewer: a release cover zooms like a poster, is called a cover and offers no download', async (t) => {
  await mountViewer(t, 'PosterViewer', { title: 'Night Bloom', kind: 'cover' }, async ({ doc }) => {
    const dialog = doc.querySelector('[role="dialog"]')
    const labels = [...dialog.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))
    assert.deepEqual(labels, ['Close cover', 'Zoom out', 'Fit to screen', 'Zoom in'])
    assert.equal(dialog.querySelector('img').getAttribute('alt'), 'Night Bloom cover')
    assert.doesNotMatch(dialog.textContent, /poster/i)
  })
})
