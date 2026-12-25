// The application footer: a website's, so the installed app has none. The running mode decides, never the width.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, mount } from '../helpers/ui/route-harness.mjs'

/** The shell in a browser tab or the installed app; `setDisplay` moves the open page between them. */
function shell({ display = 'browser', iosStandalone, width = 390 } = {}) {
  const listeners = new Set()
  let mode = display
  const load = async () => {
    window.matchMedia = globalThis.matchMedia = (query) => ({
      get matches() { return query.includes('display-mode') ? query === `(display-mode: ${mode})` : query === '(min-width: 760px)' && width >= 760 },
      addEventListener: (_type, listener) => listeners.add(listener), removeEventListener: (_type, listener) => listeners.delete(listener),
    })
    if (iosStandalone !== undefined) Object.defineProperty(window.navigator, 'standalone', { value: iosStandalone, configurable: true })
    window.history.replaceState(null, '', '/shows')
    const { AppNavigation } = await import(new URL('components/AppNavigation.tsx', root).href)
    return { default: () => createElement(AppNavigation, { member: null, copyrightYear: 2026 }, createElement('main', { id: 'main-content' }, 'Page')) }
  }
  return { load, setDisplay: (next) => act(async () => { mode = next; for (const listener of listeners) listener() }) }
}

test('a browser tab keeps the footer at phone and desktop widths', async (t) => {
  for (const width of [390, 1440]) {
    await mount(t, shell({ width, iosStandalone: false }).load, {}, async (view) => {
      assert.equal(view.container.querySelector('footer')?.textContent, 'Show TrackerEDM Adoption Clinic · 2026', `${width}px`)
    }, {}, width)
  }
})

test('the installed app has no footer at any width, and keeps its header and bottom navigation', async (t) => {
  for (const [name, options] of [
    ['Android', { display: 'standalone' }], ['desktop window', { display: 'standalone', width: 1440 }],
    ['desktop window with controls overlay', { display: 'window-controls-overlay', width: 1440 }], ['iOS Home Screen', { iosStandalone: true }],
  ]) {
    await mount(t, shell(options).load, {}, async (view) => {
      assert.ok(!view.has('footer'), name)
      assert.ok(view.has('[data-slot="app-navigation"]') && view.has('nav'), name)
    }, {}, options.width)
  }
})

test('the footer follows a page moved between a browser tab and the app window', async (t) => {
  const page = shell({ width: 1440 })
  await mount(t, page.load, {}, async (view) => {
    assert.ok(view.has('footer'))
    await page.setDisplay('standalone')
    assert.ok(!view.has('footer'))
    await page.setDisplay('browser')
    assert.ok(view.has('footer'))
  }, {}, 1440)
})
