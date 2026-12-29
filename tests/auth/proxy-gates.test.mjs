// The proxy's gates: guest-only authentication pages (DEC-273), username onboarding, and unfinished profile setup (B-63). No
// network, no Supabase.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { proxy, alice, bob } from '../helpers/app/proxy-session.mjs'
import '../helpers/app/load-app-typescript.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

// --- Guest-only authentication pages ------------------------------------------------------
const location = (result) => result.response.headers.get('location')
const invitation = 'a1'.repeat(32)

test('proxy: a signed-in member is sent Home from sign-in and sign-up before anything renders, never to a given address', async () => {
  for (const path of ['/auth/login', '/auth/login?next=%2Fshows', '/auth/login?next=https%3A%2F%2Fevil.example', '/auth/login?error=link_invalid_or_expired', '/auth/signup', '/auth/signup?token=', '/auth/signup?token=not-an-invitation', `/auth/signup?token=${invitation}`]) {
    for (const method of ['GET', 'HEAD']) {
      const result = await proxy({ path, method, userId: alice, refresh: true })
      assert.equal(result.response.status, 307, path)
      assert.equal(location(result), 'http://localhost/', path)
      assert.equal(result.response.headers.get('cache-control'), 'private, no-store')
      assert.ok(result.set.some((c) => c.startsWith('sb-refreshed=')), 'a refreshed session cookie is kept')
    }
  }
})

test('proxy: recovery, callbacks, onboarding and the forms themselves stay reachable', async () => {
  for (const path of ['/auth/forgot-password', '/auth/reset-password', '/auth/verify-email?purpose=recovery', '/auth/confirm?token_hash=x&type=recovery', '/auth/callback?code=x', '/auth/setup-profile', '/auth/username']) {
    const result = await proxy({ path, userId: alice, username: null })
    assert.equal(location(result), null, path)
  }
  // Sign-in, sign-up and sign-out are server actions posted to these pages.
  for (const path of ['/auth/login', '/auth/signup']) assert.equal(location(await proxy({ path, method: 'POST', userId: alice })), null, path)
  // Signed out, the pages render, an invitation among them.
  for (const path of ['/auth/login', '/auth/signup', `/auth/signup?token=${invitation}`, '/auth/forgot-password']) assert.equal(location(await proxy({ path })), null, path)
})

test('proxy: a session the Auth server no longer accepts gets the sign-in page, so there is no loop with Home', async () => {
  const revoked = await proxy({ path: '/auth/login', userId: alice, userError: { message: 'session_not_found' } })
  assert.equal(location(revoked), null)
  assert.equal(revoked.getUserCalls, 1)
  const elsewhere = await proxy({ path: '/shows', userId: alice })
  assert.equal(elsewhere.getUserCalls, 0, 'other pages cost no extra Auth request')
})

test('proxy: only the two exact health addresses are answered without looking at a session, whoever asks', async () => {
  for (const path of ['/api/health', '/api/health/database']) for (const userId of [null, alice]) {
    const { response, queries, set } = await proxy({ path, userId, username: null })
    assert.deepEqual([response.status, location({ response }), queries, set], [200, null, [], []], path)
  }
  for (const path of ['/api/healthy', '/api/health/', '/api/health/jobs', '/api/health/database/x']) assert.equal((await proxy({ path })).response.status, 401, path)
})

// --- Username onboarding gate -----------------------------------------------------------------------

test('proxy: a member without a username is sent to choose one, keeping where they were going', async () => {
  const { response, queries } = await proxy({ path: '/shows?tab=past', userId: alice, username: null })
  assert.equal(response.status, 307)
  const location = new URL(response.headers.get('location'))
  assert.equal(location.pathname, '/auth/username')
  assert.equal(location.searchParams.get('next'), '/shows?tab=past')
  assert.deepEqual(queries, [['profiles', 'username', 'id', alice]], 'reads only the session member\'s own username')
  assert.match(response.headers.get('cache-control') ?? '', /no-store/)
})

test('proxy: a username seen once is remembered for that account only, and a different account is checked afresh', async () => {
  const first = await proxy({ userId: alice, username: 'alice_fixture' })
  assert.equal(first.response.status, 200)
  const marker = first.set.find((c) => c.startsWith('st-username='))
  assert.match(marker, new RegExp('^st-username=v2:' + alice + ';'))
  assert.match(marker, /HttpOnly/i)
  const remembered = await proxy({ userId: alice })
  assert.ok(!remembered.queries.some((q) => q[1] === 'username'), 'no query once the marker matches')
  // Another member on the same device with no username: the first member's marker does not exempt them.
  const switched = await proxy({ userId: bob, cookie: null, username: null })
  assert.equal(switched.response.status, 307)
})

test('proxy: the gate never blocks finishing onboarding, signing out, APIs, server actions or an outage', async () => {
  // Signed-in /auth/login is not in this list: it is guest-only (DEC-273) and goes Home, where the gate applies.
  for (const path of ['/auth/username', '/auth/setup-profile', '/api/profile/username', '/api/profile']) {
    const result = await proxy({ path, userId: alice, username: null })
    assert.notEqual(result.response.status, 307, path)
    assert.ok(!result.queries.some((q) => q[1] === 'username'), path + ' is never gated')
  }
  const action = await proxy({ path: '/profile/settings', method: 'POST', userId: alice, username: null })
  assert.notEqual(action.response.status, 307, 'a server action POST is not redirected')
  const outage = await proxy({ userId: alice, username: null, usernameError: { message: 'outage' } })
  assert.notEqual(outage.response.status, 307, 'a failed read does not lock members out')
  assert.ok(!outage.set.some((c) => c.startsWith('st-username=v2')), 'and nothing is remembered')
  const signedOut = await proxy({ path: '/shows' })
  assert.match(signedOut.response.headers.get('location') ?? '', /\/auth\/login/, 'no session still goes to sign in, not onboarding')
})

// --- B-63: unfinished profile setup is gated on any page, not only at sign-in ------------------------------------

test('proxy (B-63): unfinished profile setup sends a typed Recap URL to setup, keeping the destination', async () => {
  for (const path of ['/profile/recap', '/shows', '/', '/profile/recap?year=2025']) {
    const { response, queries, getUserCalls } = await proxy({ path, userId: alice, username: 'alice_fixture', tokenSetup: false, setup: false })
    assert.equal(response.status, 307, path)
    const location = new URL(response.headers.get('location'))
    assert.equal(location.pathname, '/auth/setup-profile', path)
    assert.equal(location.searchParams.get('next'), path, path)
    assert.equal(getUserCalls, 1, 'the current user record confirms the stale-looking token')
    assert.ok(!queries.some((q) => q[1] === 'username'), 'setup comes before the username check')
    assert.match(response.headers.get('cache-control') ?? '', /no-store/)
  }
})

test('proxy (B-63): a token issued before setup finished does not loop once the user record shows it finished', async () => {
  const { response, set, getUserCalls } = await proxy({ path: '/profile/recap', userId: alice, username: 'alice_fixture', tokenSetup: false, setup: true })
  assert.equal(response.status, 200)
  assert.equal(getUserCalls, 1)
  assert.ok(set.some((c) => c.startsWith(`st-username=v2:${alice};`)), 'remembered, so the next page needs no read')
  const fresh = await proxy({ path: '/profile/recap', userId: alice, username: 'alice_fixture' })
  assert.equal(fresh.response.status, 200)
  assert.equal(fresh.getUserCalls, 0, 'a token that shows finished setup needs no user read')
})

test('proxy (B-63): setup and sign-out stay reachable, a remembered account is not re-read, and an outage does not lock out', async () => {
  for (const path of ['/auth/setup-profile', '/auth/username', '/auth/callback', '/api/recap']) {
    const result = await proxy({ path, userId: alice, username: 'alice_fixture', tokenSetup: false, setup: false })
    assert.notEqual(result.response.status, 307, path)
    assert.equal(result.getUserCalls, 0, path + ' is never gated')
  }
  const signOut = await proxy({ path: '/profile', method: 'POST', userId: alice, username: 'alice_fixture', tokenSetup: false, setup: false })
  assert.notEqual(signOut.response.status, 307, 'the sign-out server action (a POST) is never redirected')
  const remembered = await proxy({ path: '/profile/recap', userId: alice, tokenSetup: false, setup: false })
  assert.equal(remembered.response.status, 200, 'a v2 marker for this account already recorded finished setup')
  assert.equal(remembered.getUserCalls, 0)
  const outage = await proxy({ path: '/profile/recap', userId: alice, username: 'alice_fixture', tokenSetup: false, userError: { message: 'outage' } })
  assert.notEqual(outage.response.status, 307, 'a failed user read does not gate')
  assert.ok(!outage.set.some((c) => c.startsWith('st-username=')), 'and nothing is remembered')
  const oldMarker = await proxy({ path: '/profile/recap', userId: alice, username: null, cookie: null, tokenSetup: false, setup: false })
  assert.equal(new URL(oldMarker.response.headers.get('location')).pathname, '/auth/setup-profile', 'setup before username')
})

test('B-63: the marker is set only once setup has finished, wherever a username is saved', () => {
  const setupAction = read('../../app/auth/setup-profile/actions.ts')
  const markerAt = setupAction.indexOf('usernameGateCookie(')
  assert.ok(markerAt > setupAction.indexOf('{ profile_setup_complete: true }'), 'setup sets the marker after recording completion')
  for (const file of ['../../app/auth/username/actions.ts', '../../app/api/profile/username/route.ts']) {
    assert.match(read(file), /isProfileSetupComplete\(/, file)
  }
})
