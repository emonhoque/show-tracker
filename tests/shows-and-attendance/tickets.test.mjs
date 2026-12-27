// Phase 4A ticket management: registry, destination rules, request validation, the member's own ticket route
// (run against an in-memory PostgREST double), community indicator rendering and the one-time question. Synthetic
// fixtures only; no network and no hosted data. Row-level security itself is covered by tests/db/baseline.test.mjs
// (PGlite) and by test:auth (real Data API, two members).
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import { dynamicStub } from '../helpers/ui/dynamic-stub.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { chainRel } from '../helpers/database/migration-source.mjs'

const root = new URL('../../', import.meta.url)
const A = '20000000-0000-4000-8000-00000000000a'
const B = '20000000-0000-4000-8000-00000000000b'
const SHOW = '10000000-0000-4000-8000-000000000001'

// ---- In-memory PostgREST double (only what the ticket route uses) ---------------------------------------------

let store
let calls
let failRpc
let failRsvp
const reset = () => {
  store = { show_ticket_status: [], show_ticket_private: [], rsvps: [], show_costs: [], shows: [] }
  calls = []
  failRpc = null
  failRsvp = null
}
reset()

const eqs = (params) => [...params].filter(([, value]) => value.startsWith('eq.')).map(([key, value]) => [key, value.slice(3)])
const matches = (row, params) => eqs(params).every(([key, value]) => String(row[key]) === value)
const ok = (body, status = 200) => Response.json(body, { status })
const pgError = (code, message) => Response.json({ code, message, details: null, hint: null }, { status: code === '42501' ? 403 : 409 })

const handler = async (url, init) => {
  const path = url.pathname.replace('/rest/v1/', '')
  const method = init?.method ?? 'GET'
  const body = init?.body ? JSON.parse(init.body) : undefined
  const prefer = new Headers(init?.headers).get('prefer') ?? ''
  const viewer = globalThis.routeTestSession.user.id
  calls.push({ method, path, params: url.searchParams, body })

  if (path === 'rpc/save_my_ticket') {
    if (failRpc) return pgError(failRpc, 'fixture failure')
    // Mirrors public.save_my_ticket (MIG-025): one private upsert (state set on insert; a reopened question becomes
    // answered; answered and dismissed never change), then the status row.
    const existing = store.show_ticket_private.find((r) => r.show_id === body.p_show_id && r.user_id === viewer)
    if (existing) Object.assign(existing, { provider_override: body.p_provider, access_method: body.p_access, question_state: existing.question_state === 'reopened' ? 'answered' : existing.question_state })
    else store.show_ticket_private.push({ show_id: body.p_show_id, user_id: viewer, question_state: 'answered', provider_override: body.p_provider, access_method: body.p_access })
    store.show_ticket_status = store.show_ticket_status.filter((r) => !(r.show_id === body.p_show_id && r.user_id === viewer))
    if (body.p_status) store.show_ticket_status.push({ show_id: body.p_show_id, user_id: viewer, status: body.p_status })
    return new Response(null, { status: 204 })
  }
  if (path === 'rpc/set_my_rsvp') {
    // Mirrors public.set_my_rsvp (MIG-023, MIG-025): one call upserts the caller's RSVP and, for not_going only, deletes
    // the caller's shared ticket status and reopens the caller's private question. Atomic: a refusal changes nothing.
    if (failRsvp) return pgError(failRsvp, 'fixture failure')
    assert.ok(['going', 'maybe', 'not_going'].includes(body.p_status))
    let row = store.rsvps.find((r) => r.show_id === body.p_show_id && r.user_id === viewer)
    if (row) row.status = body.p_status
    else store.rsvps.push(row = { id: 'rsvp-' + store.rsvps.length, show_id: body.p_show_id, user_id: viewer, name: null, status: body.p_status })
    if (body.p_status === 'not_going') {
      store.show_ticket_status = store.show_ticket_status.filter((r) => !(r.show_id === body.p_show_id && r.user_id === viewer))
      for (const r of store.show_ticket_private) if (r.show_id === body.p_show_id && r.user_id === viewer) r.question_state = 'reopened'
    }
    return Response.json(row)
  }
  assert.ok(path in store, `fake PostgREST: unknown relation ${path}`)
  if (method === 'DELETE') {
    assert.equal(path, 'rsvps', 'only an RSVP is deleted directly (clearing it)')
    store.rsvps = store.rsvps.filter((row) => !(matches(row, url.searchParams) && row.user_id === viewer))
    return new Response(null, { status: 204 })
  }
  if (method === 'GET' && path === 'shows') {
    const found = store.shows.filter((row) => matches(row, url.searchParams))
    return new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object') && found.length === 1 ? ok(found[0]) : ok(found)
  }
  if (method === 'GET') {
    // Row-level security: private rows belong to their owner, status rows are readable by members.
    const rows = store[path].filter((row) => matches(row, url.searchParams) && (path !== 'show_ticket_private' || row.user_id === viewer))
    return ok(rows)
  }
  if (method === 'PATCH') {
    // The dismissal of a reopened question: owner rows only, and only the question state and its timestamp.
    assert.equal(path, 'show_ticket_private')
    assert.deepEqual(Object.keys(body).sort(), ['question_state', 'updated_at'])
    assert.equal(body.question_state, 'dismissed')
    for (const r of store[path]) if (matches(r, url.searchParams) && r.user_id === viewer) r.question_state = body.question_state
    return new Response(null, { status: 204 })
  }
  if (method === 'POST') {
    assert.equal(path, 'show_ticket_private', 'only the private relation is written directly (the dismissal)')
    assert.equal(body.user_id, viewer, 'the member id sent is the session member')
    const clash = store[path].find((r) => r.show_id === body.show_id && r.user_id === body.user_id)
    if (!clash) store[path].push(body)
    else assert.ok(prefer.includes('ignore-duplicates'), 'a dismissal never overwrites an existing row')
    return new Response(null, { status: 201 })
  }
  throw new Error(`fake PostgREST: unsupported ${method} ${path}`)
}
const client = createClient('http://localhost:54321', 'fixture-key', { global: { fetch: (url, init) => handler(new URL(url), init) } })
globalThis.routeTestSession = { supabase: client, user: { id: A } }
const signedOut = () => { globalThis.routeTestSession = { supabase: client, user: null } }
const signInAs = (id) => { globalThis.routeTestSession = { supabase: client, user: { id } } }

const stubs = {
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.routeTestSession',
  '@/lib/badges': 'export const evaluateAndUnlockBadges = async () => {}',
  'server-only': '',
  // Link renders a plain anchor: the real component needs the App Router context.
  '@/components/PressLink': `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}
    export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
  'next/dynamic': dynamicStub(JSON.stringify(import.meta.resolve('react'))),
  'next/image': `import imageModule from ${JSON.stringify(new URL('node_modules/next/image.js', root).href)};
    export default imageModule.default`,
}
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) {
      const base = fileURLToPath(new URL(specifier.slice(2), root))
      if (existsSync(base + '.tsx')) return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    return next(specifier === 'next/server' || specifier === 'next/navigation' ? specifier + '.js' : specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx') || !url.startsWith(root.href)) return next(url, context)
    return transpileTsx(url)
  },
})

const providers = await import('../../lib/ticket-providers.ts')
const tickets = await import('../../lib/tickets.ts')
const { summarizeRsvps } = await import('../../lib/rsvp-display.ts')
const route = await import('../../app/api/shows/[id]/ticket/route.ts')
const { POST: rsvpRoute } = await import('../../app/api/rsvp/route.ts')
const { POST: removeRsvpRoute } = await import('../../app/api/rsvp/remove/route.ts')
const { NextRequest } = await import('next/server')
const { TicketIndicator } = await import('../../components/TicketIndicator.tsx')
const { TicketQuestion } = await import('../../components/TicketQuestion.tsx')
const { ShowAttendance } = await import('../../components/ShowAttendance.tsx')

const read = (path) => readFileSync(new URL(path, root), 'utf8')
const req = (method, body) => new NextRequest(`http://localhost/api/shows/${SHOW}/ticket`, { method, body: body === undefined ? undefined : JSON.stringify(body) })
const ctx = (id = SHOW) => ({ params: Promise.resolve({ id }) })
const put = (body, id) => route.PUT(req('PUT', body), ctx(id))
const post = (body, id) => route.POST(req('POST', body), ctx(id))
const edit = (over = {}) => ({ status: null, providerOverride: null, accessMethod: null, ...over })
const mine = (status, over = {}) => ({ ...tickets.noTicket, status, ...over })

// ---- Provider registry ----------------------------------------------------------------------------------------

test('registry: keys are unique and stored-safe, destinations are fixed official https addresses', () => {
  const keys = providers.TICKET_PROVIDERS.map((p) => p.key)
  assert.equal(new Set(keys).size, keys.length)
  for (const p of providers.TICKET_PROVIDERS) {
    assert.match(p.key, /^[a-z][a-z0-9_]{0,31}$/, 'matches the database check')
    const url = new URL(p.destination.url)
    assert.equal(url.protocol, 'https:')
    assert.ok(p.hosts.some((h) => url.hostname === h || url.hostname.endsWith('.' + h)), `${p.key} destination is on its own domain`)
    assert.ok(['ticket-list', 'provider-site'].includes(p.destination.kind))
    assert.ok(!url.search && !url.username, 'no query string or credentials')
  }
  assert.equal(providers.getTicketProvider('eventbrite').destination.kind, 'ticket-list')
  assert.equal(providers.getTicketProvider('nope'), null)
  assert.equal(providers.getTicketProvider(null), null)
  assert.equal(providers.isTicketProviderKey('dice'), true)
  assert.equal(providers.isTicketProviderKey('javascript:alert(1)'), false)
  assert.equal(providers.isTicketProviderKey(5), false)
})

test('registry: a provider is suggested only from an exact domain or its subdomain, and never from look-alikes', () => {
  const suggest = (url) => providers.suggestTicketProvider(url)?.key ?? null
  assert.equal(suggest('https://www.ticketmaster.com/event/123'), 'ticketmaster')
  assert.equal(suggest('https://ticketmaster.com/x'), 'ticketmaster')
  assert.equal(suggest('https://link.dice.fm/abc'), 'dice')
  assert.equal(suggest('https://EVENTBRITE.com./e/1'), 'eventbrite')
  assert.equal(suggest('https://ticketmaster.com.evil.example/x'), null)
  assert.equal(suggest('https://notticketmaster.com/x'), null)
  assert.equal(suggest('https://evil.example/?u=https://ticketmaster.com'), null)
  assert.equal(suggest('https://ticketmaster.com@evil.example/'), null, 'credentials in the URL do not make the host')
  assert.equal(suggest('ftp://ticketmaster.com/x'), null)
  assert.equal(suggest('javascript:alert(1)'), null)
  assert.equal(suggest('not a url'), null)
  assert.equal(suggest(''), null)
  assert.equal(suggest(null), null)
})

// ---- The Tickets action ---------------------------------------------------------------------------------------

test('ticketAction: unspecified and not yet secured open the purchase page, with honest labels', () => {
  const show = { ticket_url: 'https://tickets.example.com/e/1', ticket_provider: 'ticketmaster' }
  assert.deepEqual(tickets.ticketAction(show, tickets.noTicket), { href: show.ticket_url, label: 'Tickets', kind: 'purchase' })
  assert.deepEqual(tickets.ticketAction(show, null), { href: show.ticket_url, label: 'Tickets', kind: 'purchase' })
  assert.deepEqual(tickets.ticketAction(show, mine('not_yet')), { href: show.ticket_url, label: 'Buy tickets', kind: 'purchase' })
  assert.equal(tickets.ticketAction({ ticket_provider: 'axs' }, mine('not_yet')), null, 'nothing to open without a purchase URL')
  assert.equal(tickets.ticketAction({}, null), null)
  assert.equal(tickets.ticketAction({ ticket_url: 'javascript:alert(1)' }, null), null, 'unsafe schemes are never offered')
})

test('ticketAction: secured opens the provider destination, the private override wins, and labels name the destination', () => {
  const show = { ticket_url: 'https://tickets.example.com/e/1', ticket_provider: 'ticketmaster' }
  assert.deepEqual(tickets.ticketAction(show, mine('secured')), { href: 'https://www.ticketmaster.com/member', label: 'Open Ticketmaster', kind: 'access' })
  assert.deepEqual(tickets.ticketAction(show, mine('secured', { providerOverride: 'eventbrite' })),
    { href: 'https://www.eventbrite.com/mytickets/', label: 'Open tickets', kind: 'access' })
  assert.deepEqual(tickets.ticketAction({ ticket_provider: 'dice' }, mine('secured')), { href: 'https://dice.fm/tickets', label: 'Open DICE', kind: 'access' })
  // The override applies even when the show has no official provider.
  assert.equal(tickets.ticketAction({}, mine('secured', { providerOverride: 'axs' })).label, 'Open AXS')
})

test('ticketAction: on a phone or tablet, secured Ticketmaster and DICE use the address that launches the app; desktops keep the account pages', () => {
  const tm = 'https://www.ticketmaster.com/some-show-boston-04-12-2027/event/0100656DD11C15BE'
  const mobile = { mobile: true }
  const secured = mine('secured')
  assert.deepEqual(tickets.ticketAction({ ticket_url: tm, ticket_provider: 'ticketmaster' }, secured, mobile), { href: 'https://www.ticketmaster.com/?launch=1', label: 'Open Ticketmaster', kind: 'access' })
  assert.deepEqual(tickets.ticketAction({ ticket_provider: 'dice' }, secured, mobile), { href: 'https://link.dice.fm/', label: 'Open DICE', kind: 'access' })
  // Desktops, and anything that does not say it is mobile, are unchanged.
  assert.equal(tickets.ticketAction({ ticket_provider: 'ticketmaster' }, secured).href, 'https://www.ticketmaster.com/member')
  assert.equal(tickets.ticketAction({ ticket_provider: 'ticketmaster' }, secured, { mobile: false }).href, 'https://www.ticketmaster.com/member')
  assert.equal(tickets.ticketAction({ ticket_provider: 'dice' }, secured).href, 'https://dice.fm/tickets')
  // The member's provider decides, so an override never reaches another provider's app.
  assert.equal(tickets.ticketAction({ ticket_provider: 'ticketmaster' }, mine('secured', { providerOverride: 'dice' }), mobile).href, 'https://link.dice.fm/')
  assert.equal(tickets.ticketAction({ ticket_provider: 'dice' }, mine('secured', { providerOverride: 'eventbrite' }), mobile).href, 'https://www.eventbrite.com/mytickets/')
  assert.equal(tickets.ticketAction({}, mine('secured', { providerOverride: 'ticketmaster' }), mobile).href, 'https://www.ticketmaster.com/?launch=1')
  // Providers without a device-verified app address keep their destination on a phone too (AXS, TicketWeb, Universe).
  assert.equal(tickets.ticketAction({ ticket_provider: 'axs' }, secured, mobile).href, 'https://www.axs.com/')
  assert.equal(tickets.ticketAction({ ticket_provider: 'ticketweb' }, secured, mobile).href, 'https://www.ticketweb.com/')
  assert.equal(tickets.ticketAction({ ticket_provider: 'universe' }, secured, mobile).href, 'https://www.universe.com/')
  // Unknown or retired provider, missing or unsafe link: the plain ticket page or nothing, as before.
  assert.equal(tickets.ticketAction({ ticket_provider: 'retired' }, secured, mobile), null)
  assert.equal(tickets.ticketAction({ ticket_provider: 'retired', ticket_url: 'javascript:alert(1)' }, secured, mobile), null)
  assert.deepEqual(tickets.ticketAction({ ticket_provider: 'retired', ticket_url: tm }, secured, mobile), { href: tm, label: 'Ticket page', kind: 'access' })
  // Non-provider access methods and states before securing never use the app address.
  for (const accessMethod of ['email', 'physical', 'guest_list', 'other']) {
    assert.deepEqual(tickets.ticketAction({ ticket_url: tm, ticket_provider: 'ticketmaster' }, mine('secured', { accessMethod }), mobile), { href: tm, label: 'Ticket page', kind: 'access' })
  }
  assert.deepEqual(tickets.ticketAction({ ticket_url: tm, ticket_provider: 'ticketmaster' }, mine('not_yet'), mobile), { href: tm, label: 'Buy tickets', kind: 'purchase' })
  assert.deepEqual(tickets.ticketAction({ ticket_url: tm, ticket_provider: 'ticketmaster' }, null, mobile), { href: tm, label: 'Tickets', kind: 'purchase' })
})

test('every registered app address is a fixed https address on the provider\'s own domain', () => {
  for (const provider of providers.TICKET_PROVIDERS) {
    for (const url of [provider.destination.url, provider.mobileDestination].filter(Boolean)) {
      const { protocol, hostname } = new URL(url)
      assert.equal(protocol, 'https:', url)
      assert.ok(provider.hosts.some((host) => hostname === host || hostname.endsWith('.' + host)), `${url} is on ${provider.key}'s domain`)
    }
  }
})

test('isMobileDevice: iPhone, iPad (also with a Mac user agent) and Android are mobile; desktops are not', async () => {
  const { isMobileDevice } = await import('../../lib/install/platform.ts')
  const mobile = (userAgent, maxTouchPoints = 0) => isMobileDevice({ userAgent, maxTouchPoints })
  assert.equal(mobile('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', 5), true)
  assert.equal(mobile('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15', 5), true)
  assert.equal(mobile('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 5), true, 'iPadOS asks for the desktop site')
  assert.equal(mobile('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36', 5), true)
  assert.equal(mobile('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 0), false)
  assert.equal(mobile('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36', 10), false, 'a touch laptop is not a phone')
  assert.equal(mobile('', 0), false)
})

test('ticketAction: secured by email, physical or guest list never claims to open a ticket', () => {
  const show = { ticket_url: 'https://tickets.example.com/e/1', ticket_provider: 'ticketmaster' }
  for (const accessMethod of ['email', 'physical', 'guest_list', 'other']) {
    assert.deepEqual(tickets.ticketAction(show, mine('secured', { accessMethod })), { href: show.ticket_url, label: 'Ticket page', kind: 'access' })
  }
  assert.equal(tickets.ticketAction({ ticket_provider: 'ticketmaster' }, mine('secured', { accessMethod: 'email' })), null)
  // A retired or unknown provider key is treated as unspecified, never rendered or opened.
  assert.equal(tickets.ticketAction({ ticket_provider: 'retired' }, mine('secured')), null)
  assert.deepEqual(tickets.ticketAction({ ticket_provider: 'retired', ticket_url: show.ticket_url }, mine('secured')), { href: show.ticket_url, label: 'Ticket page', kind: 'access' })
})

test('ticketHolding describes the private holding without exposing anything else', () => {
  assert.equal(tickets.ticketHolding({ ticket_provider: 'axs' }, mine('secured')), 'AXS')
  assert.equal(tickets.ticketHolding({ ticket_provider: 'axs' }, mine('secured', { providerOverride: 'dice' })), 'DICE')
  assert.equal(tickets.ticketHolding({ ticket_provider: 'axs' }, mine('secured', { accessMethod: 'guest_list' })), 'Guest list')
  assert.equal(tickets.ticketHolding({}, mine('secured')), null)
})

// ---- Embedded reads and community statuses --------------------------------------------------------------------

test('myTicketFrom reads only the viewer; a private row means the question is resolved', () => {
  assert.deepEqual(tickets.myTicketFrom([], [], A), tickets.noTicket)
  assert.deepEqual(tickets.myTicketFrom(null, undefined, A), tickets.noTicket)
  const statuses = [{ user_id: B, status: 'secured' }, { user_id: A, status: 'not_yet' }]
  assert.deepEqual(tickets.myTicketFrom(statuses, [{ question_state: 'dismissed', provider_override: null, access_method: null }], A),
    { status: 'not_yet', providerOverride: null, accessMethod: null, questionResolved: true })
  assert.deepEqual(tickets.myTicketFrom([{ user_id: B, status: 'secured' }], [], A), tickets.noTicket, 'another member status is not mine')
  assert.equal(tickets.myTicketFrom([{ user_id: A, status: 'bogus' }], [], A).status, null)
  assert.equal(tickets.myTicketFrom([], [{ question_state: 'answered', provider_override: null, access_method: 'bogus' }], A).accessMethod, null)
  // A private row can exist with the question unresolved (reopened by Not Going); details stay and the question is due.
  assert.deepEqual(tickets.myTicketFrom([], [{ question_state: 'reopened', provider_override: 'dice', access_method: null }], A),
    { status: null, providerOverride: 'dice', accessMethod: null, questionResolved: false })
  assert.equal(tickets.myTicketFrom([], [{ question_state: 'unknown', provider_override: null, access_method: null }], A).questionResolved, false, 'only answered and dismissed resolve it')
  // Clearing the status keeps the resolved question: the private row remains.
  assert.equal(tickets.myTicketFrom([], [{ question_state: 'answered', provider_override: null, access_method: null }], A).questionResolved, true)
})

test('summarizeRsvps attaches community ticket status to Going and Maybe members only, and only the status', () => {
  const rows = [
    { name: null, status: 'going', user_id: A }, { name: null, status: 'maybe', user_id: B },
    { name: null, status: 'not_going', user_id: '30000000-0000-4000-8000-000000000003' },
    { name: 'Legacy', status: 'going', user_id: null },
  ]
  const profiles = new Map()
  const statuses = new Map([[A, 'secured'], [B, 'not_yet'], ['30000000-0000-4000-8000-000000000003', 'secured']])
  const { rsvps } = summarizeRsvps(rows, profiles, A, statuses)
  assert.equal(rsvps.going[0].ticketStatus, 'secured')
  assert.equal(rsvps.maybe[0].ticketStatus, 'not_yet')
  assert.equal(rsvps.not_going[0].ticketStatus, undefined)
  assert.equal(rsvps.going[1].ticketStatus, undefined, 'a legacy row has no member')
  for (const member of [...rsvps.going, ...rsvps.maybe]) assert.deepEqual(Object.keys(member).filter((k) => /ticket|provider|access/i.test(k)).filter((k) => k !== 'ticketStatus'), [])
  assert.equal(summarizeRsvps(rows, profiles, A).rsvps.going[0].ticketStatus, undefined, 'unspecified when no statuses are supplied')
  assert.deepEqual([...tickets.ticketStatusByMember([{ user_id: A, status: 'secured' }, { user_id: B, status: 'junk' }])], [[A, 'secured']])
})

// ---- Request validation ---------------------------------------------------------------------------------------

test('validation: the manual edit accepts the documented shapes and rejects everything else', async () => {
  const { ticketEditSchema, ticketQuestionSchema, showProviderSchema } = await import('../../lib/ticket-schemas.ts')
  for (const good of [edit(), edit({ status: 'secured' }), edit({ status: 'not_yet', accessMethod: 'email' }),
    edit({ status: 'secured', providerOverride: 'dice' }), edit({ providerOverride: 'axs' })]) assert.ok(ticketEditSchema.safeParse(good).success, JSON.stringify(good))
  for (const bad of [edit({ status: 'maybe' }), edit({ providerOverride: 'nope' }), edit({ providerOverride: 'https://evil.example' }),
    edit({ accessMethod: 'carrier_pigeon' }), edit({ providerOverride: 'dice', accessMethod: 'email' }),
    { ...edit(), user_id: B }, { status: 'secured' }, {}, null, 'secured']) assert.equal(ticketEditSchema.safeParse(bad).success, false, JSON.stringify(bad))
  assert.ok(ticketQuestionSchema.safeParse({ answer: 'yes' }).success)
  assert.equal(ticketQuestionSchema.safeParse({ answer: 'maybe' }).success, false)
  assert.equal(ticketQuestionSchema.safeParse({ answer: 'yes', userId: B }).success, false)
  assert.equal(showProviderSchema.parse(''), null)
  assert.equal(showProviderSchema.parse(null), null)
  assert.equal(showProviderSchema.parse(undefined), null)
  assert.equal(showProviderSchema.parse(' dice '), 'dice')
  assert.equal(showProviderSchema.safeParse('unknown').success, false)
})

// ---- The member's ticket route --------------------------------------------------------------------------------

test('route: signed-out callers get 401 and nothing is read or written', async () => {
  reset(); signedOut()
  for (const response of [await put(edit()), await post({ answer: 'yes' })]) assert.equal(response.status, 401)
  assert.equal(calls.length, 0)
  signInAs(A)
})

test('route: a bad show id, bad JSON and invalid bodies are refused before the database is touched', async () => {
  reset(); signInAs(A)
  assert.equal((await put(edit(), 'not-a-uuid')).status, 400)
  assert.equal((await route.PUT(new NextRequest('http://localhost/x', { method: 'PUT', body: '{nope' }), ctx())).status, 400)
  assert.equal((await put(edit({ providerOverride: 'unknown' }))).status, 400)
  assert.equal((await put(edit({ providerOverride: 'dice', accessMethod: 'email' }))).status, 400)
  assert.equal((await put({ ...edit(), user_id: B })).status, 400)
  assert.equal((await post({ answer: 'later' })).status, 400)
  assert.equal(calls.length, 0)
})

test('route: PUT replaces the record, answers the question, and never trusts a member id from the client', async () => {
  reset(); signInAs(A)
  const response = await put(edit({ status: 'secured', providerOverride: 'dice' }))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual((await response.json()).ticket, { status: 'secured', providerOverride: 'dice', accessMethod: null, questionResolved: true })
  assert.deepEqual(store.show_ticket_status, [{ show_id: SHOW, user_id: A, status: 'secured' }])
  assert.equal(store.show_ticket_private[0].user_id, A)
  const rpc = calls.find((c) => c.path === 'rpc/save_my_ticket')
  assert.deepEqual(rpc.body, { p_show_id: SHOW, p_status: 'secured', p_provider: 'dice', p_access: null })
})

test('route: clearing the status removes only the shared status and keeps the resolved question and details', async () => {
  reset(); signInAs(A)
  await put(edit({ status: 'secured', accessMethod: 'physical' }))
  const response = await put(edit({ accessMethod: 'physical' }))
  assert.deepEqual((await response.json()).ticket, { status: null, providerOverride: null, accessMethod: 'physical', questionResolved: true })
  assert.equal(store.show_ticket_status.length, 0)
  assert.equal(store.show_ticket_private.length, 1)
})

test('route: the response contains only the caller, never another member', async () => {
  reset()
  signInAs(B); await put(edit({ status: 'secured', accessMethod: 'email' }))
  signInAs(A)
  const ticket = (await (await put(edit({ status: 'not_yet' }))).json()).ticket
  assert.deepEqual(ticket, { status: 'not_yet', providerOverride: null, accessMethod: null, questionResolved: true })
  signInAs(B)
  assert.equal((await (await post({ answer: 'dismiss' })).json()).ticket.accessMethod, 'email', 'B still holds their own private detail')
})

test('question: dismiss records the state without creating a status, and never overwrites an existing record', async () => {
  reset(); signInAs(A)
  const response = await post({ answer: 'dismiss' })
  assert.deepEqual((await response.json()).ticket, { status: null, providerOverride: null, accessMethod: null, questionResolved: true })
  assert.equal(store.show_ticket_status.length, 0)
  assert.equal(store.show_ticket_private[0].question_state, 'dismissed')
  const write = calls.find((c) => c.method === 'POST')
  assert.ok(!('status' in write.body))

  // A later manual edit keeps the question dismissed and the dismissal cannot be repeated into a change.
  await put(edit({ status: 'secured' }))
  assert.equal(store.show_ticket_private[0].question_state, 'dismissed')
  await post({ answer: 'dismiss' })
  assert.equal(store.show_ticket_private.length, 1)
})

test('question: Yes and Not yet set only the status and keep a private provider or access method already chosen', async () => {
  reset(); signInAs(A)
  await put(edit({ status: 'not_yet', accessMethod: 'guest_list' }))
  const yes = await post({ answer: 'yes' })
  assert.deepEqual((await yes.json()).ticket, { status: 'secured', providerOverride: null, accessMethod: 'guest_list', questionResolved: true })
  const notYet = await post({ answer: 'not_yet' })
  assert.equal((await notYet.json()).ticket.status, 'not_yet')

  reset(); signInAs(A)
  assert.equal((await (await post({ answer: 'yes' })).json()).ticket.status, 'secured', 'answering needs no earlier record')
})

test('route: a failed write reports an error, not a saved ticket, and maps database codes', async () => {
  reset(); signInAs(A)
  const errors = console.error
  console.error = () => {}
  try {
    failRpc = '23503'
    assert.equal((await put(edit({ status: 'secured' }))).status, 404)
    failRpc = '42501'
    assert.equal((await post({ answer: 'yes' })).status, 403)
    failRpc = 'XX000'
    const response = await put(edit({ status: 'secured' }))
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { error: 'Could not save ticket status' }, 'no database detail leaks')
  } finally {
    console.error = errors
  }
  assert.equal(store.show_ticket_status.length, 0)
})

test('independence: ticket records never read or change RSVPs or expenses', async () => {
  reset(); signInAs(A)
  store.rsvps.push({ show_id: SHOW, user_id: A, status: 'going' })
  store.show_costs.push({ id: 'c1', show_id: SHOW, user_id: A, amount_minor: 5000 })
  await put(edit({ status: 'secured', providerOverride: 'dice' }))
  await post({ answer: 'dismiss' })
  assert.deepEqual(store.rsvps, [{ show_id: SHOW, user_id: A, status: 'going' }])
  assert.equal(store.show_costs.length, 1)
  assert.ok(calls.every((c) => !/rsvps|show_costs/.test(c.path)))
  // And with no RSVP at all a ticket can still be recorded.
  store.rsvps = []
  assert.equal((await put(edit({ status: 'not_yet' }))).status, 200)
})

// ---- Explicit Not Going resets the ticket status (DEC-126) -----------------------------------------------------

const FUTURE = '2099-01-01T00:00:00Z'
const PAST = '2020-01-01T00:00:00Z'
const rsvpReq = (status, extra = {}) => new NextRequest('http://localhost/api/rsvp', { method: 'POST', body: JSON.stringify({ show_id: SHOW, status, ...extra }) })
const postRsvp = (status, extra) => rsvpRoute(rsvpReq(status, extra))
const clearRsvp = () => removeRsvpRoute(new NextRequest('http://localhost/api/rsvp/remove', { method: 'POST', body: JSON.stringify({ show_id: SHOW }) }))
const stored = (viewer = A, show = SHOW) => tickets.myTicketFrom(
  store.show_ticket_status.filter((r) => r.show_id === show), store.show_ticket_private.filter((r) => r.show_id === show && r.user_id === viewer), viewer)
const withShow = (date = FUTURE) => { store.shows.push({ id: SHOW, date_time: date, ticket_url: 'https://tickets.example.com/e/1', ticket_provider: 'ticketmaster' }) }
const myRsvp = (viewer = A) => store.rsvps.find((r) => r.show_id === SHOW && r.user_id === viewer)?.status ?? null

test('Not Going: a secured ticket resets to Unspecified, and only the shared status goes', async () => {
  reset(); signInAs(A); withShow()
  await put(edit({ status: 'secured', providerOverride: 'dice' }))
  store.show_costs.push({ id: 'c1', show_id: SHOW, user_id: A, amount_minor: 5000 })
  assert.equal((await postRsvp('going')).status, 200)
  assert.equal(stored().status, 'secured', 'Going keeps it')
  assert.equal((await postRsvp('maybe')).status, 200)
  assert.equal(stored().status, 'secured', 'Going to Maybe keeps it')
  const response = await postRsvp('not_going')
  assert.equal(response.status, 200)
  assert.equal((await response.json()).status, 'not_going')
  assert.deepEqual(stored(), { status: null, providerOverride: 'dice', accessMethod: null, questionResolved: false }, 'status reset and question reopened; override kept')
  assert.equal(store.show_ticket_status.length, 0, 'no community row remains')
  assert.equal(store.show_ticket_private.length, 1, 'the private record is not deleted')
  assert.equal(store.show_ticket_private[0].question_state, 'reopened')
  assert.deepEqual(store.show_costs, [{ id: 'c1', show_id: SHOW, user_id: A, amount_minor: 5000 }], 'expenses untouched')
  assert.ok(calls.filter((c) => c.path.startsWith('rpc/set_my_rsvp') || c.path === 'rsvps').every((c) => !('p_user_id' in (c.body ?? {}))))
})

test('Not Going: a not-yet-secured and an unspecified ticket both end Unspecified; the access method stays', async () => {
  reset(); signInAs(A); withShow()
  await put(edit({ status: 'not_yet', accessMethod: 'guest_list' }))
  await postRsvp('going')
  await postRsvp('not_going')
  assert.deepEqual(stored(), { status: null, providerOverride: null, accessMethod: 'guest_list', questionResolved: false })
  // Unspecified (never recorded) followed by Not Going creates nothing, so the one-time question is still unasked.
  reset(); signInAs(A); withShow()
  assert.equal((await postRsvp('not_going')).status, 200)
  assert.deepEqual(stored(), tickets.noTicket)
  assert.equal(store.show_ticket_private.length, 0)
})

test('Not Going: clearing an RSVP and removing historical attendance preserve the ticket status', async () => {
  reset(); signInAs(A); withShow()
  await put(edit({ status: 'secured' }))
  await postRsvp('going')
  assert.equal((await clearRsvp()).status, 200)
  assert.equal(myRsvp(), null)
  assert.equal(stored().status, 'secured', 'clearing an RSVP keeps the status')
  // Historical attendance: a past show, Going, then removed with "I went" toggled off.
  reset(); signInAs(A); withShow(PAST)
  await put(edit({ status: 'secured', accessMethod: 'physical' }))
  assert.equal((await postRsvp('going')).status, 200)
  assert.equal((await postRsvp('not_going')).status, 409, 'a past show cannot become Not Going, so nothing is reset')
  assert.equal(stored().status, 'secured')
  assert.equal((await clearRsvp()).status, 200)
  assert.deepEqual(stored(), { status: 'secured', providerOverride: null, accessMethod: 'physical', questionResolved: true })
})

test('Not Going: returning to Going never restores the status, and the answered, not-yet or dismissed question is asked again (DEC-129)', async () => {
  for (const resolve of [() => put(edit({ status: 'secured' })), () => post({ answer: 'dismiss' }), () => post({ answer: 'not_yet' }), () => post({ answer: 'yes' })]) {
    reset(); signInAs(A); withShow()
    await resolve()
    await postRsvp('going')
    await put(edit({ status: 'secured' }))
    await postRsvp('not_going')
    await postRsvp('going')
    const after = stored()
    assert.equal(after.status, null, 'Going again does not bring the old status back')
    assert.equal(after.questionResolved, false, 'the question is unresolved again, so the card asks on this Going')
  }
  // Going, unanswered question, Not Going, Going: nothing was stored, so it is simply asked.
  reset(); signInAs(A); withShow()
  await postRsvp('going'); await postRsvp('not_going'); await postRsvp('going')
  assert.equal(stored().questionResolved, false, 'never answered: asked on every Going until resolved')
  // And a manual edit remains available whatever the RSVP is, and resolves the question.
  await postRsvp('not_going')
  assert.equal((await put(edit({ status: 'secured' }))).status, 200)
  assert.deepEqual(stored(), { status: 'secured', providerOverride: null, accessMethod: null, questionResolved: true })
})

test('Not Going: every sequence the owner listed, by answer, with the private provider and access method retained', async () => {
  // Going, Yes, Not Going, Going: asked again; answering Yes restores secured with the same provider.
  reset(); signInAs(A); withShow()
  await put(edit({ status: null, providerOverride: 'dice' })); await postRsvp('going')
  assert.equal((await post({ answer: 'yes' })).status, 200)
  assert.deepEqual(stored(), { status: 'secured', providerOverride: 'dice', accessMethod: null, questionResolved: true })
  await postRsvp('not_going'); await postRsvp('going')
  assert.deepEqual(stored(), { status: null, providerOverride: 'dice', accessMethod: null, questionResolved: false })
  assert.equal(store.show_ticket_private[0].question_state, 'reopened')
  assert.deepEqual((await (await post({ answer: 'yes' })).json()).ticket, { status: 'secured', providerOverride: 'dice', accessMethod: null, questionResolved: true }, 'Yes again restores the status and keeps the provider')
  assert.equal(store.show_ticket_private[0].question_state, 'answered')
  assert.equal(tickets.ticketAction(store.shows[0], stored()).label, 'Open DICE')
  // Going, Not yet, Not Going, Going, with a private access method.
  reset(); signInAs(A); withShow()
  await put(edit({ accessMethod: 'email' })); await postRsvp('going'); await post({ answer: 'not_yet' })
  await postRsvp('not_going'); await postRsvp('going')
  assert.deepEqual(stored(), { status: null, providerOverride: null, accessMethod: 'email', questionResolved: false })
  assert.deepEqual((await (await post({ answer: 'yes' })).json()).ticket, { status: 'secured', providerOverride: null, accessMethod: 'email', questionResolved: true })
  // Going, Dismiss, Not Going, Going: asked again; dismissing it again resolves it, creates no status and keeps the details.
  reset(); signInAs(A); withShow()
  await put(edit({ providerOverride: 'axs' })); store.show_ticket_private[0].question_state = 'dismissed'
  await postRsvp('going'); await postRsvp('not_going'); await postRsvp('going')
  assert.equal(stored().questionResolved, false)
  const dismissed = await (await post({ answer: 'dismiss' })).json()
  assert.deepEqual(dismissed.ticket, { status: null, providerOverride: 'axs', accessMethod: null, questionResolved: true })
  assert.equal(store.show_ticket_private[0].question_state, 'dismissed')
  assert.equal(store.show_ticket_private.length, 1)
  assert.ok(calls.some((c) => c.method === 'PATCH'), 'only a reopened question needs the dismissal update')
  // Going, Yes, Maybe, Going and Going, Yes, clear, Going: the question does not return and the status stays.
  for (const step of [() => postRsvp('maybe'), () => clearRsvp()]) {
    reset(); signInAs(A); withShow()
    await postRsvp('going'); await post({ answer: 'yes' })
    await step(); await postRsvp('going')
    assert.deepEqual(stored(), { status: 'secured', providerOverride: null, accessMethod: null, questionResolved: true })
  }
  // A normal dismissal (no earlier row) and a repeated dismissal never issue the update.
  reset(); signInAs(A); withShow()
  await post({ answer: 'dismiss' }); await post({ answer: 'dismiss' })
  assert.ok(!calls.some((c) => c.method === 'PATCH'), 'no update unless a reopened row exists')
  assert.equal(store.show_ticket_private[0].question_state, 'dismissed')
})

test('Not Going: another member\'s question state and details are never changed by a member\'s Not Going', async () => {
  reset(); signInAs(A); withShow(); store.show_ticket_private.length = 0
  signInAs(B); await put(edit({ status: 'secured', providerOverride: 'dice' })); await postRsvp('going')
  const bBefore = JSON.stringify(store.show_ticket_private.filter((r) => r.user_id === B))
  signInAs(A); await put(edit({ status: 'secured' })); await postRsvp('going'); await postRsvp('not_going')
  assert.equal(JSON.stringify(store.show_ticket_private.filter((r) => r.user_id === B)), bBefore)
  assert.equal(stored(B).status, 'secured')
  assert.equal(stored(A).questionResolved, false)
})

test('Not Going: community indicators, the Tickets action and refreshed state all follow the reset', async () => {
  reset(); signInAs(A); withShow()
  const show = store.shows[0]
  await put(edit({ status: 'secured' }))
  await postRsvp('going')
  const rows = () => store.rsvps.map((r) => ({ name: null, status: r.status, user_id: r.user_id }))
  const indicator = () => summarizeRsvps(rows(), new Map(), A, tickets.ticketStatusByMember(store.show_ticket_status)).rsvps
  assert.equal(indicator().going[0].ticketStatus, 'secured')
  assert.equal(tickets.ticketAction(show, stored()).label, 'Open Ticketmaster')

  await postRsvp('not_going')
  assert.equal(indicator().not_going[0].ticketStatus, undefined)
  await postRsvp('going')
  assert.equal(indicator().going[0].ticketStatus, undefined, 'no stale indicator after returning to Going')
  // A refresh or navigation re-reads the stored record: the same corrected state.
  assert.deepEqual(tickets.ticketAction(show, stored()), { href: show.ticket_url, label: 'Tickets', kind: 'purchase' })

  // The client mirror applies exactly this rule, and only after a saved RSVP.
  const card = { myStatus: 'going', myTicket: mine('secured', { providerOverride: 'dice', questionResolved: true }) }
  assert.deepEqual(tickets.afterRsvp(card, 'not_going'), { myStatus: 'not_going', myTicket: mine(null, { providerOverride: 'dice', questionResolved: false }) })
  assert.deepEqual(tickets.afterRsvp({ myStatus: 'going', myTicket: mine(null, { questionResolved: true }) }, 'not_going').myTicket, mine(null, { questionResolved: false }), 'a cleared status with a resolved question also reopens')
  assert.deepEqual(tickets.afterRsvp({ myStatus: 'maybe', myTicket: mine(null, { providerOverride: 'dice' }) }, 'not_going').myTicket, mine(null, { providerOverride: 'dice' }), 'nothing to reset when unresolved and unset')
  assert.deepEqual(tickets.afterRsvp(card, 'maybe'), { myStatus: 'maybe', myTicket: card.myTicket })
  assert.deepEqual(tickets.afterRsvp(card, null), { myStatus: null, myTicket: card.myTicket }, 'clearing keeps the status')
  assert.deepEqual(tickets.afterRsvp({ myStatus: null }, 'not_going'), { myStatus: 'not_going' }, 'no ticket record on the card')
  assert.equal(tickets.afterRsvp(card, 'not_going').myTicket.status, null)
  assert.equal(card.myTicket.status, 'secured', 'the input is not mutated')
})

test('Not Going: a failed save reports failure and changes neither the RSVP nor the ticket status', async (t) => {
  t.mock.method(console, 'error', () => {})
  reset(); signInAs(A); withShow()
  await put(edit({ status: 'secured' }))
  await postRsvp('going')
  const snapshot = JSON.stringify(store)
  for (const code of ['XX000', '42501', '23503']) {
    failRsvp = code
    const response = await postRsvp('not_going')
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { error: 'Could not save RSVP' }, 'no database detail leaks and success is never reported')
  }
  failRsvp = null
  assert.equal(JSON.stringify(store), snapshot, 'RSVP and ticket status are exactly as before')
  assert.equal(myRsvp(), 'going')
  assert.equal(stored().status, 'secured')
  assert.ok(!calls.some((c) => c.path === 'show_ticket_status' && c.method !== 'GET'), 'the route never writes the ticket status itself, so no partial state is possible')
})

test('Not Going: the function\'s own refusals (show gone, show started, invalid) keep their API responses and change nothing', async (t) => {
  t.mock.method(console, 'error', () => {})
  reset(); signInAs(A); withShow()
  await put(edit({ status: 'secured' }))
  await postRsvp('going')
  const snapshot = JSON.stringify(store)
  for (const [code, status, error] of [['P0002', 404, 'Show not found'], ['55000', 409, 'Cannot RSVP to past shows'], ['22023', 400, 'Invalid RSVP status']]) {
    failRsvp = code
    const response = await postRsvp('not_going')
    assert.equal(response.status, status, `SQLSTATE ${code}`)
    assert.deepEqual(await response.json(), { error })
  }
  failRsvp = null
  assert.equal(JSON.stringify(store), snapshot, 'RSVP and ticket status are exactly as before')
})

test('Not Going: it resets only the caller; another member\'s ticket, private details and a body-supplied id are untouched', async () => {
  reset(); withShow()
  signInAs(B); await put(edit({ status: 'secured', accessMethod: 'email' })); await postRsvp('going')
  signInAs(A); await put(edit({ status: 'secured' })); await postRsvp('going')
  await postRsvp('not_going', { user_id: B })
  assert.equal(stored(A).status, null)
  assert.equal(stored(B).status, 'secured', 'B\'s status survives A\'s Not Going and a spoofed user_id')
  assert.equal(stored(B).accessMethod, 'email')
  assert.equal(myRsvp(B), 'going')
  signInAs(B)
  await postRsvp('not_going')
  assert.equal(stored(B).status, null)
  assert.equal(stored(B).accessMethod, 'email')
  signedOut()
  assert.equal((await postRsvp('not_going')).status, 401)
  signInAs(A)
})

// ---- Components -----------------------------------------------------------------------------------------------

test('indicator: status is announced and not carried by colour alone', () => {
  const secured = renderToStaticMarkup(createElement(TicketIndicator, { status: 'secured' }))
  const notYet = renderToStaticMarkup(createElement(TicketIndicator, { status: 'not_yet' }))
  assert.match(secured, /role="img"/)
  assert.match(secured, /aria-label="Ticket secured"/)
  assert.match(secured, /title="Ticket secured"/)
  assert.match(notYet, /aria-label="Ticket not yet secured"/)
  assert.notEqual(secured.replace(/Ticket secured/g, ''), notYet.replace(/Ticket not yet secured/g, ''), 'the two states use different icons')
  assert.match(secured, /lucide-ticket-check/)
  assert.ok(!/lucide-ticket-check/.test(notYet))
})

test('attendance list: indicators show for Going and Maybe on upcoming shows, never on past shows or Not going, never for unspecified', () => {
  const member = (name, ticketStatus) => ({ userId: name, displayName: name, avatarUrl: null, ...(ticketStatus ? { ticketStatus } : {}) })
  const rsvps = { going: [member('Ana', 'secured'), member('Bo')], maybe: [member('Cy', 'not_yet')], not_going: [member('Di', 'secured')] }
  const upcoming = renderToStaticMarkup(createElement(ShowAttendance, { rsvps, isPast: false, variant: 'detailed' }))
  assert.equal((upcoming.match(/data-slot="ticket-indicator"/g) ?? []).length, 2)
  assert.match(upcoming, /data-status="secured"/)
  assert.match(upcoming, /data-status="not_yet"/)
  const past = renderToStaticMarkup(createElement(ShowAttendance, { rsvps, isPast: true, variant: 'compact' }))
  assert.ok(!past.includes('ticket-indicator'))
  const compact = renderToStaticMarkup(createElement(ShowAttendance, { rsvps, isPast: false, variant: 'compact' }))
  assert.equal((compact.match(/data-slot="ticket-indicator"/g) ?? []).length, 2)
})

test('question: it is labelled, offers Yes, Not yet and Dismiss, and a failed save says so and can be retried', async () => {
  const markup = renderToStaticMarkup(createElement(TicketQuestion, { onAnswer: async () => {} }))
  assert.match(markup, /Have you secured your ticket\?/)
  assert.match(markup, /role="group"/)
  for (const label of ['Yes', 'Not yet', 'Dismiss']) assert.match(markup, new RegExp(`>${label}<`))
  assert.ok(!markup.includes('role="alert"'))

  const { window, restore } = installDom()
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const answers = []
  let fail = true
  try {
    const rootElement = createRoot(window.document.getElementById('root'))
    await act(() => rootElement.render(createElement(TicketQuestion, { onAnswer: async (answer) => { answers.push(answer); if (fail) throw new Error('offline') } })))
    const buttons = () => [...window.document.querySelectorAll('button')]
    const named = (label) => buttons().find((b) => b.textContent.trim() === label)
    await act(async () => { named('Yes').click() })
    assert.deepEqual(answers, ['yes'])
    const alert = window.document.querySelector('[role="alert"]')
    assert.ok(alert, 'the failure is announced')
    assert.match(alert.textContent, /RSVP is saved/)
    assert.ok(buttons().every((b) => !b.disabled), 'the buttons are usable again to retry')
    fail = false
    await act(async () => { named('Yes').click() })
    assert.deepEqual(answers, ['yes', 'yes'])
    assert.ok(!window.document.querySelector('[role="alert"]'), 'a retry clears the error')
    await act(() => rootElement.unmount())
  } finally {
    restore()
  }
})

// ---- The real card: Not Going closes the question and clears the status line, Going asks again (DEC-129) ------------

for (const compact of [false, true]) {
  test(`card (${compact ? 'Compact' : 'Detailed'}): Not Going clears status and closes the question; Going asks again; Yes restores the status`, async (t) => {
    t.mock.method(console, 'error', () => {})
    reset(); signInAs(A); withShow()
    const { window, restore } = installDom({ extraGlobals: { requestAnimationFrame: (fn) => setTimeout(fn, 0) } })
    const savedFetch = globalThis.fetch
    globalThis.fetch = async (url, init) => {
      const request = new NextRequest(new URL(url, 'http://localhost'), init)
      if (url === '/api/rsvp') return rsvpRoute(request)
      if (url === '/api/rsvp/remove') return removeRsvpRoute(request)
      if (url === `/api/shows/${SHOW}/ticket`) return route.POST(request, ctx())
      throw new Error('unexpected fetch ' + url)
    }
    const { act } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { ShowCard } = await import('@/components/ShowCard')
    const { ToastProvider } = await import('@/components/ui/toast')
    try {
      const rootElement = createRoot(window.document.getElementById('root'))
      const base = { ...store.shows[0], title: 'Fixture Show', venue: 'V', city: null, time_local: '20:00', myStatus: null, myTicket: { ...tickets.noTicket } }
      let shown = base
      const Harness = () => {
        const [show, setShow] = useState(base)
        shown = show
        return createElement(ToastProvider, null, createElement(ShowCard, {
          show, isPast: false, compact,
          rsvps: { going: [], maybe: [], not_going: [], going_count: 0, maybe_count: 0, not_going_count: 0 },
          onRSVPUpdate: (status) => setShow((current) => tickets.afterRsvp(current, status ?? null)),
          onTicketUpdate: (ticket) => setShow((current) => ({ ...current, myTicket: ticket })),
        }))
      }
      await act(() => rootElement.render(createElement(Harness)))
      const doc = window.document
      const press = async (selector) => { await act(async () => { doc.querySelector(selector).click(); await new Promise((r) => setTimeout(r, 5)) }) }
      const question = () => doc.body.textContent.includes('Have you secured your ticket?')
      const statusLine = () => doc.querySelector('.show-ticket-status')
      const answer = async (label) => { await act(async () => { [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === label).click(); await new Promise((r) => setTimeout(r, 20)) }) }
      if (compact) await press('button[aria-label^="Expand"]')

      await press('[data-status="going"]')
      assert.ok(question(), 'Going asks the question')
      await answer('Yes')
      assert.ok(!question(), 'answering closes it')
      assert.equal(statusLine()?.getAttribute('data-status'), 'secured')
      await press('[data-status="maybe"]')
      await press('[data-status="going"]')
      assert.ok(!question() && statusLine()?.getAttribute('data-status') === 'secured', 'Maybe and back keeps status and the answered question')
      await press('[data-status="not_going"]')
      assert.ok(!question(), 'the question is closed after Not Going')
      assert.equal(statusLine(), null, 'the personal status line clears')
      assert.equal(shown.myTicket.status, null)
      assert.equal(tickets.ticketAction(shown, shown.myTicket).label, 'Tickets', 'the action returns to its unset behaviour')
      assert.equal(shown.myTicket.questionResolved, false)
      assert.equal(store.show_ticket_status.length, 0, 'the server reset the community status in the same call')
      await press('[data-status="going"]')
      assert.ok(question(), 'Going again asks the question')
      assert.equal(statusLine(), null)
      await answer('Yes')
      assert.equal(statusLine()?.getAttribute('data-status'), 'secured', 'Yes again returns the secured status')
      assert.equal(tickets.ticketAction(shown, shown.myTicket).label, 'Open Ticketmaster')
      await press('[data-status="not_going"]')
      await press('[data-status="going"]')
      await answer('Dismiss')
      assert.ok(!question() && statusLine() === null, 'dismissing the reopened question resolves it without a status')
      assert.equal(store.show_ticket_private[0].question_state, 'dismissed')
      await act(() => rootElement.unmount())
    } finally {
      globalThis.fetch = savedFetch
      restore()
    }
  })
}

// ---- Source guards --------------------------------------------------------------------------------------------

test('source: the ticket route uses the member session only, and writes nothing about RSVPs or expenses', () => {
  const source = read('app/api/shows/[id]/ticket/route.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.ok(!/service[-_ ]?role|@\/lib\/db|createClient|SUPABASE_SERVICE/i.test(source))
  assert.ok(!/rsvps|show_costs/.test(source))
  assert.ok(!/fetch\(/.test(source), 'the server never fetches a member-supplied address')
  assert.match(source, /getAuthenticatedUser/)
})

test('source: RSVP routes do not write ticket tables, and the duplicate route copies the provider but no personal data', () => {
  for (const path of ['app/api/rsvp/route.ts', 'app/api/rsvp/remove/route.ts']) {
    const source = read(path)
    assert.ok(!/show_ticket/.test(source), `${path} must not touch ticket records`)
  }
  const duplicate = read('app/api/shows/[id]/duplicate/route.ts')
  assert.match(duplicate, /ticket_provider/)
  assert.ok(!/show_ticket|myTicket|provider_override|access_method/.test(duplicate))
})

const MIG24 = chainRel('20261205160000_ticket_status_minimize_rsvp_validation.sql')
const sqlBody = (sql, name) => {
  const from = sql.indexOf(`create or replace function public.${name}(`)
  assert.ok(from >= 0, `${name} is defined`)
  return sql.slice(from, sql.indexOf('$$;', sql.indexOf('as $$', from)) + 3)
}

test('source: the RSVP route saves through the one function, and its final definition (MIG-024) is invoker-only, owner-only, Not Going-only and validates past shows', () => {
  const route = read('app/api/rsvp/route.ts')
  assert.match(route, /rpc\('set_my_rsvp'/)
  assert.ok(!/\.from\('rsvps'\)/.test(route), 'the RSVP is not written outside the transaction')
  const sql = read(MIG24).replace(/^--.*$/gm, '')
  const fn = sqlBody(sql, 'set_my_rsvp')
  assert.match(fn, /security invoker/)
  assert.match(fn, /set search_path = ''/)
  assert.ok(!/security\s+definer/i.test(sql))
  assert.ok(!/service_role/i.test(sql.replace(/revoke all on function[^;]*;/g, '')), 'service_role is only ever revoked')
  assert.ok(!/show_ticket_private|show_costs/.test(fn), 'private ticket details and expenses are never touched by the RSVP function')
  assert.match(fn, /if p_status = 'not_going' then\s+delete from public\.show_ticket_status where show_id = p_show_id and user_id = v_user;\s+end if;/)
  assert.equal((fn.match(/delete from/g) ?? []).length, 1)
  assert.match(fn, /v_user uuid := auth\.uid\(\)/)
  // Past-show validation lives in the function and runs before the first write, on absolute instants.
  assert.match(fn, /from public\.shows s where s\.id = p_show_id;\s+if not found then\s+raise exception 'Show not found' using errcode = 'P0002'/)
  assert.match(fn, /if v_start < now\(\) and p_status <> 'going' then\s+raise exception 'Cannot RSVP to past shows' using errcode = '55000'/)
  assert.ok(fn.indexOf("'55000'") < fn.indexOf('insert into public.rsvps'), 'every check precedes the first write')
  assert.ok(!/time zone|at time|timezone|date_trunc|::date/i.test(fn), 'no wall-clock or time zone conversion')
  assert.ok(!/create\s+trigger/i.test(sql))
  assert.match(sql, /grant execute on function public\.set_my_rsvp\(uuid, text\) to authenticated;/)
})

test('source: MIG-024 removes the shared timestamp atomically, recreates no table, and the application never reads one', () => {
  const sql = read(MIG24).replace(/^--.*$/gm, '')
  assert.match(sql, /^begin;$/m)
  assert.match(sql, /^commit;$/m)
  assert.ok(sql.indexOf('begin;') < sql.indexOf('create or replace function') && sql.lastIndexOf('commit;') > sql.indexOf('drop column'), 'both function replacements and the column drop sit inside one transaction')
  const save = sqlBody(sql, 'save_my_ticket')
  assert.match(save, /security invoker/)
  assert.match(save, /set search_path = ''/)
  assert.match(save, /set status = excluded\.status;/)
  assert.ok(!/show_ticket_status[^;]*updated_at/.test(save.replace(/show_ticket_private[^;]*;/g, '')), 'the shared upsert never references updated_at')
  assert.equal((sql.match(/alter table/g) ?? []).length, 1)
  assert.match(sql, /alter table public\.show_ticket_status drop column updated_at;/)
  assert.ok(!/create\s+table|drop\s+table|drop\s+function|truncate|delete from public\.show_ticket_private|update public\./i.test(sql), 'no table is recreated and no record is rewritten')
  assert.ok(!/create\s+(policy|index)|drop\s+policy|create\s+trigger/i.test(sql), 'policies, indexes and triggers are untouched')
  assert.match(sql, /grant execute on function public\.save_my_ticket\(uuid, text, text, text\) to authenticated;/)
  assert.equal(tickets.TICKET_EMBEDS, 'show_ticket_status(user_id, status), show_ticket_private(question_state, provider_override, access_method)')
})

test('source: the original MIG-021 to MIG-023 files are exactly as applied to hosted V2 (applied migrations are never edited)', async () => {
  const { createHash } = await import('node:crypto')
  const digest = (path) => createHash('sha256').update(read(path).replace(/\r\n/g, '\n')).digest('hex')
  assert.equal(digest(chainRel('20261205130000_show_ticket_provider.sql')), '156cd82bd67daa9c4b7a99d0bbb57d39a8b6fefe534a49331c36dfe028ce17a0')
  assert.equal(digest(chainRel('20261205140000_member_ticket_status.sql')), '8058d1290d4eba52de9611ff287efd2be43086cedb2fe90049e9fe549e2e3be2')
  assert.equal(digest(chainRel('20261205150000_rsvp_not_going_resets_ticket.sql')), '2b7688aede731ef114aa614757c68973ee47137fff4c310ab4c72d87fad62a38')
  assert.equal(digest(MIG24), '519b694871844c9497416929d89b2d7e7369512c2594daac788f5fec1d32eb7a', 'MIG-024 is applied to hosted V2 too')
})

const MIG25 = chainRel('20261205170000_ticket_question_reopens_on_not_going.sql')
test('source: MIG-025 reopens the question inside the one RSVP function, keeps private details, and widens nothing else', () => {
  const sql = read(MIG25).replace(/^\s*--.*$/gm, '')
  assert.match(sql, /^begin;$/m); assert.match(sql, /^commit;$/m)
  assert.ok(!/security\s+definer/i.test(sql))
  assert.ok(!/service_role/i.test(sql.replace(/revoke all on function[^;]*;/g, '')), 'service_role is only ever revoked')
  assert.ok(!/delete from public\.show_ticket_private|truncate|drop table|drop column/i.test(sql), 'no private record is ever deleted to reopen the question')
  assert.ok(!/show_costs/.test(sql), 'expenses are never touched')
  assert.match(sql, /check \(question_state in \('answered', 'dismissed', 'reopened'\)\)/)
  assert.equal((sql.match(/^grant update/gm) ?? []).length, 1)
  assert.match(sql, /grant update \(question_state\) on public\.show_ticket_private to authenticated;/)
  const rsvp = sqlBody(sql, 'set_my_rsvp')
  assert.match(rsvp, /if p_status = 'not_going' then\s+delete from public\.show_ticket_status where show_id = p_show_id and user_id = v_user;\s+update public\.show_ticket_private\s+set question_state = 'reopened', updated_at = now\(\)\s+where show_id = p_show_id and user_id = v_user and question_state <> 'reopened';\s+end if;/)
  assert.ok(rsvp.indexOf('Cannot RSVP to past shows') < rsvp.indexOf('insert into public.rsvps'), 'the MIG-024 past-show validation still precedes every write')
  assert.match(rsvp, /v_user uuid := auth\.uid\(\)/)
  const save = sqlBody(sql, 'save_my_ticket')
  assert.match(save, /question_state = case when p\.question_state = 'reopened' then 'answered' else p\.question_state end/)
  for (const fn of [rsvp, save]) { assert.match(fn, /security invoker/); assert.match(fn, /set search_path = ''/) }
  assert.match(sql, /grant execute on function public\.set_my_rsvp\(uuid, text\) to authenticated;/)
})

test('source: the dismissal updates only a reopened question and the ticket route never deletes or recreates a private row', () => {
  const source = read('app/api/shows/[id]/ticket/route.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.match(source, /\.eq\('question_state', 'reopened'\)/)
  assert.ok(!/\.delete\(/.test(source))
})

test('source: the ticket editor and both provider fields use the in-page MenuSelect, and the editor follows the dialog viewport convention', () => {
  for (const path of ['components/TicketEditorDialog.tsx', 'components/TicketProviderField.tsx']) {
    assert.match(read(path), /MenuSelect/)
    assert.ok(!/NativeSelect/.test(read(path)), `${path} must not use a browser-drawn option list`)
  }
  const dialog = read('components/TicketEditorDialog.tsx')
  assert.match(dialog, /size="form"/, 'uses the canonical form dialog size')
  assert.match(dialog, /<DialogBody>/, 'scrolls inside DialogBody')
  const select = read('components/ui/select.tsx')
  assert.match(select, /--radix-dropdown-menu-trigger-width/)
  assert.match(select, /DropdownMenuRadioGroup/)
  assert.match(read('components/ui/dropdown-menu.tsx'), /max-h-\(--radix-dropdown-menu-content-available-height\)[^"]*overflow-y-auto/)
  assert.match(read('app/dev/ui-kit/UiKit.tsx'), /MenuSelect/, 'the UI Kit shows the new variant')
})

test('source: Add Show and Edit Show offer the optional provider, and the card keeps one Tickets action', () => {
  // Both dialogs and the import review take the ticket fields from the one show form they share.
  for (const path of ['components/show-editor/AddShowDialog.tsx', 'components/show-editor/EditShowDialog.tsx', 'components/show-import/PackageShowEditor.tsx']) assert.match(read(path), /<ShowEditor/)
  assert.match(read('components/show-editor/ShowEditor.tsx'), /TicketProviderField/)
  assert.match(read('components/show-editor/ShowEditor.tsx'), /ticket_provider/)
  assert.match(read('lib/dashboard/selection.ts'), /ticketAction\(/, 'Home uses the same action')
  const actions = read('components/ShowActions.tsx')
  assert.match(actions, /ticketAction/)
})

test('source: the migrations never reference RSVPs or expenses and the second grants nothing to service_role', () => {
  const status = read(chainRel('20261205140000_member_ticket_status.sql')).replace(/^--.*$/gm, '')
  assert.ok(!/references\s+public\.(rsvps|show_costs)/i.test(status))
  assert.ok(!/to\s+service_role/i.test(status))
  assert.ok(!/security\s+definer/i.test(status))
  assert.match(status, /security invoker/)
  assert.ok(!/grant\s+(all|delete|truncate)[^;]*show_ticket_private[^;]*to\s+authenticated/i.test(status))
})
