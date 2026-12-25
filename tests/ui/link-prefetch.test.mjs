// Links ask the server for nothing until they are pressed, and then only for pages the router may keep (components/PressLink.tsx).
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { act, createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { isKeptPage } from '../../lib/pages-kept.ts'

const root = new URL('../../', import.meta.url)
const react = import.meta.resolve('react')
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      'next/link': `import { createElement } from ${JSON.stringify(react)}
        export default function Link({ prefetch, ...rest }) { return createElement('a', { 'data-prefetch': String(prefetch), ...rest }) }`,
      'next/navigation': 'export const useRouter = () => globalThis.linkTestRouter',
    }, specifier)
    if (stubbed) return stubbed
    return next(specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})

const files = (folder) => readdirSync(new URL(folder, root), { recursive: true }).map((name) => `${folder}/${name.replaceAll('\\', '/')}`)

test('a page may be asked for ahead exactly when it says how long the router may keep it', () => {
  const pages = files('app').filter((file) => file.endsWith('/page.tsx') && !file.startsWith('app/dev/'))
  assert.ok(pages.length > 30)
  for (const file of pages) {
    const address = '/' + file.split('/').slice(1, -1).filter((part) => !part.startsWith('(')).map((part) => part.replace(/^\[.*\]$/, 'some-name')).join('/')
    assert.equal(isKeptPage(address), /export const unstable_dynamicStaleTime/.test(readFileSync(new URL(file, root), 'utf8')), address)
  }
  assert.ok(isKeptPage('/shows?view=calendar'))
  assert.ok(isKeptPage('/profile/'))
  for (const other of ['/shows/history?year=2026', '/shows/x/day', '/api/shows', 'https://elsewhere.example/shows', '//elsewhere.example']) assert.equal(isKeptPage(other), false, other)
})

test('every link of the application is this one', () => {
  assert.ok(existsSync(path.join(fileURLToPath(root), 'components/PressLink.tsx')))
  const around = ['app', 'components', 'lib'].flatMap(files).filter((file) => /\.tsx?$/.test(file) && file !== 'components/PressLink.tsx')
    .filter((file) => /next\/(?:dist\/client\/(?:app-dir\/)?)?link['"]/.test(readFileSync(new URL(file, root), 'utf8')))
  assert.deepEqual(around, [], 'import Link from @/components/PressLink')
})

test('nothing is asked for until a link is pressed; a scroll, another page or another button never asks', async () => {
  const env = installDom({ html: '<div id="root"></div>' })
  const { window } = env
  const { createRoot } = await import('react-dom/client')
  const { default: Link } = await import('../../components/PressLink.tsx')
  const asked = []
  globalThis.linkTestRouter = { prefetch: (href, options) => asked.push([href, options.kind]) }
  let own = 0
  const app = createRoot(window.document.getElementById('root'))
  await act(async () => {
    app.render(createElement('div', null,
      createElement(Link, { id: 'show', href: '/shows/a-show' }, 'Show'),
      createElement(Link, { id: 'news', href: '/notifications' }, 'Notifications'),
      createElement(Link, { id: 'tab', href: '/shows', onPointerDown: () => { own += 1 } }, 'Tab'),
      createElement(Link, { id: 'other', href: '/shows/b', target: '_blank' }, 'New window')))
  })
  const press = (id, init) => {
    const event = new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, ...init })
    Object.defineProperty(event, 'pointerType', { value: init?.pointerType ?? 'touch' })
    window.document.getElementById(id).dispatchEvent(event)
  }
  const lift = (type) => window.dispatchEvent(new window.Event(type))
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  assert.equal(window.document.getElementById('show').dataset.prefetch, 'false')
  press('show'); lift('pointercancel'); await wait(80)
  assert.deepEqual(asked, [], 'a finger that scrolls')
  press('show'); await wait(80); lift('pointerup')
  assert.deepEqual(asked.splice(0), [['/shows/a-show', 'full']], 'a finger that rests')
  press('show', { pointerType: 'mouse' })
  assert.deepEqual(asked.splice(0), [['/shows/a-show', 'full']], 'a mouse button')
  press('show', { pointerType: 'mouse', ctrlKey: true })
  press('show', { pointerType: 'mouse', button: 2 })
  press('news', { pointerType: 'mouse' })
  press('other', { pointerType: 'mouse' })
  press('tab', { pointerType: 'mouse' })
  await wait(80)
  assert.deepEqual(asked, [])
  assert.equal(own, 1, 'a link with its own handler decides for itself')
  await act(async () => { app.unmount() })
  env.restore?.()
})
