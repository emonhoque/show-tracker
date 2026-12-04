import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { act, Children, createElement, isValidElement, useState } from 'react'
import { createPortal } from 'react-dom'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import ts from 'typescript'

// Run the actual route handlers and PostgREST client, with a local HTTP double.
// Stub session lookup and integrations unrelated to the assertions.
const root = new URL('../', import.meta.url)
const show = '10000000-0000-4000-8000-000000000001'
const member = '20000000-0000-4000-8000-000000000002'
let handleRequest
const client = createClient('http://localhost:54321', 'fixture-key', {
  global: { fetch: (url, init) => handleRequest(new URL(url), init) },
})
globalThis.routeTestSession = { supabase: client, user: { id: member } }
const stubs = {
  '@/lib/supabase/server': `
    export const getAuthenticatedUser = async () => globalThis.routeTestSession
    export const createSupabaseServerClient = async () => globalThis.routeTestSession.supabase
  `,
  '@/lib/auth/claims': 'export const claimLegacyIdentities = async () => {}',
  '@/lib/badges': 'export const evaluateAndUnlockBadges = async () => {}',
  '@/lib/db': 'export const supabase = { from() { throw Error("Unexpected privileged query") } }',
  '@/lib/supabase/admin': `
    export const createSupabaseAdminClient = () => {
      if (globalThis.routeTestAdminClient) return globalThis.routeTestAdminClient
      throw Error("Unexpected admin client")
    }
  `,
  '@/lib/discord': 'export const discordService = {}',
  '@/components/ui/toast': 'export const useToast = () => ({ showToast() {} })',
  '@/components/ShowPoster': 'export const ShowPoster = () => globalThis.routeTestCardControls.poster',
  '@/components/ShowActions': 'export const ShowActions = () => globalThis.routeTestCardControls.actions',
  '@vercel/blob': `
    export const put = (...args) => globalThis.routeTestBlob.put(...args)
    export const del = (...args) => globalThis.routeTestBlob.del(...args)
  `,
  'server-only': '',
  'next/navigation': 'export function redirect(path) { throw new Error(path) }',
  'next/headers': 'export const cookies = async () => ({ set() {} }); export const headers = async () => new Headers({ origin: "http://localhost" })',
  'next/image': `import imageModule from ${JSON.stringify(new URL('node_modules/next/image.js', root).href)};
    export default imageModule.default`,
  './oauth-provider-button.css': '',
}
const tsxModules = [
  'components/ShowCard.tsx',
  'components/ShowLineup.tsx',
  'components/ShowRsvp.tsx',
  'components/ShowAttendance.tsx',
  'components/MemberIdentity.tsx',
  'components/ui/avatar.tsx',
  'components/ui/button.tsx',
  'components/ui/dialog.tsx',
  'components/ui/oauth-provider-button.tsx',
].map(path => new URL(path, root).href)
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    }
    if (specifier.startsWith('@/')) {
      const path = new URL(specifier.slice(2), root).href
      return next(tsxModules.includes(path + '.tsx') ? path + '.tsx' : path + '.ts', context)
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    if (!tsxModules.includes(url)) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
    })
    return { shortCircuit: true, format: 'module', source: outputText }
  },
})
const { POST } = await import('../app/api/rsvp/route.ts')
const { POST: removeRsvp } = await import('../app/api/rsvp/remove/route.ts')
const { ShowRsvp } = await import('../components/ShowRsvp.tsx')
const { ShowAttendance } = await import('../components/ShowAttendance.tsx')
const { MemberIdentity } = await import('../components/MemberIdentity.tsx')
const { matchesAttendance, memberIdentityKey } = await import('../lib/rsvp-attendance.ts')
const kitData = await import('../app/dev/ui-kit/kit-data.ts')
const { GET: getUpcomingShows } = await import('../app/api/shows/upcoming/route.ts')
const { OAuthProviderButton } = await import('../components/ui/oauth-provider-button.tsx')
const { ShowCard } = await import('../components/ShowCard.tsx')
const merch = await import('../app/api/merch/[id]/route.ts')
const { PUT } = merch
const calendar = await import('../app/api/calendar/export/[id]/route.ts')
const costs = await import('../app/api/costs/[costId]/route.ts')
const showCosts = await import('../app/api/shows/[id]/costs/route.ts')
const showDetail = await import('../app/api/shows/[id]/route.ts')
const duplicateShow = await import('../app/api/shows/[id]/duplicate/route.ts')
const artist = await import('../app/api/artists/[id]/route.ts')
const rsvps = await import('../app/api/rsvps/[show_id]/route.ts')
const { saveProfile } = await import('../app/auth/setup-profile/actions.ts')
const { getGoogleAvatar } = await import('../lib/auth/google-avatar.ts')
const { profileSetupDestination } = await import('../lib/auth/onboarding.ts')
const { GET: confirmEmail } = await import('../app/auth/confirm/route.ts')
const { GET: callback } = await import('../app/auth/callback/route.ts')
const { login, signOut, signup, startOAuth, forgotPassword } = await import('../app/auth/actions.ts')
const { saveRegistrationMode, loadMembersForSearch } = await import('../app/my-profile/settings/registration/actions.ts')
const { matchesSearch } = await import('../lib/search.ts')
const preferences = await import('../app/api/profile/preferences/route.ts')
const profileAvatar = await import('../app/api/profile/avatar/route.ts')
const profileRoute = await import('../app/api/profile/route.ts')
const { GET: getPastShows } = await import('../app/api/shows/past/route.ts')
const badgeAdmin = await import('../app/api/badges/admin/route.ts')
const invitationAdmin = await import('../app/api/invitations/admin/route.ts')
const invitationRevoke = await import('../app/api/invitations/admin/[id]/route.ts')
const legacySearch = await import('../app/api/legacy-identities/admin/route.ts')
const legacyMappings = await import('../app/api/invitations/admin/[id]/legacy-identities/route.ts')
const legacyRemoval = await import('../app/api/invitations/admin/[id]/legacy-identities/[legacyIdentityId]/route.ts')
const { NextRequest } = await import('next/server')
function request(method, body) {
  return new Request('http://localhost', { method, body: JSON.stringify(body) })
}
const identity = (displayName, userId = null, avatarUrl = null) => ({ userId, displayName, avatarUrl })
const uuid = (n) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('shared RSVP controls select, change, and clear by pressing the same option again', () => {
  let status = null
  let controls
  function findButtons(children) {
    Children.forEach(children, (child) => {
      if (!isValidElement(child)) return
      if (child.props['data-status']) controls.push(child.props)
      findButtons(child.props.children)
    })
  }
  function render(isPast = false, loading = false) {
    controls = []
    return renderToStaticMarkup(createElement(function Specimen() {
      const element = ShowRsvp({ isPast, status, loading, onChange: (next) => { status = next } })
      findButtons(element)
      return element
    }))
  }
  for (const [choice, expected] of [
    ['going', 'going'], ['going', null], ['going', 'going'], ['maybe', 'maybe'],
    ['maybe', null], ['not_going', 'not_going'], ['not_going', null],
  ]) {
    const markup = render()
    assert.match(markup, /Select the active response again to clear it/)
    assert.doesNotMatch(markup, /Clear RSVP|Clear attendance/)
    assert.equal(controls.length, 3)
    assert.deepEqual(controls.filter((button) => button['aria-pressed']).map((button) => button['data-status']),
      status === null ? [] : [status])
    controls.find((button) => button['data-status'] === choice).onClick()
    assert.equal(status, expected)
  }
  render(false, true)
  assert.ok(controls.every((button) => button.disabled))
  render(true)
  assert.equal(controls.length, 1)
  controls[0].onClick()
  render(true)
  assert.equal(controls[0]['aria-pressed'], true)
  controls[0].onClick()
  assert.equal(status, null)
})

test('Compact ShowCard handles bubbled clicks inside the actual Radix tab panel', async (t) => {
  const dom = new JSDOM('<div id="root"></div><div id="portal"></div><p id="outside">Outside text</p>', {
    url: 'http://localhost/shows', pretendToBeVisual: true,
  })
  const { window } = dom
  const { document } = window
  const globals = {
    window, document, Element: window.Element, IS_REACT_ACT_ENVIRONMENT: true,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  }
  const originals = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true })
  }

  const { createRoot } = await import('react-dom/client')
  const { Root: Tabs, Content: TabsContent } = await import('@radix-ui/react-tabs')
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(() => root.unmount())
    delete globalThis.routeTestCardControls
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
    window.close()
  })

  const actionLog = []
  globalThis.routeTestCardControls = {
    poster: createElement('button', { 'aria-label': 'View poster', onClick: () => actionLog.push('poster') }),
    actions: createElement('div', { className: 'show-actions' },
      createElement('button', { key: 'share', onClick: () => actionLog.push('share') }, 'Share'),
      createPortal(createElement('div', { onClick: () => actionLog.push('portal') }, 'Portaled content'),
        document.getElementById('portal'), 'portal'),
    ),
  }
  const saveRsvp = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/rsvp/remove')
    assert.equal(options.method, 'POST')
    return new Response(null, { status: 204 })
  })

  function Fixture({ compact }) {
    const [status, setStatus] = useState('going')
    return createElement(Tabs, { defaultValue: 'upcoming' },
      createElement(TabsContent, { value: 'upcoming' },
        createElement(ShowCard, {
          compact, isPast: false, rsvps: { going: [identity('Alex', uuid(1)), identity('Sam', uuid(2))], maybe: [], not_going: [] },
          onRSVPUpdate: setStatus,
          show: {
            id: show, myStatus: status, title: 'Example Show', venue: 'Example Venue', city: 'Example City',
            date_time: '2030-01-01T00:00:00.000Z', time_local: '19:00',
            show_artists: [{ artist: 'Example Artist', position: 'Headliner', spotify_url: '#artist' }],
          },
        })))
  }

  await act(() => root.render(createElement(Fixture, { compact: true })))
  const card = document.querySelector('article')
  assert.equal(card.closest('[role="tabpanel"]').getAttribute('tabindex'), '0')
  const chevron = card.querySelector('.show-expand')
  const click = (node, detail = 1) => act(async () => {
    node.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail }))
  })
  const assertExpanded = expanded => {
    assert.equal(card.hasAttribute('data-collapsed'), !expanded)
    assert.equal(chevron.getAttribute('aria-expanded'), String(expanded))
    assert.equal(Boolean(card.querySelector('.show-lineup')), expanded)
  }

  for (const surface of [
    card, card.querySelector('.show-info'), card.querySelector('.show-title'), card.querySelector('time'),
    card.querySelector('.show-venue'), card.querySelector('.show-attendance-label'),
    card.querySelector('.show-attendance-members'), card.querySelector('[data-slot="member-identity"]'),
    card.querySelector('[data-slot="member-identity"] > span:last-child'), card.querySelector('[data-slot="avatar"]'),
  ]) {
    assertExpanded(false)
    await click(surface)
    assertExpanded(true)
    await click(surface)
    assertExpanded(false)
  }

  // A keyboard-generated button click has no pointer click count.
  await click(chevron.querySelector('svg'), 0)
  assertExpanded(true)
  for (const control of [
    card.querySelector('[aria-label="View poster"]'),
    card.querySelector('.show-lineup a > span'),
    card.querySelector('.show-actions button'),
    document.querySelector('#portal > div'),
    card.querySelector('[data-status="going"]'),
  ]) {
    await click(control)
    assertExpanded(true)
  }
  assert.deepEqual(actionLog, ['poster', 'share', 'portal'])
  assert.equal(saveRsvp.mock.callCount(), 1)
  assert.equal(card.querySelector('[data-status="going"]').getAttribute('aria-pressed'), 'false')

  const selection = document.getSelection()
  selection.selectAllChildren(card.querySelector('.show-title'))
  await click(card.querySelector('.show-title'))
  assertExpanded(true)
  assert.equal(selection.toString(), 'Example Show')
  selection.selectAllChildren(document.getElementById('outside'))
  await click(card)
  assertExpanded(false)
  selection.removeAllRanges()
  await click(chevron, 0)
  assertExpanded(true)
  await click(chevron, 0)
  assertExpanded(false)

  await act(() => root.render(createElement(Fixture, { compact: false })))
  await click(card.querySelector('.show-title'))
  assert.equal(card.hasAttribute('data-collapsed'), false)
  assert.equal(card.querySelector('.show-expand'), null)
})

test('attendance shows status and count on their own line above inline avatar and name pairs', () => {
  const rsvps = {
    going: [identity('Alex', uuid(1), 'https://example.test/alex.webp'), identity('Sam', uuid(2))],
    maybe: [identity('Jordan', uuid(3))],
    not_going: [],
  }
  for (const [variant, size] of [['compact', 22], ['detailed', 26]]) {
    const html = renderToStaticMarkup(createElement(ShowAttendance, { variant, isPast: false, rsvps }))
    assert.match(html, new RegExp(`data-variant="${variant}"`))
    assert.match(html, /show-attendance-label[^>]*>Going \(2\)<\/span><ul/)
    assert.match(html, /show-attendance-label[^>]*>Maybe \(1\)<\/span><ul/)
    assert.doesNotMatch(html, /Not Going/)
    assert.doesNotMatch(html, /Community attendance|show-attendance-summary/)
    assert.equal(html.split('data-slot="member-identity"').length - 1, 3)
    assert.equal(html.split(`--avatar-size:${size}px`).length - 1, 3)
    assert.match(html, /<img alt=""[^>]*src="https:\/\/example\.test\/alex\.webp"/)
    // Initials replace a missing photo, and avatars stay decorative beside the visible name.
    assert.match(html, /aria-hidden="true"[^>]*data-slot="avatar"[^>]*>S<\/span><span[^>]*>Sam<\/span>/)
    assert.doesNotMatch(html, /<a |<button|border/)
  }
  const past = renderToStaticMarkup(createElement(ShowAttendance, { variant: 'detailed', isPast: true, rsvps }))
  assert.match(past, /Went \(2\)/)
  assert.match(past, /aria-label="Attendance"/)
  for (const [isPast, text] of [[false, 'No responses yet'], [true, 'No attendance recorded']]) {
    const empty = renderToStaticMarkup(createElement(ShowAttendance, {
      variant: 'compact', isPast, rsvps: { going: [], maybe: [], not_going: [] },
    }))
    assert.match(empty, new RegExp(text))
    assert.doesNotMatch(empty, /member-identity/)
  }
})

test('members with the same display name stay separate people in attendance', () => {
  const rsvps = {
    going: [identity('Sam', uuid(1), 'https://example.test/one.webp'), identity('Sam', uuid(2)), identity('Sam')],
    maybe: [], not_going: [],
  }
  const html = renderToStaticMarkup(createElement(ShowAttendance, { variant: 'detailed', isPast: false, rsvps }))
  assert.match(html, /Going \(3\)/)
  assert.equal(html.split('data-slot="member-identity"').length - 1, 3)
  assert.equal(new Set(rsvps.going.map(memberIdentityKey)).size, 3)
})

test('member identity renders a clipped circular photo, or initials when it is missing, unsafe, or fails', async () => {
  const photo = identity('Long Display Name With Several Words', uuid(1), 'https://example.test/photo.webp')
  const html = renderToStaticMarkup(createElement(MemberIdentity, { member: photo }))
  assert.match(html, /overflow-hidden rounded-full/)
  assert.match(html, /size-\[var\(--avatar-size\)\]/)
  assert.match(html, /object-cover/)
  assert.match(html, /Long Display Name With Several Words<\/span>/)
  for (const avatarUrl of [null, '', 'http://example.test/plain.png', '//example.test/protocol-relative.png', 'javascript:alert(1)']) {
    const fallback = renderToStaticMarkup(createElement(MemberIdentity, { member: identity('élan vital', null, avatarUrl) }))
    assert.doesNotMatch(fallback, /<img/)
    assert.match(fallback, />ÉV<\/span>/)
  }
  assert.match(renderToStaticMarkup(createElement(MemberIdentity, { member: identity('   ') })), />\?<\/span>/)

  // A photo that fails to load falls back to initials.
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  const saved = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true })
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true })
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root'))
  try {
    await act(() => root.render(createElement(MemberIdentity, { member: identity('Sam', uuid(1), 'https://example.test/broken.webp') })))
    const img = dom.window.document.querySelector('img')
    assert.ok(img)
    await act(async () => { img.dispatchEvent(new dom.window.Event('error')) })
    assert.equal(dom.window.document.querySelector('img'), null)
    assert.equal(dom.window.document.querySelector('[data-slot="avatar"]').textContent, 'S')
  } finally {
    await act(() => root.unmount())
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
    dom.window.close()
  }
})

test('group RSVP filters match by member UUID, so duplicate display names never merge', () => {
  const first = identity('Sam', uuid(1)), second = identity('Sam', uuid(2)), legacy = identity('Sam')
  const showA = { going: [first], maybe: [second], not_going: [] }
  const showB = { going: [legacy], maybe: [], not_going: [first] }
  const all = new Set(['all']), going = new Set(['going']), none = new Set()
  const only = (...people) => new Set(people.map(memberIdentityKey))

  assert.equal(matchesAttendance(showA, all, none), true)
  assert.equal(matchesAttendance({ going: [], maybe: [], not_going: [] }, all, none), true)
  assert.equal(matchesAttendance({ going: [], maybe: [], not_going: [] }, going, none), false)
  assert.equal(matchesAttendance(showA, going, only(first)), true)
  assert.equal(matchesAttendance(showA, going, only(second)), false)
  assert.equal(matchesAttendance(showA, all, only(second)), true)
  assert.equal(matchesAttendance(showB, going, only(first)), false)
  assert.equal(matchesAttendance(showB, going, only(legacy)), true)
  assert.equal(matchesAttendance(showB, all, only(first)), true)
  assert.equal(matchesAttendance(showA, going, only(first, second)), false)
  assert.equal(matchesAttendance(showA, new Set(['going', 'maybe']), only(first, second)), true)
  assert.notEqual(memberIdentityKey(first), memberIdentityKey(legacy))
})

test('attendance feeds resolve every member identity with one restricted profile lookup', async () => {
  const showTwo = '10000000-0000-4000-8000-000000000009'
  const claimed = uuid(1), duplicate = uuid(2), other = uuid(3)
  const photo = 'https://example.test/current.webp'
  let profileRequests = 0
  handleRequest = (url, init) => {
    assert.equal(init.method, 'GET')
    if (url.pathname === '/rest/v1/shows') {
      return Response.json([
        { id: show, title: 'One', rsvps: [
          { user_id: claimed, name: 'historical claimed name', status: 'going' },
          { user_id: duplicate, name: null, status: 'going' },
          { user_id: null, name: 'legacy member', status: 'maybe' },
          { user_id: member, name: null, status: 'not_going' },
        ] },
        { id: showTwo, title: 'Two', rsvps: [
          { user_id: claimed, name: null, status: 'maybe' },
          { user_id: other, name: null, status: 'going' },
          { user_id: null, name: 'legacy member', status: 'going' },
        ] },
        { id: '10000000-0000-4000-8000-000000000010', title: 'Empty', rsvps: [] },
      ])
    }
    assert.equal(url.pathname, '/rest/v1/profiles')
    profileRequests++
    // Only the attendance fields are requested, for the distinct UUIDs of every show at once.
    assert.equal(url.searchParams.get('select'), 'id,display_name,avatar_url')
    assert.deepEqual(url.searchParams.get('id').match(/^in\.\((.*)\)$/)[1].split(',').sort(),
      [claimed, duplicate, member, other].sort())
    // Even if the database returned more, none of it reaches the response.
    return Response.json([
      { id: claimed, display_name: 'Sam', avatar_url: photo, email: 'leak@example.test', is_admin: true, theme_id: 'x' },
      { id: duplicate, display_name: 'Sam', avatar_url: null, email: 'leak@example.test' },
      { id: member, display_name: 'Viewer', avatar_url: null },
      { id: other, display_name: 'Pat', avatar_url: null },
    ])
  }
  const response = await getUpcomingShows()
  assert.equal(response.status, 200)
  assert.equal(profileRequests, 1)
  const shows = await response.json()
  assert.deepEqual(shows[0].rsvps, {
    going: [identity('Sam', claimed, photo), identity('Sam', duplicate)],
    maybe: [identity('Legacy Member')],
    not_going: [identity('Viewer', member)],
  })
  assert.equal(shows[0].myStatus, 'not_going')
  assert.deepEqual(shows[1].rsvps, {
    going: [identity('Pat', other), identity('Legacy Member')],
    maybe: [identity('Sam', claimed, photo)],
    not_going: [],
  })
  assert.equal(shows[1].myStatus, null)
  assert.deepEqual(shows[2].rsvps, { going: [], maybe: [], not_going: [] })
  const text = JSON.stringify(shows)
  assert.doesNotMatch(text, /leak@example|is_admin|theme_id|historical claimed name/)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
})

test('UI Kit attendance fixtures are synthetic and cover each presentation case', () => {
  const { syntheticAttendanceScenarios: scenarios, syntheticAttendees } = kitData
  const members = scenarios.flatMap(({ rsvps }) => Object.values(rsvps).flat())
  assert.ok(members.some((m) => m.userId && m.avatarUrl?.startsWith('/dev-ui-kit/')), 'claimed member with a photo')
  assert.ok(members.some((m) => m.userId && !m.avatarUrl), 'initials fallback')
  assert.ok(members.some((m) => !m.userId), 'unclaimed legacy identity')
  assert.ok(members.some((m) => m.displayName.length > 30), 'long display name')
  assert.ok(scenarios.some(({ rsvps }) => rsvps.going.length >= 10), 'large group')
  assert.ok(scenarios.some(({ rsvps }) => Object.values(rsvps).every((group) => group.length === 0)), 'no responses')
  assert.ok(scenarios.some(({ isPast }) => isPast), 'past show')
  const names = members.filter((m) => m.userId).map((m) => m.displayName)
  assert.ok(new Set(names.filter((name, i) => names.indexOf(name) !== i)).size > 0, 'duplicate display names')
  // Duplicate names are distinct identities, and nothing outside the local synthetic assets is referenced.
  assert.equal(new Set(syntheticAttendees.map(memberIdentityKey)).size, syntheticAttendees.length)
  for (const { avatarUrl } of members) assert.ok(avatarUrl === null || /^\/dev-ui-kit\/avatar-\d\.svg$/.test(avatarUrl))
  assert.doesNotMatch(JSON.stringify(members), /@|https?:\/\//)
})

test('attendance feeds skip the profile lookup when no response belongs to a member', async () => {
  handleRequest = (url) => {
    assert.equal(url.pathname, '/rest/v1/shows')
    return Response.json([{ id: show, rsvps: [{ user_id: null, name: 'legacy member', status: 'going' }] }])
  }
  const [only] = await (await getUpcomingShows()).json()
  assert.deepEqual(only.rsvps.going, [identity('Legacy Member')])
})

test('OAuth controls render named submit buttons with decorative provider marks', () => {
  for (const [provider, label] of [['google', 'Sign in with Google'], ['discord', 'Continue with Discord']]) {
    const markup = renderToStaticMarkup(createElement(OAuthProviderButton, { provider, disabled: true }))
    assert.match(markup, /<button[^>]*type="submit"[^>]*name="provider"/)
    assert.match(markup, new RegExp(`<button[^>]*value="${provider}"[^>]*>`))
    assert.match(markup, /<button[^>]*disabled=""/)
    assert.match(markup, new RegExp(`<img[^>]*alt=""[^>]*src="/${provider}\\.svg"`))
    assert.ok(markup.includes(`<span>${label}</span>`))
  }
})

test('clearing an RSVP deletes the session owner row and reports a failed delete', async (t) => {
  t.mock.method(console, 'error', () => {})
  let rows = [member, show]
  let fail = true
  handleRequest = (url, init) => {
    assert.equal(url.pathname, '/rest/v1/rsvps')
    assert.equal(init.method, 'DELETE')
    assert.equal(url.searchParams.get('show_id'), 'eq.' + show)
    assert.equal(url.searchParams.get('user_id'), 'eq.' + member)
    if (fail) return Response.json({ code: 'fixture', message: 'Delete failed' }, { status: 400 })
    rows = rows.filter((owner) => owner !== member)
    return new Response(null, { status: 204 })
  }
  const clear = () => removeRsvp(request('POST', { show_id: show, user_id: show }))
  assert.equal((await clear()).status, 500)
  assert.deepEqual(rows, [member, show])
  fail = false
  assert.equal((await clear()).status, 200)
  assert.deepEqual(rows, [show])
})

test('RSVP insert and repeat write use the session owner and only update granted columns', async () => {
  let saved
  const writes = []
  handleRequest = (url, init) => {
    if (url.pathname.endsWith('/shows')) return Response.json({ date_time: '2099-01-01T00:00:00Z' })
    assert.equal(url.pathname, '/rest/v1/rsvps')
    const body = JSON.parse(init.body)
    writes.push(init.method)
    if (init.method === 'POST') {
      assert.match(init.headers.get('prefer'), /resolution=ignore-duplicates/)
      assert.equal(url.searchParams.get('on_conflict'), 'show_id,user_id')
      assert.equal(body.user_id, member)
      assert.equal(body.show_id, show)
      if (saved) return Response.json([])
      saved = { ...body, id: 'fixture-rsvp' }
    } else {
      assert.equal(url.searchParams.get('user_id'), 'eq.' + member)
      assert.equal(url.searchParams.get('show_id'), 'eq.' + show)
      assert.deepEqual(Object.keys(body).sort(), ['status', 'updated_at'])
      Object.assign(saved, body)
    }
    return Response.json([saved])
  }
  for (const status of ['going', 'maybe']) {
    const response = await POST(request('POST', { show_id: show, user_id: 'other', status }))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).status, status)
  }
  assert.deepEqual(writes, ['POST', 'POST', 'PATCH'])
})

test('merchandise update of a missing or RLS-hidden row returns 404', async () => {
  let writes = 0
  handleRequest = (url, init) => {
    assert.equal(init.method, 'PATCH')
    assert.equal(url.pathname, '/rest/v1/merch_items')
    assert.equal(url.searchParams.get('id'), 'eq.' + show)
    writes++
    // PostgREST rejects a singular-object request when no row is visible.
    if (init.headers.get('accept') === 'application/vnd.pgrst.object+json') {
      return Response.json({ code: 'PGRST116' }, { status: 406 })
    }
    return Response.json([])
  }
  const response = await PUT(request('PUT', {
    artist_name: 'Fixture artist', name: 'Fixture shirt', category: 'shirt', quantity: 1,
  }), { params: Promise.resolve({ id: show }) })
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), { error: 'Item not found' })
  assert.equal(writes, 1)
})

test('malformed UUIDs are rejected before route data access', async () => {
  handleRequest = () => assert.fail('Invalid route ID reached PostgREST')
  const routes = [
    [calendar, 'id', ['GET']],
    [costs, 'costId', ['PATCH', 'DELETE']],
    [showCosts, 'id', ['GET', 'POST']],
    [showDetail, 'id', ['PUT', 'DELETE']],
    [duplicateShow, 'id', ['POST']],
    [artist, 'id', ['DELETE']],
    [rsvps, 'show_id', ['GET']],
    [merch, 'id', ['GET', 'PUT', 'DELETE']],
  ]
  for (const [route, field, methods] of routes) {
    for (const method of methods) {
      const response = await route[method](new Request('http://localhost', { method }), {
        params: Promise.resolve({ [field]: 'invalid' }),
      })
      assert.equal(response.status, 400, method + ' ' + field)
    }
  }
})

test('calendar export honors whether the session can read the show', async () => {
  const context = { params: Promise.resolve({ id: show }) }
  const request = new Request('http://localhost')
  handleRequest = () => Response.json({ code: 'PGRST116' }, { status: 406 })
  assert.equal((await calendar.GET(request, context)).status, 404)

  handleRequest = (url) => {
    assert.equal(url.pathname, '/rest/v1/shows')
    assert.equal(url.searchParams.get('id'), 'eq.' + show)
    return Response.json({
      id: show, title: 'Fixture show', date_time: '2030-01-01T00:00:00Z',
      venue: 'Fixture venue', city: 'Boston',
    })
  }
  const response = await calendar.GET(request, context)
  assert.equal(response.status, 200)
  assert.match(await response.text(), /SUMMARY:Fixture show/)
})

test('profile setup saves only the session profile and prompts only until complete', async () => {
  const data = new FormData()
  data.set('display_name', ' ')
  data.set('avatar_url', 'https://example.test/not-accepted-from-the-form.png')
  data.set('next', '/my-profile')
  data.set('id', show)
  const session = globalThis.routeTestSession
  session.user.user_metadata = {}
  assert.equal(profileSetupDestination(session.user, '/my-profile'), '/auth/setup-profile?next=%2Fmy-profile')
  assert.equal(profileSetupDestination(session.user, '//example.test'), '/auth/setup-profile?next=%2F')

  handleRequest = () => assert.fail('Invalid input reached PostgREST')
  assert.match(await saveProfile('', data), /display name/)
  data.set('display_name', ' Fixture Member ')
  const requests = []
  session.supabase = {
    from: client.from.bind(client),
    auth: {
      updateUser(payload) {
        requests.push('completion')
        assert.deepEqual(payload, { data: { profile_setup_complete: true } })
        return { error: null }
      },
    },
  }
  handleRequest = (url, init) => {
    requests.push(url.pathname)
    assert.equal(url.pathname, '/rest/v1/profiles')
    assert.equal(init.method, 'PATCH')
    assert.equal(url.searchParams.get('id'), 'eq.' + member)
    assert.deepEqual(JSON.parse(init.body), { display_name: 'Fixture Member' })
    return Response.json([{ id: member }])
  }
  await assert.rejects(saveProfile('', data), { message: '/my-profile' })
  assert.deepEqual(requests, ['/rest/v1/profiles', 'completion'])
  session.user.user_metadata.profile_setup_complete = true
  assert.equal(profileSetupDestination(session.user, '/my-profile'), '/my-profile')
})

test('onboarding uses only a Google identity photo and keeps an avatar already saved on the profile', async () => {
  const session = globalThis.routeTestSession
  const original = { ...session }
  const googlePhoto = 'https://lh3.googleusercontent.com/fixture'
  const user = {
    id: member,
    user_metadata: { picture: 'https://example.test/from-user-metadata.png' },
    identities: [{ provider: 'google', identity_data: { picture: googlePhoto } }],
  }
  assert.equal(getGoogleAvatar({ ...user, identities: [] }), null)
  assert.equal(getGoogleAvatar({ identities: [{
    provider: 'google', identity_data: { picture: 'https://lh3.googleusercontent.com.example.test/photo' },
  }] }), null)
  session.user = user
  session.supabase = {
    from: client.from.bind(client),
    auth: { updateUser: async () => ({ error: null }) },
  }

  const form = new FormData()
  form.set('display_name', 'Fixture Member')
  form.set('keep_google_avatar', 'yes')
  form.set('avatar_url', 'https://example.test/forged.png')

  try {
    let hasStoredAvatar = false
    for (const existing of [false, true]) {
      hasStoredAvatar = existing
      const writes = []
      handleRequest = (url, init) => {
        assert.equal(url.searchParams.get('id'), 'eq.' + member)
        const fields = JSON.parse(init.body)
        writes.push(fields)
        if (url.searchParams.get('avatar_url') === 'is.null' && hasStoredAvatar) return Response.json([])
        return Response.json([{ id: member }])
      }
      await assert.rejects(saveProfile('', form), { message: '/' })
      assert.deepEqual(writes, [
        { display_name: 'Fixture Member', avatar_url: googlePhoto },
        ...(existing ? [{ display_name: 'Fixture Member' }] : []),
      ])
    }
  } finally {
    Object.assign(session, original)
  }
})

test('profile photo routes reject missing sessions, unsupported content and oversized uploads', async () => {
  const session = globalThis.routeTestSession
  const previous = { ...session }
  const upload = (type, body, length) => new Request('http://localhost/api/profile/avatar', {
    method: 'PUT', body, headers: { 'Content-Type': type, ...(length ? { 'Content-Length': length } : {}) },
  })
  session.supabase = client
  handleRequest = () => assert.fail('Unexpected profile query')
  try {
    session.user = null
    assert.equal((await profileAvatar.PUT(upload('image/png', 'fixture'))).status, 401)
    assert.equal((await profileAvatar.DELETE()).status, 401)

    session.user = { id: member }
    assert.equal((await profileAvatar.PUT(upload('image/svg+xml', '<svg/>'))).status, 415)
    assert.equal((await profileAvatar.PUT(upload('image/png', 'fixture', '4194305'))).status, 413)
    handleRequest = (_url, init) => {
      assert.equal(init.method, 'GET')
      return Response.json([{ avatar_url: null }])
    }
    assert.equal((await profileAvatar.PUT(upload('image/png', '<svg/>'))).status, 400)
    assert.equal((await profileAvatar.PUT(upload('image/png', new Uint8Array(4194305)))).status, 413)
  } finally {
    Object.assign(session, previous)
  }
})

test('profile photos are normalized and replace or remove only managed blobs owned by the session', async () => {
  const session = globalThis.routeTestSession
  const previous = { ...session }
  session.supabase = client
  session.user = { id: member }
  const host = 'https://fixture.public.blob.vercel-storage.com/'
  const prefix = 'avatars/' + createHash('sha256').update(member).digest('hex') + '/'
  const stored = host + prefix + show + '.webp'
  let current = stored
  let lastUpload
  let conflict = false
  const removed = []

  globalThis.routeTestBlob = {
    async put(path, bytes, options) {
      assert.ok(path.startsWith(prefix))
      assert.match(path.split('/').at(-1), /^[0-9a-f-]{36}\.webp$/)
      assert.equal(options.contentType, 'image/webp')
      assert.equal(options.access, 'public')
      const { format, width, height, exif } = await sharp(bytes).metadata()
      assert.deepEqual({ format, width, height, exif }, { format: 'webp', width: 384, height: 384, exif: undefined })
      lastUpload = host + path
      return { url: lastUpload }
    },
    async del(url) {
      removed.push(url)
    },
  }

  handleRequest = (url, init) => {
    assert.equal(url.pathname, '/rest/v1/profiles')
    assert.equal(url.searchParams.get('id'), 'eq.' + member)
    if (init.method === 'PATCH') {
      assert.equal(url.searchParams.get('avatar_url'), current === null ? 'is.null' : 'eq.' + current)
      if (conflict) return Response.json([])
      const data = JSON.parse(init.body)
      assert.deepEqual(Object.keys(data), ['avatar_url'])
      current = data.avatar_url
    } else {
      assert.equal(init.method, 'GET')
    }
    return Response.json([{ avatar_url: current }])
  }

  try {
    const fixture = await sharp({
      create: { width: 30, height: 50, channels: 3, background: 'blue' },
    }).png().toBuffer()
    const upload = () => profileAvatar.PUT(new Request('http://localhost/api/profile/avatar', {
      method: 'PUT', body: fixture, headers: { 'Content-Type': 'image/png', 'X-User-Id': show },
    }))

    const response = await upload()
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { avatar_url: lastUpload })
    assert.deepEqual(removed, [stored])

    const active = lastUpload
    conflict = true
    assert.equal((await upload()).status, 409)
    assert.equal(current, active)
    assert.deepEqual(removed, [stored, lastUpload])
    conflict = false

    const deletion = await profileAvatar.DELETE()
    assert.equal(deletion.status, 200)
    assert.deepEqual(await deletion.json(), { avatar_url: null })
    assert.equal(removed.at(-1), active)
    const completedDeletes = removed.length

    for (const external of [
      'https://lh3.googleusercontent.com/fixture',
      host + 'avatars/' + createHash('sha256').update(show).digest('hex') + '/' + show + '.webp',
      'https://example.test/' + prefix + show + '.webp',
    ]) {
      current = external
      assert.equal((await profileAvatar.DELETE()).status, 200)
      assert.equal(current, null)
      assert.equal(removed.length, completedDeletes)
    }
  } finally {
    delete globalThis.routeTestBlob
    Object.assign(session, previous)
  }
})

function profileEdit(fields) {
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) body.set(key, value)
  return profileRoute.PATCH(new Request('http://localhost/api/profile', { method: 'PATCH', body }))
}

test('profile edits reject unauthenticated, foreign-owner, role, and invalid name submissions', async () => {
  const session = globalThis.routeTestSession
  const previous = session.user
  handleRequest = () => assert.fail('Invalid profile edit reached PostgREST')
  try {
    session.user = null
    assert.equal((await profileEdit({ display_name: 'Fixture' })).status, 401)
    session.user = previous
    for (const fields of [
      { display_name: '   ' },
      { display_name: 'A'.repeat(51) },
      { display_name: 'Fixture', id: show },
      { display_name: 'Fixture', is_admin: 'true' },
      { display_name: 'Fixture', avatar_url: 'https://example.test/forged.png' },
    ]) {
      assert.equal((await profileEdit(fields)).status, 400)
    }
  } finally {
    session.user = previous
  }
})

test('renaming a profile keeps the existing avatar and existing RSVP ownership and display casing', async () => {
  let current = { display_name: 'Fixture Member', avatar_url: 'https://example.test/photo.webp' }
  handleRequest = (url, init) => {
    if (url.pathname.endsWith('/rsvps')) {
      assert.equal(init.method, 'GET')
      return Response.json([
        { user_id: member, name: 'historical name', status: 'going' },
        { user_id: null, name: 'legacy member', status: 'maybe' },
      ])
    }
    assert.equal(url.pathname, '/rest/v1/profiles')
    if (url.searchParams.get('id') === 'in.(' + member + ')') {
      assert.equal(init.method, 'GET')
      assert.equal(url.searchParams.get('select'), 'id,display_name,avatar_url')
      return Response.json([{ id: member, display_name: current.display_name, avatar_url: current.avatar_url }])
    }
    assert.equal(url.searchParams.get('id'), 'eq.' + member)
    if (init.method === 'PATCH') {
      assert.equal(url.searchParams.get('display_name'), 'eq.' + current.display_name)
      assert.equal(url.searchParams.get('avatar_url'), 'eq.' + current.avatar_url)
      const update = JSON.parse(init.body)
      assert.deepEqual(update, { display_name: 'dj Fixture', avatar_url: current.avatar_url })
      current = update
    }
    return Response.json([current])
  }
  const result = await profileEdit({ display_name: '  dj Fixture  ' })
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), current)
  const attendance = await rsvps.GET(new Request('http://localhost'), { params: Promise.resolve({ show_id: show }) })
  assert.deepEqual(await attendance.json(), {
    going: [identity('dj Fixture', member, 'https://example.test/photo.webp')],
    maybe: [identity('Legacy Member')],
    not_going: [],
  })
})

test('profile save commits the name and photo together and removes only the unused blob on conflict', async () => {
  const host = 'https://fixture.public.blob.vercel-storage.com/'
  const prefix = 'avatars/' + createHash('sha256').update(member).digest('hex') + '/'
  const original = host + prefix + show + '.webp'
  let current = { display_name: 'Before', avatar_url: original }
  let conflict = true
  let latestUpload
  const removed = []
  let writes = 0
  globalThis.routeTestBlob = {
    async put(path, bytes) {
      assert.ok(path.startsWith(prefix))
      assert.equal((await sharp(bytes).metadata()).format, 'webp')
      latestUpload = host + path
      return { url: latestUpload }
    },
    async del(url) { removed.push(url) },
  }
  handleRequest = (url, init) => {
    assert.equal(url.searchParams.get('id'), 'eq.' + member)
    if (init.method === 'PATCH') {
      writes++
      assert.equal(url.searchParams.get('avatar_url'), 'eq.' + current.avatar_url)
      assert.equal(url.searchParams.get('display_name'), 'eq.' + current.display_name)
      if (conflict) return Response.json([])
      current = JSON.parse(init.body)
    }
    return Response.json([current])
  }
  try {
    const invalid = new File(['invalid'], 'invalid.png', { type: 'image/png' })
    assert.equal((await profileEdit({ display_name: 'After', photo: invalid })).status, 400)
    assert.equal(writes, 0)
    assert.equal(latestUpload, undefined)

    const fixture = await sharp({ create: { width: 24, height: 24, channels: 3, background: 'blue' } }).png().toBuffer()
    const photo = new File([fixture], 'fixture.png', { type: 'image/png' })
    const edit = () => profileEdit({ display_name: 'After', photo })
    assert.equal((await edit()).status, 409)
    assert.deepEqual(current, { display_name: 'Before', avatar_url: original })
    assert.deepEqual(removed, [latestUpload])
    conflict = false
    assert.equal((await edit()).status, 200)
    assert.deepEqual(current, { display_name: 'After', avatar_url: latestUpload })
    assert.equal(removed.at(-1), original)

    assert.equal((await profileEdit({ display_name: 'Final', remove_photo: 'yes' })).status, 200)
    assert.deepEqual(current, { display_name: 'Final', avatar_url: null })
    assert.equal(removed.at(-1), latestUpload)
  } finally {
    delete globalThis.routeTestBlob
  }
})

test('admin records and mutations reject signed-out visitors and non-admin members', async () => {
  const session = globalThis.routeTestSession
  const originalUser = session.user
  const untouched = () => assert.fail('An unauthorized request reached application data')
  handleRequest = untouched
  const routes = [
    [badgeAdmin, ['GET', 'POST', 'PATCH', 'DELETE']],
    [invitationAdmin, ['GET', 'POST']],
    [invitationRevoke, ['PATCH']],
    [legacySearch, ['GET']],
    [legacyMappings, ['GET', 'POST']],
    [legacyRemoval, ['DELETE']],
  ]

  try {
    for (const status of [401, 403]) {
      session.user = status === 401 ? null : { id: member }
      if (session.user) {
        globalThis.routeTestAdminClient = {
          from(table) {
            assert.equal(table, 'app_admins')
            return {
              select: () => ({
                eq(column, value) {
                  assert.equal(column, 'user_id')
                  assert.equal(value, member)
                  return { maybeSingle: async () => ({ data: null }) }
                },
              }),
            }
          },
        }
      }
      for (const [route, methods] of routes) {
        for (const method of methods) {
          const response = await route[method](new Request('http://localhost', { method }), {
            params: Promise.resolve({ id: show, legacyIdentityId: show }),
          })
          assert.equal(response.status, status, method)
        }
      }
    }
  } finally {
    session.user = originalUser
    delete globalThis.routeTestAdminClient
  }
})

test('password sign-in, email confirmation and OAuth callback route first-time members to setup', async () => {
  const session = globalThis.routeTestSession
  const user = { id: member, email: 'member@example.test', email_confirmed_at: '2026-01-01T00:00:00Z', user_metadata: {} }
  const signedIn = { data: { user }, error: null }
  session.supabase = { auth: {
    signInWithPassword: async () => signedIn,
    verifyOtp: async () => signedIn,
    exchangeCodeForSession: async () => signedIn,
  } }
  const form = new FormData()
  form.set('email', 'member@example.test')
  form.set('password', 'fixture-password')
  form.set('next', '/my-profile')
  const destination = '/auth/setup-profile?next=%2Fmy-profile'
  await assert.rejects(login('', form), { message: destination })
  for (const [handler, path] of [
    [confirmEmail, '/auth/confirm?type=signup&token_hash=fixture&next=%2Fmy-profile'],
    [callback, '/auth/callback?code=fixture&next=%2Fmy-profile'],
  ]) {
    const response = await handler(new NextRequest('http://localhost' + path))
    assert.equal(response.headers.get('location'), 'http://localhost' + destination)
  }
  const recovery = await confirmEmail(new NextRequest('http://localhost/auth/confirm?type=recovery&token_hash=fixture'))
  assert.equal(recovery.headers.get('location'), 'http://localhost/auth/reset-password')
})

test('profile sign-out uses the session-scoped server client', async () => {
  const session = globalThis.routeTestSession
  let signOutCalls = 0
  let error = null
  session.supabase = { auth: { signOut: async () => {
    signOutCalls++
    return { error }
  } } }
  session.user = null
  await assert.rejects(signOut(), { message: '/auth/login' })
  assert.equal(signOutCalls, 0)

  session.user = { id: member }
  error = { message: 'fixture error' }
  assert.match(await signOut(), /Could not sign out/)
  error = null
  await assert.rejects(signOut(), { message: '/auth/login' })
  assert.equal(signOutCalls, 2)
})

test('email signup follows the current mode and handles a policy change during submit', async () => {
  const session = globalThis.routeTestSession
  const form = new FormData()
  const authCalls = []
  let mode = 'invite_only'
  let lookupError = null
  let switchModeDuringSignup = false
  form.set('email', 'new@example.test')
  form.set('password', 'fixture-password')
  session.supabase = {
    rpc: async (name) => {
      assert.equal(name, 'get_registration_mode')
      return { data: mode, error: lookupError }
    },
    auth: { signUp: async (data) => {
      authCalls.push(data)
      if (switchModeDuringSignup) {
        mode = 'closed'
        return { error: { message: 'Registration is currently closed.' } }
      }
      return { error: null }
    } },
  }
  assert.match(await signup('', form), /Open the signup link/)
  assert.equal(authCalls.length, 0)
  form.set('token', 'a'.repeat(64))
  await assert.rejects(signup('', form), { message: '/auth/verify-email' })
  assert.equal(authCalls[0].options.data.invite_token, 'a'.repeat(64))

  form.delete('token')
  mode = 'open'
  await assert.rejects(signup('', form), { message: '/auth/verify-email' })
  assert.equal(authCalls[1].options, undefined)
  form.set('token', 'a'.repeat(64))
  await assert.rejects(signup('', form), { message: '/auth/verify-email' })
  assert.equal(authCalls[2].options, undefined)
  switchModeDuringSignup = true
  assert.match(await signup('', form), /currently closed/)
  form.set('token', 'a'.repeat(64))
  assert.match(await signup('', form), /currently closed/)
  mode = 'invalid'
  assert.match(await signup('', form), /temporarily unavailable/)
  mode = null
  assert.match(await signup('', form), /temporarily unavailable/)
  lookupError = { code: 'fixture_outage' }
  assert.match(await signup('', form), /temporarily unavailable/)
  assert.equal(authCalls.length, 4)
})

test('password and both OAuth providers keep existing sessions and recovery across all registration modes', async () => {
  const session = globalThis.routeTestSession
  const form = new FormData()
  form.set('email', 'member@example.test')
  form.set('password', 'fixture-password')
  form.set('next', '/my-profile')
  const user = { id: member, email: 'member@example.test', email_confirmed_at: '2026-01-01T00:00:00Z', user_metadata: { profile_setup_complete: true } }
  for (const mode of ['invite_only', 'open', 'closed', null]) {
    let activeProvider
    session.supabase = {
      rpc: () => assert.fail(`Existing sign-in and recovery must not read policy ${mode}`),
      auth: {
        signInWithPassword: async () => ({ data: { user }, error: null }),
        resetPasswordForEmail: async () => ({ error: null }),
        verifyOtp: async () => ({ data: { user }, error: null }),
        signInWithOAuth: async ({ provider, options }) => {
          activeProvider = provider
          assert.deepEqual(options, { redirectTo: 'http://localhost/auth/callback' })
          return { data: { url: `https://provider.example.test/${provider}` }, error: null }
        },
        exchangeCodeForSession: async (code) => {
          assert.equal(code, activeProvider)
          return { data: { user }, error: null }
        },
      },
    }
    await assert.rejects(login('', form), { message: '/my-profile' })
    await assert.rejects(forgotPassword('', form), { message: '/auth/verify-email?purpose=recovery' })
    const confirmation = await confirmEmail(new NextRequest('http://localhost/auth/confirm?type=signup&token_hash=fixture&next=%2Fmy-profile'))
    assert.equal(confirmation.headers.get('location'), 'http://localhost/my-profile')
    for (const provider of ['google', 'discord']) {
      form.set('provider', provider)
      await assert.rejects(startOAuth('', form), { message: `https://provider.example.test/${provider}` })
      const response = await callback(new NextRequest(`http://localhost/auth/callback?code=${provider}&next=%2Fmy-profile`))
      assert.equal(response.headers.get('location'), 'http://localhost/my-profile')
    }
  }
  form.set('provider', 'github')
  assert.match(await startOAuth('', form), /available sign-in provider/)
})

test('OAuth failures use safe notices and reject a session with missing or unconfirmed email', async () => {
  const session = globalThis.routeTestSession
  let signedOut = 0
  session.supabase = { auth: {
    exchangeCodeForSession: async (code) => {
      assert.notEqual(code, 'cancelled')
      return { data: { user: { id: member, email: code === 'unverified' ? 'member@example.test' : null } }, error: null }
    },
    signOut: async (options) => {
      assert.deepEqual(options, { scope: 'local' })
      signedOut++
    },
  } }
  for (const [params, expected] of [
    ['error=access_denied&code=cancelled', 'oauth_cancelled'],
    ['error=server_error&error_description=Error+getting+user+email+from+external+provider', 'oauth_email_required'],
    ['error=server_error&error_description=A+valid%2C+verified+email+is+required+for+provider+sign-in.', 'oauth_email_required'],
    ['error=provider_email_needs_verification&error_code=provider_email_needs_verification', 'oauth_email_required'],
    ['error=hook_error&error_description=Registration+requires+a+valid+invitation.', 'invitation_required'],
    ['error=hook_error&error_description=Registration+is+currently+closed.', 'signup_not_allowed'],
    ['error=server_error&error_description=do-not-echo-provider-details', 'auth_callback_failed'],
    ['code=missing', 'oauth_email_required'],
    ['code=unverified', 'oauth_email_required'],
  ]) {
    const response = await callback(new NextRequest(`http://localhost/auth/callback?${params}&next=%2Fmy-profile`))
    assert.equal(response.headers.get('location'), `http://localhost/auth/login?error=${expected}&next=%2Fmy-profile`)
  }
  assert.equal(signedOut, 2)
})

test('registration settings action requires a session, explicit open confirmation and database authorization', async () => {
  const session = globalThis.routeTestSession
  session.user = null
  session.supabase = { rpc: () => assert.fail('Unauthenticated or unconfirmed action reached database') }
  assert.match((await saveRegistrationMode({ mode: 'open', revision: 0, confirmedOpen: true })).error, /Sign in/)
  session.user = { id: member }
  assert.match((await saveRegistrationMode({ mode: 'invalid', revision: 0, confirmedOpen: true })).error, /valid registration mode/)
  assert.match((await saveRegistrationMode({ mode: 'open', revision: 0, confirmedOpen: false })).error, /Confirm/)
  session.supabase.rpc = async (name, args) => {
    assert.equal(name, 'set_registration_mode')
    assert.deepEqual(args, { p_mode: 'open', p_expected_revision: 0 })
    return { data: null, error: { code: '42501' } }
  }
  const update = { mode: 'open', revision: 0, confirmedOpen: true, changedBy: show }
  assert.match((await saveRegistrationMode(update)).error, /Administrator access/)
  session.supabase.rpc = async () => ({ data: null, error: { code: '40001' } })
  assert.equal((await saveRegistrationMode(update)).stale, true)
  const settings = { mode: 'open', revision: 1, updated_at: '2026-01-01T00:00:00+00:00', changed_by_name: 'Synthetic admin' }
  session.supabase.rpc = async () => ({ data: settings, error: null })
  assert.deepEqual(await saveRegistrationMode(update), { settings })
})

test('member search loads every authorized page and can match a later name without accents', async () => {
  const session = globalThis.routeTestSession
  const entry = {
    display_name: 'Directory fixture',
    joined_at: '2026-01-01T00:00:00+00:00',
    last_sign_in_at: null,
    email_verified: true,
    is_admin: false,
    providers: ['email'],
  }
  const offsets = []
  session.user = { id: member }
  session.supabase = client
  handleRequest = (url, init) => {
    assert.equal(url.pathname, '/rest/v1/rpc/list_registration_members')
    assert.equal(init.method, 'POST')
    const { p_offset } = JSON.parse(init.body)
    offsets.push(p_offset)
    if (p_offset === 0) {
      return Response.json({ members: Array.from({ length: 25 }, () => entry), has_more: true })
    }
    assert.equal(p_offset, 25)
    return Response.json({
      members: [{ ...entry, display_name: 'Áda Lovelace', email: 'synthetic@example.test' }],
      has_more: false,
    })
  }
  const result = await loadMembersForSearch()
  assert.deepEqual(offsets, [0, 25])
  assert.equal(result.members?.length, 26)
  assert.deepEqual(result.members?.filter((row) => matchesSearch([row.display_name], 'ADA love')), [
    { ...entry, display_name: 'Áda Lovelace' },
  ])
})

test('member search checks the session and returns no rows if directory access fails', async () => {
  const session = globalThis.routeTestSession
  session.user = null
  session.supabase = client
  handleRequest = () => assert.fail('Signed-out search reached the member directory')
  assert.deepEqual(await loadMembersForSearch(), { error: 'Sign in again to search members.' })

  session.user = { id: member }
  handleRequest = () => Response.json({ code: '42501', message: 'Administrator access required.' }, { status: 403 })
  assert.deepEqual(await loadMembersForSearch(), { error: 'Try again in a moment.' })
})

test('theme preferences validate the payload and persist only to the session member', async () => {
  const session = globalThis.routeTestSession
  session.supabase = client
  session.user = null
  handleRequest = () => assert.fail('Unauthenticated preferences reached PostgREST')
  assert.equal((await preferences.GET()).status, 401)
  assert.equal((await preferences.PATCH(request('PATCH', { theme_id: 'afterglow' }))).status, 401)

  const other = '20000000-0000-4000-8000-000000000003'
  const records = new Map([
    [member, { theme_id: 'unavailable-theme', appearance_mode: 'system' }],
    [other, { theme_id: 'afterglow', appearance_mode: 'light' }],
  ])
  session.user = { id: member }
  handleRequest = () => assert.fail('Invalid preferences reached PostgREST')
  for (const input of [{ id: other, theme_id: 'monochrome' }, { theme_id: 'unavailable-theme' }, { appearance_mode: 'auto' }, {}]) {
    const response = await preferences.PATCH(request('PATCH', input))
    assert.equal(response.status, 400)
  }

  handleRequest = (url, init) => {
    assert.equal(url.pathname, '/rest/v1/profiles')
    assert.equal(url.searchParams.get('id'), 'eq.' + session.user.id)
    const record = records.get(session.user.id)
    if (init.method === 'PATCH') Object.assign(record, JSON.parse(init.body))
    return Response.json(init.method === 'PATCH' ? record : [record])
  }
  const existing = await preferences.GET()
  assert.deepEqual(await existing.json(), { theme_id: null, appearance_mode: 'system' })
  assert.match(existing.headers.get('cache-control'), /private, no-store/)
  assert.equal(records.get(member).theme_id, 'unavailable-theme')
  const saved = await preferences.PATCH(request('PATCH', { theme_id: 'monochrome', appearance_mode: 'dark' }))
  assert.equal(saved.status, 200)
  assert.deepEqual(await (await preferences.GET()).json(), { theme_id: 'monochrome', appearance_mode: 'dark' })
  session.user = { id: other }
  assert.deepEqual(await (await preferences.GET()).json(), { theme_id: 'afterglow', appearance_mode: 'light' })
  session.user = { id: member }
})

test('past show date sort is validated and applied before pagination', async () => {
  handleRequest = () => assert.fail('Invalid sort reached PostgREST')
  assert.equal((await getPastShows(new NextRequest('http://localhost/api/shows/past?sort=invalid'))).status, 400)
  for (const [input, expected] of [['', 'date_time.desc,id.asc'], ['&sort=soonest', 'date_time.asc,id.asc']]) {
    handleRequest = (url, init) => {
      assert.equal(url.pathname, '/rest/v1/shows')
      assert.equal(url.searchParams.get('order'), expected)
      assert.equal(url.searchParams.get('offset'), '20')
      assert.equal(init.method, 'GET')
      return Response.json([], { headers: { 'Content-Range': '*/20' } })
    }
    const result = await getPastShows(new NextRequest('http://localhost/api/shows/past?page=2' + input))
    assert.equal(result.status, 200)
  }
})

const { GET: getCostsSummary } = await import('../app/api/costs/summary/route.ts')

test('costs summary keeps its response contract, including spend_by_category emoji', async () => {
  handleRequest = (url) => {
    if (url.pathname === '/rest/v1/rsvps') return Response.json([{ show_id: show }])
    if (url.pathname === '/rest/v1/shows') {
      return Response.json([{ id: show, title: 'Fixture show', date_time: '2026-06-01T00:00:00Z', show_artists: [] }])
    }
    assert.equal(url.pathname, '/rest/v1/show_costs')
    return Response.json([
      { show_id: show, category: 'ticket', amount_minor: 5000 },
      { show_id: show, category: 'food_drink', amount_minor: 1500 },
    ])
  }
  const response = await getCostsSummary(new NextRequest('http://localhost/api/costs/summary?year=2026'))
  assert.equal(response.status, 200)
  const summary = await response.json()
  assert.deepEqual(Object.keys(summary).sort(), [
    'average_per_show', 'cheapest_show', 'cost_per_artist', 'most_expensive_show', 'spend_by_category',
    'total_attended_shows', 'total_shows_with_costs', 'total_spend', 'year',
  ])
  // The application UI renders icons, not this field, but API consumers still receive it.
  assert.deepEqual(summary.spend_by_category, [
    { category: 'ticket', label: 'Ticket', emoji: '\u{1F3AB}', total: 50 },
    { category: 'food_drink', label: 'Food & Drink', emoji: '\u{1F354}', total: 15 },
  ])
})

test('dialogs opened without a DialogTrigger return focus to the control that opened them', async () => {
  const dom = new JSDOM('<button id="opener">Open</button><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  const { window } = dom
  const globals = {
    window, document: window.document, Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node, NodeFilter: window.NodeFilter,
    MutationObserver: window.MutationObserver, Event: window.Event, CustomEvent: window.CustomEvent, KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  }
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true })
  const { createRoot } = await import('react-dom/client')
  const { Dialog, DialogContent, DialogTitle, DialogDescription } = await import('../components/ui/dialog.tsx')
  const root = createRoot(dom.window.document.getElementById('root'))
  const opener = dom.window.document.getElementById('opener')
  const render = (open, onCloseAutoFocus) => act(() => root.render(createElement(Dialog, { open },
    createElement(DialogContent, { onCloseAutoFocus },
      createElement(DialogTitle, null, 'Title'), createElement(DialogDescription, null, 'Body')))))
  const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 30)))
  try {
    opener.focus()
    await render(true)
    await settle()
    assert.ok(dom.window.document.querySelector('[role="dialog"]').contains(dom.window.document.activeElement))
    await render(false)
    await settle()
    assert.equal(dom.window.document.activeElement, opener)

    // A caller that manages focus itself keeps control.
    const elsewhere = dom.window.document.createElement('input')
    dom.window.document.body.append(elsewhere)
    opener.focus()
    await render(true, event => { event.preventDefault(); elsewhere.focus() })
    await settle()
    await render(false, event => { event.preventDefault(); elsewhere.focus() })
    await settle()
    assert.equal(dom.window.document.activeElement, elsewhere)
  } finally {
    await act(() => root.unmount())
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
    dom.window.close()
  }
})

test('theme accents and body text keep AA contrast on every surface they are drawn on', async () => {
  const { themeRegistry } = await import('../lib/theme-registry.ts')
  const channel = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  const luminance = rgb => {
    const [r, g, b] = rgb.map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const rgb = hex => [0, 1, 2].map(i => channel(hex, i))
  const mix = (top, bottom, alpha) => top.map((v, i) => v * alpha + bottom[i] * (1 - alpha))
  const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
  const failures = []
  for (const [id, theme] of Object.entries(themeRegistry)) {
    for (const appearance of ['light', 'dark']) {
      const p = theme[appearance]
      for (const surface of ['background', 'surface', 'raised', 'selected']) {
        for (const text of ['foreground', 'muted', 'primary']) {
          const value = ratio(rgb(p[text]), rgb(p[surface]))
          if (value < 4.5) failures.push(`${id}/${appearance} ${text} on ${surface}: ${value.toFixed(2)}`)
        }
      }
      // Info badges and tinted chips draw the accent over a 12% accent wash.
      for (const surface of ['background', 'surface', 'raised']) {
        const wash = mix(rgb(p.primary), rgb(p[surface]), 0.12)
        const value = ratio(rgb(p.primary), wash)
        if (value < 4.5) failures.push(`${id}/${appearance} primary on tinted ${surface}: ${value.toFixed(2)}`)
      }
    }
  }
  assert.deepEqual(failures, [])
})

test('every focus-visible outline sets a solid style, so Tailwind outline-none cannot hide the focus ring', async () => {
  // `outline-none` sets --tw-outline-style: none, and `focus-visible:outline-2` takes its style from
  // that variable. Without `focus-visible:outline-solid` the 2px ring is drawn with no style, i.e. not at all.
  const { readdirSync } = await import('node:fs')
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir)
    return entry.isDirectory() ? walk(next) : /\.tsx$/.test(entry.name) ? [next] : []
  })
  const missing = []
  let checked = 0
  for (const dir of ['app/', 'components/']) {
    for (const file of walk(new URL(dir, root))) {
      for (const match of readFileSync(file, 'utf8').matchAll(/(["'`])((?:(?!\1)[^\n])*focus-visible:outline-2(?:(?!\1)[^\n])*)\1/g)) {
        checked += 1
        if (!match[2].includes('focus-visible:outline-solid')) missing.push(file.pathname.split('/show-tracker/').pop() + ': ' + match[2].slice(0, 80))
      }
    }
  }
  assert.ok(checked >= 10, 'expected to find the shared focus-ring class strings, found ' + checked)
  assert.deepEqual(missing, [])
})
