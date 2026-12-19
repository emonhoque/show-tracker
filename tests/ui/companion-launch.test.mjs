// Opening the installed app during a show (FT-0331, V2.1.3), rendered with the shared jsdom harness: the app replaces Home with the
// concert on the first page of a launch when installed, Going and on, covers Home meanwhile, and otherwise leaves everything alone.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, mount } from '../helpers/ui/route-harness.mjs'

const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString()
const WINDOW = { from: minutes(-30), until: minutes(240) }
const event = (id, href, window = WINDOW) => ({ kind: 'show', id, title: id, href, opensAt: minutes(-300), closesAt: minutes(300), launch: [window] })

/** Mounts the landing as the first look of a launch; `options` adjust the device and the session. */
async function launched(t, events, { standalone = true, path = '/', checked = false, signedIn = true, storage = {} } = {}, run) {
  globalThis.routeStatesReplaced = []
  const page = async () => {
    const { LaunchLanding } = await import(new URL('components/companion/LaunchLanding.tsx', root).href)
    const previous = window.matchMedia
    window.matchMedia = globalThis.matchMedia = (query) => ({ ...previous(query), matches: standalone && query === '(display-mode: standalone)' })
    window.history.pushState(null, '', path)
    if (checked) window.sessionStorage.setItem('st-launch-checked', '1')
    return { default: () => createElement(LaunchLanding, { events, signedIn }) }
  }
  await mount(t, page, {}, async (view) => run(view), storage)
}

test('installed, Going and on, first look at Home: replaces Home with the concert and covers it meanwhile', async (t) => {
  await launched(t, [event('a', '/shows/a/day')], {}, async (view) => {
    assert.deepEqual(globalThis.routeStatesReplaced, ['/shows/a/day'])
    assert.match(view.text(), /Opening your concert/)
  })
})

test('two shows on at once open the one that started most recently', async (t) => {
  await launched(t, [event('a', '/shows/a/day', { from: minutes(-60), until: minutes(240) }), event('b', '/shows/b/day', { from: minutes(-10), until: minutes(240) })], {}, async () => {
    assert.deepEqual(globalThis.routeStatesReplaced, ['/shows/b/day'])
  })
})

test('not installed: a browser tab stays on Home', async (t) => {
  await launched(t, [event('a', '/shows/a/day')], { standalone: false }, async (view) => {
    assert.deepEqual(globalThis.routeStatesReplaced, [])
    assert.doesNotMatch(view.text(), /Opening your concert/)
  })
})

test('switched off on this device: stays on Home', async (t) => {
  await launched(t, [event('a', '/shows/a/day')], { storage: { 'st-launch-to-concert': 'off' } }, async () => {
    assert.deepEqual(globalThis.routeStatesReplaced, [])
  })
})

test('a second look in the same session (the Home tab, a resume) never redirects', async (t) => {
  await launched(t, [event('a', '/shows/a/day')], { checked: true }, async () => {
    assert.deepEqual(globalThis.routeStatesReplaced, [])
  })
})

test('a launch that lands on another page (a deep link) is left alone', async (t) => {
  await launched(t, [event('a', '/shows/a/day')], { path: '/shows' }, async () => {
    assert.deepEqual(globalThis.routeStatesReplaced, [])
  })
})

test('before the doors, or with nothing on, or signed out: stays on Home', async (t) => {
  await launched(t, [event('a', '/shows/a/day', { from: minutes(30), until: minutes(300) })], {}, async () => assert.deepEqual(globalThis.routeStatesReplaced, []))
  await launched(t, [], {}, async () => assert.deepEqual(globalThis.routeStatesReplaced, []))
  await launched(t, [event('a', '/shows/a/day')], { signedIn: false }, async () => assert.deepEqual(globalThis.routeStatesReplaced, []))
})

test('Settings: the switch is on by default, turns the launch off for this device and back on', async (t) => {
  const page = async () => {
    const { LaunchSettings } = await import(new URL('components/companion/LaunchSettings.tsx', root).href)
    return { default: () => createElement(LaunchSettings) }
  }
  await mount(t, page, {}, async (view) => {
    const toggle = () => view.container.querySelector('[role="switch"]')
    assert.equal(toggle().getAttribute('aria-checked'), 'true')
    assert.match(view.text(), /Open to the concert/)
    await act(async () => { toggle().dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    await view.settle()
    assert.equal(view.window.localStorage.getItem('st-launch-to-concert'), 'off')
    assert.equal(toggle().getAttribute('aria-checked'), 'false')
    await act(async () => { toggle().dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    await view.settle()
    assert.equal(view.window.localStorage.getItem('st-launch-to-concert'), 'on')
  })
})
