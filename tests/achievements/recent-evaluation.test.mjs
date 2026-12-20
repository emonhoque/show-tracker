// The Recap request skips a catch-up evaluation only when one covering its year finished within the last minute.
import assert from 'node:assert/strict'
import test from 'node:test'
import { root } from '../helpers/ui/route-harness.mjs'

const { createRecentEvaluations, RECENT_EVALUATION_MS } = await import(new URL('lib/achievements/recent-evaluation.ts', root).href)

test('an evaluation of every year covers any year for a minute, then stops covering', () => {
  const recent = createRecentEvaluations()
  recent.record('m1', undefined, 1_000)
  assert.equal(recent.covered('m1', 2026, 1_000 + RECENT_EVALUATION_MS - 1), true)
  assert.equal(recent.covered('m1', 2026, 1_000 + RECENT_EVALUATION_MS), false)
})

test('an evaluation of some years covers only those years', () => {
  const recent = createRecentEvaluations()
  recent.record('m1', [2025, 2026], 0)
  assert.equal(recent.covered('m1', 2026, 10), true)
  assert.equal(recent.covered('m1', 2024, 10), false)
})

test('another member, or a member this instance has not seen, is never covered', () => {
  const recent = createRecentEvaluations()
  recent.record('m1', undefined, 0)
  assert.equal(recent.covered('m2', 2026, 10), false)
  assert.equal(createRecentEvaluations().covered('m1', 2026, 10), false)
})

test('the memory stays bounded: old entries are dropped once it grows past its limit', () => {
  const recent = createRecentEvaluations(1_000)
  for (let i = 0; i < 5100; i++) recent.record(`m${i}`, undefined, i)
  recent.record('late', undefined, 10_000)
  assert.equal(recent.covered('late', 2026, 10_001), true)
  assert.equal(recent.covered('m0', 2026, 10_001), false)
})
