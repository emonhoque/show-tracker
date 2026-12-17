// FT-0053: the proxy lets exactly one calendar path through without a session (the feed, which checks its own credential),
// and every other calendar path still needs one.
import assert from 'node:assert/strict'
import test from 'node:test'
import { proxy } from '../helpers/app/proxy-session.mjs'

test('the feed path passes the proxy with no session, reads no cookie and sets none', async () => {
  const { response, queries, getUserCalls } = await proxy({ path: '/api/calendar/feed', userId: null })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('location'), null)
  assert.equal(response.headers.getSetCookie().length, 0)
  assert.deepEqual(queries, [], 'no profile or session read')
  assert.equal(getUserCalls, 0)
})

test('nothing near the feed path is open: siblings, subpaths, other methods of the settings route and look-alikes need a session', async () => {
  for (const path of ['/api/calendar/subscription', '/api/calendar/feed/x', '/api/calendar/feed/', '/api/calendar/feed.ics', '/api/calendar/export/abc', '/api/calendar', '/api/calendar/Feed', '/feed/abc.ics']) {
    const { response } = await proxy({ path, userId: null })
    assert.equal(response.status, path.startsWith('/api/') ? 401 : 307, path)
  }
})

test('the feed path is the same with a session: the proxy does not depend on one', async () => {
  const { response } = await proxy({ path: '/api/calendar/feed', userId: '30000000-0000-4000-8000-0000000000a1' })
  assert.equal(response.status, 200)
})
