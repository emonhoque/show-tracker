// The demo check's sign-in: one stated limit for both waits, and a line that says what the server answered, also when it takes too long.
import assert from 'node:assert/strict'
import test from 'node:test'
import { SIGN_IN_MS, signIn } from '../../demo/sign-in.mjs'

const BASE = 'http://localhost:3311'
const answer = (method, path, status, navigation = true) => ({ url: () => `${BASE}${path}`, status: () => status, request: () => ({ method: () => method, isNavigationRequest: () => navigation }) })
function pageThat(onClick) {
  const listeners = new Set(), limits = {}
  return {
    limits, listeners, goto: async () => {}, on: (_event, listener) => listeners.add(listener), off: (_event, listener) => listeners.delete(listener),
    getByRole: () => ({ click: async ({ timeout }) => { limits.click = timeout; await onClick((response) => { for (const listener of listeners) listener(response) }) } }),
    waitForURL: async (_matches, { timeout }) => { limits.address = timeout },
  }
}

test('a sign-in waits 30 seconds for the click and for the address, and names each answer', async () => {
  const said = [], page = pageThat(async (send) => { send(answer('POST', '/auth/demo', 303)); send(answer('GET', '/icon.png', 200, false)); send(answer('GET', '/', 200)) })
  await signIn(page, BASE, 'member', (line) => said.push(line))
  assert.equal(SIGN_IN_MS, 30_000)
  assert.deepEqual(page.limits, { click: SIGN_IN_MS, address: SIGN_IN_MS })
  assert.match(said.join('\n'), /^ +signed in as member after [\d.]+ s: POST \/auth\/demo 303 after [\d.]+ s, GET \/ 200 after [\d.]+ s$/)
  assert.equal(page.listeners.size, 0)
})

test('a sign-in that takes too long still fails, and says how far it came', async () => {
  const said = [], late = pageThat(async (send) => { send(answer('POST', '/auth/demo', 303)); throw new Error('Timeout 30000ms exceeded') }), silent = pageThat(async () => { throw new Error('Timeout 30000ms exceeded') })
  await assert.rejects(signIn(late, BASE, 'admin', (line) => said.push(line)), /Timeout 30000ms/)
  await assert.rejects(signIn(silent, BASE, 'admin', (line) => said.push(line)), /Timeout 30000ms/)
  assert.match(said[0], /not signed in as admin after [\d.]+ s: POST \/auth\/demo 303/)
  assert.match(said[1], /no answer from the server/)
})
