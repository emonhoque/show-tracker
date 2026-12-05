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
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import ts from 'typescript'
import './helpers/load-app-typescript.mjs'

const root = new URL('../', import.meta.url)
const A = '20000000-0000-4000-8000-00000000000a'
const B = '20000000-0000-4000-8000-00000000000b'
const SHOW = '10000000-0000-4000-8000-000000000001'

// ---- In-memory PostgREST double (only what the ticket route uses) ---------------------------------------------

let store
let calls
let failRpc
const reset = () => {
  store = { show_ticket_status: [], show_ticket_private: [], rsvps: [], show_costs: [] }
  calls = []
  failRpc = null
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
    // Mirrors public.save_my_ticket: one private upsert (state set only on insert), then the status row.
    const existing = store.show_ticket_private.find((r) => r.show_id === body.p_show_id && r.user_id === viewer)
    if (existing) Object.assign(existing, { provider_override: body.p_provider, access_method: body.p_access })
    else store.show_ticket_private.push({ show_id: body.p_show_id, user_id: viewer, question_state: 'answered', provider_override: body.p_provider, access_method: body.p_access })
    store.show_ticket_status = store.show_ticket_status.filter((r) => !(r.show_id === body.p_show_id && r.user_id === viewer))
    if (body.p_status) store.show_ticket_status.push({ show_id: body.p_show_id, user_id: viewer, status: body.p_status })
    return new Response(null, { status: 204 })
  }
  assert.ok(path in store, `fake PostgREST: unknown relation ${path}`)
  if (method === 'GET') {
    // Row-level security: private rows belong to their owner, status rows are readable by members.
    const rows = store[path].filter((row) => matches(row, url.searchParams) && (path !== 'show_ticket_private' || row.user_id === viewer))
    return ok(rows)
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
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.routeTestSession',
  'server-only': '',
  'next/image': `import imageModule from ${JSON.stringify(new URL('node_modules/next/image.js', root).href)};
    export default imageModule.default`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) {
      const base = fileURLToPath(new URL(specifier.slice(2), root))
      if (existsSync(base + '.tsx')) return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx') || !url.startsWith(root.href)) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
    })
    return { shortCircuit: true, format: 'module', source: outputText }
  },
})

const providers = await import('../lib/ticket-providers.ts')
const tickets = await import('../lib/tickets.ts')
const { summarizeRsvps } = await import('../lib/rsvp-display.ts')
const route = await import('../app/api/shows/[id]/ticket/route.ts')
const { NextRequest } = await import('next/server')
const { TicketIndicator } = await import('../components/TicketIndicator.tsx')
const { TicketQuestion } = await import('../components/TicketQuestion.tsx')
const { ShowAttendance } = await import('../components/ShowAttendance.tsx')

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

test('validation: the manual edit accepts the documented shapes and rejects everything else', () => {
  const { ticketEditSchema, ticketQuestionSchema, showProviderSchema } = tickets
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
    assert.deepEqual(await response.json(), { error: 'Failed to save ticket status' }, 'no database detail leaks')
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

  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  const { window } = dom
  const globals = {
    window, document: window.document, Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node,
    MutationObserver: window.MutationObserver, Event: window.Event, KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true,
    getComputedStyle: window.getComputedStyle.bind(window),
  }
  const saved = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true })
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
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
    window.close()
  }
})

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

test('source: Add Show and Edit Show offer the optional provider, and the card keeps one Tickets action', () => {
  for (const path of ['components/AddShowModal.tsx', 'components/EditShowModal.tsx']) {
    assert.match(read(path), /TicketProviderField/)
    assert.match(read(path), /ticket_provider/)
  }
  const featured = read('components/home/FeaturedShow.tsx')
  assert.match(featured, /ticketAction/)
  const actions = read('components/ShowActions.tsx')
  assert.match(actions, /ticketAction/)
})

test('source: the migrations never reference RSVPs or expenses and the second grants nothing to service_role', () => {
  const status = read('supabase/migrations/20261205140000_member_ticket_status.sql').replace(/^--.*$/gm, '')
  assert.ok(!/references\s+public\.(rsvps|show_costs)/i.test(status))
  assert.ok(!/to\s+service_role/i.test(status))
  assert.ok(!/security\s+definer/i.test(status))
  assert.match(status, /security invoker/)
  assert.ok(!/grant\s+(all|delete|truncate)[^;]*show_ticket_private[^;]*to\s+authenticated/i.test(status))
})
