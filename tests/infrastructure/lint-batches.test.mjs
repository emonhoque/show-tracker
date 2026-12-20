// The development loop lints changed files in groups that fit a Windows command line (DR-412).
import assert from 'node:assert/strict'
import test from 'node:test'
import { lintBatches } from '../../scripts/lib/lint-batches.mjs'

test('every file lands in exactly one batch, in order, and no batch exceeds the limit', () => {
  const files = Array.from({ length: 500 }, (_, i) => `components/some/long/folder/name/File${i}.tsx`)
  const batches = lintBatches(files, 6000)
  assert.ok(batches.length > 1)
  assert.deepEqual(batches.flat(), files)
  for (const batch of batches) assert.ok(batch.join(' ').length <= 6000)
})

test('a short list stays one batch, and an empty list gives none', () => {
  assert.deepEqual(lintBatches(['a.ts', 'b.ts']), [['a.ts', 'b.ts']])
  assert.deepEqual(lintBatches([]), [])
})

test('a single file longer than the limit still gets its own batch', () => {
  assert.deepEqual(lintBatches(['x'.repeat(50), 'y.ts'], 10), [['x'.repeat(50)], ['y.ts']])
})
