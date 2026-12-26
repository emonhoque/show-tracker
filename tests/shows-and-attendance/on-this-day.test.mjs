// On this day on Home: which shows it names, how it says how long ago and with whom, that it can be hidden for the day on this device, and
// that a day without one shows nothing. Synthetic data.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import '../helpers/ui/route-harness.mjs' // the stand-ins for Next.js
import '../helpers/app/load-app-typescript.mjs'

const { onThisDay, yearsAgo } = await import('../../lib/on-this-day.ts')
const queries = await import('../../lib/dashboard/queries.ts')

const USER = '11111111-1111-4111-8111-111111111111'
const NOW = new Date('2026-12-26T17:00:00Z')
const show = (id, date_time, time_zone = null) => ({ id, date_time, place: time_zone && { time_zone } })

test('only shows on today\'s date in an earlier year, the latest first', () => {
  const found = onThisDay([
    show('five', '2021-12-27T01:00:00Z'), show('one', '2025-12-27T01:00:00Z'), show('one-early', '2025-12-26T20:00:00Z'),
    show('day-before', '2025-12-26T01:00:00Z'), show('day-after', '2025-12-28T01:00:00Z'), show('today', '2026-12-26T06:00:00Z'), show('ahead', '2027-12-27T01:00:00Z'),
  ], NOW)
  assert.deepEqual(found.map(({ show: { id }, years }) => [id, years]), [['one-early', 1], ['one', 1], ['five', 5]])
  assert.deepEqual(onThisDay([], NOW), [])
})

test('a show counts for the date its own page shows, and today is a day in the shows\' time zone', () => {
  // 8 PM in Los Angeles is already the next day in Boston; the page shows the venue's day.
  const west = show('west', '2025-12-27T06:30:00Z', 'America/Los_Angeles')
  assert.equal(onThisDay([west], NOW).length, 1)
  assert.equal(onThisDay([{ ...west, place: null }], NOW).length, 0)
  const late = new Date('2026-12-27T04:30:00Z') // still the 26th in Boston
  assert.equal(onThisDay([show('one', '2025-12-27T01:00:00Z')], late).length, 1)
  assert.equal(onThisDay([show('one', '2025-12-27T01:00:00Z')], new Date('2026-12-27T05:30:00Z')).length, 0)
})

test('how long ago, in words up to ten', () => {
  assert.deepEqual([1, 2, 10, 11].map(yearsAgo), ['One year ago', 'Two years ago', 'Ten years ago', '11 years ago'])
})

test('the other members are read only on a day that has a show, and never the member', async () => {
  const run = async (date) => {
    const tables = []
    const rows = {
      shows: [{ id: 's1', slug: 'night', title: 'Night', date_time: date, venue: 'Hall', city: 'Boston', poster_url: null, lineup: [], picks: [] }],
      rsvps: [
        { id: 'r1', show_id: 's1', user_id: USER, name: null, status: 'going' }, { id: 'r2', show_id: 's1', user_id: null, name: 'omar', status: 'going' },
        { id: 'r3', show_id: 's1', user_id: null, name: 'priya', status: 'maybe' },
      ],
    }
    const from = (table) => {
      tables.push(table)
      const answer = { data: rows[table] ?? [], error: null, count: (rows[table] ?? []).length }
      const builder = new Proxy({}, { get: (_, method) => (method === 'then' ? (resolve) => resolve(answer) : () => builder) })
      return builder
    }
    return { memories: await queries.fetchMemories({ from, rpc: (name) => from(name) }, USER, NOW), tables }
  }
  const { memories } = await run('2024-12-27T01:00:00Z')
  assert.deepEqual(memories, [{ id: 's1', href: '/shows/night', title: 'Night', venue: 'Hall', city: 'Boston', artworkUrl: null, years: 2, people: ['Omar'] }])
  const none = await run('2024-12-20T01:00:00Z')
  assert.deepEqual([none.memories, none.tables], [[], ['shows']])
})

const memory = (n, people = [], years = n) => ({ id: `m${n}`, href: `/shows/m${n}`, title: `Show ${n}`, venue: 'Hall', city: 'Boston', artworkUrl: null, years, people })

async function withCard(fn) {
  const { window, restore } = installDom()
  Object.defineProperty(globalThis, 'localStorage', { value: window.localStorage, configurable: true, writable: true })
  const { OnThisDay } = await import('../../components/home/OnThisDay.tsx')
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(window.document.getElementById('root'))
  const draw = (memories, day = '2026-12-26') => act(async () => root.render(createElement('main', { id: 'main-content', tabIndex: -1 }, createElement(OnThisDay, { memories, day }))))
  try { await fn({ window, doc: window.document, draw, press: (button) => act(async () => button.click()) }) } finally { await act(async () => root.unmount()); restore() }
}
const lines = (doc) => [...doc.querySelectorAll('.home-memory')].map((link) => [link.getAttribute('href'), ...[...link.querySelector('.home-memory-text').children].map((span) => span.textContent)])

test('one line for each show: how long ago, where and with whom; nobody else there is not mentioned', async () => {
  await withCard(async ({ doc, draw, press }) => {
    await draw([memory(1, ['Omar Reyes', 'Priya Shah']), memory(2), memory(3, ['Ana', 'Ben', 'Cy', 'Di']), memory(4, ['Ana', 'Ben', 'Cy', 'Di', 'Ed'])])
    assert.deepEqual(lines(doc), [['/shows/m1', 'Show 1', 'One year ago at Hall', 'With Omar and Priya'], ['/shows/m2', 'Show 2', 'Two years ago at Hall']])
    const more = [...doc.querySelectorAll('button')].find((button) => button.textContent === 'Show 2 more')
    await press(more)
    assert.deepEqual(lines(doc).slice(2).map((line) => line.at(-1)), ['With Ana, Ben, Cy and Di', 'With Ana, Ben, Cy and 2 others'])
    assert.equal(doc.querySelectorAll('button').length, 1, 'only Hide is left')
    await draw([])
    assert.equal(doc.querySelector('.home-memories'), null)
  })
})

test('hidden for today on this device, back on the next day that has one', async () => {
  await withCard(async ({ window, doc, draw, press }) => {
    await draw([memory(1)])
    await press(doc.querySelector('button[aria-label="Hide On this day for today"]'))
    assert.equal(doc.querySelector('.home-memories'), null)
    assert.equal(window.localStorage.getItem('show-tracker-on-this-day-hidden'), '2026-12-26')
    assert.equal(doc.activeElement.id, 'main-content', 'focus is not lost with the button')
    await draw([memory(1)], '2026-12-27')
    assert.ok(doc.querySelector('.home-memories'))
  })
})
