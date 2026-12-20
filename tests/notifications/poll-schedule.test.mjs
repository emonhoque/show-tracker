// Adaptive notification polling: a member using the page keeps the one-minute rhythm; an untouched page backs off.
import assert from 'node:assert/strict'
import test from 'node:test'
import { root } from '../helpers/ui/route-harness.mjs'

const { nextPollDelay, ACTIVE_POLL_MS, IDLE_POLL_MS, QUIET_POLL_MS, PRESENT_WINDOW_MS, QUIET_AFTER_EMPTY_CHECKS } =
  await import(new URL('lib/notifications/poll-schedule.ts', root).href)

test('a member who used the page recently is polled every minute, whatever the earlier checks found', () => {
  assert.equal(nextPollDelay(0, 0), ACTIVE_POLL_MS)
  assert.equal(nextPollDelay(PRESENT_WINDOW_MS, 99), ACTIVE_POLL_MS)
  assert.equal(ACTIVE_POLL_MS, 60_000)
})

test('an untouched page backs off, then backs off further after a run of empty checks', () => {
  assert.equal(nextPollDelay(PRESENT_WINDOW_MS + 1, 0), IDLE_POLL_MS)
  assert.equal(nextPollDelay(PRESENT_WINDOW_MS + 1, QUIET_AFTER_EMPTY_CHECKS - 1), IDLE_POLL_MS)
  assert.equal(nextPollDelay(PRESENT_WINDOW_MS + 1, QUIET_AFTER_EMPTY_CHECKS), QUIET_POLL_MS)
  assert.ok(QUIET_POLL_MS <= 3 * 60_000, 'the longest wait stays at three minutes')
})
