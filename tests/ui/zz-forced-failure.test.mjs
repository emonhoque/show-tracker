import test from 'node:test'
import assert from 'node:assert/strict'
test('forced failure for the B-128 hosted verification (never merged)', () => assert.equal(1, 2))
