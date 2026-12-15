// The account-keyed appearance cookie: its format, and the proxy keeping it consistent with the session (SEC-022). No network, no
// Supabase.
import assert from 'node:assert/strict'
import test from 'node:test'
import { alice, cookieName, proxy, aliceCrimson, bob } from '../helpers/app/proxy-session.mjs'
import '../helpers/app/load-app-typescript.mjs'

const registry = await import('../../lib/theme-registry.ts')

test('the appearance cookie keeps an unset theme distinct from an explicit default theme and rejects anything malformed', () => {
  const round = (preferences) => registry.parseAppearanceCookie(registry.serializeAppearanceCookie(alice, preferences))
  assert.deepEqual(round({ theme_id: null, appearance_mode: 'system' }), { userId: alice, preferences: { theme_id: null, appearance_mode: 'system' } })
  assert.deepEqual(round({ theme_id: registry.defaultThemeId, appearance_mode: 'system' }).preferences, { theme_id: registry.defaultThemeId, appearance_mode: 'system' })
  for (const theme of Object.keys(registry.themeRegistry)) {
    for (const mode of registry.appearanceModes) assert.deepEqual(round({ theme_id: theme, appearance_mode: mode }).preferences, { theme_id: theme, appearance_mode: mode })
  }
  for (const bad of [undefined, null, '', 'v1', 'v2:' + alice + ':-:dark', `v1:not-a-uuid:-:dark`, `v1:${alice}:sepia:dark`, `v1:${alice}:-:auto`,
    `v1:${alice}:-:dark:extra`, `v1:${alice.toUpperCase()}:-:dark`, `v1:${alice}::dark`, `v1:${alice}:constructor:dark`, `v1:${alice}:__proto__:dark`]) {
    assert.equal(registry.parseAppearanceCookie(bad), null, String(bad))
  }
  const cookie = registry.appearanceCookie(alice, { theme_id: null, appearance_mode: 'dark' })
  assert.deepEqual([cookie.name, cookie.options.httpOnly, cookie.options.sameSite, cookie.options.path], [cookieName, true, 'lax', '/'])
})

test('proxy: a signed-in request with no cookie reads the member\'s own preferences once and renders with them', async () => {
  const { appearanceSet, forwarded, queries } = await proxy({ userId: alice })
  assert.deepEqual(queries, [['profiles', 'theme_id, appearance_mode', 'id', alice]])
  assert.match(appearanceSet, new RegExp(`^${cookieName}=${aliceCrimson};`))
  assert.match(appearanceSet, /HttpOnly/i)
  assert.ok(forwarded.includes(`${cookieName}=${aliceCrimson}`), 'the layout rendering this response already sees it')
})

test('proxy: a cookie that already belongs to the session member costs no query and is left alone', async () => {
  const { appearanceSet, queries } = await proxy({ userId: alice, cookie: aliceCrimson })
  assert.deepEqual(queries, [])
  assert.equal(appearanceSet, undefined)
})

test('proxy: switching accounts replaces another member\'s cookie with the new member\'s own preferences', async () => {
  const { appearanceSet, forwarded, queries } = await proxy({ userId: bob, cookie: aliceCrimson, profile: { theme_id: null, appearance_mode: 'light' } })
  assert.deepEqual(queries, [['profiles', 'theme_id, appearance_mode', 'id', bob]])
  assert.match(appearanceSet, new RegExp(`^${cookieName}=v1:${bob}:-:light;`))
  assert.ok(!forwarded.includes(alice), 'the previous member\'s preferences never reach the render')
})

test('proxy: a malformed cookie is treated as missing; a failed or empty read removes it instead of guessing', async () => {
  const bad = await proxy({ userId: alice, cookie: 'garbage' })
  assert.match(bad.appearanceSet, new RegExp(`^${cookieName}=${aliceCrimson};`))
  for (const failure of [{ profileError: { message: 'outage' } }, { profile: null }]) {
    const result = await proxy({ userId: alice, cookie: `v1:${bob}:-:dark`, ...failure })
    assert.match(result.appearanceSet, new RegExp(`^${cookieName}=;`), 'deleted')
    assert.ok(!result.forwarded.includes(cookieName + '=v1'), 'not forwarded to the render')
  }
  const none = await proxy({ userId: alice, profileError: { message: 'outage' } })
  assert.equal(none.appearanceSet, undefined, 'nothing to delete and nothing to set')
})

test('proxy: a retired theme on the profile or in the cookie renders as its replacement with the same mode', async () => {
  const fromProfile = await proxy({ userId: alice, profile: { theme_id: 'marquee', appearance_mode: 'light' } })
  assert.match(fromProfile.appearanceSet, new RegExp(`^${cookieName}=v1:${alice}:crimson:light;`))
  const oldCookie = await proxy({ userId: alice, cookie: `v1:${alice}:afterglow:dark` })
  assert.deepEqual(oldCookie.queries, [], 'a retired value is still a valid cookie for its member')
  assert.equal(oldCookie.appearanceSet, undefined)
  assert.deepEqual(registry.parseAppearanceCookie(`v1:${alice}:afterglow:dark`).preferences, { theme_id: registry.defaultThemeId, appearance_mode: 'dark' })
})

test('proxy: no session means no cookie, on public pages and on the sign-in redirect', async () => {
  const publicPage = await proxy({ path: '/auth/login', cookie: aliceCrimson })
  assert.deepEqual(publicPage.queries, [])
  assert.match(publicPage.appearanceSet, new RegExp(`^${cookieName}=;`))
  assert.ok(!publicPage.forwarded.includes(alice))
  const redirected = await proxy({ path: '/shows', cookie: aliceCrimson })
  assert.equal(redirected.response.status, 307)
  assert.match(redirected.appearanceSet, new RegExp(`^${cookieName}=;`))
  const clean = await proxy({ path: '/auth/login' })
  assert.equal(clean.appearanceSet, undefined)
})

test('proxy: API requests are not touched and session refresh cookies survive the appearance sync', async () => {
  const api = await proxy({ path: '/api/shows/upcoming', userId: alice })
  assert.deepEqual(api.queries, [])
  assert.equal(api.appearanceSet, undefined)
  const refreshed = await proxy({ userId: alice, refresh: true, sessionCookie: true })
  assert.ok(refreshed.set.some((c) => c.startsWith('sb-refreshed=token')), 'the refreshed session cookie is still sent')
  assert.match(refreshed.appearanceSet, new RegExp(`^${cookieName}=${aliceCrimson};`))
  assert.match(refreshed.response.headers.get('cache-control') ?? '', /no-store/)
})
