// Pre-Phase 4 maintenance checkpoint: MAINT-02 appearance initialization (theme styles, account-keyed cookie, proxy
// synchronization), MAINT-04 Eastern administrative timestamps, MAINT-05 account menu wiring. MAINT-03 (Shows
// density) is covered with the route tests in route-shows-list.test.mjs. No network, no Supabase.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fixturefixturefixture'
process.env.SUPABASE_URL = 'http://localhost:54321'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_fixturefixturefixturefixture'
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@supabase/ssr') {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const createServerClient = (...args) => globalThis.proxyTest.createClient(...args)') }
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const registry = await import('../../lib/theme-registry.ts')
const { formatAdminTimestamp } = await import('../../lib/admin-time.ts')
const { updateSession } = await import('../../lib/supabase/proxy.ts')
const { NextRequest } = await import('next/server')
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

const alice = '30000000-0000-4000-8000-0000000000a1'
const bob = '30000000-0000-4000-8000-0000000000b2'
const cookieName = registry.appearanceCookieName

// --- MAINT-02: theme styles ---------------------------------------------------------------------------------

test('every theme is styled by server-rendered attributes: light base, explicit dark, system through a media query', () => {
  const css = registry.themeStyleSheet()
  const ids = Object.keys(registry.themeRegistry)
  assert.deepEqual(ids, ['monochrome', 'blacklight', 'lemonade', 'crimson', 'prism'], 'the MAINT-08.1 collection, in order')
  for (const id of ids) {
    assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*$/, `${id} fits the profiles.theme_id format check`)
    const base = `html[data-color-theme="${id}"]`
    const palette = registry.themeRegistry[id]
    assert.ok(css.includes(`${base}{color-scheme:light;--palette-background:${palette.light.background}`), `${id} light`)
    assert.ok(css.includes(`${base}[data-appearance="dark"]{color-scheme:dark;--palette-background:${palette.dark.background}`), `${id} dark`)
    assert.ok(css.includes(`@media (prefers-color-scheme:dark){${base}[data-appearance="system"]{color-scheme:dark;--palette-background:${palette.dark.background}`), `${id} system`)
    for (const appearance of ['light', 'dark']) {
      for (const [token, value] of Object.entries(palette[appearance])) assert.match(value, /^#[0-9a-f]{6}$/, `${id}/${appearance} ${token}`)
    }
  }
  assert.equal(registry.themeRegistry.blacklight.dark.background, '#000000', 'Blacklight Dark is pure black')
  // Only Crimson Dark separates its fill from its accent; every other palette fills with its accent unchanged.
  for (const id of ids) for (const appearance of ['light', 'dark']) {
    const palette = registry.resolvePalette(id, appearance)
    const separate = id === 'crimson' && appearance === 'dark'
    assert.equal(palette['primary-fill'] !== palette.primary, separate, `${id}/${appearance} primary-fill`)
  }
  assert.equal(registry.resolvePalette('crimson', 'dark')['primary-fill'], '#a6000b', 'the supplied deep red stays the fill')
  // Crimson Light has a red primary, so its destructive button is tonal; every other destructive button stays solid.
  for (const id of ids) for (const appearance of ['light', 'dark']) {
    const palette = registry.resolvePalette(id, appearance)
    const tonal = id === 'crimson' && appearance === 'light'
    assert.equal(palette['danger-fill'], tonal ? '#fde8e8' : palette.danger, `${id}/${appearance} danger-fill`)
    assert.equal(palette['on-danger'], tonal ? palette.danger : palette.background, `${id}/${appearance} on-danger`)
    assert.equal(palette['selected-foreground'], tonal ? palette.primary : palette.foreground, `${id}/${appearance} selected-foreground`)
  }
  const crimsonLight = registry.resolvePalette('crimson', 'light')
  assert.deepEqual([crimsonLight.primary, crimsonLight['primary-fill'], crimsonLight['on-primary']], ['#a6000b', '#a6000b', '#fafafa'])
  assert.deepEqual(ids.filter((id) => registry.isExperimentalTheme(id)), ['prism'])
  assert.ok(registry.isThemeId(registry.defaultThemeId))
  assert.doesNotMatch(css, /\.dark|\.light/, 'no class-based rules that need a script')
})

test('retired themes read as their replacement with the appearance mode kept, and can never be saved again', () => {
  assert.deepEqual(registry.retiredThemeIds, { afterglow: registry.defaultThemeId, marquee: 'crimson', 'liquid-glass': 'prism' })
  for (const [retired, replacement] of Object.entries(registry.retiredThemeIds)) {
    assert.equal(registry.isThemeId(retired), false, `${retired} is not selectable`)
    assert.ok(registry.isThemeId(replacement), `${retired} maps to a current theme`)
    for (const mode of registry.appearanceModes) {
      assert.deepEqual(registry.normalizeThemePreferences({ theme_id: retired, appearance_mode: mode }), { theme_id: replacement, appearance_mode: mode })
      assert.deepEqual(registry.parseAppearanceCookie(`v1:${alice}:${retired}:${mode}`), { userId: alice, preferences: { theme_id: replacement, appearance_mode: mode } })
    }
  }
  for (const unknown of ['sepia', 'catppuccin', 'constructor', '__proto__', 'hasOwnProperty', 42, null, undefined]) {
    assert.equal(registry.normalizeThemePreferences({ theme_id: unknown, appearance_mode: 'dark' }).theme_id, null, String(unknown))
  }
})

test('Prism material is scoped to its own theme and falls back to opaque surfaces', () => {
  const css = read('../../app/themes/prism.css').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.match(read('../../app/globals.css'), /@import "\.\/themes\/prism\.css";/)
  // Every style rule's selector list (inside or outside @media/@supports) must start each selector with the theme root.
  const rules = []
  const walk = (text) => {
    let depth = 0, start = 0
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '{') {
        if (depth === 0) {
          const prelude = text.slice(start, i).trim()
          const close = matchBrace(text, i)
          if (prelude.startsWith('@')) walk(text.slice(i + 1, close))
          else rules.push({ prelude, body: text.slice(i + 1, close) })
          i = close
          start = i + 1
          continue
        }
        depth++
      }
    }
  }
  const matchBrace = (text, open) => {
    let depth = 0
    for (let i = open; i < text.length; i++) {
      if (text[i] === '{') depth++
      else if (text[i] === '}' && --depth === 0) return i
    }
    throw new Error('unbalanced braces')
  }
  walk(css)
  assert.ok(rules.length > 15, `found ${rules.length} rules`)
  for (const { prelude } of rules) {
    for (const selector of prelude.split(/,(?![^()]*\))/)) {
      assert.match(selector.trim(), /^html\[data-color-theme="prism"\]/, selector.trim())
    }
  }
  // Theme-independent geometry and type (DESIGN.md §12.1): a theme may change colour, background, border colour,
  // shadow, opacity and backdrop filtering, never a font, size, radius, spacing, transform or layout property.
  // Only the decorative pseudo-elements (the fixed atmosphere and the dialog rim) position themselves.
  const geometry = /(^|[;\s])(font[\w-]*|letter-spacing|line-height|text-transform|border-radius|border-width|border-style|border|outline[\w-]*|width|height|min-[\w-]+|max-[\w-]+|padding[\w-]*|margin[\w-]*|gap|inset[\w-]*|top|right|bottom|left|transform|scale|translate|rotate|zoom|display|position|flex[\w-]*|grid[\w-]*|order|transition[\w-]*|animation[\w-]*)\s*:/
  for (const { prelude, body } of rules) {
    if (/::before$/.test(prelude.trim())) continue
    assert.doesNotMatch(body, geometry, `${prelude.trim()} sets a geometry or type property`)
  }
  assert.match(css, /@supports \(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)/, 'glass only where blur is supported')
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\), \(prefers-contrast: more\)/, 'opaque on request')
  assert.doesNotMatch(css, /@keyframes|animation\s*:|transition[^;]*(backdrop-)?filter/, 'nothing animates a filter')
  assert.match(css, /\[data-slot="dialog-content"\]:not\(\.show-poster-dialog\)/, 'the poster viewer keeps its fixed treatment')
  // Text must stay readable over any backdrop when the preferences are not reported (see the file header).
  const opacity = (name) => [...css.matchAll(new RegExp(`--glass-${name}-opacity: (\\d+)%`, 'g'))].map((m) => Number(m[1]))
  assert.ok(Math.min(...opacity('chrome')) >= 86 && Math.min(...opacity('overlay')) >= 92)
})

test('on-primary content always sits on the primary fill, never on the accent role', async () => {
  const { readdirSync } = await import('node:fs')
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir)
    return entry.isDirectory() ? walk(next) : /\.(tsx|css)$/.test(entry.name) ? [next] : []
  })
  const problems = []
  let pairs = 0
  for (const file of ['../../app/', '../../components/'].flatMap((dir) => walk(new URL(dir, import.meta.url)))) {
    const name = file.pathname.split('/show-tracker/').pop()
    const text = readFileSync(file, 'utf8')
    if (name.endsWith('.tsx')) {
      for (const [, , classes] of text.matchAll(/(["'`])((?:(?!\1)[^\n])*text-primary-foreground(?:(?!\1)[^\n])*)\1/g)) {
        pairs += 1
        if (!/bg-primary-fill\b/.test(classes)) problems.push(`${name}: ${classes.slice(0, 90)}`)
      }
    } else if (name !== 'app/globals.css') {
      for (const [rule] of text.matchAll(/[^{}]*\{[^{}]*\}/g)) {
        if (!/color:\s*var\(--primary-foreground\)/.test(rule)) continue
        pairs += 1
        if (!/background(-color)?:\s*var\(--primary-fill\)/.test(rule)) problems.push(`${name}: ${rule.trim().split('{')[0]}`)
      }
    }
  }
  assert.ok(pairs >= 12, `found ${pairs} on-primary pairings`)
  assert.deepEqual(problems, [])
})

test('a red text button hovers on a red tint, never on the selected fill where Crimson Dark reads 3.6:1', async () => {
  const { readdirSync } = await import('node:fs')
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir)
    return entry.isDirectory() ? walk(next) : /\.tsx$/.test(entry.name) ? [next] : []
  })
  const problems = []
  let found = 0
  for (const file of ['../../app/', '../../components/'].flatMap((dir) => walk(new URL(dir, import.meta.url)))) {
    for (const [tag] of readFileSync(file, 'utf8').matchAll(/<(?:Button|ActionButton|IconButton)\b(?:=>|[^>])*>/g)) {
      if (!/\btext-danger\b/.test(tag)) continue
      found += 1
      if (!/hover:bg-danger\//.test(tag) && !/\biconOnly\b/.test(tag)) problems.push(`${file.pathname.split('/show-tracker/').pop()}: ${tag.slice(0, 90)}`)
    }
  }
  // MAINT-19C moved the badge catalog's red Delete buttons into its overflow menu (destructive menu items); FC-048
  // (QA-016) moved the tracked-artist Stop tracking button into its row's menu the same way.
  assert.ok(found >= 6, `found ${found} red buttons`)
  assert.deepEqual(problems, [])
})

test('no stylesheet other than the Prism material keys anything on the colour theme', async () => {
  const { readdirSync } = await import('node:fs')
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir)
    return entry.isDirectory() ? walk(next) : /\.css$/.test(entry.name) ? [next] : []
  })
  const keyed = ['../../app/', '../../components/'].flatMap((dir) => walk(new URL(dir, import.meta.url)))
    .filter((file) => !file.pathname.endsWith('/app/themes/prism.css') && /data-color-theme/.test(readFileSync(file, 'utf8')))
  assert.deepEqual(keyed.map((file) => file.pathname.split('/show-tracker/').pop()), [])
})

test('appearance initialization has no bootstrap script, hidden body or suppressed hydration warning', () => {
  const layout = read('../../app/layout.tsx')
  assert.doesNotMatch(layout, /visibility|beforeInteractive|suppressHydrationWarning|<Script|themeBootstrapScript|initial-theme/)
  assert.match(layout, /data-color-theme=\{theme_id \?\? defaultThemeId\} data-appearance=\{appearance_mode\}/)
  assert.equal(registry.themeBootstrapScript, undefined)
  const provider = read('../../components/ThemeProvider.tsx')
  assert.doesNotMatch(provider, /classList|suppressHydrationWarning/)
  for (const file of ['../../app/globals.css', '../../components/ui/oauth-provider-button.css']) {
    assert.doesNotMatch(read(file), /(^|[\s,{])\.dark[\s{.:,]/m, `${file} still keys on the .dark class`)
  }
})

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

// --- MAINT-02 / SEC-022: the proxy keeps the cookie consistent with the session -----------------------------

/** Runs the real `updateSession` with a fake Supabase client. */
// `username`: 'cookie' sends the MAINT-01 onboarding marker for the session member (the gate is then skipped, as for
// any member who already chose a username); a string or null is what profiles.username holds when the gate reads it.
// `tokenSetup`: the token's profile_setup_complete flag; `setup`: the current user record's (B-63); `userError` fails
// that read. `getUserCalls` counts the user-record reads.
async function proxy({ path = '/shows', method = 'GET', userId = null, cookie = null, profile = { theme_id: 'crimson', appearance_mode: 'dark' }, profileError = null, refresh = false, sessionCookie = false, username = 'cookie', usernameError = null, tokenSetup = true, setup = true, userError = null }) {
  const queries = []
  let getUserCalls = 0
  globalThis.proxyTest = {
    createClient: (_url, _key, options) => ({
      auth: {
        getClaims: async () => {
          if (refresh) options.cookies.setAll([{ name: 'sb-refreshed', value: 'token', options: { path: '/' } }], { 'Cache-Control': 'private, no-store' })
          return { data: userId ? { claims: { sub: userId, amr: [{ method: 'password', timestamp: 1 }], user_metadata: tokenSetup ? { profile_setup_complete: true } : {} } } : null }
        },
        getUser: async () => {
          getUserCalls += 1
          if (userError) return { data: { user: null }, error: userError }
          return { data: { user: { id: userId, user_metadata: setup ? { profile_setup_complete: true } : {} } }, error: null }
        },
      },
      from: (table) => ({ select: (columns) => ({ eq: (column, value) => {
        queries.push([table, columns, column, value])
        if (columns === 'username') return { maybeSingle: async () => ({ data: usernameError ? null : { username }, error: usernameError }) }
        return { maybeSingle: async () => ({ data: profileError ? null : profile, error: profileError }) }
      } }) }),
    }),
  }
  const headers = new Headers()
  if (cookie) headers.set('cookie', `${cookieName}=${encodeURIComponent(cookie)}`)
  if (sessionCookie) headers.append('cookie', 'sb-session=abc')
  if (userId && username === 'cookie') headers.append('cookie', `st-username=v2:${userId}`)
  const response = await updateSession(new NextRequest('http://localhost' + path, { headers, method }))
  const set = response.headers.getSetCookie().map((c) => decodeURIComponent(c))
  return {
    response, queries, getUserCalls,
    appearanceSet: set.find((c) => c.startsWith(cookieName + '=')),
    forwarded: decodeURIComponent(response.headers.get('x-middleware-request-cookie') ?? ''),
    set,
  }
}
const aliceCrimson = `v1:${alice}:crimson:dark`

// --- MAINT-15 (DEC-273): guest-only authentication pages ------------------------------------------------------
const location = (result) => result.response.headers.get('location')
const invitation = 'a1'.repeat(32)

test('proxy: a signed-in member is sent Home from sign-in and sign-up before anything renders, never to a given address', async () => {
  for (const path of ['/auth/login', '/auth/login?next=%2Fshows', '/auth/login?next=https%3A%2F%2Fevil.example', '/auth/login?error=link_invalid_or_expired', '/auth/signup', '/auth/signup?token=', '/auth/signup?token=not-an-invitation']) {
    for (const method of ['GET', 'HEAD']) {
      const result = await proxy({ path, method, userId: alice, refresh: true })
      assert.equal(result.response.status, 307, path)
      assert.equal(location(result), 'http://localhost/', path)
      assert.equal(result.response.headers.get('cache-control'), 'private, no-store')
      assert.ok(result.set.some((c) => c.startsWith('sb-refreshed=')), 'a refreshed session cookie is kept')
    }
  }
})

test('proxy: recovery, invitations, callbacks, onboarding and the forms themselves stay reachable', async () => {
  for (const path of ['/auth/forgot-password', '/auth/reset-password', '/auth/verify-email?purpose=recovery', `/auth/signup?token=${invitation}`, '/auth/confirm?token_hash=x&type=recovery', '/auth/callback?code=x', '/auth/setup-profile', '/auth/username']) {
    const result = await proxy({ path, userId: alice, username: null })
    assert.equal(location(result), null, path)
  }
  // Sign-in, sign-up and sign-out are server actions posted to these pages.
  for (const path of ['/auth/login', '/auth/signup']) assert.equal(location(await proxy({ path, method: 'POST', userId: alice })), null, path)
  // Signed out, the pages render.
  for (const path of ['/auth/login', '/auth/signup', '/auth/forgot-password']) assert.equal(location(await proxy({ path })), null, path)
})

test('proxy: a session the Auth server no longer accepts gets the sign-in page, so there is no loop with Home', async () => {
  const revoked = await proxy({ path: '/auth/login', userId: alice, userError: { message: 'session_not_found' } })
  assert.equal(location(revoked), null)
  assert.equal(revoked.getUserCalls, 1)
  const elsewhere = await proxy({ path: '/shows', userId: alice })
  assert.equal(elsewhere.getUserCalls, 0, 'other pages cost no extra Auth request')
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

// --- MAINT-01: username onboarding gate -----------------------------------------------------------------------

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
  const action = await proxy({ path: '/my-profile/settings', method: 'POST', userId: alice, username: null })
  assert.notEqual(action.response.status, 307, 'a server action POST is not redirected')
  const outage = await proxy({ userId: alice, username: null, usernameError: { message: 'outage' } })
  assert.notEqual(outage.response.status, 307, 'a failed read does not lock members out')
  assert.ok(!outage.set.some((c) => c.startsWith('st-username=v2')), 'and nothing is remembered')
  const signedOut = await proxy({ path: '/shows' })
  assert.match(signedOut.response.headers.get('location') ?? '', /\/auth\/login/, 'no session still goes to sign in, not onboarding')
})

// --- B-63: unfinished profile setup is gated on any page, not only at sign-in ------------------------------------

test('proxy (B-63): unfinished profile setup sends a typed Recap URL to setup, keeping the destination', async () => {
  for (const path of ['/my-profile/recap', '/shows', '/', '/my-profile/recap?year=2025']) {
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
  const { response, set, getUserCalls } = await proxy({ path: '/my-profile/recap', userId: alice, username: 'alice_fixture', tokenSetup: false, setup: true })
  assert.equal(response.status, 200)
  assert.equal(getUserCalls, 1)
  assert.ok(set.some((c) => c.startsWith(`st-username=v2:${alice};`)), 'remembered, so the next page needs no read')
  const fresh = await proxy({ path: '/my-profile/recap', userId: alice, username: 'alice_fixture' })
  assert.equal(fresh.response.status, 200)
  assert.equal(fresh.getUserCalls, 0, 'a token that shows finished setup needs no user read')
})

test('proxy (B-63): setup and sign-out stay reachable, a remembered account is not re-read, and an outage does not lock out', async () => {
  for (const path of ['/auth/setup-profile', '/auth/username', '/auth/callback', '/api/recap']) {
    const result = await proxy({ path, userId: alice, username: 'alice_fixture', tokenSetup: false, setup: false })
    assert.notEqual(result.response.status, 307, path)
    assert.equal(result.getUserCalls, 0, path + ' is never gated')
  }
  const signOut = await proxy({ path: '/my-profile', method: 'POST', userId: alice, username: 'alice_fixture', tokenSetup: false, setup: false })
  assert.notEqual(signOut.response.status, 307, 'the sign-out server action (a POST) is never redirected')
  const remembered = await proxy({ path: '/my-profile/recap', userId: alice, tokenSetup: false, setup: false })
  assert.equal(remembered.response.status, 200, 'a v2 marker for this account already recorded finished setup')
  assert.equal(remembered.getUserCalls, 0)
  const outage = await proxy({ path: '/my-profile/recap', userId: alice, username: 'alice_fixture', tokenSetup: false, userError: { message: 'outage' } })
  assert.notEqual(outage.response.status, 307, 'a failed user read does not gate')
  assert.ok(!outage.set.some((c) => c.startsWith('st-username=')), 'and nothing is remembered')
  const oldMarker = await proxy({ path: '/my-profile/recap', userId: alice, username: null, cookie: null, tokenSetup: false, setup: false })
  assert.equal(new URL(oldMarker.response.headers.get('location')).pathname, '/auth/setup-profile', 'setup before username')
})

test('B-63: the marker is set only once setup has finished, wherever a username is saved', () => {
  const setupAction = read('../../app/auth/setup-profile/actions.ts')
  const markerAt = setupAction.indexOf('usernameGateCookie(')
  assert.ok(markerAt > setupAction.indexOf('{ profile_setup_complete: true, appearance_step: true }'), 'setup sets the marker after recording completion')
  for (const file of ['../../app/auth/username/actions.ts', '../../app/api/profile/username/route.ts']) {
    assert.match(read(file), /isProfileSetupComplete\(/, file)
  }
})

// --- MAINT-04: Eastern administrative timestamps ------------------------------------------------------------

const eastern = (value, fallback) => formatAdminTimestamp(value, fallback).replace(/ /g, ' ')

test('administrative timestamps show America/New_York with EST in winter and EDT in summer', () => {
  assert.equal(eastern('2026-01-15T14:30:00Z'), 'Jan 15, 2026, 9:30 AM EST')
  assert.equal(eastern('2026-07-15T14:30:00Z'), 'Jul 15, 2026, 10:30 AM EDT')
  assert.equal(eastern(new Date('2026-07-15T14:30:00Z')), 'Jul 15, 2026, 10:30 AM EDT')
})

test('a UTC instant on the next UTC day shows its Eastern calendar date', () => {
  assert.equal(eastern('2026-07-04T01:15:00Z'), 'Jul 3, 2026, 9:15 PM EDT')
  assert.equal(eastern('2026-01-01T03:00:00Z'), 'Dec 31, 2025, 10:00 PM EST')
})

test('daylight-saving transitions switch the label at the right instant and repeat the fall-back hour', () => {
  assert.equal(eastern('2026-03-08T06:59:00Z'), 'Mar 8, 2026, 1:59 AM EST')
  assert.equal(eastern('2026-03-08T07:00:00Z'), 'Mar 8, 2026, 3:00 AM EDT')
  assert.equal(eastern('2026-11-01T05:30:00Z'), 'Nov 1, 2026, 1:30 AM EDT')
  assert.equal(eastern('2026-11-01T06:30:00Z'), 'Nov 1, 2026, 1:30 AM EST')
})

test('missing or invalid timestamps return the fallback instead of throwing', () => {
  for (const value of [null, undefined, '', 'not a date', new Date('x')]) assert.equal(formatAdminTimestamp(value), 'Unknown')
  assert.equal(formatAdminTimestamp(null, '—'), '—')
})

test('every administrative timestamp uses the shared helper; stored values and date-only conventions are untouched', () => {
  for (const file of ['../../app/my-profile/settings/registration/RegistrationForm.tsx', '../../app/my-profile/settings/registration/RegistrationMembers.tsx',
    '../../app/my-profile/invitations/admin/InvitationsAdmin.tsx']) {
    const source = read(file)
    assert.match(source, /formatAdminTimestamp/, file)
    assert.doesNotMatch(source, /timeZone: 'UTC'|Intl\.DateTimeFormat|toLocale(Date|Time)?String/, file)
    assert.match(source, /<time dateTime=\{/, `${file} keeps the machine-readable instant`)
  }
  assert.match(read('../../lib/admin-time.ts'), /timeZone: ADMIN_TIME_ZONE/, 'the helper converts for display only')
  assert.match(read('../../lib/time.ts'), /America\/New_York/, 'event time conventions are unchanged')
})

// --- MAINT-05: shared account menu --------------------------------------------------------------------------

test('the account menu replaces the direct Settings link in the shared global navigation header only', () => {
  const menu = read('../../components/AccountMenu.tsx')
  assert.deepEqual([...menu.matchAll(/<(?:User|Settings|Palette|LogOut) aria-hidden="true" \/>([A-Za-z ]+?)(?:<|\{)/g)].map((m) => m[1].trim()).sort(), ['Appearance', 'My profile', 'Settings'])
  assert.match(menu, /href="\/my-profile"/)
  assert.match(menu, /href=\{settingsHref\('appearance'\)\}/)
  assert.match(menu, /useActionState\(/)
  assert.match(menu, /requestUnsavedExitDecision\(\)/)
  assert.match(menu, /await signOut\(\)/)
  assert.doesNotMatch(menu, /DropdownMenuSub|SegmentedControl|AppearancePicker|is_admin|Light|Dark/)
  const nav = read('../../components/AppNavigation.tsx')
  assert.match(nav, /<AccountMenu/)
  assert.doesNotMatch(nav, /Profile settings/, 'AppNavigation no longer links straight to Settings')
  for (const file of ['../../components/home/HomeDashboard.tsx', '../../app/shows/page.tsx', '../../app/music/page.tsx', '../../components/ui/page-title-bar.tsx', '../../components/ProfileTabs.tsx']) {
    assert.doesNotMatch(read(file), /AccountMenu/, `${file}: no duplicate account menu in page headers`)
  }
  assert.match(read('../../components/settings/SettingsWorkspace.tsx'), /<section aria-labelledby="appearance-heading">/)
})

test('the account menu is non-modal so opening it keeps the document scrollbar and does not shift the layout', () => {
  assert.match(read('../../components/AccountMenu.tsx'), /<DropdownMenu modal=\{false\}(?:\s|>)/)
  // Scoped to this instance: the shared wrapper and the other menus keep Radix's default behaviour, and no
  // scrollbar-compensation CSS is involved.
  assert.doesNotMatch(read('../../components/ui/dropdown-menu.tsx'), /modal/)
  for (const file of ['../../components/ShowActions.tsx', '../../components/MerchCard.tsx']) {
    assert.doesNotMatch(read(file), /modal=\{false\}/, file)
  }
  assert.doesNotMatch(read('../../app/globals.css'), /scrollbar-gutter|data-scroll-locked/)
})
