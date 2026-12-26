// The script that tells the style sheets, before the first paint, what only this device knows (lib/device-choices.ts), and the rules
// that keep out of sight what the server drew without knowing it. No network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { installDom } from '../helpers/ui/jsdom-env.mjs'

const root = new URL('../../', import.meta.url)
registerHooks({ resolve: (specifier, context, next) => specifier.startsWith('@/') ? { shortCircuit: true, url: new URL(`${specifier.slice(2)}.ts`, root).href } : next(specifier, context) })
const { DEVICE_CHOICES_ID, DEVICE_CHOICES_SCRIPT } = await import('../../lib/device-choices.ts')
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const css = read('app/globals.css')
const RULES = css.slice(css.indexOf('#device-choices'))

/** How a page drawn by the server looks before the app's code runs, on a device that keeps these choices. */
function drawn(stored, blocked = false) {
  const { window, restore } = installDom({ url: 'http://localhost/' })
  try {
    for (const [key, value] of Object.entries(stored)) window.localStorage.setItem(key, value)
    const page = window.document
    page.head.innerHTML = `<style>${RULES}</style>`
    page.body.innerHTML = `<div id="${DEVICE_CHOICES_ID}" hidden></div><div><main><div class="show-list" data-undecided="cards"></div><div class="show-list" id="decided"></div><div class="notification-hint" data-undecided="tip"></div><div class="merch-grid" data-undecided="merch"></div><section class="home-memories" data-undecided="memories"></section></main></div>`
    new Function('window', 'document', DEVICE_CHOICES_SCRIPT)(blocked ? { get localStorage() { throw new Error('blocked') } } : window, page)
    const style = (selector) => window.getComputedStyle(page.querySelector(selector))
    return { merch: style('.merch-grid').visibility === 'hidden' ? 'hidden' : 'seen', cards: style('.show-list[data-undecided]').visibility === 'hidden' ? 'hidden' : 'seen', decided: style('#decided').visibility === 'hidden' ? 'hidden' : 'seen', hint: style('.notification-hint').display === 'none' ? 'hidden' : 'seen', memories: style('.home-memories').display === 'none' ? 'hidden' : 'seen' }
  } finally { restore() }
}

const ALL = { merch: 'seen', cards: 'seen', decided: 'seen', hint: 'seen', memories: 'seen' }

test('what the server drew is out of sight only where this device chose otherwise', () => {
  assert.deepEqual(drawn({}), ALL)
  assert.deepEqual(drawn({ 'show-tracker-show-density': 'detailed', 'show-tracker-show-grouping': 'on', 'show-tracker-merch-sort': 'newest' }), ALL)
  assert.deepEqual(drawn({ 'show-tracker-show-density': 'compact' }), { ...ALL, cards: 'hidden' })
  assert.deepEqual(drawn({ 'show-tracker-show-grouping': 'off' }), { ...ALL, cards: 'hidden' })
  assert.deepEqual(drawn({ 'show-tracker-merch-sort': 'name' }), { ...ALL, merch: 'hidden' })
})

test('a tip this device has closed never appears, and blocked storage hides nothing', () => {
  assert.equal(drawn({ 'show-tracker-notification-swipe-hint': '1' }).hint, 'hidden')
  assert.deepEqual(drawn({}, true), ALL)
})

test('On this day stays away on the day it was hidden, and only on that day', () => {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(new Date())
  assert.equal(drawn({ 'show-tracker-on-this-day-hidden': today }).memories, 'hidden')
  assert.deepEqual(drawn({ 'show-tracker-on-this-day-hidden': '2020-01-01' }), ALL)
})

test('the choices are told before anything they decide about, and nothing is sent to the server', () => {
  const layout = read('app/layout.tsx')
  assert.ok(layout.indexOf('<DeviceChoices />') > 0 && layout.indexOf('<DeviceChoices />') < layout.indexOf('<AnswerMemory account'))
  assert.doesNotMatch(DEVICE_CHOICES_SCRIPT, /cookie|fetch/)
  // The layout runs on the server, where a constant of a 'use client' module is a reference, not its text.
  const source = read('lib/device-choices.ts')
  assert.doesNotMatch(source, /'use client'/)
  assert.deepEqual(source.match(/^import .*$/gm), ["import { SHOW_TIME_ZONE } from '@/lib/show-calendar'"])
  assert.doesNotMatch(read('lib/show-calendar.ts'), /'use client'/)
})
