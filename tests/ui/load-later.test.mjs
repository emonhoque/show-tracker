// The account menu and the search come after the page has loaded, or with the first press (lib/load-later.ts); their buttons are there from
// the start and stay the same elements.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      'next/image': 'export default function Image() { return null }',
      '@/components/notifications/NotificationsProvider': 'export const useNotifications = () => ({ unread: 2 })',
      '@/components/AccountMenu': 'export const AccountMenu = (props) => { globalThis.menuProps = props; return null }',
    }, specifier)
    if (stubbed) return stubbed
    const component = new URL(`${specifier.slice(2)}.tsx`, root)
    return specifier.startsWith('@/') && existsSync(component) ? { shortCircuit: true, url: component.href } : next(specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})
const { loadLater } = await import('../../lib/load-later.ts')

async function mounted(element, run) {
  const env = installDom()
  const idle = []
  let state = 'loading'
  Object.defineProperty(env.window.document, 'readyState', { get: () => state, configurable: true })
  env.window.requestIdleCallback = (callback) => idle.push(callback)
  env.window.cancelIdleCallback = () => {}
  const { createRoot } = await import('react-dom/client')
  const app = createRoot(env.window.document.getElementById('root'))
  await act(async () => { app.render(element) })
  const loaded = () => act(async () => { state = 'complete'; env.window.dispatchEvent(new env.window.Event('load')); while (idle.length) idle.shift()() })
  try { await run({ window: env.window, idle, loaded }) } finally { await act(async () => { app.unmount() }); env.restore() }
}

const Greeting = ({ name }) => createElement('p', null, `Hello ${name}`)

test('a later part is fetched once the page has loaded and is idle, and not before', async () => {
  let fetched = 0
  const { Part } = loadLater(async () => { fetched += 1; return Greeting })
  await mounted(createElement(Part, { name: 'you' }), async ({ window, loaded }) => {
    assert.equal(fetched, 0)
    assert.equal(window.document.body.textContent, '')
    await loaded()
    assert.equal(fetched, 1)
    assert.equal(window.document.body.textContent, 'Hello you')
  })
})

test('a press fetches it at once, only once, and a failed one is tried again', async () => {
  let fetched = 0
  const { load } = loadLater(async () => { fetched += 1; if (fetched === 1) throw new Error('no connection'); return () => null })
  await assert.rejects(load(), /no connection/)
  await Promise.all([load(), load()])
  await load()
  assert.equal(fetched, 2)
})

test('the account button opens its menu by pointer and by keyboard, also when it is pressed before the menu is there', async () => {
  const { AccountMenuButton } = await import('../../components/AccountMenuButton.tsx')
  await mounted(createElement(AccountMenuButton, { displayName: 'Ada', avatarUrl: null, avatarSize: 32 }), async ({ window }) => {
    const button = window.document.querySelector('button')
    assert.equal(button.getAttribute('aria-label'), 'Account menu, 2 unread notifications')
    assert.equal(button.getAttribute('aria-haspopup'), 'menu')
    assert.equal(button.getAttribute('aria-expanded'), 'false')
    const press = (init) => act(async () => { button.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, ...init })) })
    const key = async (name) => { const event = new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }); await act(async () => { button.dispatchEvent(event) }); return event.defaultPrevented }
    await press({ button: 2 })
    assert.equal(button.getAttribute('aria-expanded'), 'false', 'the other mouse button opens nothing')
    await press()
    assert.equal(button.getAttribute('aria-expanded'), 'true')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    const menu = globalThis.menuProps
    assert.equal(menu.open, true, 'it opens as soon as it is there')
    assert.equal(menu.trigger.current, button)
    assert.equal(menu.unread, 2)
    assert.equal(button.getAttribute('aria-controls'), menu.id)
    assert.equal(menu.labelledBy, button.id)
    await act(async () => { menu.onOpenChange(false) })
    assert.equal(button.getAttribute('aria-expanded'), 'false')
    for (const name of ['ArrowDown', 'Enter', ' ']) {
      const open = button.getAttribute('aria-expanded') === 'true'
      assert.equal(await key(name), true)
      assert.equal(button.getAttribute('aria-expanded'), String(name === 'ArrowDown' || !open), name)
    }
    assert.equal(await key('a'), false)
    assert.equal(window.document.querySelector('button'), button, 'the same element throughout')
  })
})
