// "Send a test" says what happened to the devices, not only that something was sent (DR-492).
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { selfTestMessage } = await import('../../lib/notifications/self-test-message.ts')

test('every outcome has its own true sentence', () => {
  const say = (delivered, removed, failed) => selfTestMessage({ devices: delivered + removed + failed, delivered, removed, failed })
  assert.deepEqual(say(1, 0, 0), { text: 'A test notification is on its way to your device.', tone: 'success' })
  assert.equal(say(3, 0, 0).text, 'A test notification is on its way to your 3 devices.')
  assert.deepEqual(say(1, 1, 0), { text: 'The test is on its way to 1 of 2 devices. 1 device no longer accepted notifications and was removed.', tone: 'success' })
  assert.equal(say(1, 0, 1).tone, 'error')
  assert.deepEqual(say(0, 2, 0).tone, 'error')
  assert.match(say(0, 1, 0).text, /reached no device.*Turn notifications on again/)
  assert.match(say(0, 0, 1).text, /could not be delivered/)
  assert.doesNotMatch(say(0, 1, 1).text, /on its way/)
})
