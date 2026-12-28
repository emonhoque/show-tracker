// Menus and in-page value pickers (MenuSelect: the show editor's Tour or Festival and Ticketing provider fields, among others) open on
// a tap, never at the start of a scroll. Radix opens a menu on pointerdown; for touch and pen the shared trigger waits for the click,
// which the browser sends only when the gesture was a tap. A mouse press and the keyboard open the menu as before.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const source = (path) => readFileSync(new URL(path, root), 'utf8')
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/components/ui/')) return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx') || !url.startsWith(root.href)) return next(url, context)
    return transpileTsx(url)
  },
})

const GROUPS = [{ options: [{ value: '', label: 'Not specified' }, { value: 'one', label: 'Synthetic Provider' }] }]

async function withPicker(run) {
  const { window, restore } = installDom()
  const extra = ['CustomEvent', 'FocusEvent', 'MouseEvent', 'HTMLInputElement', 'HTMLButtonElement', 'navigator', 'DOMRect']
  const saved = extra.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const key of extra) Object.defineProperty(globalThis, key, { value: window[key], configurable: true })
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.HTMLElement.prototype.scrollIntoView ??= function scrollIntoView() {}
  const { MenuSelect } = await import('../../components/ui/select.tsx')
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  try {
    const app = createRoot(window.document.getElementById('root'))
    await act(async () => app.render(createElement(MenuSelect, { value: '', onValueChange() {}, groups: GROUPS, 'aria-label': 'Ticketing provider' })))
    const trigger = window.document.querySelector('[data-slot="select-control"]')
    const pointer = (type, pointerType) => {
      const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0 })
      Object.defineProperty(event, 'pointerType', { value: pointerType })
      Object.defineProperty(event, 'pointerId', { value: 1 })
      trigger.dispatchEvent(event)
    }
    const isOpen = () => trigger.getAttribute('aria-expanded') === 'true'
    await run({ window, act, trigger, pointer, isOpen })
    await act(async () => app.unmount())
  } finally {
    for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
    restore()
  }
}

test('a finger that lands on a picker to scroll does not open it', async () => {
  await withPicker(async ({ act, pointer, isOpen }) => {
    await act(async () => pointer('pointerdown', 'touch'))
    assert.equal(isOpen(), false, 'nothing opens at touch-down')
    // The browser turns the gesture into a scroll: it cancels the pointer and sends no click.
    await act(async () => pointer('pointercancel', 'touch'))
    assert.equal(isOpen(), false)
  })
})

test('a tap opens the picker on its click', async () => {
  await withPicker(async ({ act, trigger, pointer, isOpen }) => {
    await act(async () => pointer('pointerdown', 'touch'))
    await act(async () => pointer('pointerup', 'touch'))
    await act(async () => trigger.click())
    assert.equal(isOpen(), true)
  })
  await withPicker(async ({ act, trigger, pointer, isOpen }) => {
    await act(async () => pointer('pointerdown', 'pen'))
    await act(async () => trigger.click())
    assert.equal(isOpen(), true, 'a pen tap behaves like a finger tap')
  })
})

test('a mouse press still opens on pointerdown, and a click without a tap before it opens nothing twice', async () => {
  await withPicker(async ({ act, trigger, pointer, isOpen }) => {
    await act(async () => pointer('pointerdown', 'mouse'))
    assert.equal(isOpen(), true, 'desktop opens on press, as before')
    await act(async () => trigger.click())
    assert.equal(isOpen(), true, 'the click after a mouse press does not toggle it shut')
  })
})

test('the keyboard opens the picker as before', async () => {
  await withPicker(async ({ window, act, trigger, isOpen }) => {
    trigger.focus()
    await act(async () => trigger.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
    assert.equal(isOpen(), true)
  })
})

test('the lineup billing picker keeps clear of the options button beside it', () => {
  const css = source('components/show-editor/show-editor.css')
  assert.match(css, /\.show-editor-billing \{[^}]*margin-inline-end: 4px;/)
  assert.match(css, /\.show-editor-billing \{[^}]*min-height: 44px;/, 'its touch target stays 44px tall')
})
