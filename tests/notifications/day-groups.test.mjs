// Notifications: the Notification Center's day-by-day timeline. Days are counted on the Eastern calendar, so a late-evening
// notification stays under the day it arrived, and the row time reads as "ago" only within the last hour.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { groupByDay, timeOnRow, dayKey } = await import('../../lib/notifications/groups.ts')

const item = (id, at) => ({ id, category: 'show_changes', kind: 'k', title: id, body: null, url: '/shows', reason: 'r', at, read: false, dismissed: false })
// 2026-12-18 15:00 in New York (EST, UTC-5).
const NOW = Date.parse('2026-12-18T20:00:00Z')

test('items are grouped under Today, Yesterday and then a dated heading, keeping their order', () => {
  const groups = groupByDay([
    item('a', '2026-12-18T19:30:00Z'), item('b', '2026-12-18T14:00:00Z'),
    item('c', '2026-12-17T23:00:00Z'), item('d', '2026-12-16T15:00:00Z'), item('e', '2025-12-30T15:00:00Z'),
  ], NOW)
  assert.deepEqual(groups.map((g) => g.label), ['Today', 'Yesterday', 'Wednesday, Dec 16', 'Dec 30, 2025'])
  assert.deepEqual(groups.map((g) => g.items.map((i) => i.id)), [['a', 'b'], ['c'], ['d'], ['e']])
})

test('a late-evening notification stays on its Eastern day, not the next UTC day', () => {
  // 2026-12-19 03:30 UTC is 10:30 pm on the 18th in New York.
  assert.equal(dayKey(new Date('2026-12-19T03:30:00Z')), '2026-12-18')
  assert.equal(groupByDay([item('late', '2026-12-19T03:30:00Z')], NOW)[0].label, 'Today')
})

test('yesterday is found across a month boundary', () => {
  const now = Date.parse('2027-01-01T17:00:00Z')
  assert.equal(groupByDay([item('x', '2026-12-31T17:00:00Z')], now)[0].label, 'Yesterday')
})

test('the row time is relative for the last hour and a clock time after', () => {
  assert.equal(timeOnRow('2026-12-18T19:59:40Z', NOW), 'Just now')
  assert.equal(timeOnRow('2026-12-18T19:48:00Z', NOW), '12 min ago')
  assert.equal(timeOnRow('2026-12-18T14:49:00Z', NOW), '9:49 AM')
  assert.equal(groupByDay([], NOW).length, 0)
})
