// What an open window does for the service worker and for itself: it opens a tapped notification like any link
// (components/offline/useNotificationOpens.ts), and it reloads once when a deployment took away code it still wants (lib/missing-code.ts).
// The real modules in jsdom, a stubbed router, worker and fetch.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import '../helpers/app/load-app-typescript.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'

registerHooks({
  resolve: (specifier, context, next) => specifier === 'next/navigation'
    ? { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const useRouter = () => globalThis.testRouter') } : next(specifier, context),
})
const { window, restore } = installDom({ url: 'https://tracker.example.test/shows' })
const workers = new window.EventTarget()
Object.defineProperty(globalThis, 'navigator', { value: { serviceWorker: workers, userAgent: 'test' }, configurable: true })
const pushed = []
globalThis.testRouter = { push: (path) => pushed.push(path) }
const { createRoot } = await import('react-dom/client')
const { useNotificationOpens } = await import('../../components/offline/useNotificationOpens.ts')
const { recoverMissingCode } = await import('../../lib/missing-code.ts')
const root = createRoot(window.document.getElementById('root'))
test.after(async () => { await act(() => root.unmount()); restore() })

const show = (active) => act(async () => { root.render(createElement(function Opens() { useNotificationOpens(active); return null })) })
function send(data, ports) {
  const answers = []
  const event = new globalThis.Event('message')
  Object.assign(event, { data, ports: ports ?? [{ postMessage: (answer) => answers.push(answer) }] })
  workers.dispatchEvent(event)
  return answers
}

test('a signed-in window opens the path itself and says so', async () => {
  await show(true)
  assert.deepEqual(send({ type: 'open-path', path: '/shows/bass-night?tab=lineup' }), ['opening'])
  assert.deepEqual(pushed.splice(0), ['/shows/bass-night?tab=lineup'])
})

test('it leaves to the worker what it must not or need not open: another site, no path, another message, the page it is on, a signed-out window', async () => {
  for (const data of [{ type: 'open-path', path: 'https://evil.example/' }, { type: 'open-path', path: '//evil.example/' }, { type: 'open-path', path: '/\\evil.example' }, { type: 'open-path' }, { type: 'x', path: '/a' }, null]) assert.deepEqual(send(data), [], JSON.stringify(data))
  for (const path of ['/shows', '/shows?x=1']) assert.deepEqual(send({ type: 'open-path', path }), ['load'], 'the page it is on must show what is new')
  send({ type: 'open-path', path: '/a' }, [])
  await show(false)
  assert.deepEqual(send({ type: 'open-path', path: '/a' }), [])
  assert.deepEqual(pushed, [])
})

async function failing(address, { status = 404, tag = 'script', at = Date.now() } = {}) {
  let reloads = 0
  globalThis.fetch = async (path, init) => { assert.equal(init.method, 'HEAD'); if (status === 0) throw new TypeError('offline'); return { status, path } }
  const now = Date.now
  Date.now = () => at
  const stop = recoverMissingCode(() => { reloads += 1 })
  const element = window.document.createElement(tag)
  if (tag === 'link') { element.rel = 'stylesheet'; element.href = address } else element.src = address
  window.document.body.append(element)
  element.dispatchEvent(new window.Event('error'))
  await new Promise((resolve) => setImmediate(resolve))
  stop()
  element.remove()
  Date.now = now
  return reloads
}

test('code a deployment took away reloads the page once, and never in a loop', async () => {
  window.sessionStorage.clear()
  const start = 1_800_000_000_000
  assert.equal(await failing('/_next/static/chunks/old.js', { at: start }), 1)
  assert.equal(await failing('/_next/static/chunks/other.js', { at: start + 30_000 }), 0, 'within the minute')
  assert.equal(await failing('/_next/static/chunks/old.js', { at: start + 600_000 }), 0, 'the same file again: a reload did not cure it')
  assert.equal(await failing('/_next/static/chunks/other.css', { at: start + 600_000, tag: 'link' }), 1)
})

test('anything else that fails to load changes nothing: a lost connection, a server error, a picture, another site', async () => {
  window.sessionStorage.clear()
  assert.equal(await failing('/_next/static/chunks/a.js', { status: 0 }), 0)
  assert.equal(await failing('/_next/static/chunks/a.js', { status: 503 }), 0)
  assert.equal(await failing('/_next/static/chunks/a.js', { status: 200 }), 0)
  assert.equal(await failing('/_next/static/media/a.png', { tag: 'img' }), 0)
  assert.equal(await failing('https://cdn.example/_next/static/a.js'), 0)
  assert.equal(await failing('/install-capture.js'), 0)
})
