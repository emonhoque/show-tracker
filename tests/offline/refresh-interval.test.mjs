// How long the open application waits between timed checks of the offline copy: longer only when nothing has changed for a
// while and no saved event is near. A change, coming back online or an explicit refresh never waits (lib/offline/sync.ts).
import assert from 'node:assert/strict'
import test from 'node:test'
import { root } from '../helpers/ui/route-harness.mjs'

const { offlineRefreshInterval, OFFLINE_REFRESH_MS, OFFLINE_REFRESH_RELAXED_MS, OFFLINE_REFRESH_QUIET_MS } =
  await import(new URL('lib/offline/snapshot.ts', root).href)

const NOW = Date.parse('2026-12-20T12:00:00Z')
const hours = (n) => new Date(NOW + n * 3_600_000).toISOString()
const copy = (...starts) => ({ shows: starts.map((at) => ({ show: { date_time: at } })), festivals: [] })

test('the 15-minute rhythm holds until the copy has been confirmed unchanged twice in a row', () => {
  assert.equal(offlineRefreshInterval(0, copy(hours(100)), NOW), OFFLINE_REFRESH_MS)
  assert.equal(offlineRefreshInterval(1, copy(hours(100)), NOW), OFFLINE_REFRESH_MS)
  assert.equal(offlineRefreshInterval(5, null, NOW), OFFLINE_REFRESH_MS)
})

test('with every saved event far away the wait grows to 30, then 60 minutes', () => {
  assert.equal(offlineRefreshInterval(2, copy(hours(100), hours(-100)), NOW), OFFLINE_REFRESH_RELAXED_MS)
  assert.equal(offlineRefreshInterval(4, copy(hours(100)), NOW), OFFLINE_REFRESH_QUIET_MS)
  assert.equal(offlineRefreshInterval(9, { shows: [], festivals: [] }, NOW), OFFLINE_REFRESH_QUIET_MS)
})

test('an event within a day and a half, ahead or behind, or a festival day, keeps the 15-minute rhythm', () => {
  assert.equal(offlineRefreshInterval(9, copy(hours(30)), NOW), OFFLINE_REFRESH_MS)
  assert.equal(offlineRefreshInterval(9, copy(hours(-30)), NOW), OFFLINE_REFRESH_MS)
  assert.equal(offlineRefreshInterval(9, { shows: [], festivals: [{ days: [{ show: { date_time: hours(2) } }] }] }, NOW), OFFLINE_REFRESH_MS)
})

test('an unreadable start time is treated as near, never as far', () => {
  assert.equal(offlineRefreshInterval(9, copy('not a date'), NOW), OFFLINE_REFRESH_MS)
})
