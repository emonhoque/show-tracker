// The installed iPhone app does not zoom on ordinary content; browsers and pictures keep their zoom (DR-502).
import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { root, mount } from '../helpers/ui/route-harness.mjs'

const { InstalledZoomGuard } = await import(new URL('components/InstalledZoomGuard.tsx', root).href)
const page = async () => ({ default: () => createElement('div', null, createElement(InstalledZoomGuard), createElement('p', { id: 'words' }, 'words'), createElement('div', { 'data-zoom': '' }, createElement('img', { id: 'picture', alt: '' }))) })

function pinch(view, id) {
  const event = new view.window.Event('gesturestart', { bubbles: true, cancelable: true })
  view.window.document.getElementById(id).dispatchEvent(event)
  return event.defaultPrevented
}

test('a browser tab keeps every zoom', async (t) => {
  await mount(t, page, {}, async (view) => {
    assert.equal(pinch(view, 'words'), false)
    assert.equal(view.window.document.documentElement.hasAttribute('data-ios-app'), false)
  })
})

test('installed on iOS: no pinch on content, pinch on a picture, and a zoomed page can be pinched back', async (t) => {
  const zoomed = { scale: 1 }
  const installed = async () => {
    Object.defineProperty(globalThis.window.navigator, 'standalone', { value: true, configurable: true })
    Object.defineProperty(globalThis.window, 'visualViewport', { value: zoomed, configurable: true })
    return page()
  }
  await mount(t, installed, {}, async (view) => {
    assert.equal(view.window.document.documentElement.hasAttribute('data-ios-app'), true)
    assert.equal(pinch(view, 'words'), true)
    assert.equal(pinch(view, 'picture'), false)
    zoomed.scale = 2
    assert.equal(pinch(view, 'words'), false)
  })
})
