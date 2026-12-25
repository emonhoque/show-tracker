// The rules of a notification row's swipe (lib/notifications/swipe.ts): scrolling always wins, a swipe commits only past 40 percent of
// the row's width, a shorter one springs back, and the row never follows the finger beyond itself.
import assert from 'node:assert/strict'
import test from 'node:test'
import { COMMIT_FRACTION, SLOP, classify, followOffset, progress, resolveRelease } from '../../lib/notifications/swipe.ts'

test('a touch is undecided until it moves, then a clear sideways move is a swipe and anything else is a scroll', () => {
  assert.equal(classify(0, 0), 'pending')
  assert.equal(classify(SLOP - 1, SLOP - 1), 'pending')
  assert.equal(classify(30, 2), 'horizontal')
  assert.equal(classify(-30, 5), 'horizontal')
  assert.equal(classify(2, 30), 'vertical')
  assert.equal(classify(30, 25), 'vertical', 'a diagonal is a scroll')
  assert.equal(classify(30, 20), 'vertical', 'exactly 1.5 times as far sideways is still a scroll')
  assert.equal(classify(30, 19), 'horizontal')
  assert.equal(classify(SLOP, 0), 'horizontal')
})

test('a swipe commits only past 40 percent of the row, in the direction it travelled', () => {
  const width = 400
  const edge = width * COMMIT_FRACTION
  assert.equal(resolveRelease(-(edge - 1), width), null)
  assert.equal(resolveRelease(edge - 1, width), null)
  assert.equal(resolveRelease(-edge, width), 'left')
  assert.equal(resolveRelease(edge, width), 'right')
  assert.equal(resolveRelease(-width, width), 'left')
  assert.equal(resolveRelease(0, width), null)
  assert.equal(resolveRelease(-500, 0), null, 'a row with no width never commits')
})

test('the row follows the finger to the commit point, then resists, and never leaves the row', () => {
  const width = 400
  assert.equal(followOffset(60, width), 60)
  assert.equal(followOffset(-160, width), -160)
  const past = followOffset(-260, width)
  assert.ok(past < -160 && past > -260, 'past the commit point it follows more slowly')
  assert.ok(Math.abs(followOffset(-5000, width)) <= width * 0.9)
  assert.equal(followOffset(40, 0), 0)
  assert.equal(progress(80, width), 0.5)
  assert.equal(progress(-1000, width), 1)
})
