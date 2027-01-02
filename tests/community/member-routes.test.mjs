import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { act, Children, createElement, isValidElement, useState } from 'react'
import { createPortal } from 'react-dom'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

// Run the actual route handlers and PostgREST client, with a local HTTP double.
// Stub session lookup and integrations unrelated to the assertions.
const root = new URL('../../', import.meta.url)
// The shared trusted Blob store (DEC-076). The fixture token belongs to the same store.
process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_DOROSDSTV5IFOEVU_fixturesecret123'
// Fixture Spotify credentials and cron secret: read when the refresh modules load. No network is used.
process.env.SPOTIFY_CLIENT_ID = 'fixture-client'
process.env.SPOTIFY_CLIENT_SECRET = 'fixture-secret'
process.env.CRON_SECRET = 'fixture-cron-secret'
const show = '10000000-0000-4000-8000-000000000001'
const member = '20000000-0000-4000-8000-000000000002'
let handleRequest
const client = createClient('http://localhost:54321', 'fixture-key', {
  global: { fetch: (url, init) => handleRequest(new URL(url), init) },
})
globalThis.routeTestSession = { supabase: client, user: { id: member } }
const stubs = {
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/feature-gate.server': 'export const whileOn = (_feature, handler) => handler',
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': `
    // A client is one request's, as in the application, so what one request remembers never answers the next.
    const session = () => { const own = globalThis.routeTestSession; return own?.supabase ? { ...own, supabase: Object.create(own.supabase) } : own }
    export const getAuthenticatedUser = async () => session()
    export const createSupabaseServerClient = async () => globalThis.routeTestSession.supabase
    export const readAsMember = async (read) => { const { supabase, user } = session(); return user ? { supabase, user, value: await read({ supabase, user }) } : { supabase, user: null } }
  `,
  '@/lib/auth/claims': 'export const claimLegacyIdentities = async () => {}',
  // Email-link sessions (AUTH-D02): the route under test decides what to do with them; the clients are the test's own.
  '@/lib/supabase/link-session': `
    export const createLinkOnlyClient = () => globalThis.routeTestLink.client
    export const createRecoveryClient = async () => globalThis.routeTestLink.client
    export const getRecoverySession = async () => globalThis.routeTestLink.recovery
    export const endRecoverySession = async () => ({ revoked: true })
  `,
  '@/lib/show-editor/effect.server': 'export const editEffect = async () => null',
  '@/lib/badges': 'export const evaluateAndUnlockBadges = async () => {}; export const readBadgeInputEpoch = async () => "1"',
  '@/lib/supabase/admin': `
    export const createSupabaseAdminClient = () => {
      if (globalThis.routeTestAdminClient) return globalThis.routeTestAdminClient
      throw Error("Unexpected admin client")
    }
  `,
  '@/components/ui/toast': 'export const useToast = () => ({ showToast() {} })',
  '@/components/ShowPoster': 'export const ShowPoster = () => globalThis.routeTestCardControls.poster',
  '@/components/ArtistsSeen': 'export const ArtistsSeenPrompt = () => null',
  '@/components/ShowActions': 'export const ShowActions = () => globalThis.routeTestCardControls.actions; export const ShowActionsMenu = () => globalThis.routeTestCardControls.menu',
  '@/components/TicketEditorDialog': 'export const TicketEditorDialog = () => null',
  '@/components/DuplicateShowDialog': 'export const DuplicateShowDialog = () => null',
  '@vercel/blob': `
    export const list = async () => ({ blobs: [], hasMore: false });
    export const head = async () => { throw new Error('no such file') };
    export const put = (...args) => globalThis.routeTestBlob.put(...args)
    export const del = (...args) => globalThis.routeTestBlob.del(...args)
  `,
  'server-only': '',
  'next/navigation': 'export function redirect(path) { throw new Error(path) }',
  'next/headers': 'export const cookies = async () => ({ get() {}, set(...a) { (globalThis.routeTestCookieOps ??= []).push(["set", ...a]) }, delete(...a) { (globalThis.routeTestCookieOps ??= []).push(["delete", ...a]) } }); export const headers = async () => new Headers({ origin: "http://localhost", ...(globalThis.routeTestSession?.user ? { "x-show-tracker-member": globalThis.routeTestPage ?? globalThis.routeTestSession.user.id } : {}) })',
  // Link renders a plain anchor: the real component needs the App Router context.
  '@/components/PressLink': `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}
    export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
  'next/image': `import imageModule from ${JSON.stringify(new URL('node_modules/next/image.js', root).href)};
    export default imageModule.default`,
  './oauth-provider-button.css': '',
  './dialog.css': '',
}
const tsxModules = [
  'components/ShowCard.tsx',
  'components/ShowDay.tsx',
  'components/ShowLineup.tsx',
  'components/ShowRsvp.tsx',
  'components/ShowStatus.tsx',
  'components/ShowGuests.tsx',
  'components/ShowAttendance.tsx',
  'components/MemberIdentity.tsx',
  'components/TicketIndicator.tsx',
  'components/features/FeatureVisibility.tsx',
  'components/TicketPriceQuestion.tsx',
  'components/TicketQuestion.tsx',
  'components/TicketStatusLine.tsx',
  'components/ui/avatar.tsx',
  'components/ui/alert.tsx',
  'components/ui/badge.tsx',
  'components/ui/button.tsx',
  'components/ui/input.tsx',
  'components/ui/dialog.tsx',
  'components/ui/oauth-provider-button.tsx',
].map(path => new URL(path, root).href)
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.startsWith('@/')) {
      const path = new URL(specifier.slice(2), root).href
      return next(tsxModules.includes(path + '.tsx') ? path + '.tsx' : path + '.ts', context)
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    if (!tsxModules.includes(url)) return next(url, context)
    return transpileTsx(url)
  },
})
const { POST } = await import('../../app/api/rsvp/route.ts')
const { POST: removeRsvp } = await import('../../app/api/rsvp/remove/route.ts')
const { ShowRsvp } = await import('../../components/ShowRsvp.tsx')
const { ShowAttendance } = await import('../../components/ShowAttendance.tsx')
const { MemberIdentity } = await import('../../components/MemberIdentity.tsx')
const { matchesAttendance, memberIdentityKey } = await import('../../lib/rsvp-attendance.ts')
const kitData = await import('../../app/dev/ui-kit/kit-data.ts')
const { GET: getUpcomingShows } = await import('../../app/api/shows/upcoming/route.ts')
const { OAuthProviderButton } = await import('../../components/ui/oauth-provider-button.tsx')
const { ShowCard } = await import('../../components/ShowCard.tsx')
const merch = await import('../../app/api/merch/[id]/route.ts')
const { PUT } = merch
const calendar = await import('../../app/api/calendar/export/[id]/route.ts')
const { generateGoogleCalendarUrl, serializeCalendar, showToCalendarEvent } = await import('../../lib/calendar.ts')
const costs = await import('../../app/api/costs/[costId]/route.ts')
const showCosts = await import('../../app/api/shows/[id]/costs/route.ts')
const showDetail = await import('../../app/api/shows/[id]/route.ts')
const duplicateShow = await import('../../app/api/shows/[id]/duplicate/route.ts')
const artist = await import('../../app/api/artists/[id]/route.ts')
const rsvps = await import('../../app/api/rsvps/[show_id]/route.ts')
const { saveProfile } = await import('../../app/auth/setup-profile/actions.ts')
const { claimUsername } = await import('../../app/auth/username/actions.ts')
const { getGoogleAvatar } = await import('../../lib/auth/google-avatar.ts')
const { profileSetupDestination } = await import('../../lib/auth/onboarding.ts')
const { confirmEmailLink } = await import('../../app/auth/confirm/actions.ts')
const { GET: callback } = await import('../../app/auth/callback/route.ts')
const { login, signOut, signup, startOAuth, forgotPassword, resetPassword, resendEmail, confirmSignupCode, resetWithCode } = await import('../../app/auth/actions.ts')
const { MIN_PASSWORD_LENGTH, newPasswordSchema } = await import('../../lib/auth/password-policy.ts')
const { saveRegistrationMode, loadMembersForSearch } = await import('../../app/profile/settings/registration/actions.ts')
const { matchesSearch } = await import('../../lib/search.ts')
const preferences = await import('../../app/api/profile/preferences/route.ts')
const profileAvatar = await import('../../app/api/profile/avatar/route.ts')
const profileRoute = await import('../../app/api/profile/route.ts')
const { GET: getPastShows } = await import('../../app/api/shows/past/route.ts')
const badgeAdmin = await import('../../app/api/badges/admin/route.ts')
const invitationAdmin = await import('../../app/api/invitations/admin/route.ts')
const invitationRevoke = await import('../../app/api/invitations/admin/[id]/route.ts')
const legacySearch = await import('../../app/api/legacy-identities/admin/route.ts')
const legacyMappings = await import('../../app/api/invitations/admin/[id]/legacy-identities/route.ts')
const legacyRemoval = await import('../../app/api/invitations/admin/[id]/legacy-identities/[legacyIdentityId]/route.ts')
const { NextRequest } = await import('next/server')
function request(method, body) {
  return new Request('http://localhost', { method, body: JSON.stringify(body) })
}
// Member accounts carry their username (null until chosen) for the profile link; unclaimed names have none.
const identity = (displayName, userId = null, avatarUrl = null) => ({ userId, displayName, avatarUrl, ...(userId ? { username: null } : {}) })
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
  assert.ok(controls.every((button) => button['aria-disabled'] && !button.disabled), 'a saving answer ignores presses and keeps the keyboard focus')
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
    // MAINT-07.4: the phone-width overflow trigger beside the title (rendered only while the card is expanded).
    menu: createElement('button', { 'aria-label': 'More options for Example Show', onClick: () => actionLog.push('menu') }, 'More'),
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
            // A linked identity renders as an in-app link (Phase 6); an unresolved entry links only to a genuine Spotify URL.
            show_artists: [{ artist: 'Example Artist', position: 'Headliner', artist_id: '30000000-0000-4000-8000-000000000003', spotify_id: '', spotify_url: '#artist' }],
          },
        })))
  }

  await act(() => root.render(createElement(Fixture, { compact: true })))
  const card = document.querySelector('article')
  assert.equal(card.closest('[role="tabpanel"]').getAttribute('tabindex'), '0')
  const chevron = card.querySelector('.show-expand')
  assert.equal(card.querySelector('.show-menu-top'), null, 'a collapsed Compact card offers no overflow menu, as before')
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
    card.querySelector('[data-slot="avatar"]'),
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
    // Expanded, a member name is a profile link (Phase 6A) and does not toggle the card.
    card.querySelector('.member-identity-link'),
    card.querySelector('.show-actions button'),
    card.querySelector('.show-title-row .show-menu-top button'),
    document.querySelector('#portal > div'),
    card.querySelector('[data-status="going"]'),
  ]) {
    await click(control)
    assertExpanded(true)
  }
  assert.deepEqual(actionLog, ['poster', 'share', 'menu', 'portal'])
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
    going: [identity('Alex', uuid(1), 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/alex.webp'), identity('Sam', uuid(2))],
    maybe: [identity('Jordan', uuid(3))],
    not_going: [],
  }
  for (const [variant, size] of [['compact', 22], ['detailed', 26]]) {
    const html = renderToStaticMarkup(createElement(ShowAttendance, { variant, isPast: false, rsvps }))
    assert.match(html, new RegExp(`data-variant="${variant}"`))
    assert.match(html, /show-attendance-label[^>]*>Going \(2\)<\/span><\/span><ul/)
    assert.match(html, /show-attendance-label[^>]*>Maybe \(1\)<\/span><\/span><ul/)
    assert.doesNotMatch(html, /Not going/)
    assert.doesNotMatch(html, /Community attendance|show-attendance-summary/)
    assert.equal(html.split('data-slot="member-identity"').length - 1, 3)
    assert.equal(html.split(`--avatar-size:${size}px`).length - 1, 3)
    assert.match(html, /<img alt=""[^>]*src="https:\/\/dorosdstv5ifoevu.public.blob\.vercel-storage\.com\/avatars\/alex\.webp"/)
    // Initials replace a missing photo, and avatars stay decorative beside the visible name.
    assert.match(html, /aria-hidden="true"[^>]*data-slot="avatar"[^>]*>S<\/span><(span|a)[^>]*>Sam<\/(span|a)>/)
    assert.doesNotMatch(html, /<button|border/)
    // Phase 6A: the detailed list links each member to their profile; the compact row stays plain (it toggles the card).
    if (variant === 'compact') assert.doesNotMatch(html, /<a /)
    else assert.equal(html.split('<a href="/member/id/').length - 1, 3)
  }
  const past = renderToStaticMarkup(createElement(ShowAttendance, { variant: 'detailed', isPast: true, rsvps }))
  assert.match(past, /Went \(2\)/)
  assert.match(past, /aria-label="Attendance"/)
  // The same stored responses read in the past tense once the show is history.
  const everyone = { ...rsvps, not_going: [identity('Riley', uuid(4))] }
  for (const [isPast, labels] of [[false, ['Going (2)', 'Maybe (1)', 'Not going (1)']], [true, ['Went (2)', 'Maybe (1)', 'Didn’t go (1)']]]) {
    const text = renderToStaticMarkup(createElement(ShowAttendance, { variant: 'compact', isPast, rsvps: everyone })).replaceAll('<!-- -->', '')
    for (const label of labels) assert.ok(text.includes(`>${label}</span>`), `${isPast ? 'past' : 'upcoming'}: ${label}`)
  }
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
    going: [identity('Sam', uuid(1), 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/one.webp'), identity('Sam', uuid(2)), identity('Sam')],
    maybe: [], not_going: [],
  }
  const html = renderToStaticMarkup(createElement(ShowAttendance, { variant: 'detailed', isPast: false, rsvps }))
  assert.match(html, /Going \(3\)/)
  assert.equal(html.split('data-slot="member-identity"').length - 1, 3)
  assert.equal(new Set(rsvps.going.map(memberIdentityKey)).size, 3)
})

test('member identity renders a clipped circular photo, or initials when it is missing, unsafe, or fails', async () => {
  const photo = identity('Long Display Name With Several Words', uuid(1), 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/photo.webp')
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
    await act(() => root.render(createElement(MemberIdentity, { member: identity('Sam', uuid(1), 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/broken.webp') })))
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
  const photo = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/current.webp'
  let profileRequests = 0
  const claimedDuplicate = uuid(90)
  handleRequest = (url, init) => {
    if (url.pathname === '/rest/v1/rpc/claimed_duplicate_rsvps') {
      return Response.json([{ rsvp_id: claimedDuplicate }], { headers: { 'Content-Range': '0-0/1' } })
    }
    assert.equal(init.method, 'GET')
    if (url.pathname === '/rest/v1/shows') {
      const rows = [
        { show_id: show, user_id: claimed, name: null, status: 'going' },
        { show_id: show, user_id: duplicate, name: null, status: 'going' },
        { show_id: show, user_id: null, name: 'historical claimed name', status: 'going', id: claimedDuplicate },
        { show_id: show, user_id: null, name: 'legacy member', status: 'maybe' },
        { show_id: show, user_id: member, name: null, status: 'not_going' },
        { show_id: showTwo, user_id: claimed, name: null, status: 'maybe' },
        { show_id: showTwo, user_id: other, name: null, status: 'going' },
        { show_id: showTwo, user_id: null, name: 'legacy member', status: 'going' },
      ].map((row, i) => ({ id: uuid(50 + i), ...row }))
      // The answers come joined to their shows.
      return Response.json([
        { id: show, title: 'One' }, { id: showTwo, title: 'Two' },
        { id: '10000000-0000-4000-8000-000000000010', title: 'Empty' },
      ].map((own) => ({ ...own, rsvps: rows.filter((row) => row.show_id === own.id) })), { headers: { 'Content-Range': '0-2/3' } }) // the upcoming list is read in verified pages (an exact count)
    }
    assert.equal(url.pathname, '/rest/v1/profiles')
    profileRequests++
    // Only the attendance fields are requested, once for every show together.
    assert.equal(url.searchParams.get('select'), 'id,display_name,username,avatar_url')
    assert.equal(url.searchParams.get('id'), null, 'the community is small enough to be read whole, beside the shows')
    // Even if the database returned more, none of it reaches the response.
    return Response.json([
      { id: claimed, display_name: 'Sam', avatar_url: photo, email: 'leak@example.test', is_admin: true, theme_id: 'x' },
      { id: duplicate, display_name: 'Sam', avatar_url: null, email: 'leak@example.test' },
      { id: member, display_name: 'Viewer', avatar_url: null },
      { id: other, display_name: 'Pat', avatar_url: null },
    ], { headers: { 'Content-Range': '0-3/4' } })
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

test('attendance feeds look no member up when no response belongs to one', async () => {
  handleRequest = (url) => {
    if (url.pathname === '/rest/v1/rpc/claimed_duplicate_rsvps') return Response.json([], { headers: { 'Content-Range': '*/0' } })
    // The directory starts beside the shows, before anyone knows who answered. A community too large for it is not read by id either.
    if (url.pathname === '/rest/v1/profiles') { assert.equal(url.searchParams.get('id'), null); return Response.json([], { headers: { 'Content-Range': '*/900' } }) }
    assert.equal(url.pathname, '/rest/v1/shows')
    return Response.json([{ id: show, rsvps: [{ id: uuid(80), user_id: null, name: 'legacy member', status: 'going' }] }],
      { headers: { 'Content-Range': '0-0/1' } })
  }
  const [only] = await (await getUpcomingShows()).json()
  assert.deepEqual(only.rsvps.going, [identity('Legacy Member')])
})

test('OAuth controls render named submit buttons with decorative provider marks', () => {
  for (const [provider, label] of [['google', 'Continue with Google'], ['discord', 'Continue with Discord']]) {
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

test('RSVP saves through one session-owned function call that never carries a member id', async (t) => {
  t.mock.method(console, 'error', () => {})
  const calls = []
  let fail = false
  handleRequest = (url, init) => {
    if (url.pathname.endsWith('/shows')) return Response.json({ date_time: '2099-01-01T00:00:00Z' })
    assert.equal(url.pathname, '/rest/v1/rpc/set_my_rsvp', 'no direct write to rsvps from the route')
    assert.equal(init.method, 'POST')
    const body = JSON.parse(init.body)
    calls.push(body)
    if (fail) return Response.json({ code: 'XX000', message: 'Save failed' }, { status: 500 })
    return Response.json({ id: 'fixture-rsvp', show_id: body.p_show_id, user_id: member, status: body.p_status })
  }
  for (const status of ['going', 'maybe']) {
    const response = await POST(request('POST', { show_id: show, user_id: 'other', status }))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).status, status)
  }
  assert.deepEqual(calls, [{ p_show_id: show, p_status: 'going' }, { p_show_id: show, p_status: 'maybe' }])
  fail = true
  assert.equal((await POST(request('POST', { show_id: show, status: 'not_going' }))).status, 500)
})

// FT-0075 (V2.2 WS-E): marking past shows Went in a batch. Each show gets the single-tap rules and its own result; only the
// session's member is written; only Went; only past shows; a bad request is refused whole.
test('the batch Went route marks past shows one by one with a result each, for the session member only', async (t) => {
  t.mock.method(console, 'error', () => {})
  const batch = await import('../../app/api/rsvp/batch/route.ts')
  const [pastA, pastB, future, missing, broken] = [uuid(201), uuid(202), uuid(203), uuid(204), uuid(205)]
  const calls = []
  handleRequest = (url, init) => {
    if (url.pathname.endsWith('/shows')) {
      const id = url.searchParams.get('id').replace('eq.', '')
      if (id === missing) return Response.json(null, { status: 200 })
      return Response.json({ date_time: id === future ? '2099-01-01T00:00:00Z' : '2020-01-01T00:00:00Z' })
    }
    assert.equal(url.pathname, '/rest/v1/rpc/set_my_rsvp', 'no direct write to rsvps from the route')
    const body = JSON.parse(init.body)
    calls.push(body)
    if (body.p_show_id === broken) return Response.json({ code: 'XX000', message: 'Save failed' }, { status: 500 })
    return Response.json({ id: 'r', show_id: body.p_show_id, user_id: member, status: body.p_status })
  }
  const response = await batch.POST(request('POST', { show_ids: [pastA, pastB, pastA, future, missing, broken], status: 'going', user_id: 'someone-else' }))
  assert.equal(response.status, 200)
  const { results } = await response.json()
  assert.deepEqual(results, [
    { show_id: pastA, ok: true }, { show_id: pastB, ok: true }, { show_id: future, ok: false, error: 'not_past' },
    { show_id: missing, ok: false, error: 'not_found' }, { show_id: broken, ok: false, error: 'failed' },
  ], 'a repeated id is marked once; every show has its own result; a failure stops no other')
  assert.deepEqual(calls.map((call) => call.p_status), ['going', 'going', 'going'])
  assert.ok(calls.every((call) => Object.keys(call).sort().join() === 'p_show_id,p_status'), 'the call never carries a member id')
  for (const body of [{ show_ids: [pastA], status: 'maybe' }, { show_ids: [], status: 'going' }, { show_ids: ['nope'], status: 'going' }, { show_ids: Array.from({ length: 101 }, (_, i) => uuid(300 + i)), status: 'going' }, { status: 'going' }]) {
    assert.equal((await batch.POST(request('POST', body))).status, 400, JSON.stringify(body).slice(0, 60))
  }
  globalThis.routeTestSession = { supabase: client, user: null }
  assert.equal((await batch.POST(request('POST', { show_ids: [pastA], status: 'going' }))).status, 401)
  globalThis.routeTestSession = { supabase: client, user: { id: member } }
})

// FT-0304: an administrator's delete of one show is a move to the recycling bin through the function, never a table delete.
test('deleting a show moves it to the recycling bin through recycle_shows, for whoever may recycle shows', async (t) => {
  t.mock.method(console, 'error', () => {})
  const calls = []
  let access = { administrator: true, permissions: [] }
  let answer = { status: 'recycled', count: 1, ids: [show] }
  handleRequest = (url, init) => {
    if (url.pathname.endsWith('/rpc/my_admin_access')) return Response.json(access)
    assert.equal(url.pathname, '/rest/v1/rpc/recycle_shows', 'the show row is never deleted directly')
    assert.equal(init.method, 'POST')
    calls.push(JSON.parse(init.body))
    if (answer === 'error') return Response.json({ code: 'XX000', message: 'Failed' }, { status: 500 })
    if (answer === 'denied') return Response.json({ code: '42501', message: 'Only administrators can delete shows.' }, { status: 403 })
    return Response.json(answer)
  }
  const del = (id = show) => showDetail.DELETE(request('DELETE'), { params: Promise.resolve({ id }) })
  const response = await del()
  assert.equal(response.status, 200)
  assert.match((await response.json()).message, /recycling bin/)
  assert.deepEqual(calls, [{ p_ids: [show], p_note: null }])
  access = { administrator: false, permissions: ['shows.manage', 'shows.recycle'] }
  assert.equal((await del()).status, 200, 'and for whoever holds the permission')
  access = null
  assert.equal((await del()).status, 503, 'what cannot be read is never taken for no permission')
  access = { administrator: true, permissions: [] }
  answer = { status: 'stale', unavailable: [show] }
  assert.equal((await del()).status, 404, 'a show already in the bin, or gone, is not found')
  answer = 'denied'
  assert.equal((await del()).status, 403, 'the database refuses even when the route check passed')
  answer = 'error'
  assert.equal((await del()).status, 500)
  const count = calls.length
  assert.equal((await del('not-a-uuid')).status, 400)
  assert.equal(calls.length, count)
  globalThis.routeTestAdminClient = undefined
})

// FT-0058: a member who is not an administrator deletes through delete_my_show, which decides everything in the database; the route
// never calls recycle_shows or deletes a row for them, and no refusal says what another member added or who they are.
test('a member deletes a show they added through delete_my_show; every refusal is the database answer and names no one', async (t) => {
  t.mock.method(console, 'error', () => {})
  const calls = []
  let answer = { status: 'recycled' }
  handleRequest = (url, init) => {
    if (url.pathname.endsWith('/rpc/my_admin_access')) return Response.json({ administrator: false, permissions: ['shows.manage'] })
    assert.equal(url.pathname, '/rest/v1/rpc/delete_my_show', 'a member never reaches recycle_shows or a table delete')
    calls.push(JSON.parse(init.body))
    if (answer === 'error') return Response.json({ code: 'XX000', message: 'Failed' }, { status: 500 })
    if (answer === 'denied') return Response.json({ code: '42501', message: 'Sign in to delete a show.' }, { status: 403 })
    return Response.json(answer)
  }
  const del = (id = show) => showDetail.DELETE(request('DELETE'), { params: Promise.resolve({ id }) })
  const response = await del()
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { message: 'Show moved to the recycling bin', by: 'creator' })
  assert.deepEqual(calls, [{ p_show_id: show }], 'only the show id is sent: who is asking comes from the session')

  for (const [reason, status, pattern] of [['too_old', 403, /60 minutes/], ['others_have_data', 403, /Other members have added/], ['not_creator', 403, /Only administrators/], ['not_found', 404, /not found/]]) {
    answer = { status: 'refused', reason }
    const refused = await del()
    const body = await refused.json()
    assert.equal(refused.status, status, reason)
    assert.match(body.error, pattern)
    assert.equal(body.reason, reason)
    assert.doesNotMatch(body.error, /expense|ticket|RSVP|attendance/i, 'the answer never says what another member added')
  }
  answer = { status: 'refused', reason: 'something_new' }
  assert.equal((await del()).status, 500, 'an answer the route does not know is never treated as success')
  answer = { status: 'weird' }
  assert.equal((await del()).status, 500)
  answer = 'denied'
  assert.equal((await del()).status, 403)
  answer = 'error'
  const failed = await del()
  assert.equal(failed.status, 500)
  assert.doesNotMatch(JSON.stringify(await failed.json()), /Failed/)
  const count = calls.length
  assert.equal((await del('not-a-uuid')).status, 400)
  assert.equal(calls.length, count)
  globalThis.routeTestAdminClient = undefined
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
    [showCosts, 'id', ['GET', 'PUT']],
    [showDetail, 'id', ['PUT', 'DELETE']],
    [duplicateShow, 'id', ['POST']],
    [artist, 'id', ['DELETE']],
    [rsvps, 'show_id', ['GET']],
    [merch, 'id', ['PUT', 'DELETE']],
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

test('calendar export is a well-formed iCalendar file with escaped text', async () => {
  const context = { params: Promise.resolve({ id: show }) }
  handleRequest = () => Response.json({
    id: show, title: 'Band; Name, Tour', date_time: '2030-07-01T23:00:00Z', venue: 'Hall, North', city: 'Boston',
    notes: 'Line one\nLine two; with, punctuation',
  })
  const response = await calendar.GET(new Request('http://localhost'), context)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /text\/calendar/)
  const lines = (await response.text()).split('\r\n')
  assert.equal(lines[0], 'BEGIN:VCALENDAR')
  assert.equal(lines.at(-2), 'END:VCALENDAR')
  assert.equal(lines.at(-1), '', 'the final content line ends in CRLF')
  assert.ok(lines.every((line) => !line.includes('\n')), 'every line break is CRLF')
  assert.ok(lines.includes('SUMMARY:Band\\; Name\\, Tour'))
  assert.ok(lines.includes('LOCATION:Hall\\, North\\, Boston'))
  assert.ok(lines.some((line) => line.startsWith('DESCRIPTION:Line one\\nLine two\\; with\\, punctuation')))
  assert.ok(lines.includes('DTSTART:20300701T230000Z'))
  assert.ok(lines.includes('DTEND:20300702T030000Z'))
  assert.equal(lines.filter((line) => line === 'BEGIN:VEVENT').length, 1)
})

test('calendar downloads serialize UTC through DST, fold UTF-8 lines, and keep the same UID after edits', () => {
  const title = 'Fixture é🎶'.repeat(12)
  const event = showToCalendarEvent({
    id: show,
    title,
    city: 'Boston',
    venue: 'Hall',
    date_time: '2026-03-08T06:30:00Z',
    time_local: '01:30',
    notes: 'Fixture note\r\nBEGIN:VEVENT',
    ticket_url: 'https://tickets.example.test/show',
  }, new Date('2026-03-08T08:30:00Z'))
  const body = serializeCalendar([event], new Date('2026-03-07T23:59:59-05:00'))
  const unfolded = body.replace(/\r\n /g, '')
  assert.ok(body.split('\r\n').every(line => Buffer.byteLength(line) <= 75))
  assert.ok(unfolded.includes('SUMMARY:' + title))
  assert.match(unfolded, /DESCRIPTION:Fixture note\\nBEGIN:VEVENT/)
  assert.match(unfolded, /DTSTAMP:20260308T045959Z/)
  assert.match(unfolded, /DTSTART:20260308T063000Z/)
  assert.match(unfolded, /DTEND:20260308T083000Z/)
  assert.ok(unfolded.includes('UID:show-' + show + '\r\n'))
  assert.ok(serializeCalendar([{ ...event, title: 'Edited' }]).includes('UID:show-' + show + '\r\n'))
  assert.equal(new URL(generateGoogleCalendarUrl(event)).searchParams.get('dates'), '20260308T063000Z/20260308T083000Z')
})

test('profile setup saves only the session profile and prompts only until complete', async () => {
  const data = new FormData()
  data.set('display_name', ' ')
  data.set('avatar_url', 'https://example.test/not-accepted-from-the-form.png')
  data.set('next', '/profile')
  data.set('id', show)
  const session = globalThis.routeTestSession
  session.user.user_metadata = {}
  assert.equal(profileSetupDestination(session.user, '/profile'), '/auth/setup-profile?next=%2Fprofile')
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
        assert.deepEqual(payload, { data: { profile_setup_complete: true } }, 'the look is not part of setup')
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
  await assert.rejects(saveProfile('', data), { message: '/profile' })
  assert.deepEqual(requests, ['/rest/v1/profiles', 'completion'])
  data.set('home_screen', 'yes')
  await assert.rejects(saveProfile('', data), { message: '/auth/home-screen?next=%2Fprofile' }, 'an iPhone is offered the Home Screen first')
  session.user.user_metadata.profile_setup_complete = true
  assert.equal(profileSetupDestination(session.user, '/profile'), '/profile')
})

test('setup writes the name-sharing choice only when the member changed it, and does not finish when it cannot be saved', async () => {
  const session = globalThis.routeTestSession
  const original = { ...session }
  const calls = []
  let refuse = false
  session.user = { id: member, user_metadata: {}, identities: [] }
  session.supabase = { from: client.from.bind(client), rpc: client.rpc.bind(client),
    auth: { updateUser: async () => { calls.push('completion'); return { error: null } } } }
  handleRequest = (url, init) => {
    if (url.pathname === '/rest/v1/profiles') { calls.push('profile'); return Response.json([{ id: member }]) }
    assert.equal(url.pathname, '/rest/v1/rpc/set_my_attendance_name_sharing')
    if (refuse) return Response.json({ code: '40001', message: 'fixture' }, { status: 409 })
    const { p_share } = JSON.parse(init.body)
    calls.push('share ' + p_share)
    return Response.json(p_share)
  }
  const submit = async (choice) => {
    const form = new FormData()
    form.set('display_name', 'Fixture Member')
    if (choice !== undefined) form.set('share_name', choice)
    return saveProfile('', form).then((message) => message, (redirected) => redirected.message)
  }
  try {
    for (const [choice, expected] of [
      [undefined, ['profile', 'completion']],
      ['maybe', ['profile', 'completion']],
      ['no', ['profile', 'share false', 'completion']],
      ['yes', ['profile', 'share true', 'completion']],
    ]) {
      assert.equal(await submit(choice), '/')
      assert.deepEqual(calls.splice(0), expected, String(choice))
    }
    refuse = true
    assert.match(await submit('no'), /not your choice about your name/)
    assert.deepEqual(calls, ['profile'], 'setup stays open, so the choice is asked again')
  } finally {
    Object.assign(session, original)
  }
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
  // A Discord identity (even one carrying a photo) never produces an avatar to save, and
  // neither does a Google photo the database avatar CHECK would refuse (MIG-017).
  const discordPhoto = 'https://cdn.discordapp.com/avatars/1/a.png'
  assert.equal(getGoogleAvatar({ identities: [{ provider: 'discord', identity_data: { avatar_url: discordPhoto, picture: discordPhoto } }] }), null)
  for (const picture of ['HTTPS://lh3.googleusercontent.com/a.png', 'https://www.googleusercontent.com/a.png', 'https://lh3.googleusercontent.com:8443/a.png', 42, null]) {
    assert.equal(getGoogleAvatar({ identities: [{ provider: 'google', identity_data: { picture } }] }), null, String(picture))
  }
  assert.equal(getGoogleAvatar({ identities: [{ provider: 'google', identity_data: { picture: 'https://lh3.googleusercontent.com/a/ACg8ocX=s96-c' } }] }),
    'https://lh3.googleusercontent.com/a/ACg8ocX=s96-c')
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
  const host = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/'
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
  globalThis.routeTestSession.supabase = client
  let current = { display_name: 'Fixture Member', avatar_url: 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/photo.webp' }
  handleRequest = (url, init) => {
    if (url.pathname === '/rest/v1/rpc/claimed_duplicate_rsvps') return Response.json([], { headers: { 'Content-Range': '*/0' } })
    if (url.pathname === '/rest/v1/show_ticket_status') return Response.json([])
    if (url.pathname.endsWith('/rsvps')) {
      assert.equal(init.method, 'GET')
      return Response.json([
        { id: uuid(80), show_id: show, user_id: member, name: 'historical name', status: 'going' },
        { id: uuid(81), show_id: show, user_id: null, name: 'legacy member', status: 'maybe' },
      ], { headers: { 'Content-Range': '0-1/2' } })
    }
    assert.equal(url.pathname, '/rest/v1/profiles')
    if (url.searchParams.get('id') === 'in.(' + member + ')') {
      assert.equal(init.method, 'GET')
      assert.equal(url.searchParams.get('select'), 'id,display_name,avatar_url,username')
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
    going: [identity('dj Fixture', member, 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/photo.webp')],
    maybe: [identity('Legacy Member')],
    not_going: [],
  })
})

// V2.1 Task 8: optional pronouns through the existing profile edit, read and onboarding paths.
test('profile edits: pronouns are trimmed, kept as typed, written only when they change and compared with what was read', async () => {
  const session = globalThis.routeTestSession
  const previous = { ...session }
  session.supabase = client
  const avatar = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/photo.webp'
  let current = { display_name: 'Fixture Member', avatar_url: avatar, pronouns: null }
  let conflict = false
  let lostResponse = false
  const writes = []
  handleRequest = (url, init) => {
    assert.equal(url.pathname, '/rest/v1/profiles')
    assert.equal(url.searchParams.get('id'), 'eq.' + member, 'only the session member\'s own row')
    if (init.method === 'PATCH') {
      const body = JSON.parse(init.body)
      writes.push({ body, pronouns: url.searchParams.get('pronouns') })
      if (conflict) return Response.json([])
      current = { ...current, ...body }
      // The write commits, another session changes the pronouns, and the answer never arrives.
      if (lostResponse) { current = { ...current, pronouns: 'set elsewhere' }; return Response.json({ code: 'XX000', message: 'connection lost' }, { status: 500 }) }
    }
    return Response.json([current])
  }
  try {
    // Added: trimmed, the member's own wording, capitalization, punctuation and Unicode kept; the saved value was none.
    let response = await profileEdit({ display_name: 'Fixture Member', pronouns: '  She/They (ask first) ✦  ' })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).pronouns, 'She/They (ask first) ✦')
    assert.deepEqual(writes.at(-1), { body: { display_name: 'Fixture Member', avatar_url: avatar, pronouns: 'She/They (ask first) ✦' }, pronouns: 'is.null' })

    // Left out: nothing about pronouns is written or compared, so a rename never conflicts with a pronoun change elsewhere.
    response = await profileEdit({ display_name: 'Renamed' })
    assert.equal(response.status, 200)
    assert.deepEqual(writes.at(-1), { body: { display_name: 'Renamed', avatar_url: avatar }, pronouns: null })
    assert.equal(current.pronouns, 'She/They (ask first) ✦')

    // Sent unchanged: nothing is written at all.
    const count = writes.length
    response = await profileEdit({ display_name: 'Renamed', pronouns: ' She/They (ask first) ✦ ' })
    assert.equal(response.status, 200)
    assert.equal(writes.length, count)

    // Edited: compared with the value that was read.
    response = await profileEdit({ display_name: 'Renamed', pronouns: 'they/them/theirs' })
    assert.equal((await response.json()).pronouns, 'they/them/theirs')
    assert.deepEqual(writes.at(-1), { body: { display_name: 'Renamed', avatar_url: avatar, pronouns: 'they/them/theirs' }, pronouns: 'eq.She/They (ask first) ✦' })

    // Changed in another session since it was read: reported, not overwritten.
    conflict = true
    response = await profileEdit({ display_name: 'Renamed', pronouns: 'ze/zir' })
    assert.equal(response.status, 409)
    assert.equal(current.pronouns, 'they/them/theirs')
    conflict = false

    // Removed entirely: an empty or blank value is stored as none.
    response = await profileEdit({ display_name: 'Renamed', pronouns: '   ' })
    assert.equal((await response.json()).pronouns, null)
    assert.deepEqual(writes.at(-1), { body: { display_name: 'Renamed', avatar_url: avatar, pronouns: null }, pronouns: 'eq.they/them/theirs' })
    response = await profileEdit({ display_name: 'Renamed', pronouns: '' })
    assert.equal(response.status, 200)
    assert.equal(current.pronouns, null)

    // A save that left pronouns alone still counts as saved when its response is lost, even if another session changed them meanwhile.
    lostResponse = true
    response = await profileEdit({ display_name: 'Lost Response' })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).display_name, 'Lost Response')
    // An edit of the pronouns themselves is still only confirmed when they hold the value that was sent.
    response = await profileEdit({ display_name: 'Lost Response', pronouns: 'ze/zir' })
    assert.equal(response.status, 503)
  } finally {
    Object.assign(session, previous)
  }
})

test('profile edits refuse pronouns that are too long, span lines, hold control characters or are not text, before any database call', async () => {
  const session = globalThis.routeTestSession
  const previous = { ...session }
  session.supabase = client
  handleRequest = () => assert.fail('Invalid pronouns reached PostgREST')
  try {
    for (const pronouns of ['x'.repeat(51), '😀'.repeat(51), 'he/him\nthey/them', 'he\rhim', 'he\thim', 'he\u0007him', 'he\u2028him', 'he\u0085him']) {
      const response = await profileEdit({ display_name: 'Fixture', pronouns })
      assert.equal(response.status, 400, JSON.stringify(pronouns))
      assert.match((await response.json()).error, /50 characters|single line/)
    }
    assert.equal((await profileEdit({ display_name: 'Fixture', pronouns: new File(['he/him'], 'p.txt') })).status, 400, 'a file is not text')
    const body = new FormData()
    body.set('display_name', 'Fixture')
    body.append('pronouns', 'he/him')
    body.append('role', 'admin')
    assert.equal((await profileRoute.PATCH(new Request('http://localhost/api/profile', { method: 'PATCH', body }))).status, 400, 'no other field rides along')
  } finally {
    Object.assign(session, previous)
  }
})

test('the member\'s own profile read returns their pronouns, and a member without any gets null', async () => {
  const session = globalThis.routeTestSession
  const previous = { ...session }
  session.supabase = client
  globalThis.routeTestAdminClient = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) }
  let row = { id: member, display_name: 'Fixture Member', avatar_url: null, username: 'fixture', bio: null, pronouns: 'she/her' }
  handleRequest = (url) => {
    assert.equal(url.pathname, '/rest/v1/profiles')
    assert.equal(url.searchParams.get('id'), 'eq.' + member)
    assert.equal(url.searchParams.get('select'), 'id,display_name,avatar_url,username,bio,pronouns')
    return Response.json(row)
  }
  try {
    let response = await profileRoute.GET()
    assert.equal((await response.json()).pronouns, 'she/her')
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    row = { ...row, pronouns: null }
    response = await profileRoute.GET()
    assert.equal((await response.json()).pronouns, null)
    row = { id: member, display_name: 'Older', avatar_url: null, username: null, bio: null }
    assert.equal((await (await profileRoute.GET()).json()).pronouns, null)
  } finally {
    Object.assign(session, previous)
    delete globalThis.routeTestAdminClient
  }
})

test('onboarding: pronouns are optional, saved as typed with the profile, never erased by a blank, and refused when invalid', async () => {
  const session = globalThis.routeTestSession
  const original = { ...session }
  session.user = { id: member, user_metadata: {}, identities: [] }
  session.supabase = { from: client.from.bind(client), auth: { updateUser: async () => ({ error: null }) } }
  const writes = []
  handleRequest = (url, init) => {
    assert.equal(url.pathname, '/rest/v1/profiles')
    assert.equal(url.searchParams.get('id'), 'eq.' + member)
    writes.push(JSON.parse(init.body))
    return Response.json([{ id: member }])
  }
  const submit = async (fields) => {
    const form = new FormData()
    form.set('display_name', 'Fixture Member')
    for (const [key, value] of Object.entries(fields)) form.set(key, value)
    return saveProfile('', form).then((message) => message, (redirected) => redirected.message)
  }
  try {
    assert.equal(await submit({}), '/', 'without the field, setup completes')
    assert.deepEqual(writes.splice(0), [{ display_name: 'Fixture Member' }])
    assert.equal(await submit({ pronouns: '' }), '/', 'blank does not prevent completion')
    assert.equal(await submit({ pronouns: '   ' }), '/')
    assert.deepEqual(writes.splice(0), [{ display_name: 'Fixture Member' }, { display_name: 'Fixture Member' }], 'a blank never overwrites what an account already has')
    assert.equal(await submit({ pronouns: '  They/Them/Theirs ✦ ' }), '/')
    assert.deepEqual(writes.splice(0), [{ display_name: 'Fixture Member', pronouns: 'They/Them/Theirs ✦' }])

    handleRequest = () => assert.fail('Invalid pronouns reached PostgREST')
    assert.match(await submit({ pronouns: 'x'.repeat(51) }), /50 characters/)
    assert.match(await submit({ pronouns: 'he\nhim' }), /single line/)
    assert.match(await submit({ pronouns: new File(['x'], 'x.txt') }), /must be text/)
  } finally {
    Object.assign(session, original)
  }
})

test('legacy username onboarding (/auth/username) only claims the username: it never reads or writes pronouns', async () => {
  const session = globalThis.routeTestSession
  const original = { ...session }
  session.user = { id: member, user_metadata: {}, identities: [] }
  session.supabase = { from: client.from.bind(client), rpc: client.rpc.bind(client), auth: { updateUser: async () => ({ error: null }) } }
  const calls = []
  handleRequest = (url, init) => {
    calls.push(init.method + ' ' + url.pathname)
    assert.equal(url.pathname, '/rest/v1/rpc/set_my_username', 'the only database call is the username claim')
    assert.deepEqual(JSON.parse(init.body), { p_username: 'legacy_member' }, 'the claim carries the username and nothing else')
    return Response.json('legacy_member')
  }
  try {
    const form = new FormData()
    form.set('username', 'legacy_member')
    form.set('pronouns', 'must/be-ignored')
    await assert.rejects(claimUsername('', form), { message: '/' })
    assert.deepEqual(calls, ['POST /rest/v1/rpc/set_my_username'])
  } finally {
    Object.assign(session, original)
  }
})

test('profile save commits the name and photo together and removes only the unused blob on conflict', async () => {
  const host = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/'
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
  // What the person may administer is the one question that is asked.
  handleRequest = (url) => (url.pathname.endsWith('/rpc/my_admin_access') ? Response.json({ administrator: false, permissions: [] }) : untouched())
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

test('password sign-in and the OAuth callback route first-time members to setup; email links never sign anyone in', async () => {
  const session = globalThis.routeTestSession
  const user = { id: member, email: 'member@example.test', email_confirmed_at: '2026-01-01T00:00:00Z', user_metadata: {} }
  const signedIn = { data: { user }, error: null }
  session.supabase = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    auth: {
      signInWithPassword: async () => signedIn,
      exchangeCodeForSession: async () => signedIn,
      getClaims: async () => ({ data: { claims: { sub: member, amr: [{ method: 'oauth' }] } } }),
    },
  }
  const form = new FormData()
  form.set('email', 'member@example.test')
  form.set('password', 'fixture-password')
  form.set('next', '/profile')
  const destination = '/auth/setup-profile?next=%2Fprofile'
  await assert.rejects(login('', form), { message: destination })
  const response = await callback(new NextRequest('http://localhost/auth/callback?code=fixture&next=%2Fprofile'))
  assert.equal(response.headers.get('location'), 'http://localhost' + destination)

  // An email link confirms an address and discards the session it created: nothing is claimed, no setup step, sign in next.
  const linkSession = (claims) => {
    const calls = []
    globalThis.routeTestLink = {
      calls,
      client: { auth: {
        verifyOtp: async (args) => { calls.push(['verifyOtp', args.type]); return signedIn },
        getClaims: async () => ({ data: { claims } }),
        signOut: async (args) => { calls.push(['signOut', args.scope]); return { error: null } },
      } },
    }
    return calls
  }
  // The destination is where the action redirects to; the stubbed redirect() throws it.
  const press = async (fields) => {
    const data = new FormData()
    for (const [name, value] of Object.entries(fields)) data.set(name, value)
    try { return { returned: await confirmEmailLink('', data) } } catch (error) { return { location: error.message } }
  }
  const signupCalls = linkSession({ sub: member, amr: [{ method: 'otp' }] })
  const confirmed = await press({ type: 'signup', token_hash: 'fixture', next: '/profile' })
  assert.equal(confirmed.location, '/auth/login?notice=email_confirmed&next=%2Fprofile')
  assert.deepEqual(signupCalls, [['verifyOtp', 'signup'], ['signOut', 'local']])
  const changed = await press({ type: 'email_change', token_hash: 'fixture' })
  assert.equal(changed.location, '/auth/login?notice=email_changed')
  const foreign = await press({ type: 'signup', token_hash: 'fixture', next: 'https://elsewhere.example/' })
  assert.equal(foreign.location, '/auth/login?notice=email_confirmed', 'only a path on this site is carried on')
  // Recovery keeps its session for the reset form only (and never signs it out unless it is not a link session).
  const recoveryCalls = linkSession({ sub: member, amr: [{ method: 'otp' }] })
  const recovery = await press({ type: 'recovery', token_hash: 'fixture' })
  assert.equal(recovery.location, '/auth/reset-password')
  assert.deepEqual(recoveryCalls, [['verifyOtp', 'recovery']])
  // A recovery token that did not yield a link session is refused and revoked, not kept.
  const oddCalls = linkSession({ sub: member, amr: [{ method: 'password' }] })
  const odd = await press({ type: 'recovery', token_hash: 'fixture' })
  assert.equal(odd.location, '/auth/login?error=link_invalid_or_expired')
  assert.deepEqual(oddCalls, [['verifyOtp', 'recovery'], ['signOut', 'local']])
  // A refused verification, an unsupported type and a missing token never create a session.
  globalThis.routeTestLink.client.auth.verifyOtp = async () => ({ data: { user: null }, error: { status: 403, message: 'expired' } })
  for (const fields of [{ type: 'signup', token_hash: 'fixture' }, { type: 'recovery', token_hash: 'fixture' }, { type: 'magiclink', token_hash: 'fixture' }, { type: 'signup' }]) {
    const refused = await press(fields)
    assert.equal(refused.location, '/auth/login?error=link_invalid_or_expired')
  }
  // When Auth did not decide (rate limit, outage, no answer), the member stays on the page and the link stays usable.
  for (const status of [429, 500, 503, 0, undefined]) {
    globalThis.routeTestLink.client.auth.verifyOtp = async () => ({ data: { user: null }, error: { status, message: 'unavailable' } })
    for (const type of ['signup', 'recovery']) {
      const waiting = await press({ type, token_hash: 'fixture' })
      assert.match(waiting.returned, /Try again/, `${type} with status ${status}`)
    }
  }
  // The callback refuses a code that did not come from a password or provider sign-in.
  const refusedSignOut = []
  session.supabase = { auth: {
    exchangeCodeForSession: async () => signedIn,
    getClaims: async () => ({ data: { claims: { sub: member, amr: [{ method: 'otp' }] } } }),
    signOut: async (args) => { refusedSignOut.push(args.scope); return { error: null } },
  } }
  const linkCode = await callback(new NextRequest('http://localhost/auth/callback?code=fixture&next=%2Fprofile'))
  assert.equal(linkCode.headers.get('location'), 'http://localhost/auth/login?error=auth_callback_failed')
  assert.deepEqual(refusedSignOut, ['local'])
})

test('profile sign-out uses the session-scoped server client', async () => {
  const session = globalThis.routeTestSession
  let signOutCalls = 0
  let error = null
  const scopes = []
  session.supabase = { auth: { signOut: async (options) => {
    signOutCalls++
    scopes.push(options?.scope ?? 'global')
    return { error }
  } } }
  session.user = null
  await assert.rejects(signOut(), { message: '/auth/login' })
  // No member session: a leftover non-member session is still cleared from this browser, locally only (AUTH-D02).
  assert.deepEqual(scopes, ['local'])

  session.user = { id: member }
  error = { message: 'fixture error' }
  assert.match(await signOut(), /Could not sign out/)
  error = null
  globalThis.routeTestCookieOps = []
  await assert.rejects(signOut(), { message: '/auth/login' })
  assert.equal(signOutCalls, 3)
  // SEC-022: the next member to sign in on this device must not inherit these preferences.
  // The username onboarding marker (MAINT-01) is removed as well; it is keyed to the account that signed out.
  assert.deepEqual(globalThis.routeTestCookieOps, [['delete', 'show-tracker-appearance'], ['delete', 'st-username']])
})

test('sign-in replaces the appearance cookie with the signing-in member’s own preferences (SEC-022)', async () => {
  const session = globalThis.routeTestSession
  const user = { id: member, email: 'member@example.test', user_metadata: { profile_setup_complete: true } }
  const form = new FormData()
  form.set('email', 'member@example.test')
  form.set('password', 'fixture-password')
  const queries = []
  const signedInAs = (row, error = null) => {
    session.supabase = {
      from: (table) => ({ select: (columns) => ({ eq: (column, value) => {
        queries.push([table, columns, column, value])
        // The MAINT-01 username step reads its own column; this member already has a username.
        if (columns === 'username') return { maybeSingle: async () => ({ data: { username: 'member_fixture' }, error: null }) }
        return { maybeSingle: async () => ({ data: row, error }) }
      } }) }),
      auth: { signInWithPassword: async () => ({ data: { user }, error: null }) },
    }
  }
  for (const [row, error, expected] of [
    [{ theme_id: null, appearance_mode: 'dark' }, null, [['set', 'show-tracker-appearance', `v1:${member}:-:dark`]]], // unset stays unset
    [{ theme_id: 'crimson', appearance_mode: 'dark' }, null, [['set', 'show-tracker-appearance', `v1:${member}:crimson:dark`]]], // an explicit theme is kept distinct
    [{ theme_id: 'marquee', appearance_mode: 'light' }, null, [['set', 'show-tracker-appearance', `v1:${member}:crimson:light`]]], // a retired theme renders as its replacement, mode kept
    [{ theme_id: 'not-a-theme', appearance_mode: 'sepia' }, null, [['set', 'show-tracker-appearance', `v1:${member}:-:system`]]], // invalid stored values normalize
    [null, null, [['delete', 'show-tracker-appearance']]], // no profile row: nothing is guessed
    [null, { message: 'outage' }, [['delete', 'show-tracker-appearance']]], // failed read: the default renders
  ]) {
    globalThis.routeTestCookieOps = []
    signedInAs(row, error)
    await assert.rejects(login('', form), { message: '/' })
    assert.deepEqual(globalThis.routeTestCookieOps.map(([op, name, value]) => [op, name, ...(value === undefined ? [] : [value])]), [...expected, ['set', 'st-username', `v2:${member}`]])
  }
  assert.ok(queries.every((q) => [['profiles', 'theme_id, appearance_mode', 'id', member].join(), ['profiles', 'username', 'id', member].join()].includes(q.join())), 'only the member’s own row is read')
  // B-63: a member who has not finished profile setup is sent there, and is not marked as onboarded.
  globalThis.routeTestCookieOps = []
  signedInAs({ theme_id: null, appearance_mode: 'dark' })
  session.supabase.auth.signInWithPassword = async () => ({ data: { user: { ...user, user_metadata: {} } }, error: null })
  await assert.rejects(login('', form), { message: '/auth/setup-profile?next=%2F' })
  assert.ok(!globalThis.routeTestCookieOps.some(([, name]) => name === 'st-username'), 'no onboarding marker before setup is finished')
})

test('password sign-in sends a member without a username to choose one first, since a server-action redirect bypasses the page gate', async () => {
  const session = globalThis.routeTestSession
  const form = new FormData()
  form.set('email', 'member@example.test')
  form.set('password', 'fixture-password')
  form.set('next', '/shows?tab=past')
  const signedIn = (user, usernameRow, usernameError = null) => {
    const reads = []
    session.supabase = {
      from: (table) => ({ select: (columns) => ({ eq: (column, value) => {
        reads.push([table, columns, column, value])
        if (columns === 'username') return { maybeSingle: async () => ({ data: usernameRow, error: usernameError }) }
        return { maybeSingle: async () => ({ data: null, error: null }) }
      } }) }),
      auth: { signInWithPassword: async () => ({ data: { user }, error: null }) },
    }
    return reads
  }
  const complete = { id: member, email: 'member@example.test', user_metadata: { profile_setup_complete: true } }
  try {
    globalThis.routeTestCookieOps = []
    const reads = signedIn(complete, { username: null })
    await assert.rejects(login('', form), { message: '/auth/username?next=%2Fshows%3Ftab%3Dpast' })
    assert.ok(reads.some((r) => r.join() === ['profiles', 'username', 'id', member].join()), 'reads only the member’s own username')
    assert.ok(!globalThis.routeTestCookieOps.some(([, name]) => name === 'st-username'), 'no marker without a username')

    globalThis.routeTestCookieOps = []
    signedIn(complete, null, { message: 'outage' })
    await assert.rejects(login('', form), { message: '/shows?tab=past' }, 'a failed read does not lock the member out')
    assert.ok(!globalThis.routeTestCookieOps.some(([, name]) => name === 'st-username'))

    // Profile setup still comes first and asks for the username itself, so it is not read here.
    const setupReads = signedIn({ ...complete, user_metadata: {} }, { username: null })
    await assert.rejects(login('', form), { message: '/auth/setup-profile?next=%2Fshows%3Ftab%3Dpast' })
    assert.ok(!setupReads.some((r) => r[1] === 'username'))
  } finally {
    delete globalThis.routeTestCookieOps
  }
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
  }
  // The client that stores nothing: a cookie would draw the page, and read its invitation, a second time.
  globalThis.routeTestLink = { client: {
    auth: { signUp: async (data) => {
      authCalls.push(data)
      if (switchModeDuringSignup) {
        mode = 'closed'
        return { error: { message: 'Registration is currently closed.' } }
      }
      return { error: null }
    } },
  } }
  assert.match(await signup('', form), /Open the signup link/)
  assert.equal(authCalls.length, 0)
  form.set('token', 'a'.repeat(64))
  assert.deepEqual(await signup('', form), { sent: 'new@example.test' })
  assert.equal(authCalls[0].options.data.invite_token, 'a'.repeat(64))

  form.delete('token')
  mode = 'open'
  assert.deepEqual(await signup('', form), { sent: 'new@example.test' })
  assert.equal(authCalls[1].options, undefined)
  form.set('token', 'a'.repeat(64))
  assert.deepEqual(await signup('', form), { sent: 'new@example.test' })
  // MIG-065: an invitation link's token is sent in open mode too; anything that is not one is left out.
  assert.equal(authCalls[2].options.data.invite_token, 'a'.repeat(64))
  form.set('token', 'not-a-token')
  assert.deepEqual(await signup('', form), { sent: 'new@example.test' })
  assert.equal(authCalls[3].options, undefined)
  form.set('token', 'a'.repeat(64))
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
  assert.equal(authCalls.length, 5)
})

// DEC-390: a new or changed password needs 12 characters, the hosted Auth minimum; sign-in accepts any existing password.
test('new passwords need 12 characters at registration and reset; sign-in still accepts a shorter existing password', async () => {
  const session = globalThis.routeTestSession
  const ofLength = (n) => 'p'.repeat(n)
  assert.equal(MIN_PASSWORD_LENGTH, 12)
  for (let n = 8; n <= 11; n++) assert.equal(newPasswordSchema.safeParse(ofLength(n)).success, false, `${n} characters`)
  for (const n of [12, 13, 72]) assert.equal(newPasswordSchema.safeParse(ofLength(n)).success, true, `${n} characters`)

  const signUps = []
  session.supabase = {
    rpc: async () => ({ data: 'open', error: null }),
  }
  globalThis.routeTestLink = { client: { auth: { signUp: async (data) => { signUps.push(data.password); return { error: null } } } } }
  const signupForm = (password) => { const f = new FormData(); f.set('email', 'new@example.test'); f.set('password', password); return f }
  for (let n = 8; n <= 11; n++) assert.match(await signup('', signupForm(ofLength(n))), /at least 12 characters/, `${n} characters`)
  assert.deepEqual(signUps, [], 'a short password never reaches Auth')
  assert.deepEqual(await signup('', signupForm(ofLength(12))), { sent: 'new@example.test' })
  assert.deepEqual(signUps, [ofLength(12)])

  const updates = []
  globalThis.routeTestLink = { recovery: { supabase: { auth: { updateUser: async (data) => { updates.push(data.password); return { error: null } } } }, user: { id: member } } }
  const resetForm = (password) => { const f = new FormData(); f.set('password', password); f.set('confirmation', password); return f }
  for (let n = 8; n <= 11; n++) assert.match(await resetPassword('', resetForm(ofLength(n))), /at least 12 characters/, `${n} characters`)
  assert.deepEqual(updates, [], 'a short password never reaches Auth')
  await assert.rejects(resetPassword('', resetForm(ofLength(12))), { message: '/auth/login?notice=password_updated' })
  assert.deepEqual(updates, [ofLength(12)])

  const signIns = []
  const user = { id: member, email: 'member@example.test', email_confirmed_at: '2026-01-01T00:00:00Z', user_metadata: { profile_setup_complete: true } }
  session.supabase = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    auth: { signInWithPassword: async ({ password }) => { signIns.push(password); return { data: { user }, error: null } } },
  }
  const loginForm = new FormData()
  loginForm.set('email', 'member@example.test')
  loginForm.set('password', ofLength(8))
  loginForm.set('next', '/profile')
  await assert.rejects(login('', loginForm), { message: '/profile' })
  assert.deepEqual(signIns, [ofLength(8)], 'an 8-character password set under the earlier rule still signs in')
})

// FT-0380: a confirmation expires after an hour and its invitation is used at sign-up, so the email can be asked for again.
test('the confirmation and the reset email can be sent again, and the answer never says whether an account exists', async () => {
  const session = globalThis.routeTestSession
  const sent = []
  let error = null
  session.supabase = {
    from: () => assert.fail('asking for an email reads no table'), rpc: () => assert.fail('asking for an email calls no function'),
    auth: {
      resend: async (request) => { sent.push(request); return { error } },
      resetPasswordForEmail: async (email) => { sent.push({ type: 'recovery', email }); return { error } },
    },
  }
  const ask = (email, purpose) => { const f = new FormData(); f.set('email', email); f.set('purpose', purpose); return resendEmail(null, f) }
  assert.deepEqual(await ask(' New@example.test ', 'signup'), { ok: true, message: 'New code sent.' })
  assert.deepEqual(await ask('new@example.test', 'recovery'), { ok: true, message: 'New code sent.' })
  assert.deepEqual(await ask('new@example.test', 'anything else'), { ok: true, message: 'New code sent.' })
  assert.deepEqual(sent, [{ type: 'signup', email: 'New@example.test' }, { type: 'recovery', email: 'new@example.test' }, { type: 'signup', email: 'new@example.test' }])
  assert.equal((await ask('not an address', 'signup')).ok, false)
  assert.equal(sent.length, 3, 'an address that is not one never reaches Auth')
  error = { status: 429, code: 'over_email_send_rate_limit', message: 'only request this after 41 seconds' }
  const limited = await ask('new@example.test', 'signup')
  assert.equal(limited.ok, false)
  assert.match(limited.message, /Wait a minute/)
  error = { status: 500, message: 'do-not-echo-server-details' }
  const failed = await ask('new@example.test', 'signup')
  assert.deepEqual(failed, { ok: false, message: 'Could not send the email. Try again later.' })
})

// FT-0380: a code confirms the address exactly as the link does (AUTH-D02), and the password the page still holds signs the member in.
test('a sign-up code confirms the address and is discarded; only the password opens the session', async () => {
  const session = globalThis.routeTestSession
  const user = { id: member, email: 'new@example.test', email_confirmed_at: '2026-01-01T00:00:00Z', user_metadata: {} }
  const calls = []
  let answer = { data: { user }, error: null }
  let passwordError = null
  globalThis.routeTestLink = { client: { auth: {
    verifyOtp: async (args) => { calls.push(['verifyOtp', args]); return answer },
    signOut: async (args) => { calls.push(['signOut', args.scope]); return { error: null } },
  } } }
  session.supabase = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    auth: { signInWithPassword: async (args) => { calls.push(['signInWithPassword', args]); return { data: { user }, error: passwordError } } },
  }
  const enter = async (fields) => {
    const form = new FormData()
    for (const [name, value] of Object.entries({ email: 'new@example.test', code: '482913', ...fields })) form.set(name, value)
    try { return { returned: await confirmSignupCode(null, form) } } catch (error) { return { location: error.message } }
  }
  const verified = [['verifyOtp', { type: 'signup', email: 'new@example.test', token: '482913' }], ['signOut', 'local']]
  assert.equal((await enter({ password: 'fixture-password' })).location, '/auth/setup-profile?next=%2F', 'a new member goes on to setup')
  assert.deepEqual(calls, [...verified, ['signInWithPassword', { email: 'new@example.test', password: 'fixture-password' }]])

  calls.length = 0
  assert.equal((await enter({})).location, '/auth/login?notice=email_confirmed', 'without a password the member signs in')
  assert.deepEqual(calls, verified)

  calls.length = 0
  passwordError = { code: 'invalid_credentials' }
  assert.equal((await enter({ password: 'not-the-password' })).location, '/auth/login?notice=email_confirmed', 'the address stays confirmed')

  calls.length = 0
  for (const code of ['', '48291', '4829134', 'abcdef', '482 913']) assert.match((await enter({ code })).returned, /isn’t right/)
  assert.deepEqual(calls, [], 'what is no code never reaches Auth')

  for (const [error, expected] of [[{ status: 403, code: 'otp_expired', message: 'do-not-echo' }, /^refused$/], [{ status: 429 }, /Too many tries/], [{ status: 503 }, /Try again in a moment/], [{}, /Try again in a moment/]]) {
    calls.length = 0
    answer = { data: { user: null }, error }
    assert.match((await enter({ password: 'fixture-password' })).returned, expected)
    assert.deepEqual(calls.map(([name]) => name), ['verifyOtp'], 'a refused code never reaches the password sign-in')
  }
})

test('a reset code sets the password in the isolated session and ends at sign-in; a refused password is chosen again there', async () => {
  const updates = [], verified = []
  let claims = { sub: member, amr: [{ method: 'otp' }] }
  let updateError = null
  globalThis.routeTestLink = { client: { auth: {
    verifyOtp: async (args) => { verified.push(args); return { data: { user: { id: member, email: 'member@example.test' } }, error: null } },
    getClaims: async () => ({ data: { claims } }), updateUser: async (data) => { updates.push(data); return { error: updateError } }, signOut: async () => ({ error: null }),
  } } }
  globalThis.routeTestSession.supabase = new Proxy({}, { get: () => assert.fail('a reset never touches the ordinary session') })
  const reset = async (fields = {}) => {
    const form = new FormData()
    for (const [name, value] of Object.entries({ email: 'member@example.test', code: '482913', password: 'a-new-long-password', confirmation: 'a-new-long-password', ...fields })) form.set(name, value)
    try { return { returned: await resetWithCode(null, form) } } catch (error) { return { location: error.message } }
  }
  assert.match((await reset({ password: 'short', confirmation: 'short' })).returned, /at least 12 characters/)
  assert.match((await reset({ confirmation: 'something else' })).returned, /do not match/)
  assert.deepEqual(verified, [], 'a password that cannot be saved does not spend the code')
  assert.equal((await reset()).location, '/auth/login?notice=password_updated')
  assert.deepEqual([verified, updates], [[{ type: 'recovery', email: 'member@example.test', token: '482913' }], [{ password: 'a-new-long-password' }]])
  for (const [code, reason] of [['same_password', 'same_password'], ['weak_password', 'weak_password'], ['unexpected_failure', 'not_saved']]) {
    updateError = { code, message: 'do-not-echo' }
    assert.equal((await reset()).location, `/auth/reset-password?error=${reason}`)
  }
  updates.length = 0
  claims = { sub: member, amr: [{ method: 'password' }] }
  assert.equal((await reset()).returned, 'refused', 'a session that is not a link session is never used')
  assert.deepEqual(updates, [])
})

test('Google or Discord with another address returns to the invitation it started from', async () => {
  const token = 'b'.repeat(64)
  const back = async (params, cookie) => (await callback(new NextRequest(`http://localhost/auth/callback?${params}`, { headers: cookie ? { cookie: `oauth_invitation=${cookie}` } : {} }))).headers.get('location')
  const refused = 'error=hook_error&error_description=Registration+requires+a+valid+invitation.'
  assert.equal(await back(refused, token), `http://localhost/auth/signup?token=${token}&error=invitation_required`)
  assert.equal(await back('error=access_denied', token), `http://localhost/auth/signup?token=${token}&error=oauth_cancelled`)
  assert.equal(await back('error=hook_error&error_description=Registration+is+currently+closed.', token), 'http://localhost/auth/login?error=signup_not_allowed')
  assert.equal(await back(refused, 'https://elsewhere.example'), 'http://localhost/auth/login?error=invitation_required', 'only a token is carried')
  assert.equal(await back(refused), 'http://localhost/auth/login?error=invitation_required')
})

test('signing in before confirming offers a new email, and only Auth\'s own answer after the right password says so', async () => {
  const session = globalThis.routeTestSession
  const form = new FormData()
  form.set('email', 'new@example.test')
  form.set('password', 'fixture-password')
  let code = 'email_not_confirmed'
  session.supabase = { from: () => assert.fail('no session, no read'), auth: { signInWithPassword: async () => ({ data: { user: null }, error: { code, status: 400 } }) } }
  assert.deepEqual(await login('', form), { unconfirmed: 'new@example.test' })
  code = 'invalid_credentials'
  assert.match(await login('', form), /Sign-in failed/)
})

test('password and both OAuth providers keep existing sessions and recovery across all registration modes', async () => {
  const session = globalThis.routeTestSession
  const form = new FormData()
  form.set('email', 'member@example.test')
  form.set('password', 'fixture-password')
  form.set('next', '/profile')
  const user = { id: member, email: 'member@example.test', email_confirmed_at: '2026-01-01T00:00:00Z', user_metadata: { profile_setup_complete: true } }
  for (const mode of ['invite_only', 'open', 'closed', null]) {
    let activeProvider
    session.supabase = {
      rpc: () => assert.fail(`Existing sign-in and recovery must not read policy ${mode}`),
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
      auth: {
        signInWithPassword: async () => ({ data: { user }, error: null }),
        resetPasswordForEmail: async () => ({ error: null }),
        getClaims: async () => ({ data: { claims: { sub: member, amr: [{ method: 'oauth' }] } } }),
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
    await assert.rejects(login('', form), { message: '/profile' })
    assert.deepEqual(await forgotPassword('', form), { sent: 'member@example.test' })
    globalThis.routeTestLink = { client: { auth: {
      verifyOtp: async () => ({ data: { user }, error: null }),
      signOut: async () => ({ error: null }),
    } } }
    const link = new FormData()
    for (const [name, value] of [['type', 'signup'], ['token_hash', 'fixture'], ['next', '/profile']]) link.set(name, value)
    await assert.rejects(confirmEmailLink('', link), { message: '/auth/login?notice=email_confirmed&next=%2Fprofile' })
    for (const provider of ['google', 'discord']) {
      form.set('provider', provider)
      await assert.rejects(startOAuth('', form), { message: `https://provider.example.test/${provider}` })
      const response = await callback(new NextRequest(`http://localhost/auth/callback?code=${provider}&next=%2Fprofile`))
      assert.equal(response.headers.get('location'), 'http://localhost/profile')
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
    getClaims: async () => ({ data: { claims: { sub: member, amr: [{ method: 'oauth' }] } } }),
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
    ['error=server_error&error_code=unexpected_failure&error_description=Error+creating+identity', 'method_not_connected'],
    ['error=server_error&error_description=ERROR%3A+This+sign-in+method+is+not+confirmed+yet.+%28SQLSTATE+42501%29', 'method_not_connected'],
    ['error=server_error&error_description=do-not-echo-provider-details', 'auth_callback_failed'],
    ['code=missing', 'oauth_email_required'],
    ['code=unverified', 'oauth_email_required'],
  ]) {
    const response = await callback(new NextRequest(`http://localhost/auth/callback?${params}&next=%2Fprofile`))
    assert.equal(response.headers.get('location'), `http://localhost/auth/login?error=${expected}&next=%2Fprofile`)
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
  session.supabase.rpc = async () => ({ data: null, error: { code: 'PT409' } })
  assert.equal((await saveRegistrationMode(update)).stale, true, 'MIG-018 conflict code (HTTP 409)')
  const settings = { mode: 'open', revision: 1, updated_at: '2026-01-01T00:00:00+00:00', changed_by_name: 'Synthetic admin' }
  session.supabase.rpc = async () => ({ data: settings, error: null })
  assert.deepEqual(await saveRegistrationMode(update), { settings })
})

test('member search loads every authorized page and can match a later name without accents', async () => {
  const session = globalThis.routeTestSession
  const entry = {
    id: '30000000-0000-4000-8000-000000000001',
    username: 'directory_fixture',
    avatar_url: null,
    is_self: false,
    display_name: 'Directory fixture',
    joined_at: '2026-01-01T00:00:00+00:00',
    last_sign_in_at: null, last_active_at: null,
    email_verified: true,
    is_admin: false,
    providers: ['email'],
  }
  const offsets = []
  session.user = { id: member }
  session.supabase = client
  handleRequest = (url, init) => {
    assert.equal(url.pathname, '/rest/v1/rpc/admin_member_directory')
    assert.equal(init.method, 'POST')
    const { p_offset, p_order } = JSON.parse(init.body)
    offsets.push(p_offset)
    assert.equal(p_order, 'longest_ago')
    if (p_offset === 0) {
      return Response.json({ members: Array.from({ length: 25 }, () => entry), has_more: true })
    }
    assert.equal(p_offset, 25)
    return Response.json({
      members: [{ ...entry, display_name: 'Áda Lovelace', email: 'synthetic@example.test' }],
      has_more: false,
    })
  }
  const result = await loadMembersForSearch(null, 'longest_ago')
  assert.deepEqual(offsets, [0, 25])
  assert.equal(result.members?.length, 26)
  assert.deepEqual(result.members?.filter((row) => matchesSearch([row.display_name], 'ADA love')), [
    { ...entry, display_name: 'Áda Lovelace', condition: null },
  ])
})

test('FT-0031: the member directory keeps a trusted profile photo, drops any other address, and accepts a database without the field', async () => {
  const session = globalThis.routeTestSession
  session.user = { id: member }
  session.supabase = client
  const base = {
    id: '30000000-0000-4000-8000-000000000002', username: null, is_self: false, display_name: 'Photo fixture', joined_at: '2026-01-01T00:00:00+00:00',
    last_sign_in_at: null, last_active_at: null, email_verified: true, is_admin: false, providers: ['email'],
  }
  const trusted = 'https://lh3.googleusercontent.com/a/photo-fixture'
  handleRequest = () => Response.json({ has_more: false, members: [
    { ...base, avatar_url: trusted },
    { ...base, id: '30000000-0000-4000-8000-000000000003', avatar_url: 'https://attacker.example.test/x.png' },
    { ...base, id: '30000000-0000-4000-8000-000000000004' },
  ] })
  const result = await loadMembersForSearch()
  assert.deepEqual(result.members?.map((row) => row.avatar_url), [trusted, null, null])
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
  assert.equal((await preferences.PATCH(request('PATCH', { theme_id: 'lemonade' }))).status, 401)

  const other = '20000000-0000-4000-8000-000000000003'
  const records = new Map([
    [member, { theme_id: 'unavailable-theme', appearance_mode: 'system' }],
    [other, { theme_id: 'marquee', appearance_mode: 'light' }],
  ])
  session.user = { id: member }
  handleRequest = () => assert.fail('Invalid preferences reached PostgREST')
  // Retired themes (MAINT-08.1) are read as their replacement but can never be saved again.
  for (const input of [{ id: other, theme_id: 'monochrome' }, { theme_id: 'unavailable-theme' }, { theme_id: 'afterglow' }, { theme_id: 'marquee' }, { theme_id: 'liquid-glass' }, { appearance_mode: 'auto' }, {}]) {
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
  // The server-rendered appearance cache is keyed to the session member (unset theme stays unset).
  const cookie = (response) => response.headers.getSetCookie().find((c) => c.startsWith('show-tracker-appearance='))
  assert.match(decodeURIComponent(cookie(existing)), new RegExp(`^show-tracker-appearance=v1:${member}:-:system;`))
  assert.match(cookie(existing), /HttpOnly/i)
  assert.match(cookie(existing), /SameSite=lax/i)
  const saved = await preferences.PATCH(request('PATCH', { theme_id: 'monochrome', appearance_mode: 'dark' }))
  assert.equal(saved.status, 200)
  assert.match(decodeURIComponent(cookie(saved)), new RegExp(`^show-tracker-appearance=v1:${member}:monochrome:dark;`))
  assert.deepEqual(await (await preferences.GET()).json(), { theme_id: 'monochrome', appearance_mode: 'dark' })
  session.user = { id: other }
  assert.deepEqual(await (await preferences.GET()).json(), { theme_id: 'crimson', appearance_mode: 'light' })
  assert.equal(records.get(other).theme_id, 'marquee', 'reading never rewrites the stored value')
  session.user = { id: member }
})

test('past show date sort is validated and applied before pagination', async () => {
  handleRequest = () => assert.fail('Invalid sort reached PostgREST')
  assert.equal((await getPastShows(new NextRequest('http://localhost/api/shows/past?sort=invalid'))).status, 400)
  for (const [input, expected] of [['', 'date_time.desc,id.asc'], ['&sort=soonest', 'date_time.asc,id.asc']]) {
    handleRequest = (url, init) => {
      assert.equal(url.pathname, '/rest/v1/shows')
      assert.equal(init.method, 'GET')
      if (url.searchParams.get('select')?.includes('schedule:show_schedule_items')) {
        assert.ok(url.searchParams.getAll('date_time').some((value) => value.startsWith('gte.')))
        assert.equal(url.searchParams.get('offset'), '0')
        return Response.json([], { headers: { 'Content-Range': '*/0' } })
      }
      assert.equal(url.searchParams.get('order'), expected)
      assert.equal(url.searchParams.get('offset'), '20')
      return Response.json([], { headers: { 'Content-Range': '*/20' } })
    }
    const result = await getPastShows(new NextRequest('http://localhost/api/shows/past?page=2' + input))
    assert.equal(result.status, 200)
  }
})

const { GET: getCostsSummary } = await import('../../app/api/costs/summary/route.ts')

test('costs summary keeps its response contract, including spend_by_category emoji', async () => {
  handleRequest = (url) => {
    const result = (rows) => Response.json(rows, { headers: { 'Content-Range': `0-${Math.max(rows.length - 1, 0)}/${rows.length}` } })
    // No festival is involved here: its expenses answer empty, and so does the member's merchandise (FT-0198).
    if (url.pathname === '/rest/v1/festival_costs' || url.pathname === '/rest/v1/merch_items') return result([])
    // The show arrives with the member's own answer, expenses and artist selection.
    assert.equal(url.pathname, '/rest/v1/shows')
    for (const join of ['mine', 'going', 'costs', 'picks']) assert.match(url.searchParams.get(`${join}.user_id`) ?? '', /^eq\./, `${join}: the member's own rows only`)
    return result([{ id: show, title: 'Fixture show', date_time: '2026-06-01T00:00:00Z', show_artists: [], lineup: [], picks: [], mine: [{ status: 'going' }], going: [{ status: 'going' }], costs: [
      { id: 'ticket-cost', show_id: show, category: 'ticket', amount_minor: 5000 },
      { id: 'food-cost', show_id: show, category: 'food_drink', amount_minor: 1500 },
    ] }])
  }
  const response = await getCostsSummary(new NextRequest('http://localhost/api/costs/summary?year=2026'))
  assert.equal(response.status, 200)
  const summary = await response.json()
  assert.deepEqual(Object.keys(summary).sort(), [
    'attended_shows_with_costs', 'attended_spend', 'average_per_show', 'cheapest_show', 'cost_per_artist', 'festival_spend',
    'merch', 'most_expensive_show', 'spend_by_category', 'total_attended_shows', 'total_shows_with_costs', 'total_spend', 'year',
  ])
  // The application UI renders icons, not this field, but API consumers still receive it.
  assert.deepEqual(summary.spend_by_category, [
    { category: 'ticket', label: 'Ticket', emoji: '\u{1F3AB}', total: 50 },
    { category: 'food_drink', label: 'Food & Drink', emoji: '\u{1F354}', total: 15 },
  ])
})

test('costs summary carries only the signed-in member\'s own merchandise counts, read on their session and filtered to them (FT-0198)', async () => {
  const seen = []
  handleRequest = (url) => {
    const result = (rows) => Response.json(rows, { headers: { 'Content-Range': `0-${Math.max(rows.length - 1, 0)}/${rows.length}` } })
    if (url.pathname === '/rest/v1/rpc/my_features') return Response.json({ merch: 'on' })
    if (url.pathname === '/rest/v1/merch_items') {
      seen.push(url.searchParams.get('user_id'))
      return result([
        { id: 'm1', quantity: 2, is_signed: true, is_limited_edition: false, purchase_date: null, show: { date_time: '2026-06-01T00:00:00Z' } },
        { id: 'm2', quantity: 1, is_signed: false, is_limited_edition: true, purchase_date: '2026-09-09', show: null },
        { id: 'm3', quantity: 5, is_signed: false, is_limited_edition: false, purchase_date: '2025-01-01', show: null },
      ])
    }
    if (url.pathname === '/rest/v1/shows') return result([{ id: show, date_time: '2026-06-01T00:00:00Z' }])
    return result([])
  }
  const response = await getCostsSummary(new NextRequest('http://localhost/api/costs/summary?year=2026'))
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).merch, { items: 3, signed: 2, limited: 1 }, 'the 2025 item is not counted in 2026')
  assert.equal(seen.length, 1)
  assert.match(seen[0], /^eq\.[0-9a-f-]{36}$/i, 'the read is filtered to one member (RLS also enforces it)')
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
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
  const { Dialog, DialogContent, DialogTitle, DialogDescription } = await import('../../components/ui/dialog.tsx')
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
  const { themeRegistry, resolvePalette, showCardTones, fieldTones } = await import('../../lib/theme-registry.ts')
  const channel = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  const luminance = rgb => {
    const [r, g, b] = rgb.map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const rgb = hex => [0, 1, 2].map(i => channel(hex, i))
  const mix = (top, bottom, alpha) => top.map((v, i) => v * alpha + bottom[i] * (1 - alpha))
  const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
  const failures = []
  for (const id of Object.keys(themeRegistry)) {
    for (const appearance of ['light', 'dark']) {
      const p = resolvePalette(id, appearance)
      for (const surface of ['background', 'surface', 'raised', 'selected']) {
        for (const text of ['foreground', 'muted', 'subtle', 'primary']) {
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
      // Danger text (field errors, destructive menu items and buttons, the danger badge) on every page surface, and on
      // its own 10% to 12% tint. Crimson Light draws no red tint on a grey surface, so that one pairing is not held.
      for (const surface of ['background', 'surface', 'raised']) {
        const direct = ratio(rgb(p.danger), rgb(p[surface]))
        if (direct < 4.5) failures.push(`${id}/${appearance} danger on ${surface}: ${direct.toFixed(2)}`)
        if (surface === 'raised' && id === 'crimson' && appearance === 'light') continue
        for (const alpha of [0.1, 0.12]) {
          const value = ratio(rgb(p.danger), mix(rgb(p.danger), rgb(p[surface]), alpha))
          if (value < 4.5) failures.push(`${id}/${appearance} danger on ${alpha} tinted ${surface}: ${value.toFixed(2)}`)
        }
      }
      // A selected RSVP button is its status colour on a 12% tint of itself over `raised` (narrow screens), or the
      // background colour on the solid status colour (wide screens). Success and warning badges use a 15% tint.
      for (const status of ['success', 'warning', 'declined']) {
        const tinted = ratio(rgb(p[status]), mix(rgb(p[status]), rgb(p.raised), 0.12))
        if (tinted < 4.5) failures.push(`${id}/${appearance} ${status} RSVP tint: ${tinted.toFixed(2)}`)
        const solid = ratio(rgb(p.background), rgb(p[status]))
        if (solid < 4.5) failures.push(`${id}/${appearance} ${status} RSVP solid: ${solid.toFixed(2)}`)
        if (status === 'declined') continue
        const badge = ratio(rgb(p[status]), mix(rgb(p[status]), rgb(p.surface), 0.15))
        if (badge < 4.5) failures.push(`${id}/${appearance} ${status} badge: ${badge.toFixed(2)}`)
        // The shipped badge pulls the label 15% toward the foreground (components/ui/badge.tsx) so it also holds on `selected`.
        for (const surface of ['background', 'surface', 'raised', 'selected']) {
          const label = mix(rgb(p[status]), rgb(p.foreground), 0.85)
          const shipped = ratio(label, mix(rgb(p[status]), rgb(p[surface]), 0.15))
          if (shipped < 4.5) failures.push(`${id}/${appearance} ${status} badge label on ${surface}: ${shipped.toFixed(2)}`)
        }
      }
      // A field has a surface of its own (fieldTones): what is typed, the placeholder and an accent.
      for (const text of ['foreground', 'muted', 'subtle', 'primary']) {
        const value = ratio(rgb(p[text]), rgb(fieldTones(id, appearance).surface))
        if (value < 4.5) failures.push(`${id}/${appearance} ${text} in a field: ${value.toFixed(2)}`)
      }
      // Show cards and tour and festival cards have tones of their own (showCardTones): the same texts, chips, badges and answers.
      const card = showCardTones(id, appearance)
      for (const tone of ['rest', 'open', 'tray', 'inset']) {
        const ground = rgb(card[tone])
        const drawn = Object.fromEntries(['foreground', 'muted', 'subtle', 'primary', 'danger'].map((text) => [text, [rgb(p[text]), ground]]))
        drawn['primary chip'] = [rgb(p.primary), mix(rgb(p.primary), ground, 0.12)]
        for (const status of ['success', 'warning']) drawn[`${status} badge`] = [mix(rgb(p[status]), rgb(p.foreground), 0.85), mix(rgb(p[status]), ground, 0.15)]
        if (tone === 'inset') for (const status of ['success', 'warning', 'declined']) drawn[`${status} answer`] = [rgb(p[status]), mix(rgb(p[status]), ground, 0.12)]
        for (const [what, [text, under]] of Object.entries(drawn)) {
          if (ratio(text, under) < 4.5) failures.push(`${id}/${appearance} ${what} on a show card (${tone}): ${ratio(text, under).toFixed(2)}`)
        }
      }
      // Icon-only destructive controls may hover onto the selected fill, where graphics need 3:1.
      if (ratio(rgb(p.danger), rgb(p.selected)) < 3) failures.push(`${id}/${appearance} danger icon on selected`)
      // Solid fills: on-primary text on the fill and its hover; destructive buttons draw on-danger over danger-fill.
      for (const [text, fill] of [['on-primary', 'primary-fill'], ['on-primary', 'primary-hover'], ['on-danger', 'danger-fill'], ['selected-foreground', 'selected']]) {
        const value = ratio(rgb(p[text]), rgb(p[fill]))
        if (value < 4.5) failures.push(`${id}/${appearance} ${text} on ${fill}: ${value.toFixed(2)}`)
      }
    }
  }
  assert.deepEqual(failures, [])
})

test('avatar URLs are limited to the trusted Blob store and Google photos, and untrusted ones never reach other members (L-01)', async () => {
  const { isTrustedAvatarUrl } = await import('../../lib/avatar-url.ts')
  const { summarizeRsvps } = await import('../../lib/rsvp-display.ts')
  const trusted = [
    'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/hash/id.webp',
    'https://lh3.googleusercontent.com/a/photo=s96-c',
    'https://LH6.googleusercontent.com/a/photo', // the host is case-insensitive, like the database pattern
  ]
  const untrusted = [
    null, '', 'http://dorosdstv5ifoevu.public.blob.vercel-storage.com/a.webp', 'https://example.test/a.png',
    'https://someoneelse.public.blob.vercel-storage.com/a.webp', // any other Blob store, including an attacker's own
    'https://public.blob.vercel-storage.com.evil.test/a.webp', 'https://evil.test/public.blob.vercel-storage.com/a.webp',
    'https://dorosdstv5ifoevu.public.blob.vercel-storage.com.evil.test/a.webp',
    'https://user:pw@dorosdstv5ifoevu.public.blob.vercel-storage.com/a.webp', 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com:8443/a.webp',
    'https://cdn.discordapp.com/avatars/1/a.png', // Discord photos are never copied to a profile
    'https://googleusercontent.com.evil.test/a.png', 'https://www.googleusercontent.com/a.png', 'https://lh7.googleusercontent.com/a.png',
    'https://evil.lh3.googleusercontent.com/a.png', 'https://lh3.googleusercontent.com:8443/a.png',
    'HTTPS://lh3.googleusercontent.com/a.png', 'Https://dorosdstv5ifoevu.public.blob.vercel-storage.com/a.webp', // scheme is case-sensitive, as the rollback check is
    'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/a b.webp', 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/a.webp\n',
    '//dorosdstv5ifoevu.public.blob.vercel-storage.com/a.webp', 'javascript:alert(1)',
    'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/' + 'a'.repeat(2100),
  ]
  for (const url of trusted) assert.equal(isTrustedAvatarUrl(url), true, url)
  for (const url of untrusted) assert.equal(isTrustedAvatarUrl(url), false, String(url).slice(0, 60))

  const [good, bad] = [uuid(1), uuid(2)]
  const profiles = new Map([
    [good, { display_name: 'Good', avatar_url: trusted[0] }],
    [bad, { display_name: 'Bad', avatar_url: 'https://tracker.example.test/pixel.png' }],
  ])
  const { rsvps } = summarizeRsvps(
    [{ user_id: good, name: null, status: 'going' }, { user_id: bad, name: null, status: 'going' }], profiles, good)
  assert.deepEqual(rsvps.going.map((m) => m.avatarUrl), [trusted[0], null])
})

test('merch deletion reports not found when row-level security removes nothing, and success only when a row went', async () => {
  const id = uuid(7)
  for (const [rows, status] of [[[], 404], [[{ id }], 200]]) {
    handleRequest = (url, init) => {
      assert.equal(init.method, 'DELETE')
      assert.equal(url.pathname, '/rest/v1/merch_items')
      return Response.json(rows)
    }
    const response = await merch.DELETE(new Request('http://localhost/api/merch/' + id, { method: 'DELETE' }), { params: Promise.resolve({ id }) })
    assert.equal(response.status, status)
  }
})

test('uploads are validated, never overwrite, fail closed for an untrusted token, and only a member-owned avatar is deleted', async () => {
  const { POST: uploadPoster } = await import('../../app/api/upload-poster/route.ts')
  const { POST: uploadMerch } = await import('../../app/api/upload-merch-image/route.ts')
  const { deleteOwnedBlob, uploadProfilePhoto } = await import('../../lib/profile-photo.server.ts')
  const goodToken = process.env.BLOB_READ_WRITE_TOKEN
  const trustedHost = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/'
  const calls = []
  globalThis.routeTestBlob = {
    async put(path, _bytes, options) { calls.push(['put', path, options]); return { url: trustedHost + path } },
    async del(url, options) { calls.push(['del', url, options.token]) },
  }
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer()
  const form = (bytes = png, type = 'image/png', name = 'a.png') => {
    const body = new FormData()
    body.set('file', new File([bytes], name, { type }))
    return new Request('http://localhost/api/upload', { method: 'POST', body })
  }
  const userId = member
  const prefix = 'avatars/' + createHash('sha256').update(userId).digest('hex') + '/'
  const quiet = console.error
  console.error = () => {}
  try {
    // Valid uploads: unique names in the existing directories under the upload's UTC year and month (Bundle 7B), extension from the type, no overwrite.
    for (const [route, dir] of [[uploadPoster, 'posters/'], [uploadMerch, 'merch/']]) {
      calls.length = 0
      const response = await route(form(png, 'image/png', 'evil.png/../../x'))
      assert.equal(response.status, 200)
      const [[, path, options]] = calls
      assert.match(path, new RegExp('^' + dir + '\\d{4}/(?:0[1-9]|1[0-2])/\\d+-[a-z0-9]+\\.png$'))
      assert.equal(options.allowOverwrite, false)
      assert.equal(options.token, goodToken)
      assert.equal(options.access, 'public')
      assert.equal((await response.json()).url, trustedHost + path)
    }

    // Validation refuses before any Blob call.
    calls.length = 0
    for (const route of [uploadPoster, uploadMerch]) {
      assert.equal((await route(form(png, 'image/svg+xml', 'a.svg'))).status, 400)
      assert.equal((await route(form(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/png'))).status, 400)
      assert.equal((await route(form(png, 'image/jpeg'))).status, 400)
    }
    assert.deepEqual(calls, [])

    // A token for any other store, a malformed token or no token: refused before any Blob call.
    for (const token of ['vercel_blob_rw_SOMEONEELSESTORE_fixturesecret123', 'nonsense', undefined]) {
      if (token === undefined) delete process.env.BLOB_READ_WRITE_TOKEN; else process.env.BLOB_READ_WRITE_TOKEN = token
      assert.equal((await uploadPoster(form())).status, 503)
      assert.equal((await uploadMerch(form())).status, 503)
      await assert.rejects(uploadProfilePhoto(png, 'image/png', userId), { status: 503 })
      await deleteOwnedBlob(trustedHost + prefix + show + '.webp', userId)
    }
    assert.deepEqual(calls, [])

    // No token, but the trusted store is connected to the project: production uses its own credentials, every other deployment stays without uploads.
    try {
      Object.assign(process.env, { BLOB_STORE_ID: 'store_dorosdstv5ifoevu', VERCEL_ENV: 'preview' })
      assert.equal((await uploadPoster(form())).status, 503)
      await assert.rejects(uploadProfilePhoto(png, 'image/png', userId), { status: 503 })
      assert.deepEqual(calls, [])
      process.env.VERCEL_ENV = 'production'
      for (const upload of [uploadPoster, uploadMerch]) assert.equal((await upload(form())).status, 200)
      await uploadProfilePhoto(png, 'image/png', userId)
      assert.deepEqual(calls.map(([, , options]) => [options.storeId, 'token' in options]), Array(3).fill(['dorosdstv5ifoevu', false]))
    } finally {
      delete process.env.BLOB_STORE_ID
      delete process.env.VERCEL_ENV
    }
    process.env.BLOB_READ_WRITE_TOKEN = goodToken

    // A store that answers with a different host than the trusted one is refused.
    globalThis.routeTestBlob.put = async (path) => ({ url: 'https://someoneelsestore.public.blob.vercel-storage.com/' + path })
    assert.equal((await uploadPoster(form())).status, 502)
    assert.equal((await uploadMerch(form())).status, 502)
    await assert.rejects(uploadProfilePhoto(png, 'image/png', userId), { status: 503 })

    // Avatar upload names a fresh UUID under the member's own prefix and never overwrites.
    globalThis.routeTestBlob.put = async (path, _bytes, options) => { calls.push(['put', path, options]); return { url: trustedHost + path } }
    calls.length = 0
    const url = await uploadProfilePhoto(png, 'image/png', userId)
    assert.match(url, new RegExp('^' + trustedHost.replace(/\./g, '\\.') + prefix + '[0-9a-f-]{36}\\.webp$'))
    assert.equal(calls[0][2].allowOverwrite, false)

    // Deleting: only a trusted-store avatar under the member's own prefix. Everything else is skipped.
    calls.length = 0
    await deleteOwnedBlob('https://someoneelsestore.public.blob.vercel-storage.com/' + prefix + show + '.webp', userId)
    await deleteOwnedBlob(trustedHost + 'avatars/' + 'a'.repeat(64) + '/' + show + '.webp', userId) // another member's prefix
    await deleteOwnedBlob(trustedHost + prefix + 'not-a-uuid.webp', userId)
    await deleteOwnedBlob(trustedHost + 'posters/1-abc.png', userId) // a poster, an existing artwork URL
    await deleteOwnedBlob(trustedHost + 'merch/1-abc.png', userId)
    await deleteOwnedBlob(trustedHost + 'posters/2026/12/1-abc.png', userId) // the new month-prefixed layout is protected the same way
    await deleteOwnedBlob(trustedHost + 'merch/2026/12/1-abc.png', userId)
    await deleteOwnedBlob(trustedHost + prefix + show + '.webp?x=1', userId)
    assert.deepEqual(calls, [])
    const own = trustedHost + prefix + show + '.webp'
    await deleteOwnedBlob(own, userId)
    assert.deepEqual(calls, [['del', own, goodToken]])
  } finally {
    console.error = quiet
    delete globalThis.routeTestBlob
    process.env.BLOB_READ_WRITE_TOKEN = goodToken
  }
})

test('POST /api/releases with an empty body refreshes every active artist: duplicates, updates, partial failures, last_checked, auth (M-02b)', async () => {
  const { POST: refreshAll } = await import('../../app/api/releases/route.ts')
  const day = 24 * 60 * 60 * 1000
  const dateOf = (daysAgo) => new Date(Date.now() - daysAgo * day).toISOString().slice(0, 10)
  const album = (id, type, date, extra = {}) => ({
    id, name: 'Album ' + id, album_type: type, release_date: date, total_tracks: 3,
    external_urls: { spotify: 'https://open.spotify.com/album/' + id }, images: [{ url: 'https://i.scdn.co/image/' + id }], artists: [{ id: 'x' }], ...extra,
  })

  // A stateful fake of the two tables the route uses. releases.spotify_id is UNIQUE in the schema
  // (releases_spotify_id_key), so an upsert on it replaces the row in place and keeps its id.
  const artists = [
    { id: 'a1', artist_name: 'First Artist', spotify_id: 'sp-1', is_active: true, last_checked: null },
    { id: 'a2', artist_name: 'Second Artist', spotify_id: 'sp-2', is_active: true, last_checked: null },
    { id: 'a3', artist_name: 'Third Artist', spotify_id: 'sp-3', is_active: true, last_checked: null },
    { id: 'a4', artist_name: 'Retired Artist', spotify_id: 'sp-4', is_active: false, last_checked: null },
  ]
  const releases = new Map()
  let nextId = 1
  const writes = []
  let artistsError = null
  let insertFailsFor = null
  const db = {
    from: (table) => {
      if (table === 'artists') {
        return {
          // The paged read of every tracked artist: eq, order, then range until a page comes back empty.
          select: () => ({
            eq: (column, value) => {
              const read = (from, to) => ({ data: artistsError ? null : artists.filter((row) => row[column] === value).slice(from, to + 1).map((row) => ({ ...row })), error: artistsError })
              const chain = { order: () => chain, range: async (from, to) => read(from, to) }
              return chain
            },
          }),
          // The conditional writes of the refresh claim (FT-0151): every filter must hold for the row to change.
          update: (values) => {
            const filters = []
            const run = async () => {
              const changed = artists.filter((row) => filters.every((matches) => matches(row)))
              for (const row of changed) { writes.push(['artists.update', row.id]); Object.assign(row, values) }
              return { data: changed.map((row) => ({ id: row.id })), error: null }
            }
            const chain = {
              eq: (column, value) => { filters.push((row) => row[column] === value); return chain },
              in: (column, values) => { filters.push((row) => values.includes(row[column])); return chain },
              or: (expression) => {
                const cutoff = expression.match(/^last_checked\.is\.null,last_checked\.lt\.(.+)$/)[1]
                filters.push((row) => row.last_checked === null || row.last_checked < cutoff)
                return chain
              },
              select: run,
              then: (resolve, reject) => run().then(resolve, reject),
            }
            return chain
          },
        }
      }
      assert.equal(table, 'releases')
      return {
        // MAINT-15 part D: the refresh first inserts with ignoreDuplicates (PostgREST returns only the rows inserted),
        // then updates the rest with a payload that has no artist_id, so DO UPDATE never sets it.
        upsert: (rows, options) => {
          assert.equal(options.onConflict, 'spotify_id')
          return {
            select: async () => {
              if (rows.some((row) => row.artist_id === insertFailsFor)) return { data: null, error: { message: 'insert failed' } }
              const out = []
              for (const row of rows) {
                const existing = releases.get(row.spotify_id)
                if (options.ignoreDuplicates) {
                  assert.ok(row.artist_id, 'an inserted release names the artist whose refresh found it')
                  if (existing) continue
                  const saved = { ...row, id: nextId++ }
                  releases.set(row.spotify_id, saved)
                  out.push(saved)
                } else {
                  assert.equal('artist_id' in row, false, 'the metadata update never carries artist_id')
                  const saved = { ...(existing ?? {}), ...row, id: existing?.id ?? nextId++ }
                  releases.set(row.spotify_id, saved)
                  out.push(saved)
                }
              }
              writes.push(['releases.upsert', rows.length])
              return { data: out, error: null }
            },
          }
        },
      }
    },
  }
  globalThis.routeTestAdminClient = db

  const catalog = { 'sp-1': [], 'sp-2': [], 'sp-3': [] }
  const failing = new Set()
  const requested = []
  let tokenCalls = 0
  const realFetch = globalThis.fetch
  const quiet = console.error
  console.error = () => {}
  globalThis.fetch = async (url) => {
    const text = String(url)
    if (text.includes('/api/token')) { tokenCalls++; return Response.json({ access_token: 'fixture-token', expires_in: 3600 }) }
    const id = text.match(/\/v1\/artists\/([^/]+)\/albums/)?.[1]
    assert.ok(id, 'only the album endpoint is called: ' + text)
    requested.push(id)
    return failing.has(id) ? new Response('nope', { status: 500 }) : Response.json({ items: catalog[id] })
  }
  const post = (body = {}) => refreshAll(new NextRequest('http://localhost/api/releases', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }))
  // Every run below is meant to reach Spotify, so each one starts past the cooldown.
  const dueAgain = () => artists.forEach((row) => { row.last_checked = null })
  try {
    // Authentication: nobody signed in means nothing is read, written or sent to Spotify.
    globalThis.routeTestSession.user = null
    assert.equal((await post()).status, 401)
    assert.deepEqual([requested.length, tokenCalls, writes.length], [0, 0, 0])
    globalThis.routeTestSession.user = { id: member }

    // Several artists in one run. The inactive artist is never requested. Releases older than six months are ignored.
    catalog['sp-1'] = [album('r1', 'album', dateOf(10)), album('r1b', 'single', dateOf(60)), album('too-old', 'album', dateOf(200))]
    catalog['sp-2'] = [album('r2', 'single', dateOf(3))]
    catalog['sp-3'] = []
    let response = await post()
    let body = await response.json()
    assert.equal(response.status, 200)
    assert.equal(body.totalArtists, 3)
    assert.deepEqual(requested, ['sp-1', 'sp-2', 'sp-3'])
    assert.deepEqual(body.results.map((r) => [r.artist, r.status, r.newReleases]), [
      ['First Artist', 'success', 2], ['Second Artist', 'success', 1], ['Third Artist', 'no_new_releases', 0],
    ])
    assert.equal(body.totalNewReleases, 3)
    assert.deepEqual([...releases.keys()].sort(), ['r1', 'r1b', 'r2'], 'the 200-day-old release is outside the six-month window')
    const stamped = (id) => artists.find((row) => row.id === id).last_checked
    assert.ok([stamped('a1'), stamped('a2'), stamped('a3')].every((v) => Number.isFinite(Date.parse(v))), 'every checked artist is stamped, including one with nothing new')
    assert.equal(stamped('a4'), null, 'an inactive artist is not checked or stamped')

    // Duplicate prevention: the same run again adds no rows and keeps the existing ids.
    const idsBefore = [...releases.values()].map((row) => row.id).sort()
    dueAgain()
    response = await post()
    body = await response.json()
    assert.equal(releases.size, 3)
    assert.deepEqual([...releases.values()].map((row) => row.id).sort(), idsBefore)
    assert.equal(body.totalNewReleases, 0, 'only releases stored for the first time count as new; updated rows do not (MAINT-15 part D)')

    // Two refreshes at once still cannot create a second row for a release.
    dueAgain()
    requested.length = 0
    const together = await Promise.all([post(), post()])
    assert.deepEqual(together.map((r) => r.status).sort(), [200, 429])
    assert.deepEqual(requested.sort(), ['sp-1', 'sp-2', 'sp-3'], 'one of the two does the work; each artist is read once')
    assert.equal(releases.size, 3)

    // An existing release is updated in place from Spotify.
    const r1Id = releases.get('r1').id
    catalog['sp-1'] = [album('r1', 'album', dateOf(10), { name: 'Renamed on Spotify', images: [{ url: 'https://i.scdn.co/image/new' }], total_tracks: 12 })]
    dueAgain()
    await post()
    assert.deepEqual([releases.get('r1').id, releases.get('r1').name, releases.get('r1').image_url, releases.get('r1').total_tracks], [r1Id, 'Renamed on Spotify', 'https://i.scdn.co/image/new', 12])
    assert.ok(releases.has('r1b'), 'a release Spotify no longer lists in the window is left alone, never deleted')

    // The same release listed under two artists is stored once (spotify_id is unique). MAINT-15 part D: it keeps the
    // artist whose refresh stored it first; later refreshes (in any order) update its metadata, never its artist_id.
    catalog['sp-2'] = [album('shared', 'single', dateOf(2))]
    catalog['sp-3'] = [album('shared', 'single', dateOf(2), { name: 'Shared, renamed' })]
    dueAgain()
    body = await (await post()).json()
    assert.equal([...releases.values()].filter((row) => row.spotify_id === 'shared').length, 1)
    assert.equal(releases.get('shared').artist_id, 'a2')
    assert.equal(releases.get('shared').name, 'Shared, renamed')
    assert.deepEqual(body.results.map((r) => r.newReleases), [0, 1, 0], 'a collaboration counts as new once, for one artist')
    dueAgain()
    await post()
    assert.equal(releases.get('shared').artist_id, 'a2', 'refreshing again does not move the release')

    // Partial Spotify failure: the failing artist is reported and not stamped, the others are still refreshed.
    catalog['sp-1'] = [album('r1', 'album', dateOf(10))]
    catalog['sp-3'] = [album('r3', 'album', dateOf(5))]
    dueAgain()
    failing.add('sp-2')
    response = await post()
    body = await response.json()
    assert.equal(response.status, 200, 'the route answers 200; the failures are in results')
    assert.deepEqual(body.results.map((r) => r.status), ['success', 'error', 'success'])
    assert.equal(body.results[1].artist, 'Second Artist')
    assert.equal(stamped('a2'), null, 'a Spotify failure does not stamp last_checked')
    assert.ok(stamped('a1') && stamped('a3'))
    assert.ok(releases.has('r3'))

    // A failed insert is reported per artist. As with a Spotify failure the artist does not count as checked, so it can be asked for again.
    failing.clear()
    dueAgain()
    insertFailsFor = 'a2'
    catalog['sp-2'] = [album('r2', 'single', dateOf(3))]
    body = await (await post()).json()
    assert.deepEqual(body.results.map((r) => r.status), ['success', 'error', 'success'])
    assert.equal(stamped('a2'), null)
    assert.ok(stamped('a1') && stamped('a3'))
    insertFailsFor = null

    // Spotify down for everyone: still a 200 with an error per artist and nothing written.
    ;['sp-1', 'sp-2', 'sp-3'].forEach((id) => failing.add(id))
    dueAgain()
    const releaseWrites = () => writes.filter(([kind]) => kind === 'releases.upsert').length
    const writesBefore = releaseWrites()
    body = await (await post()).json()
    assert.deepEqual(body.results.map((r) => r.status), ['error', 'error', 'error'])
    assert.equal(releaseWrites(), writesBefore)
    assert.deepEqual(artists.map((row) => row.last_checked), [null, null, null, null])
    failing.clear()

    // The catalog read failing is a 500, no active artists is a plain message, and a catalog read failure never reaches Spotify.
    dueAgain()
    artistsError = { message: 'boom' }
    assert.equal((await post()).status, 500)
    artistsError = null
    artists.forEach((row) => { row.is_active = false })
    assert.deepEqual(await (await post()).json(), { message: 'No artists found' })
    artists.forEach((row) => { row.is_active = row.id !== 'a4' })
  } finally {
    globalThis.fetch = realFetch
    console.error = quiet
    delete globalThis.routeTestAdminClient
  }
})

// MAINT-15 (DEC-272): the in-app view of a credited artist with no record.
test('the Spotify artist view reads by exact Spotify ID, writes nothing, and degrades when Spotify cannot answer', async (t) => {
  const { GET } = await import('../../app/api/artists/spotify/[spotifyId]/route.ts')
  const id = 'G'.repeat(22)
  const read = (spotifyId = id) => GET(new Request('http://localhost'), { params: Promise.resolve({ spotifyId }) })
  const release = { id: 'r1', name: 'Joint Single', release_date: '2026-11-20', artists: [{ id: 'A'.repeat(22), name: 'Host Act' }, { id, name: 'Guest As Credited' }] }
  const db = { record: null, releases: [release], requests: [] }
  handleRequest = (url, init) => {
    db.requests.push({ method: init?.method ?? 'GET', table: url.pathname.split('/').pop(), params: url.searchParams })
    if (url.pathname.endsWith('/releases')) return Response.json(db.releases)
    // The record lookup asks for one object; the credit lookup asks for the matching rows.
    if (url.searchParams.get('spotify_id') === 'eq.' + id) return Response.json(db.record ? [db.record] : [])
    return Response.json([], { headers: { 'content-range': '*/0' } })
  }
  let spotify = () => Response.json({ id, name: 'Guest Official', genres: ['a', 'b', 'c', 'd'], images: [{ url: 'https://i.scdn.co/image/abc' }] })
  t.mock.method(globalThis, 'fetch', async (input) => String(input).startsWith('https://accounts.spotify.com/')
    ? Response.json({ access_token: 'fixture-token', expires_in: 3600 })
    : spotify())
  t.mock.method(console, 'error', () => {})

  const found = await (await read()).json()
  assert.deepEqual(found.artist, { spotifyId: id, name: 'Guest Official', imageUrl: 'https://i.scdn.co/image/abc', genres: ['a', 'b', 'c'] })
  assert.deepEqual([found.detailsUnavailable, found.releasesUnavailable, found.releases.length], [false, false, 1])
  assert.equal(found.releases[0].credits[1].spotifyId, id)
  assert.equal('stats' in found || 'shows' in found, false, 'no attendance figures or show history')
  const catalogRead = db.requests.find((request) => request.table === 'releases')
  assert.equal(catalogRead.params.get('artists'), 'cs.' + JSON.stringify([{ id }]), 'credits are matched by ID containment')
  assert.equal(catalogRead.params.get('release_date'), null, 'no age window: the latest releases by count (MAINT-21 integration of UX-A)')
  assert.equal(catalogRead.params.get('limit'), '10', 'at most the ten the page can show')

  // Spotify down or an untrusted image: the stored credit names the artist.
  spotify = () => new Response('down', { status: 503 })
  const degraded = await (await read()).json()
  assert.deepEqual(degraded.artist, { spotifyId: id, name: 'Guest As Credited', imageUrl: null, genres: [] })
  assert.equal(degraded.detailsUnavailable, true)
  // Nothing stored either: unavailable is not the same as unknown.
  db.releases = []
  assert.equal((await read()).status, 503)
  spotify = () => new Response('no', { status: 404 })
  assert.equal((await read()).status, 404)

  // A record with this Spotify ID is the artist: only its address is returned.
  db.record = { id: '30000000-0000-4000-8000-000000000003', slug: 'guest' }
  assert.deepEqual(await (await read()).json(), { record: db.record })

  assert.ok(db.requests.every((request) => request.method === 'GET'), 'opening the view writes nothing')
  assert.equal((await read('not-an-id')).status, 400)
  const session = globalThis.routeTestSession
  globalThis.routeTestSession = { supabase: client, user: null }
  try {
    assert.equal((await read()).status, 401)
  } finally {
    globalThis.routeTestSession = session
  }
})

test('member removal actions require a session, validate input and map every database refusal to a clear message', async () => {
  const { previewMemberRemoval, removeMember } = await import('../../app/profile/settings/registration/actions.ts')
  const { describeImpact, confirmationMatches, removalRejectionIsConfirmed, UNKNOWN_REMOVAL_MESSAGE } = await import('../../app/profile/settings/registration/member-removal.ts')
  const target = '40000000-0000-4000-8000-000000000004'
  const digest = 'a'.repeat(64)
  const delta = { show_costs: 0, show_costs_claimed: 0, merch_items: 0, merch_claimed: 0, merch_images: 0, user_badges: 0, user_artists: 0, rsvps: 0, ticket_status: 0, ticket_private: 0, attendance_selections: 0, profile_photo: 0 }
  const preview = {
    status: 'ok', digest, blocked: null, is_admin: false, confirm_with: 'fixture_member', has_username: true,
    delete: { ...delta, show_costs: 3, show_costs_claimed: 2, merch_items: 1, merch_claimed: 1, user_badges: 2, profile_photo: 1 }, detach: { rsvps: 3 },
    shared_shows: 2, release_legacy_identities: 1, retire_usernames: 1, anonymise_invitations: 1, anonymise_audit_events: 0,
  }
  const session = globalThis.routeTestSession
  session.user = null
  session.supabase = { rpc: () => assert.fail('A signed-out call reached the database') }
  assert.match((await previewMemberRemoval(target)).error, /Sign in/)
  assert.match((await removeMember({ userId: target, confirm: 'x', digest })).error, /Sign in/)

  session.user = { id: member }
  assert.match((await previewMemberRemoval('not-a-uuid')).error, /Choose a member/)
  assert.match((await removeMember({ userId: 'not-a-uuid', confirm: 'x', digest })).error, /Type the username/)
  assert.match((await removeMember({ userId: target, confirm: 'x', digest: 'short' })).error, /Type the username/)
  // A page that was made for another administrator, or does not say for whom, removes nobody (DR-554).
  globalThis.routeTestPage = target
  assert.match((await removeMember({ userId: target, confirm: 'x', digest })).error, /Reload it/)
  delete globalThis.routeTestPage

  // Preview: the RPC name and argument, the parsed shape, and the three refusal states.
  let reply
  session.supabase = { rpc: async (name, args) => { assert.equal(name, 'admin_member_removal_preview'); assert.deepEqual(args, { p_user: target }); return reply } }
  reply = { data: preview, error: null }
  assert.deepEqual(await previewMemberRemoval(target), { preview })
  reply = { data: null, error: { code: '42501' } }
  assert.match((await previewMemberRemoval(target)).error, /Administrator access/)
  reply = { data: { status: 'not_found' }, error: null }
  assert.equal((await previewMemberRemoval(target)).gone, true)
  reply = { data: { status: 'ok', digest: 'bad' }, error: null }
  assert.match((await previewMemberRemoval(target)).error, /Could not load/)

  // Removal: arguments are passed through untouched, each code maps to its own state, and the photo is cleaned up only on success.
  const removedBlobs = []
  globalThis.routeTestBlob = { async del(url) { removedBlobs.push(url) } }
  const host = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/'
  const ownPhoto = host + 'avatars/' + createHash('sha256').update(target).digest('hex') + '/' + show.replace(/^1/, '5') + '.webp'
  session.supabase = { rpc: async (name, args) => { assert.equal(name, 'admin_remove_member'); assert.deepEqual(args, { p_user: target, p_confirm: 'Fixture_Member', p_digest: digest }); return reply } }
  const request = { userId: target, confirm: 'Fixture_Member', digest }
  const refuse = async (error) => { reply = { data: null, error }; return removeMember(request) }
  assert.match((await refuse({ code: '42501' })).error, /Administrator access/)
  const stale = await refuse({ code: 'PT409' })
  assert.equal(stale.stale, true)
  assert.match(stale.error, /changed after/)
  const gone = await refuse({ code: 'P0002' })
  assert.equal(gone.gone, true)
  assert.match((await refuse({ code: '22023' })).error, /does not match/)
  assert.match((await refuse({ code: '23503', hint: 'self' })).error, /your own account/)
  assert.match((await refuse({ code: '23503', hint: 'last_admin' })).error, /last administrator/)
  assert.match((await refuse({ code: '23503', hint: 'deletion_held' })).error, /on hold/)
  assert.match((await refuse({ code: 'XX000', message: 'secret internal text' })).error, /nothing was changed/)
  assert.doesNotMatch(JSON.stringify(await refuse({ code: 'XX000', message: 'secret internal text' })), /secret internal text/)
  assert.equal((await refuse({ code: 'XX000' })).unknown, undefined, 'a refusal the database reported is a confirmed rejection')
  // A rolled-back serialization failure or deadlock is a confirmed rejection that asks for a fresh review, not a failure of unknown outcome.
  for (const code of ['40001', '40P01']) { const r = await refuse({ code }); assert.equal(r.stale, true, code); assert.notEqual(r.unknown, true, code); assert.match(r.error, /nothing was removed/) }
  reply = { data: { status: 'removed' }, error: null }
  assert.match((await removeMember(request)).error ?? '', /^$/, 'a body without the photo field is still a removal')
  // An answer that is lost, empty or unreadable is NOT a refusal: the removal may have committed. The message must never say that nothing changed.
  const unknown = []
  for (const error of [{ message: 'TypeError: fetch failed' }, { code: '', message: 'Gateway Timeout' }, { code: 'PGRST002' }, { code: 'PGRST301' }, { code: '08006' }, { code: '40003' }, { code: '57P01' }, { code: '53300' }, { code: '58030' }, { code: 'abcde1' }, {}]) {
    const r = await refuse(error)
    unknown.push(r)
    assert.equal(r.unknown, true, JSON.stringify(error))
    assert.equal(r.error, UNKNOWN_REMOVAL_MESSAGE)
  }
  assert.doesNotMatch(UNKNOWN_REMOVAL_MESSAGE, /nothing (was|is) (changed|removed)/i)
  assert.match(UNKNOWN_REMOVAL_MESSAGE, /refresh the member list/i)
  assert.ok(unknown.every((r) => r.gone === undefined && r.stale === undefined))
  assert.equal(removalRejectionIsConfirmed({ code: '23503' }), true)
  assert.equal(removalRejectionIsConfirmed({ code: 'PT409' }), true)
  assert.equal(removalRejectionIsConfirmed({ code: 'PGRST000' }), false)
  // Class 40 is not uniformly a rollback: 40003 (statement completion unknown) may follow a commit, the others are definite rollbacks.
  assert.equal(removalRejectionIsConfirmed({ code: '40003' }), false)
  for (const code of ['40000', '40001', '40002', '40P01']) assert.equal(removalRejectionIsConfirmed({ code }), true, code)
  for (const code of ['08000', '08006', '08007', '53100', '57014', '57P01', '58030', 'PGRST002']) assert.equal(removalRejectionIsConfirmed({ code }), false, code)
  for (const code of ['XX000', '25P03', '25P04', '23503', 'P0002', '22023', '42501']) assert.equal(removalRejectionIsConfirmed({ code }), true, code)
  for (const code of ['40003 ', '4003', '400030', '40003\n', 'pt409', '', undefined, null, 40003]) assert.equal(removalRejectionIsConfirmed({ code }), false, String(code))
  assert.equal(removalRejectionIsConfirmed(null), false)
  // The call itself throwing (the connection dropped) is the same unknown outcome.
  const rpc = session.supabase.rpc
  session.supabase = { rpc: async () => { throw new TypeError('fetch failed') } }
  assert.deepEqual(await removeMember(request), { error: UNKNOWN_REMOVAL_MESSAGE, unknown: true })
  session.supabase = { rpc }
  // A success answer that cannot be read is unknown as well, not a failure.
  reply = { data: { nonsense: true }, error: null }
  assert.deepEqual(await removeMember(request), { error: UNKNOWN_REMOVAL_MESSAGE, unknown: true })
  reply = { data: null, error: null }
  assert.equal((await removeMember(request)).unknown, true)
  assert.deepEqual(removedBlobs, [], 'no file is deleted unless the database confirmed the removal')
  reply = { data: { status: 'removed', profile_photo_url: ownPhoto }, error: null }
  assert.deepEqual(await removeMember(request), { removed: true })
  assert.deepEqual(removedBlobs, [ownPhoto])
  reply = { data: { status: 'removed', profile_photo_url: host + 'merch/123-abc.webp' }, error: null }
  assert.deepEqual(await removeMember(request), { removed: true })
  assert.deepEqual(removedBlobs, [ownPhoto], 'a file that is not provably the member\'s own avatar is left alone')
  // The database removal is final: a photo file that cannot be deleted afterwards is reported beside the success, never in place of it.
  globalThis.routeTestBlob = { async del() { throw new Error('blob store unavailable') } }
  reply = { data: { status: 'removed', profile_photo_url: ownPhoto }, error: null }
  assert.deepEqual(await removeMember(request), { removed: true, photoNotDeleted: true })
  delete globalThis.routeTestBlob

  // The impact wording and the typed confirmation.
  const impact = describeImpact(preview)
  assert.ok(impact.deleted.includes('3 expenses (2 claimed from the historical records)') && impact.deleted.includes('1 merchandise record (1 claimed from the historical records)') && impact.deleted.includes('2 achievements') && impact.deleted.includes('Profile photo'))
  assert.match(impact.permanent, /expenses and merchandise are deleted permanently, including any claimed from the historical records/i)
  assert.match(impact.permanent, /cannot be restored/)
  assert.ok(impact.notes.some((n) => /3 historical attendance records stay/.test(n)))
  assert.ok(impact.notes.some((n) => /1 historical identity becomes unclaimed/.test(n)))
  assert.ok(impact.notes.some((n) => /reserved for good/.test(n)))
  assert.ok(impact.notes.some((n) => /2 shows will no longer count/.test(n)))
  assert.deepEqual(describeImpact({ ...preview, delete: delta, detach: { rsvps: 0 }, shared_shows: 0, release_legacy_identities: 0, retire_usernames: 0, anonymise_invitations: 0, anonymise_audit_events: 0 }),
    { deleted: ['Account, profile and sign-in methods'], notes: ['Any unused invitation for their email address is revoked.'], permanent: null })
  const withExtras = describeImpact({ ...preview, also_removed: { goals: 2, bucket_list: 1, explore_progress: 0, companion_items: 3, notifications: 4, calendar_feed: 1 } })
  for (const line of ['2 goals', '1 bucket-list artist', '3 concert-day items', '4 notifications', 'Calendar feed link']) assert.ok(withExtras.deleted.includes(line), line)
  assert.ok(!withExtras.deleted.some((line) => /guide progress/.test(line)))
  assert.ok(!describeImpact(preview).deleted.some((line) => /goal|bucket|concert-day/.test(line)))
  assert.equal(confirmationMatches('  Fixture_Member ', 'fixture_member'), true)
  assert.equal(confirmationMatches('fixture', 'fixture_member'), false)
  assert.equal(confirmationMatches('', ''), false)
})

test('historical record actions require a session, validate input and tell a refusal from a lost answer', async () => {
  const { loadMemberHistory, previewHistoryAssociation, associateHistory, releaseHistory } = await import('../../app/profile/settings/registration/history-actions.ts')
  const { describeRecords, UNKNOWN_HISTORY_MESSAGE } = await import('../../app/profile/settings/registration/member-history.ts')
  const target = '40000000-0000-4000-8000-000000000004'
  const identityId = '40000000-0000-4000-8000-000000000005'
  const digest = 'b'.repeat(64)
  const counts = { rsvps: 2, show_costs: 1, merch_items: 0, user_badges: 0, user_artists: 0 }
  const held = { id: identityId, name: 'Old Name', authority: 'invitation', records: counts, blocker: null, digest }
  const preview = { status: 'ok', digest, blocked: null, confirm_with: 'fixture_member', has_username: true, identities: [{ id: identityId, name: 'Old Name', state: 'unclaimed' }], attach: counts, own_answers_kept: 1 }
  const session = globalThis.routeTestSession
  const writes = [
    () => associateHistory({ userId: target, identityIds: [identityId], confirm: 'Fixture_Member', digest }),
    () => releaseHistory({ userId: target, identityId, digest }),
  ]
  session.user = null
  session.supabase = { rpc: () => assert.fail('A signed-out call reached the database') }
  for (const call of [() => loadMemberHistory(target), () => previewHistoryAssociation({ userId: target, identityIds: [identityId] }), ...writes]) {
    assert.match((await call()).error, /Sign in/)
  }

  session.user = { id: member }
  assert.match((await loadMemberHistory('not-a-uuid')).error, /Choose a member/)
  assert.match((await previewHistoryAssociation({ userId: target, identityIds: [] })).error, /one and ten/)
  assert.match((await previewHistoryAssociation({ userId: target, identityIds: Array(11).fill(identityId) })).error, /one and ten/)
  assert.match((await associateHistory({ userId: target, identityIds: [identityId], confirm: 'x', digest: 'short' })).error, /Type the username/)

  let reply
  const calls = []
  session.supabase = { rpc: async (name, args) => { calls.push([name, args]); return reply } }
  reply = { data: { status: 'ok', identities: [held] }, error: null }
  assert.deepEqual(await loadMemberHistory(target), { identities: [held] })
  reply = { data: preview, error: null }
  assert.deepEqual(await previewHistoryAssociation({ userId: target, identityIds: [identityId] }), { preview })
  reply = { data: { status: 'email_not_verified' }, error: null }
  assert.match((await previewHistoryAssociation({ userId: target, identityIds: [identityId] })).error, /not verified/)
  reply = { data: { status: 'associated', identities: 1, attached: counts, unattached_duplicates: 0 }, error: null }
  assert.deepEqual(await writes[0](), { done: true })
  reply = { data: { status: 'released', records: counts }, error: null }
  assert.deepEqual(await writes[1](), { done: true })
  assert.deepEqual(calls.map(([name]) => name), ['admin_member_history', 'admin_history_association_preview', 'admin_history_association_preview', 'admin_associate_history', 'admin_release_history'])
  assert.deepEqual(calls.at(-2)[1], { p_user: target, p_identity_ids: [identityId], p_confirm: 'Fixture_Member', p_digest: digest })
  assert.deepEqual(calls.at(-1)[1], { p_user: target, p_identity: identityId, p_digest: digest })

  for (const write of writes) {
    reply = { data: null, error: { code: '42501' } }
    assert.match((await write()).error, /Administrator access/)
    reply = { data: null, error: { code: 'PT409' } }
    assert.equal((await write()).stale, true)
    reply = { data: null, error: { code: '23503', hint: 'claimed_by_another' } }
    assert.equal((await write()).stale, true)
    reply = { data: null, error: { code: 'XX000', message: 'secret internal text' } }
    const refused = await write()
    assert.match(refused.error, /nothing was (added|released)/)
    assert.doesNotMatch(JSON.stringify(refused), /secret internal text/)
    // No answer, a gateway error or an unreadable body is not a refusal: the change may have been made.
    for (const lost of [{ data: null, error: { code: '' } }, { data: null, error: { code: '57014' } }, { data: { nonsense: true }, error: null }]) {
      reply = lost
      assert.deepEqual(await write(), { error: UNKNOWN_HISTORY_MESSAGE, unknown: true })
    }
  }
  reply = { data: null, error: { code: '22023', hint: 'confirmation' } }
  assert.match((await writes[0]()).error, /does not match/)
  session.supabase = { rpc: async () => { throw new TypeError('fetch failed') } }
  for (const write of writes) assert.equal((await write()).unknown, true)

  assert.equal(describeRecords(counts), '2 attendance records, 1 expense')
  assert.equal(describeRecords({ rsvps: 0, show_costs: 0, merch_items: 0, user_badges: 0, user_artists: 0 }), 'No records')
})

test('approving a historical name applies it at once, and a claim that cannot run leaves the approval saved', async () => {
  const session = globalThis.routeTestSession
  const original = { user: session.user, admin: globalThis.routeTestAdminClient }
  const identityId = '40000000-0000-4000-8000-000000000005'
  let claim
  const applied = []
  const rows = { app_admins: { user_id: member }, invitations: { id: show }, legacy_identities: { id: identityId, legacy_name: 'Old Name', user_id: null } }
  session.user = { id: member }
  globalThis.routeTestAdminClient = {
    from: (table) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: rows[table], error: null }) }) }),
      insert: () => ({ select: () => ({ single: async () => ({ data: { approved_at: '2027-01-01T00:00:00Z' }, error: null }) }) }),
    }),
    rpc: async (name, args) => { applied.push([name, args]); return claim },
  }
  const approve = async () => {
    const response = await legacyMappings.POST(new NextRequest('http://localhost', { method: 'POST', body: JSON.stringify({ legacyIdentityId: identityId }) }), { params: Promise.resolve({ id: show }) })
    assert.equal(response.status, 201)
    return (await response.json()).applied
  }
  try {
    claim = { data: { status: 'ok', identities_newly_claimed: 1 }, error: null }
    assert.equal(await approve(), true)
    claim = { data: { status: 'no_account' }, error: null }
    assert.equal(await approve(), false)
    claim = { data: null, error: { code: 'PGRST202' } }
    const log = console.error
    console.error = () => {}
    try { assert.equal(await approve(), false) } finally { console.error = log }
    assert.deepEqual(applied[0], ['admin_apply_invitation_claims', { p_invitation: show }])
  } finally {
    session.user = original.user
    globalThis.routeTestAdminClient = original.admin
  }
})
