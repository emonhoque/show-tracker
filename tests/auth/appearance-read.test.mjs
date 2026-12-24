// The read of a member's theme that a page can wait for (lib/auth/appearance.ts): answered, failed, and never answered. No network.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { fetchAppearancePreferences } = await import('../../lib/auth/appearance.ts')
const reading = (answer) => { const query = { select: () => query, eq: () => query, maybeSingle: () => answer }; return { from: () => query } }

test('a theme read is answered with the member\'s choice, and with nothing when it fails', async () => {
  const chosen = await fetchAppearancePreferences(reading(Promise.resolve({ data: { theme_id: 'monochrome', appearance_mode: 'dark' }, error: null })), 'a')
  assert.ok(chosen && Object.values(chosen).includes('dark'))
  assert.equal(await fetchAppearancePreferences(reading(Promise.resolve({ data: null, error: { message: 'down' } })), 'a'), null)
})

test('a database that never answers holds a page back for 2.5 seconds, not for every retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const read = fetchAppearancePreferences(reading(new Promise(() => {})), 'a')
  t.mock.timers.tick(2500)
  assert.equal(await read, null)
})
