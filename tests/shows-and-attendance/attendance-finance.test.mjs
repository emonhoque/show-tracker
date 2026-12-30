// Phase 4 final corrections: B-42 (Eastern calendar for badges), B-43 (expenses independent of RSVP and
// attendance), B-44 (one attendance definition across Home, My Shows, Recap and badges). Real route handlers
// and the real evaluator run against an in-memory PostgREST double; synthetic fixtures only, no network, no
// hosted data. Row-level security itself is covered by tests/db/baseline.test.mjs (PGlite) and test:auth.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test, { mock } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { embedPaths, withEmbeds } from '../helpers/app/postgrest-embeds.mjs'

const { EVERYDAY_FEATURES } = await import('../../lib/feature-access.ts')
/** What members have had all along is on; a test turns one off with store.features. */
const EVERYDAY = Object.fromEntries(EVERYDAY_FEATURES.map((feature) => [feature, 'on']))

const root = new URL('../../', import.meta.url)
const A = '20000000-0000-4000-8000-00000000000a' // the signed-in member
const B = '20000000-0000-4000-8000-00000000000b' // another member
const sid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const cid = (n) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`

// ---- In-memory PostgREST double -------------------------------------------------------------------------------

let store
let calls
let failedTable = null
let failedJoin = null
let failedMethod = null
let responseCap = 1000
const inArguments = new Map()
const resetStore = () => {
  store = { rsvps: [], shows: [], show_ticket_status: [], show_costs: [], profiles: [], user_badges: [], secret_badge_definitions: [], merch_items: [], show_lineup: [], venues: [], artists: [], releases: [], member_attendance_state: [], show_attendance_selections: [], show_attendance_entries: [], legacy_identities: [], festival_costs: [], show_series: [], member_goals: [] }
  calls = []
  failedTable = null
  failedJoin = null
  failedMethod = null
  responseCap = 1000
  inArguments.clear()
}
resetStore()

const CONTROL = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or'])
function cond(actual, value) {
  const [, negated, op, arg] = /^(not\.)?(\w+)\.(.*)$/.exec(value)
  let result
  if (op === 'eq') result = String(actual) === arg
  else if (op === 'in') {
    if (!inArguments.has(arg)) inArguments.set(arg, new Set(arg.slice(1, -1).split(',')))
    result = inArguments.get(arg).has(String(actual))
  }
  else if (op === 'gte') result = Date.parse(actual) >= Date.parse(arg)
  else if (op === 'lt') result = Date.parse(actual) < Date.parse(arg)
  else if (op === 'ilike') result = String(actual ?? '').toLowerCase().includes(arg.replaceAll('%', '').toLowerCase())
  else if (op === 'is') result = arg === 'null' ? actual == null : false
  else throw new Error(`fake PostgREST: unsupported operator ${op}`)
  return negated ? !result : result
}
function filtered(table, params) {
  const embeds = embedPaths(params.get('select'))
  const own = [...params].filter(([key]) => !CONTROL.has(key) && !(key.includes('.') && embeds.has(key.slice(0, key.lastIndexOf('.')))))
  let rows = withEmbeds(store, table, store[table].filter((row) => own.every(([key, value]) => cond(row[key], value))), params, cond)
  const order = params.get('order')
  if (order) {
    const keys = order.split(',').map((part) => part.split('.'))
    rows = [...rows].sort((a, b) => {
      for (const [key, dir] of keys) {
        const x = key === 'date_time' ? Date.parse(a[key]) : a[key]
        const y = key === 'date_time' ? Date.parse(b[key]) : b[key]
        if (x < y) return dir === 'desc' ? 1 : -1
        if (x > y) return dir === 'desc' ? -1 : 1
      }
      return 0
    })
  }
  return rows
}
const UNIQUE = { rsvps: ['show_id', 'user_id'], user_badges: ['user_id', 'badge_key', 'scope_year'] }
const respond = (rows, status, accept, total = rows.length) => {
  if (accept.includes('vnd.pgrst.object')) {
    if (rows.length === 1) return Response.json(rows[0], { status })
    return Response.json({ code: 'PGRST116', details: `The result contains ${rows.length} rows`, hint: null, message: 'Cannot coerce the result to a single JSON object' }, { status: 406 })
  }
  return Response.json(rows, { status, headers: { 'Content-Range': `0-${Math.max(rows.length - 1, 0)}/${total}` } })
}
const handler = async (url, init) => {
  const table = url.pathname.replace('/rest/v1/', '')
  if (table === 'rpc/set_my_rsvp') {
    // Mirrors public.set_my_rsvp (MIG-023): upsert the caller's RSVP; Not Going also clears their shared ticket status.
    const input = JSON.parse(init.body)
    const viewer = globalThis.routeTestSession.user.id
    calls.push({ method: 'POST', table, params: url.searchParams, body: input })
    let row = store.rsvps.find((r) => r.show_id === input.p_show_id && r.user_id === viewer)
    if (row) Object.assign(row, { status: input.p_status, updated_at: new Date().toISOString() })
    else store.rsvps.push(row = { id: crypto.randomUUID(), show_id: input.p_show_id, user_id: viewer, name: null, status: input.p_status, updated_at: new Date().toISOString() })
    if (input.p_status === 'not_going') store.show_ticket_status = store.show_ticket_status.filter((r) => !(r.show_id === input.p_show_id && r.user_id === viewer))
    return Response.json(row)
  }
  if (table === 'rpc/member_badges') {
    if (failedTable === 'member_badges') return Response.json({ code: 'XX000', message: 'synthetic read failure' }, { status: 500 })
    // The function of the database decides what may be shown (tests/db); here it holds what one member earned.
    const held = (store.member_badges ?? []).filter((row) => row.member === JSON.parse(init.body ?? 'null')?.p_member)
    return respond(held, 200, '', held.length)
  }
  // FT-0389: the database leaves out any choice that no longer holds (tests/db); here a member has chosen nothing.
  if (table === 'rpc/member_hall_of_fame') return Response.json({ concerts: [], sets: [], festivals: [] })
  // MIG-035 functions, in the shape the database returns them. The database suite tests the real ones.
  if (table === 'rpc/claimed_duplicate_rsvps' || table === 'rpc/attendance_review_shows' || table === 'rpc/artist_releases') return respond([], 200, '', 0)
  if (table === 'rpc/read_badge_input_epoch') return Response.json('0')
  if (table === 'rpc/my_features') return Response.json({ ...EVERYDAY, venue_guides: store.guideAccess ?? 'off', ...store.features })
  if (table === 'rpc/badge_holds_of') return Response.json([])
  // MIG-086: Recap's year list, the distinct Eastern years of the shows started before p_before, newest first.
  if (table === 'rpc/started_show_years') {
    const before = Date.parse(JSON.parse(init.body).p_before)
    const year = (iso) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric' }).format(new Date(iso)))
    return Response.json([...new Set(store.shows.filter((show) => Date.parse(show.date_time) < before).map((show) => year(show.date_time)))].sort((x, y) => y - x))
  }
  // MIG-040: the backfill's audit summary (counts only).
  if (table === 'rpc/record_badge_backfill') {
    calls.push({ method: 'POST', table, params: url.searchParams, body: JSON.parse(init.body) })
    return Response.json(null)
  }
  if (table === 'rpc/attendance_overrides') {
    const wanted = new Set(JSON.parse(init.body).p_show_ids)
    const rows = store.show_attendance_selections
      .filter((s) => wanted.has(s.show_id) && store.rsvps.some((r) => r.show_id === s.show_id && r.user_id === s.user_id && r.status === 'going'))
      .map((s) => ({ show_id: s.show_id, user_id: s.user_id, entry_ids: store.show_attendance_entries.filter((e) => e.show_id === s.show_id && e.user_id === s.user_id).map((e) => e.entry_id) }))
    const from = Number(url.searchParams.get('offset') ?? 0)
    const limit = Math.min(Number(url.searchParams.get('limit') ?? responseCap), responseCap)
    return respond(rows.slice(from, from + limit), 200, '', rows.length)
  }
  // MIG-042 (MAINT-15 D4): only metadata.achievedOn, evidence and rule of held rows change; legacy rows gain v1 as backfill.
  if (table === 'rpc/correct_badge_dates') {
    if (failedTable === 'user_badges' && failedMethod !== 'GET') return Response.json({ code: 'XX000', message: 'synthetic write failure' }, { status: 500 })
    const { p_user, p_corrections } = JSON.parse(init.body)
    calls.push({ method: 'POST', table, params: url.searchParams, body: { p_user, p_corrections } })
    for (const c of p_corrections) {
      const row = store.user_badges.find((r) => r.user_id === p_user && r.badge_key === c.badge_key && (r.scope_year ?? null) === (c.scope_year ?? null))
      if (!row) continue
      // A withdrawal (stored date no longer supported) applies only to a version 1 award that has a date.
      if (c.withdraw === true) {
        if (row.metadata?.v === 1 && row.metadata.achievedOn) row.metadata = { ...row.metadata, achievedOn: null, evidence: c.evidence, rule: c.rule }
        continue
      }
      const base = row.metadata?.v === 1 ? row.metadata : { ...(row.metadata ?? {}), v: 1, origin: 'backfill' }
      row.metadata = { ...base, achievedOn: c.achievedOn, evidence: c.evidence, rule: c.rule }
    }
    return Response.json('0')
  }
  if (table === 'rpc/award_badges') {
    if (failedTable === 'user_badges' && failedMethod !== 'GET') return Response.json({ code: 'XX000', message: 'synthetic write failure' }, { status: 500 })
    const { p_user, p_awards } = JSON.parse(init.body)
    calls.push({ method: 'POST', table, params: url.searchParams, body: { p_user, p_awards } })
    for (const award of p_awards) {
      if (store.user_badges.some((r) => r.user_id === p_user && r.badge_key === award.badge_key && (r.scope_year ?? null) === (award.scope_year ?? null))) continue
      store.user_badges.push({ id: crypto.randomUUID(), user_id: p_user, badge_key: award.badge_key, scope_year: award.scope_year ?? null, metadata: award.metadata ?? null, unlocked_at: new Date().toISOString() })
    }
    return Response.json(true)
  }
  // A table that cannot be read also fails the read it is joined to, where a test says so.
  const joinFails = failedJoin !== null && [...embedPaths(url.searchParams.get('select'))].some((path) => path.split('.').at(-1) === failedJoin)
  if ((table === failedTable || joinFails) && (!failedMethod || failedMethod === (init?.method ?? 'GET'))) return Response.json({ code: 'XX000', message: 'synthetic read failure' }, { status: 500 })
  if (!(table in store)) throw new Error(`fake PostgREST: unknown table ${table}`)
  const method = init?.method ?? 'GET'
  const headers = new Headers(init?.headers)
  const accept = headers.get('accept') ?? ''
  const prefer = headers.get('prefer') ?? ''
  const body = init?.body ? JSON.parse(init.body) : undefined
  calls.push({ method, table, params: url.searchParams, body })
  const wantsRows = prefer.includes('return=representation')
  if (method === 'GET') {
    const rows = filtered(table, url.searchParams)
    const from = Number(url.searchParams.get('offset') ?? 0)
    const limit = Math.min(Number(url.searchParams.get('limit') ?? responseCap), responseCap)
    return respond(rows.slice(from, from + limit), 200, accept, rows.length)
  }
  if (method === 'POST') {
    const created = []
    for (const input of Array.isArray(body) ? body : [body]) {
      const keys = UNIQUE[table]
      const clash = keys && store[table].find((row) => keys.every((k) => (row[k] ?? null) === (input[k] ?? null)))
      if (clash) {
        if (prefer.includes('ignore-duplicates')) continue
        return Response.json({ code: '23505', message: 'duplicate key value violates unique constraint', details: null, hint: null }, { status: 409 })
      }
      const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...input }
      store[table].push(row)
      created.push(row)
    }
    return wantsRows ? respond(created, 201, accept) : new Response(null, { status: 201 })
  }
  const matching = filtered(table, url.searchParams)
  if (method === 'PATCH') {
    for (const row of matching) Object.assign(row, body, { updated_at: new Date().toISOString() })
    return wantsRows ? respond(matching, 200, accept) : new Response(null, { status: 204 })
  }
  if (method === 'DELETE') {
    store[table] = store[table].filter((row) => !matching.includes(row))
    return wantsRows ? respond(matching, 200, accept) : new Response(null, { status: 204 })
  }
  throw new Error(`fake PostgREST: unsupported method ${method}`)
}
// A client is one request's: what a request reads once is kept on it, so every request the suite makes has its own.
const request = () => createClient('http://localhost:54321', 'fixture-key', {
  global: { fetch: (url, init) => handler(new URL(url), init) },
})
const client = new Proxy({}, { get: (_, key) => { const db = request(); return typeof db[key] === 'function' ? db[key].bind(db) : db[key] } })
globalThis.routeTestSession = { supabase: client, request, user: { id: A } }
const signInAs = (id) => { globalThis.routeTestSession = { supabase: client, request, user: { id } } }

// ---- Module wiring: stub the session and the privileged client, load components as TSX -----------------------

const stubs = {
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': `
    export const getAuthenticatedUser = async () => ({ ...globalThis.routeTestSession, supabase: globalThis.routeTestSession.request?.() ?? globalThis.routeTestSession.supabase })
    export const createSupabaseServerClient = async () => globalThis.routeTestSession.supabase
  `,
  // The badge engine keeps the secret-key client (E3); here it reads the same fake PostgREST as the session.
  '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => ({ from: (...args) => globalThis.routeTestSession.supabase.from(...args), rpc: (...args) => globalThis.routeTestSession.supabase.rpc(...args) })',
  '@/lib/auth/claims': 'export const claimLegacyIdentities = async () => {}',
  '@/components/ui/toast': 'export const useToast = () => ({ showToast() {} })',
  'server-only': '',
  'next/navigation': 'export const useRouter = () => ({ push() {}, replace() {}, refresh() {} }); export const usePathname = () => "/shows"',
  '@/components/PressLink': `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}
    export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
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
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx') || !url.startsWith(root.href)) return next(url, context)
    return transpileTsx(url)
  },
})

const calendar = await import('../../lib/show-calendar.ts')
const { hasShowStarted, isAttended } = await import('../../lib/attendance.ts')
const { hasRecordedSpending, spendingTotals } = await import('../../lib/costs.ts')
const { isShowPast } = await import('../../lib/time.ts')
const { evaluateAndUnlockBadges } = await import('../../lib/badges.ts')
const { fetchAttendance } = await import('../../lib/dashboard/queries.ts')
const { POST: postRsvp } = await import('../../app/api/rsvp/route.ts')
const { POST: removeRsvp } = await import('../../app/api/rsvp/remove/route.ts')
const { GET: getSummary } = await import('../../app/api/costs/summary/route.ts')
const { GET: getMyShows } = await import('../../app/api/costs/shows/route.ts')
const { GET: getShowCosts, POST: postShowCost } = await import('../../app/api/shows/[id]/costs/route.ts')
const { PATCH: patchCost, DELETE: deleteCost } = await import('../../app/api/costs/[costId]/route.ts')
const { GET: getRecap } = await import('../../app/api/recap/route.ts')
const { GET: getVenuePage } = await import('../../app/api/venues/[id]/route.ts')
const { NextRequest } = await import('next/server')
const { PrivateValue, PrivacyToggle, FinancialPrivacyProvider, NothingToConceal } = await import('../../components/FinancialPrivacy.tsx')
const { SpendingShowRow, showStatusLabel } = await import('../../components/spending/SpendingShowRow.tsx')

// ---- Helpers --------------------------------------------------------------------------------------------------

const NOW = '2026-06-15T16:00:00Z'
const withNow = async (iso, fn) => {
  mock.timers.enable({ apis: ['Date'], now: new Date(iso) })
  try { return await fn() } finally { mock.timers.reset() }
}
const withTimeZones = async (zones, fn) => {
  const saved = process.env.TZ
  try {
    for (const zone of zones) {
      process.env.TZ = zone
      await fn(zone)
    }
  } finally {
    if (saved === undefined) delete process.env.TZ
    else process.env.TZ = saved
  }
}
const SERVER_ZONES = ['UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'America/New_York', 'Pacific/Kiritimati']

const addShow = (n, dateTime, extra = {}) => {
  store.shows.push({ id: sid(n), title: `Show ${n}`, date_time: dateTime, venue: 'Venue', city: 'City', poster_url: null, show_artists: [], time_local: '20:00', ...extra })
  return sid(n)
}
let rsvpClock = 0
const rsvp = (showId, userId, status) => store.rsvps.push({ id: crypto.randomUUID(), show_id: showId, user_id: userId, name: null, status, updated_at: new Date(Date.UTC(2026, 0, 1) + rsvpClock++ * 1000).toISOString() })
const cost = (n, showId, cents, userId = A, category = 'ticket') =>
  store.show_costs.push({ id: cid(n), show_id: showId, user_id: userId, category, amount_minor: cents, currency: 'USD', note: null, created_at: `2026-01-0${n % 9 + 1}T00:00:00Z` })
const json = async (response) => response.json()
const req = (path, method = 'GET', body) => new NextRequest(`http://localhost${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })
const summary = async (year = 2026) => json(await getSummary(req(`/api/costs/summary?year=${year}`)))
const myShows = async (year = 2026) => json(await getMyShows(req(`/api/costs/shows?year=${year}`)))
const ids = (list) => list.map((s) => s.id)

/** The illustrative fixture: A and B attended, C missed (no RSVP), D upcoming. Returns the show ids. */
function seedFixture() {
  const a = addShow(1, '2026-03-10T00:00:00Z'); rsvp(a, A, 'going'); cost(1, a, 6000)
  const b = addShow(2, '2026-04-10T00:00:00Z'); rsvp(b, A, 'going'); cost(2, b, 4000)
  const c = addShow(3, '2026-05-10T00:00:00Z'); cost(3, c, 8000)
  const d = addShow(4, '2026-08-10T00:00:00Z'); rsvp(d, A, 'going'); cost(4, d, 5000)
  return { a, b, c, d }
}

// ---- B-42: Eastern calendar ----------------------------------------------------------------------------------

test('B-42: a December 31 evening in Eastern time is still that year, though it is January 1 in UTC', async () => {
  await withTimeZones(SERVER_ZONES, () => {
    const instant = '2026-01-01T02:00:00Z' // Dec 31, 9:00 PM EST
    assert.equal(new Date(instant).getUTCFullYear(), 2026, 'UTC says 2026')
    assert.equal(calendar.showYear(instant), 2025)
    assert.equal(calendar.showMonth(instant), 11)
    assert.equal(calendar.showDay(instant), '2025-12-31')
    assert.equal(calendar.showWeekday(instant), 3, 'Wednesday')
    assert.equal(calendar.showYear('2026-01-01T05:00:00Z'), 2026, 'midnight Eastern starts the new year')
    assert.equal(calendar.showYear('2026-01-01T04:59:59Z'), 2025)
  })
})

test('B-42: weekday and weekend boundaries follow the Eastern calendar day', async () => {
  await withTimeZones(SERVER_ZONES, () => {
    // Thursday 8 PM EST is Friday in UTC; it is a Thursday (not a weekend day).
    assert.equal(calendar.showWeekday('2025-01-03T01:00:00Z'), 4)
    // Sunday 8 PM EST is Monday in UTC; it is a Sunday.
    assert.equal(calendar.showWeekday('2025-01-06T01:00:00Z'), 0)
    // Saturday 11:30 PM EST is Sunday in UTC; still Saturday. Friday 12:30 AM EST is Friday morning UTC 05:30.
    assert.equal(calendar.showWeekday('2025-01-12T04:30:00Z'), 6)
    assert.equal(calendar.showWeekday('2025-01-03T05:30:00Z'), 5)
  })
})

test('B-42: month boundaries follow the Eastern calendar', async () => {
  await withTimeZones(SERVER_ZONES, () => {
    assert.equal(calendar.showMonth('2025-02-01T03:00:00Z'), 0, 'Jan 31 10 PM EST')
    assert.equal(calendar.showMonth('2025-02-01T05:00:00Z'), 1, 'midnight Feb 1 EST')
    assert.equal(calendar.showMonth('2025-04-01T02:00:00Z'), 2, 'Mar 31 10 PM EDT')
    assert.equal(calendar.showMonth('2025-04-01T04:00:00Z'), 3, 'midnight Apr 1 EDT')
  })
})

test('B-42: daylight-saving transitions keep the Eastern day, weekday and year span exact', async () => {
  await withTimeZones(SERVER_ZONES, () => {
    // Spring forward 2026-03-08 02:00 EST -> 03:00 EDT: both sides are Sunday March 8.
    for (const instant of ['2026-03-08T06:59:00Z', '2026-03-08T07:00:00Z']) {
      assert.equal(calendar.showDay(instant, null), '2026-03-08')
      assert.equal(calendar.showWeekday(instant, null), 0)
    }
    // Fall back 2026-11-01 02:00 EDT -> 01:00 EST: the repeated 1:30 AM is the same Sunday, both times.
    for (const instant of ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z']) {
      assert.equal(calendar.showDay(instant, null), '2026-11-01')
      assert.equal(calendar.showWeekday(instant, null), 0)
    }
    // Saturday 11 PM EDT the night before the fall-back is still Saturday October 31.
    assert.equal(calendar.showWeekday('2026-11-01T03:00:00Z', null), 6)
    const { start, end } = calendar.showYearSpan(2026)
    assert.equal(start.toISOString(), '2025-12-31T05:00:00.000Z', 'a day before the Eastern year, for venues ahead of it')
    assert.equal(end.toISOString(), '2027-01-02T05:00:00.000Z', 'and a day after it, for venues behind it')
  })
})

// A past, Going show for the evaluator. `time` is the stored display time (time_local).
const attendedShow = (n, instant, time = '20:00', extra = {}) => {
  const id = addShow(n, instant, { time_local: time, ...extra })
  rsvp(id, A, 'going')
  return id
}
const badgeRows = () => store.user_badges.map((row) => `${row.badge_key}:${row.scope_year ?? 'life'}`).sort()
const evaluate = (now = NOW, years) => evaluateAndUnlockBadges(A, years, new Date(now))
const yearBadgeKeys = () => store.user_badges.filter((row) => row.scope_year != null).map((row) => row.badge_key)

test('B-42: a Dec 31 late show qualifies for the Eastern year, not the UTC year', async () => {
  resetStore()
  attendedShow(1, '2026-01-01T04:30:00Z', '23:30') // Dec 31, 11:30 PM EST
  await evaluate()
  assert.deepEqual(store.user_badges.filter((r) => r.badge_key === 'night_owl').map((r) => r.scope_year), [2025])
  assert.ok(!store.user_badges.some((r) => r.scope_year === 2026), 'no 2026 year badge from a 2025 show')
})

test('B-42: Thursday evenings (Friday in UTC) do not make a weekend warrior; Sunday evenings (Monday in UTC) do', async () => {
  resetStore()
  ;['2025-01-03T01:00:00Z', '2025-01-10T01:00:00Z', '2025-01-17T01:00:00Z', '2025-01-24T01:00:00Z', '2025-01-31T01:00:00Z']
    .forEach((instant, i) => attendedShow(i + 1, instant))
  await evaluate()
  assert.ok(!yearBadgeKeys().includes('weekend_warrior'), 'Eastern Thursdays are not weekend days')

  resetStore()
  ;['2025-01-06T01:00:00Z', '2025-01-13T01:00:00Z', '2025-01-20T01:00:00Z', '2025-01-27T01:00:00Z', '2025-02-03T01:00:00Z']
    .forEach((instant, i) => attendedShow(i + 1, instant))
  await evaluate()
  assert.ok(yearBadgeKeys().includes('weekend_warrior'), 'Eastern Sundays are weekend days')
})

test('B-42: weekend qualification holds across the daylight-saving change, in any server time zone', async () => {
  await withTimeZones(['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles'], async () => {
    resetStore()
    // Sundays at 11:30 PM Eastern on both sides of the March 9, 2025 change (Monday in UTC each time).
    ;['2025-03-03T04:30:00Z', '2025-03-10T03:30:00Z', '2025-03-17T03:30:00Z', '2025-03-24T03:30:00Z', '2025-03-31T03:30:00Z']
      .forEach((instant, i) => attendedShow(i + 1, instant, '23:30'))
    await evaluate()
    assert.ok(yearBadgeKeys().includes('weekend_warrior'))
  })
})

test('B-42: a monthly streak counts Eastern months (a Jan 31 night is January, not February)', async () => {
  resetStore()
  attendedShow(1, '2025-02-01T03:00:00Z', '22:00') // Jan 31, 10 PM EST
  attendedShow(2, '2025-02-11T01:00:00Z') // Feb 10
  attendedShow(3, '2025-03-11T00:00:00Z') // Mar 10, 8 PM EDT
  await evaluate()
  assert.ok(yearBadgeKeys().includes('monthly_streak_3'))
})

test('B-44: upcoming Going shows are excluded from badge qualification', async () => {
  resetStore()
  ;['2025-01-06T01:00:00Z', '2025-01-13T01:00:00Z', '2025-01-20T01:00:00Z', '2025-01-27T01:00:00Z'].forEach((instant, i) => attendedShow(i + 1, instant))
  attendedShow(5, '2026-07-06T01:00:00Z') // upcoming, Going: the fifth Sunday would qualify
  await evaluate()
  assert.ok(!yearBadgeKeys().includes('weekend_warrior'))
  const shows = calls.filter((c) => c.table === 'shows' && c.method === 'GET')
  assert.ok(shows.every((c) => c.params.get('date_time') === `lt.${new Date(NOW).toISOString()}`), 'the evaluator asks only for shows that started before now')

  resetStore()
  attendedShow(1, '2026-07-06T01:00:00Z')
  assert.deepEqual(await evaluate(), [])
  assert.deepEqual(store.user_badges, [], 'a member with only upcoming Going shows earns nothing')
})

test('B-44: Maybe and Not Going never qualify, past or not', async () => {
  resetStore()
  const maybe = addShow(1, '2025-05-01T00:00:00Z'); rsvp(maybe, A, 'maybe')
  const notGoing = addShow(2, '2025-05-02T00:00:00Z'); rsvp(notGoing, A, 'not_going')
  assert.deepEqual(await evaluate(), [])
  assert.deepEqual(store.user_badges, [])
})

test('B-42/B-47: existing earned rows are never rewritten, moved or deleted by a corrected evaluation', async () => {
  resetStore()
  // Earned earlier under the old UTC calendar: a 2026 night_owl from a Dec 31 2025 show, with its own metadata.
  const earlier = { id: 'earned-1', user_id: A, badge_key: 'night_owl', scope_year: 2026, unlocked_at: '2026-01-02T12:00:00Z', metadata: { note: 'kept' } }
  store.user_badges.push({ ...earlier })
  attendedShow(1, '2026-01-01T04:30:00Z', '23:30')
  await evaluate()
  assert.deepEqual(store.user_badges.find((r) => r.id === 'earned-1'), earlier, 'the old row is untouched')
  assert.ok(store.user_badges.some((r) => r.badge_key === 'night_owl' && r.scope_year === 2025), 'the corrected year is added next to it')
  assert.ok(calls.filter((c) => c.table === 'user_badges').every((c) => c.method === 'GET' || c.method === 'POST'), 'only reads and inserts')
})

test('B-47: removing attendance does not revoke a badge, and repeated toggles never duplicate one', async () => {
  resetStore()
  const showId = addShow(1, '2026-03-10T00:00:00Z')
  const jsonBody = (status) => ({ show_id: showId, status })
  await withNow(NOW, async () => {
    for (let round = 0; round < 3; round++) {
      assert.equal((await postRsvp(req('/api/rsvp', 'POST', jsonBody('going')))).status, 200)
      await evaluate() // the route's own evaluation is fire-and-forget; run one that is awaited
      assert.equal(store.rsvps.length, 1)
      assert.equal((await removeRsvp(req('/api/rsvp/remove', 'POST', { show_id: showId }))).status, 200)
      assert.equal(store.rsvps.length, 0)
    }
  })
  await new Promise((resolve) => setTimeout(resolve, 50))
  const first = store.user_badges.filter((r) => r.badge_key === 'first_show')
  assert.equal(first.length, 1, 'one first_show row after three add/remove rounds')
  assert.equal(new Set(store.user_badges.map((r) => `${r.badge_key}|${r.scope_year}`)).size, store.user_badges.length, 'no duplicate rows')
  assert.ok(calls.every((c) => c.table !== 'user_badges' || c.method === 'GET' || c.method === 'POST'), 'nothing deletes or updates a badge')
})

test('B-47: simultaneous evaluations cannot create duplicate badges; a unique-violation is silent', async () => {
  resetStore()
  ;['2025-01-06T01:00:00Z', '2025-01-13T01:00:00Z'].forEach((instant, i) => attendedShow(i + 1, instant))
  const errors = mock.method(console, 'error', () => {})
  try {
    await Promise.all([evaluate(), evaluate(), evaluate()])
    const before = badgeRows()
    assert.equal(new Set(before).size, before.length)
    assert.deepEqual(await evaluate(), [], 'a later evaluation grants nothing new')
    assert.deepEqual(badgeRows(), before)
    assert.equal(errors.mock.callCount(), 0, 'duplicates (23505) are ignored, not logged')
  } finally {
    errors.mock.restore()
  }
})

test('B-42: the RSVP route passes the show\'s Eastern year to the evaluator', async () => {
  resetStore()
  const showId = addShow(1, '2026-01-01T04:30:00Z', { time_local: '23:30' }) // Dec 31, 11:30 PM EST
  await withNow(NOW, async () => {
    assert.equal((await postRsvp(req('/api/rsvp', 'POST', { show_id: showId, status: 'going' }))).status, 200)
    for (let i = 0; i < 20 && !store.user_badges.some((r) => r.badge_key === 'night_owl'); i++) await new Promise((r) => setTimeout(r, 10))
  })
  assert.deepEqual(store.user_badges.filter((r) => r.badge_key === 'night_owl').map((r) => r.scope_year), [2025])
})

// ---- B-44: one attendance definition ---------------------------------------------------------------------------

test('B-44: a show is attended only when it has started and the member is Going', () => {
  const now = new Date('2026-06-15T16:00:00Z')
  const before = '2026-06-15T15:59:59.999Z'
  const at = (date_time, lifecycle_status = null) => ({ date_time, lifecycle_status })
  assert.equal(isAttended(at(before), 'going', now), true, 'Going, started a millisecond ago')
  assert.equal(isAttended(at('2026-06-15T16:00:00Z'), 'going', now), false, 'starts exactly now: not yet before now')
  assert.equal(isAttended(at('2026-06-15T16:00:00.001Z'), 'going', now), false, 'Going, upcoming')
  for (const status of ['maybe', 'not_going', null, undefined]) assert.equal(isAttended(at(before), status, now), false, String(status))
  for (const off of ['postponed', 'cancelled']) assert.equal(isAttended(at(before, off), 'going', now), false, `Going, but ${off} (FT-0293)`)
  assert.equal(hasShowStarted(before, now), true)
  assert.equal(isShowPast(before), true)
  assert.equal(isShowPast('2999-01-01T00:00:00Z'), false)
})

test('B-48: the past boundary is the stored instant, even in the repeated daylight-saving hour', async () => {
  await withTimeZones(SERVER_ZONES, () => {
    // 1:30 AM EDT and 1:30 AM EST on 2026-11-01 are an hour apart; the earlier one is past at the later one.
    assert.equal(hasShowStarted('2026-11-01T05:30:00Z', new Date('2026-11-01T06:00:00Z')), true)
    assert.equal(hasShowStarted('2026-11-01T06:30:00Z', new Date('2026-11-01T06:00:00Z')), false)
  })
})

/** Home, My Shows and Recap on one fixture. */
function seedAttendance() {
  const going1 = addShow(1, '2026-03-01T01:00:00Z'); rsvp(going1, A, 'going')
  const going2 = addShow(2, '2026-05-01T01:00:00Z'); rsvp(going2, A, 'going')
  const maybe = addShow(3, '2026-04-01T01:00:00Z'); rsvp(maybe, A, 'maybe')
  const notGoing = addShow(4, '2026-04-02T01:00:00Z'); rsvp(notGoing, A, 'not_going')
  const none = addShow(5, '2026-04-03T01:00:00Z')
  const upcoming = addShow(6, '2026-08-01T01:00:00Z'); rsvp(upcoming, A, 'going')
  const lastYear = addShow(7, '2026-01-01T02:00:00Z'); rsvp(lastYear, A, 'going') // Dec 31, 9 PM EST: 2025
  return { going1, going2, maybe, notGoing, none, upcoming, lastYear }
}
// A client is one request's: what it has read is kept for that request alone (lib/statistics-read.ts).
const requestClient = () => createClient('http://localhost:54321', 'fixture-key', { global: { fetch: (url, init) => handler(new URL(url), init) } })
const home = async () => (await fetchAttendance(requestClient(), A, new Date(NOW)))
const recap = async (year) => {
  const data = await json(await getRecap(req(`/api/recap?year=${year}`)))
  // Drain the route's fire-and-forget evaluation before the next fixture replaces its database.
  await new Promise((resolve) => setImmediate(resolve))
  return data
}

test('B-44: Home, My Shows and Recap agree on attended counts, in every server time zone', async () => {
  await withTimeZones(SERVER_ZONES, async (zone) => {
    resetStore()
    seedAttendance()
    await withNow(NOW, async () => {
      const h = await home()
      assert.equal(h.thisYear.pastShows, 2, `Home this year (${zone})`)
      assert.equal(h.allTime.pastShows, 3, `Home all time (${zone})`)
      assert.equal((await summary(2026)).total_attended_shows, 2, `My Shows 2026 (${zone})`)
      assert.equal((await summary(2025)).total_attended_shows, 1, `My Shows 2025 (${zone})`)
      assert.equal((await recap(2026)).personal.totalShows, 2, `Recap 2026 (${zone})`)
      assert.equal((await recap(2025)).personal.totalShows, 1, `Recap 2025 (${zone})`)
    })
  })
})

test('B-44: Recap excludes upcoming Going shows and anything that is not Going', async () => {
  resetStore()
  const s = seedAttendance()
  await withNow(NOW, async () => {
    const data = await recap(2026)
    assert.equal(data.personal.totalShows, 2)
    assert.equal(data.community.showsHeld, 5, 'the group count is shows that have happened: the upcoming show is not one of the six')
    assert.equal(data.community.attendances, 2, 'only Going RSVPs on started shows are attendance (Maybe, Not Going and none are not)')
    const request = calls.find((c) => c.table === 'shows' && c.params.getAll('date_time')[0] === 'gte.2025-12-31T05:00:00.000Z') // the year-over-year read of the earlier year is separate
    const bounds = request.params.getAll('date_time')
    assert.deepEqual(bounds, ['gte.2025-12-31T05:00:00.000Z', `lt.${new Date(NOW).toISOString()}`], 'a day before the Eastern year, ended at now')
    assert.ok(s.upcoming)
    assert.equal((await recap(2026)).community.leaderboard.find((l) => l.totalShows).totalShows, 2)
  })
})

test('B-44: Recap for a past year spans exactly that Eastern year (a Dec 31 9 PM show is the old year)', async () => {
  resetStore()
  const late = addShow(1, '2026-01-01T02:00:00Z'); rsvp(late, A, 'going') // Dec 31 2025, 9 PM EST
  const first = addShow(2, '2026-01-01T05:00:00Z'); rsvp(first, A, 'going') // midnight Jan 1 2026 EST
  await withNow(NOW, async () => {
    assert.equal((await recap(2025)).personal.totalShows, 1)
    assert.equal((await recap(2026)).personal.totalShows, 1)
    const years = calls.filter((c) => c.table === 'shows').map((c) => c.params.getAll('date_time')[1])
    assert.ok(years.includes('lt.2026-01-02T05:00:00.000Z'), 'a past year is read to a day after the next Eastern midnight, and the show of the new year is then left out')
  })
})

test('B-44: adding and removing historical attendance moves every count together', async () => {
  resetStore()
  const s = seedAttendance()
  await withNow(NOW, async () => {
    // Mark the show the member missed (no RSVP) as attended, then a past Maybe.
    assert.equal((await postRsvp(req('/api/rsvp', 'POST', { show_id: s.none, status: 'going' }))).status, 200)
    assert.equal((await postRsvp(req('/api/rsvp', 'POST', { show_id: s.maybe, status: 'going' }))).status, 200)
    assert.equal(store.rsvps.filter((r) => r.show_id === s.maybe).length, 1, 'the Maybe row was updated, not duplicated')
    assert.equal((await home()).thisYear.pastShows, 4)
    assert.equal((await summary()).total_attended_shows, 4)
    assert.equal((await recap(2026)).personal.totalShows, 4)
    // Remove one again.
    assert.equal((await removeRsvp(req('/api/rsvp/remove', 'POST', { show_id: s.none }))).status, 200)
    assert.equal((await home()).thisYear.pastShows, 3)
    assert.equal((await summary()).total_attended_shows, 3)
    assert.equal((await recap(2026)).personal.totalShows, 3)
  })
})

test("spending stays with its owner; neither member's Recap carries an amount", async () => {
  resetStore()
  const s = seedAttendance()
  rsvp(s.going1, B, 'going')
  cost(1, s.going1, 12345, A)
  cost(2, s.upcoming, 2500, A, 'merch')
  store.show_costs[0].note = 'private fixture note'
  // A normalized lineup: the route reads it for the shows someone attended, with the identity it references.
  store.artists.push({ id: '40000000-0000-4000-8000-0000000000aa', artist_name: 'Fixture Artist', disambiguation: null, image_url: null })
  store.show_lineup.push({ show_id: s.going1, slot: 0, billed_name: 'Fixture Artist', billing: 'Headliner', artist_id: '40000000-0000-4000-8000-0000000000aa' })
  await withNow(NOW, async () => {
    signInAs(A)
    const mine = await summary(2026)
    assert.equal(mine.total_spend, 148.45, 'recorded spending includes the upcoming show')
    assert.equal(mine.attended_spend, 123.45, 'attended spending only the attended show')
    assert.equal(mine.average_per_show, 61.73, 'averaged over both attended shows (B-43)')
    const myRecap = await recap(2026)
    assert.equal(myRecap.personal.artists.mostSeen.artistId, '40000000-0000-4000-8000-0000000000aa')
    assert.equal(myRecap.community.artists.mostSeen.count, 2, 'both members attended the show')

    signInAs(B)
    const theirs = await summary(2026)
    assert.equal(theirs.total_spend, 0, 'another member never sees these expenses')
    const theirRecap = await recap(2026)
    for (const body of [myRecap, theirRecap]) {
      const text = JSON.stringify(body)
      assert.doesNotMatch(text, /12345|123.45|148.45|2500|private fixture note|amount|spend|cost/i)
    }
    assert.equal(theirRecap.personal.totalShows, 1)
    assert.equal(theirRecap.community.leaderboard.find((e) => e.key === A).totalShows, 2)
    signInAs(A)
  })
})

test('B-49: a past show still accepts only Going (Maybe and Not Going stay refused)', async () => {
  resetStore()
  const past = addShow(1, '2026-03-01T01:00:00Z')
  const upcoming = addShow(2, '2026-09-01T01:00:00Z')
  await withNow(NOW, async () => {
    for (const status of ['maybe', 'not_going']) assert.equal((await postRsvp(req('/api/rsvp', 'POST', { show_id: past, status }))).status, 409)
    assert.equal(store.rsvps.length, 0)
    for (const status of ['going', 'maybe', 'not_going']) assert.equal((await postRsvp(req('/api/rsvp', 'POST', { show_id: upcoming, status }))).status, 200)
    assert.equal((await postRsvp(req('/api/rsvp', 'POST', { show_id: past, status: 'going' }))).status, 200)
  })
})

// ---- B-43 / B-44: financial definitions ------------------------------------------------------------------------

test('financial definitions: the illustrative fixture yields $230 total, 2 attended, $100 attended spend, $50 average', async () => {
  resetStore()
  seedFixture()
  await withNow(NOW, async () => {
    const s = await summary()
    assert.equal(s.total_spend, 230)
    assert.equal(s.total_attended_shows, 2)
    assert.equal(s.attended_spend, 100)
    assert.equal(s.average_per_show, 50)
    assert.equal(s.total_shows_with_costs, 4)
    assert.equal(s.attended_shows_with_costs, 2)
    // The breakdowns describe the recorded spending, so they add up to the total.
    assert.equal(s.spend_by_category.reduce((sum, c) => sum + c.total, 0), 230)
    assert.deepEqual([s.most_expensive_show.total, s.cheapest_show.total], [80, 40])
  })
  // The same arithmetic, without the route.
  const shows = store.shows.map(({ id, date_time }) => ({ id, date_time }))
  const status = new Map(store.rsvps.map((r) => [r.show_id, r.status]))
  assert.deepEqual(spendingTotals(shows, status, store.show_costs, new Date(NOW)), {
    totalCents: 23000, festivalCents: 0, showsWithCosts: 4, attendedShows: 2, attendedShowsWithCosts: 2, attendedSpendCents: 10000, averageCents: 5000,
  })
})

test('financial definitions: a missed show (no RSVP, Maybe or Not Going) and an upcoming show never enter the average', async () => {
  for (const missedStatus of [null, 'maybe', 'not_going']) {
    resetStore()
    const { c } = seedFixture()
    if (missedStatus) rsvp(c, A, missedStatus)
    await withNow(NOW, async () => {
      const s = await summary()
      assert.equal(s.total_spend, 230, String(missedStatus))
      assert.equal(s.attended_spend, 100, String(missedStatus))
      assert.equal(s.average_per_show, 50, String(missedStatus))
    })
  }
})

test('financial definitions: zero attended shows gives zeros, never NaN or a division error', async () => {
  resetStore()
  const c = addShow(3, '2026-05-10T00:00:00Z'); cost(3, c, 8000) // missed
  const d = addShow(4, '2026-08-10T00:00:00Z'); rsvp(d, A, 'going'); cost(4, d, 5000) // upcoming
  await withNow(NOW, async () => {
    const s = await summary()
    assert.equal(s.total_spend, 130)
    assert.equal(s.total_attended_shows, 0)
    assert.equal(s.attended_spend, 0)
    assert.equal(s.average_per_show, 0)
    assert.equal(s.cost_per_artist, null)
    assert.ok(Object.values(s).every((v) => v === null || typeof v !== 'number' || Number.isFinite(v)))
  })
  assert.equal(spendingTotals([], new Map(), [], new Date(NOW)).averageCents, 0)
})

test('financial definitions: per-artist spending uses attended spending over attended shows\' artists', async () => {
  resetStore()
  const lineup = [{ artist: 'One', position: 'Headliner' }, { artist: 'Two', position: 'Support' }]
  const a = addShow(1, '2026-03-10T00:00:00Z', { show_artists: lineup }); rsvp(a, A, 'going'); cost(1, a, 6000)
  const c = addShow(2, '2026-05-10T00:00:00Z', { show_artists: [{ artist: 'Three', position: 'Headliner' }] }); cost(2, c, 9000)
  store.show_lineup.push(...lineup.map((entry, slot) => ({ show_id: a, slot, artist_id: null, billed_name: entry.artist, billing: entry.position })))
  await withNow(NOW, async () => assert.equal((await summary()).cost_per_artist, 30))
})

test('B-43: removing attendance keeps every expense visible, listed and counted as recorded spending', async () => {
  resetStore()
  const { a } = seedFixture()
  await withNow(NOW, async () => {
    assert.equal((await removeRsvp(req('/api/rsvp/remove', 'POST', { show_id: a }))).status, 200)
    assert.equal(store.rsvps.some((r) => r.show_id === a), false, 'the RSVP is gone')
    assert.equal(store.show_costs.filter((c) => c.show_id === a).length, 1, 'the expense is not deleted')
    const s = await summary()
    assert.equal(s.total_spend, 230, 'recorded spending is unchanged')
    assert.equal(s.total_attended_shows, 1)
    assert.equal(s.attended_spend, 40)
    assert.equal(s.average_per_show, 40)
    const list = await myShows()
    const listed = list.past.find((show) => show.id === a)
    assert.ok(listed, 'the show is still listed on Spending')
    assert.equal(listed.my_status, null)
    assert.equal(listed.costs.length, 1)
    assert.equal(listed.total_cents, 6000)
    assert.equal(showStatusLabel(true, listed.my_status), 'Didn’t go')
    // The expense can still be read, edited and deleted from there.
    assert.equal((await json(await getShowCosts(req(`/api/shows/${a}/costs`), { params: Promise.resolve({ id: a }) }))).length, 1)
    assert.equal((await patchCost(req(`/api/costs/${cid(1)}`, 'PATCH', { amount_minor: 7000 }), { params: Promise.resolve({ costId: cid(1) }) })).status, 200)
    assert.equal((await summary()).total_spend, 240)
  })
})

test('B-43: Spending lists a show by a Going RSVP or any expense only, and labels what each one is', async () => {
  resetStore()
  const { a, b, c, d } = seedFixture()
  // Not listed without an expense: past and upcoming Maybe, Not Going, and no RSVP.
  const pastMaybe = addShow(5, '2026-05-20T00:00:00Z'); rsvp(pastMaybe, A, 'maybe')
  const pastNotGoing = addShow(6, '2026-05-21T00:00:00Z'); rsvp(pastNotGoing, A, 'not_going')
  const pastNone = addShow(7, '2026-05-22T00:00:00Z')
  const upMaybe = addShow(8, '2026-09-20T00:00:00Z'); rsvp(upMaybe, A, 'maybe')
  const upNotGoing = addShow(9, '2026-09-21T00:00:00Z'); rsvp(upNotGoing, A, 'not_going')
  const upNone = addShow(10, '2026-09-22T00:00:00Z')
  // Listed because of an expense, whatever the RSVP, and labelled by the RSVP they have.
  const pastMaybeCost = addShow(11, '2026-05-23T00:00:00Z'); rsvp(pastMaybeCost, A, 'maybe'); cost(11, pastMaybeCost, 700)
  const upNotGoingCost = addShow(12, '2026-09-23T00:00:00Z'); rsvp(upNotGoingCost, A, 'not_going'); cost(12, upNotGoingCost, 800)
  const upMaybeCost = addShow(13, '2026-09-24T00:00:00Z'); rsvp(upMaybeCost, A, 'maybe'); cost(13, upMaybeCost, 900)
  const upGoingNoCost = addShow(14, '2026-09-25T00:00:00Z'); rsvp(upGoingNoCost, A, 'going') // Going: listed without an expense
  const pastGoingNoCost = addShow(15, '2026-05-24T00:00:00Z'); rsvp(pastGoingNoCost, A, 'going') // attended: listed
  const other = addShow(16, '2026-05-25T00:00:00Z'); rsvp(other, B, 'going'); cost(16, other, 999, B) // someone else's
  await withNow(NOW, async () => {
    const list = await myShows()
    assert.deepEqual(ids(list.past).sort(), [a, b, c, pastMaybeCost, pastGoingNoCost].sort())
    assert.deepEqual(ids(list.upcoming).sort(), [d, upNotGoingCost, upMaybeCost, upGoingNoCost].sort())
    const listed = JSON.stringify(list)
    for (const hidden of [pastMaybe, pastNotGoing, pastNone, upMaybe, upNotGoing, upNone, other]) {
      assert.ok(!listed.includes(hidden), 'a show without a Going RSVP or an expense of the member is not listed')
    }
    // Labels come from the member's real RSVP status, even for a status that does not list a show on its own.
    const labelled = (shows, id) => shows.find((s) => s.id === id).my_status
    assert.equal(labelled(list.past, pastMaybeCost), 'maybe')
    assert.equal(labelled(list.upcoming, upNotGoingCost), 'not_going')
    assert.equal(labelled(list.past, c), null)
    assert.deepEqual(
      [[true, 'going'], [true, 'maybe'], [true, null], [false, 'going'], [false, 'maybe'], [false, 'not_going'], [false, null]].map(([past, st]) => showStatusLabel(past, st)),
      [null, 'Didn’t go', 'Didn’t go', 'Coming up', 'Maybe', 'Not going', 'No RSVP'],
    )
  })
})

test('B-43: removing the last expense of a show that is not Going removes it from Spending, in both sections', async () => {
  for (const status of [null, 'maybe', 'not_going']) {
    resetStore()
    const past = addShow(1, '2026-05-10T00:00:00Z'); const upcoming = addShow(2, '2026-09-10T00:00:00Z')
    for (const id of [past, upcoming]) if (status) rsvp(id, A, status)
    cost(1, past, 3000); cost(2, past, 2000); cost(3, upcoming, 1000)
    await withNow(NOW, async () => {
      const ctx = (n) => ({ params: Promise.resolve({ costId: cid(n) }) })
      const remove = async (n) => assert.equal((await deleteCost(req(`/api/costs/${cid(n)}`, 'DELETE'), ctx(n))).status, 200)
      let list = await myShows()
      assert.deepEqual([ids(list.past), ids(list.upcoming)], [[past], [upcoming]], `listed with expenses (${status})`)
      await remove(1)
      list = await myShows()
      assert.deepEqual(ids(list.past), [past], `still listed with one expense left (${status})`)
      assert.equal(list.past[0].total_cents, 2000)
      await remove(2); await remove(3)
      list = await myShows()
      assert.deepEqual([list.past, list.upcoming], [[], []], `last expense removed, no longer listed (${status})`)
      assert.equal((await summary()).total_spend, 0)
      if (status) assert.equal(store.rsvps.filter((r) => r.user_id === A).length, 2, 'the RSVP itself is untouched')
    })
  }
  // A Going show stays listed after its last expense is removed.
  resetStore()
  const going = addShow(1, '2026-05-10T00:00:00Z'); rsvp(going, A, 'going'); cost(1, going, 3000)
  await withNow(NOW, async () => {
    assert.equal((await deleteCost(req(`/api/costs/${cid(1)}`, 'DELETE'), { params: Promise.resolve({ costId: cid(1) }) })).status, 200)
    const list = await myShows()
    assert.deepEqual(ids(list.past), [going])
    assert.equal(list.past[0].costs.length, 0)
  })
})

test('B-43: expenses can be recorded, edited and deleted for a show with any RSVP or none', async () => {
  for (const status of [null, 'maybe', 'not_going', 'going']) {
    resetStore()
    const showId = addShow(1, '2026-05-10T00:00:00Z')
    if (status) rsvp(showId, A, status)
    const created = await postShowCost(req(`/api/shows/${showId}/costs`, 'POST', { category: 'ticket', amount_minor: 4500, note: ' floor ' }), { params: Promise.resolve({ id: showId }) })
    assert.equal(created.status, 201, String(status))
    const row = await json(created)
    assert.equal(row.user_id, A)
    assert.equal(row.note, 'floor')
    const ctx = { params: Promise.resolve({ costId: row.id }) }
    const edited = await patchCost(req(`/api/costs/${row.id}`, 'PATCH', { amount_minor: 5000, category: 'travel' }), ctx)
    assert.equal(edited.status, 200, String(status))
    assert.equal(store.show_costs[0].amount_minor, 5000)
    assert.equal((await deleteCost(req(`/api/costs/${row.id}`, 'DELETE'), ctx)).status, 200, String(status))
    assert.equal(store.show_costs.length, 0)
    assert.ok(!calls.some((c) => c.table === 'rsvps'), 'no cost operation consults RSVPs')
  }
})

test('FT-0062: the ticket price is asked only of a member without a recorded ticket, and never tells an amount', async () => {
  const { GET } = await import('../../app/api/shows/[id]/ticket/price/route.ts')
  const read = async (id) => { const response = await GET(req(`/api/shows/${id}/ticket/price`), { params: Promise.resolve({ id }) }); return { response, body: await json(response) } }
  resetStore()
  const showId = addShow(1, '2026-05-10T00:00:00Z')
  store.show_costs.push({ id: cid(9), show_id: showId, user_id: B, category: 'ticket', amount_minor: 999, created_at: 'x', updated_at: 'x' })
  cost(1, showId, 6000, A, 'parking')
  const asked = await read(showId)
  assert.equal(asked.response.headers.get('cache-control'), 'private, no-store')
  assert.equal(asked.body.question.endpoint, `/api/shows/${showId}/costs`)
  assert.deepEqual(asked.body.question.costs.map((row) => row.id), [cid(1)], 'only the member\'s own: another member\'s ticket neither counts nor shows')
  for (const call of calls.filter((x) => x.table === 'show_costs')) assert.ok(!call.params.get('select').includes('amount') && call.params.get('user_id') === `eq.${A}`)
  store.show_costs.push({ id: cid(2), show_id: showId, user_id: A, category: 'ticket', amount_minor: 0, created_at: 'x', updated_at: 'x' })
  assert.equal((await read(showId)).body.question, null, 'a free ticket is recorded too')
  assert.equal((await read(sid(77))).response.status, 404)
  assert.equal((await read('nope')).response.status, 400)

  // A festival: one pass for the edition, wherever it was recorded; last year's does not count.
  const group = sid(500)
  store.show_series.push({ id: group, name: 'Fixture Fest', type: 'festival' })
  const [last, one, two] = [[11, '2025-07-10T00:00:00Z'], [12, '2026-07-10T00:00:00Z'], [13, '2026-07-11T00:00:00Z']].map(([n, at]) => addShow(n, at))
  for (const show of store.shows) if ([last, one, two].includes(show.id)) show.series_id = group
  store.festival_costs.push({ id: cid(3), series_id: group, user_id: A, category: 'ticket', amount_minor: 30000, created_at: '2025-05-01T00:00:00Z', updated_at: 'x' })
  const pass = (await read(two)).body.question
  assert.equal(pass.endpoint, `/api/series/${group}/costs`)
  assert.equal(pass.festival, true)
  assert.deepEqual(pass.costs.map((row) => row.id), [cid(3)], 'last year\'s expense is in the list the save is compared with')
  store.show_costs.push({ id: cid(4), show_id: one, user_id: A, category: 'ticket', amount_minor: 100, created_at: 'x', updated_at: 'x' })
  assert.equal((await read(two)).body.question, null, 'recorded with another day of this edition')
})

test('a ticket may be recorded and corrected as free, one at a time too; nothing else may be zero', async () => {
  resetStore()
  const showId = addShow(1, '2026-05-10T00:00:00Z')
  const post = (body) => postShowCost(req(`/api/shows/${showId}/costs`, 'POST', body), { params: Promise.resolve({ id: showId }) })
  const created = await post({ category: 'ticket', amount_minor: 0 })
  assert.equal(created.status, 201)
  assert.equal((await post({ category: 'merch', amount_minor: 0 })).status, 400)
  const { id } = await json(created)
  const patch = (body) => patchCost(req(`/api/costs/${id}`, 'PATCH', body), { params: Promise.resolve({ costId: id }) })
  assert.equal((await patch({ category: 'travel' })).status, 400, 'a free ticket cannot become another free expense')
  assert.equal((await patch({ category: 'travel', amount_minor: 100 })).status, 200)
  assert.equal((await patch({ amount_minor: 0 })).status, 400)
})

test('B-43: ownership holds: identity comes from the session, other members\' expenses are untouchable', async () => {
  resetStore()
  const showId = addShow(1, '2026-03-10T00:00:00Z'); rsvp(showId, A, 'going'); rsvp(showId, B, 'going')
  cost(1, showId, 6000, A); cost(2, showId, 12300, B)
  const spoofed = await postShowCost(
    req(`/api/shows/${showId}/costs`, 'POST', { category: 'other', amount_minor: 100, user_id: B }),
    { params: Promise.resolve({ id: showId }) },
  )
  assert.equal((await json(spoofed)).user_id, A, 'a client-supplied user_id is ignored')
  const foreign = { params: Promise.resolve({ costId: cid(2) }) }
  assert.equal((await patchCost(req(`/api/costs/${cid(2)}`, 'PATCH', { amount_minor: 1 }), foreign)).status, 403)
  assert.equal((await deleteCost(req(`/api/costs/${cid(2)}`, 'DELETE'), foreign)).status, 403)
  assert.ok(store.show_costs.some((c) => c.id === cid(2) && c.amount_minor === 12300), 'the other member\'s expense is unchanged')
  // Reads are scoped to the session member, in the query itself.
  await withNow(NOW, async () => {
    const own = await json(await getShowCosts(req(`/api/shows/${showId}/costs`), { params: Promise.resolve({ id: showId }) }))
    assert.ok(own.every((c) => c.user_id === A))
    assert.equal((await summary()).total_spend, 61, 'another member\'s $123 is not in my spending')
    assert.ok(!JSON.stringify(await myShows()).includes('12300'))
  })
  for (const c of calls.filter((x) => x.table === 'show_costs' && x.method === 'GET' && x.params.get('id') === null)) {
    assert.equal(c.params.get('user_id'), `eq.${A}`, 'every list read filters by the session user')
  }
  // The other member sees only their own, too.
  signInAs(B)
  try {
    await withNow(NOW, async () => assert.equal((await summary()).total_spend, 123))
  } finally {
    signInAs(A)
  }
})

test('B-43: unauthenticated requests are refused by every expense route', async () => {
  const saved = globalThis.routeTestSession
  globalThis.routeTestSession = { supabase: client, user: null }
  try {
    const p = (value) => ({ params: Promise.resolve(value) })
    assert.equal((await getSummary(req('/api/costs/summary'))).status, 401)
    assert.equal((await getMyShows(req('/api/costs/shows'))).status, 401)
    assert.equal((await getShowCosts(req('/x'), p({ id: sid(1) }))).status, 401)
    assert.equal((await postShowCost(req('/x', 'POST', {}), p({ id: sid(1) }))).status, 401)
    assert.equal((await patchCost(req('/x', 'PATCH', {}), p({ costId: cid(1) }))).status, 401)
    assert.equal((await deleteCost(req('/x', 'DELETE'), p({ costId: cid(1) }))).status, 401)
  } finally {
    globalThis.routeTestSession = saved
  }
})

test('B-44: annual spending is attributed by the show\'s Eastern calendar year, in every server time zone', async () => {
  await withTimeZones(SERVER_ZONES, async (zone) => {
    resetStore()
    const lateEve = addShow(1, '2026-01-01T02:00:00Z'); cost(1, lateEve, 1000) // Dec 31 2025, 9 PM EST
    const newYear = addShow(2, '2026-01-01T05:00:00Z'); cost(2, newYear, 2000) // midnight Jan 1 2026 EST
    const lastNight = addShow(3, '2027-01-01T04:59:00Z'); cost(3, lastNight, 4000) // Dec 31 2026, 11:59 PM EST
    const nextYear = addShow(4, '2027-01-01T05:00:00Z'); cost(4, nextYear, 8000) // midnight Jan 1 2027 EST
    await withNow('2027-06-01T00:00:00Z', async () => {
      assert.equal((await summary(2025)).total_spend, 10, `2025 (${zone})`)
      assert.equal((await summary(2026)).total_spend, 60, `2026 (${zone})`)
      assert.equal((await summary(2027)).total_spend, 80, `2027 (${zone})`)
      assert.deepEqual(ids((await myShows(2026)).past), [lastNight, newYear], `My Shows 2026 (${zone})`)
    })
  })
})

// ---- Financial concealment (presentation) --------------------------------------------------------------------

test('financial privacy: amounts are concealed by default, including on a Spending row whose RSVP is gone', () => {
  const concealed = renderToStaticMarkup(createElement(FinancialPrivacyProvider, null,
    createElement(PrivateValue, null, '$100.00'),
    createElement(SpendingShowRow, {
      isPast: true,
      onCostsChanged() {},
      show: {
        id: sid(1), title: 'Missed Show', date_time: '2026-03-10T00:00:00Z', venue: 'V', city: 'C', show_artists: [],
        costs: [{ id: cid(1), show_id: sid(1), user_id: A, category: 'ticket', amount_minor: 6000, currency: 'USD', note: 'secret note', created_at: '', updated_at: '' }],
        total_cents: 6000, my_status: null, rsvps: { going: [], maybe: [], not_going: [] },
      },
    })))
  assert.ok(!concealed.includes('100.00') && !concealed.includes('60.00'), 'no amount is rendered while concealed')
  assert.match(concealed, /Hidden amount/)
  assert.match(concealed, /Didn’t go/, 'the row says what the show is for the member')
  assert.match(concealed, /Missed Show/)
  // Without any provider the default is also concealed (fail closed).
  assert.ok(!renderToStaticMarkup(createElement(PrivateValue, null, '$100.00')).includes('100.00'))
})

test('financial privacy: Reveal shows amounts, Hide conceals them again, on every visit starts concealed', async () => {
  const { window, restore } = installDom()
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const page = () => createElement(FinancialPrivacyProvider, null, createElement(PrivacyToggle, { subject: 'spending amounts' }), createElement(PrivateValue, null, '$230.00'))
  try {
    const root = createRoot(window.document.getElementById('root'))
    await act(() => root.render(page()))
    const text = () => window.document.getElementById('root').textContent
    const toggle = () => window.document.querySelector('button')
    assert.ok(!text().includes('230.00'))
    assert.equal(toggle().getAttribute('aria-label'), 'Reveal spending amounts')
    await act(() => toggle().click())
    assert.ok(text().includes('$230.00'))
    assert.equal(toggle().getAttribute('aria-label'), 'Hide spending amounts')
    await act(() => toggle().click())
    assert.ok(!text().includes('230.00'))
    await act(() => root.unmount())
    // A fresh visit (a new provider) starts concealed again: nothing is persisted.
    const fresh = createRoot(window.document.getElementById('root'))
    await act(() => fresh.render(page()))
    assert.ok(!text().includes('230.00'))
    await act(() => fresh.unmount())
  } finally {
    restore()
  }
})

test('financial privacy (FC-048, QA-017): "Always shown" reveals with no Reveal/Hide; "Hidden by default" or a failed read keeps it; nothing to conceal offers none', async () => {
  const { window, restore } = installDom()
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const realFetch = globalThis.fetch
  let answer = null
  let release = () => {}
  globalThis.fetch = async (url) => {
    assert.equal(String(url), '/api/profile/expense-visibility')
    await new Promise((resolve) => { release = resolve })
    if (answer === 'fail') return new Response('no', { status: 500 })
    return new Response(JSON.stringify({ show_expenses_by_default: answer }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const page = (inner) => createElement(FinancialPrivacyProvider, { followPreference: true }, inner ?? [createElement(PrivacyToggle, { key: 't', subject: 'expenses' }), createElement(PrivateValue, { key: 'v' }, '$42.00')])
  const text = () => window.document.getElementById('root').textContent
  const toggle = () => window.document.querySelector('button')
  const visit = async (value, inner) => {
    answer = value
    const root = createRoot(window.document.getElementById('root'))
    await act(() => root.render(page(inner)))
    // While the preference loads: concealed (outside NothingToConceal), and no action yet.
    if (!inner) assert.ok(!text().includes('42.00'))
    assert.equal(toggle(), null)
    await act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 0)) })
    return root
  }
  try {
    let root = await visit(true)
    assert.ok(text().includes('$42.00'), 'always shown')
    assert.equal(toggle(), null, 'no Reveal/Hide when amounts are always shown')
    await act(() => root.unmount())

    root = await visit(false)
    assert.ok(!text().includes('42.00'), 'hidden by default')
    assert.equal(toggle().getAttribute('aria-label'), 'Reveal expenses')
    await act(() => toggle().click())
    assert.ok(text().includes('$42.00'))
    await act(() => root.unmount())

    root = await visit('fail')
    assert.ok(!text().includes('42.00'), 'a failed read stays concealed')
    assert.equal(toggle().getAttribute('aria-label'), 'Reveal expenses', 'and offers Reveal')
    await act(() => root.unmount())

    root = await visit(false, createElement(NothingToConceal, null, createElement(PrivacyToggle, { subject: 'expenses' }), createElement(PrivateValue, null, '$0.00 · $42.00')))
    assert.ok(text().includes('$0.00'), 'no recorded amounts: the zero figures show')
    assert.equal(toggle(), null, 'and there is nothing to reveal')
    await act(() => root.unmount())
  } finally {
    globalThis.fetch = realFetch
    restore()
  }
})

test('financial privacy placement (FC-048, QA-003/QA-017): the Spending panel has Reveal beside its figures; empty surfaces offer none', () => {
  const panel = readFileSync(new URL('components/spending/SpendingSummary.tsx', root), 'utf8')
  assert.match(panel, /spending-panel-privacy[\s\S]{0,200}<PrivacyToggle subject="spending amounts" \/>/)
  assert.match(panel, /hasRecordedSpending\(summary\) \? panel : <NothingToConceal>/)
  assert.doesNotMatch(readFileSync(new URL('app/profile/ProfilePage.tsx', root), 'utf8'), /PrivateValue|PrivacyToggle|formatMinorUnits/, 'My Shows itself knows no amount')
  assert.match(readFileSync(new URL('components/ShowExpenses.tsx', root), 'utf8'), /costs && costs\.length > 0 && <PrivacyToggle subject="expenses" \/>/)
  assert.match(readFileSync(new URL('app/profile/merch/MerchPage.tsx', root), 'utf8'), /hasPrices && \([\s\S]{0,300}<PrivacyToggle subject="merch prices" iconOnly \/>/)
  assert.match(readFileSync(new URL('components/recap/RecapRecords.tsx', root), 'utf8'), /\{spent && <PrivacyToggle subject="spending" \/>\}/)
})

// ---- Source guards -------------------------------------------------------------------------------------------

const read = (path) => readFileSync(new URL(path, root), 'utf8')

test('source: no application code reads a badge year, month or weekday in UTC, and no cost route requires a Going RSVP', () => {
  // MAINT-12: the rules work on Eastern calendar dates; the one UTC read is the weekday of a date-only day number.
  assert.ok(!/getUTC/.test(read('lib/badges.ts')))
  assert.deepEqual(read('lib/achievements/rules.ts').match(/getUTC\w+/g), ['getUTCDay', 'getUTCFullYear'], 'the date-only day number gives a weekday and (FT-0312) a year')
  assert.ok(/const weekdayOf = \(date: string\) => new Date\(dayNumber\(date\) \* 86_400_000\)\.getUTCDay\(\)/.test(read('lib/achievements/rules.ts')))
  assert.ok(!/getUTCFullYear/.test(read('app/api/rsvp/route.ts')))
  for (const path of ['app/api/costs/[costId]/route.ts', 'app/api/shows/[id]/costs/route.ts', 'app/api/costs/summary/route.ts', 'app/api/costs/shows/route.ts', 'app/api/recap/route.ts']) {
    const source = read(path)
    assert.ok(!/must RSVP as/.test(source), path)
    assert.ok(!/new Date\(\)\.getFullYear\(\)/.test(source), `${path} must not use the server's year`)
  }
  assert.ok(!/status.{0,12}!==\s*'going'/.test(read('app/api/costs/[costId]/route.ts')))
})

// ---- MAINT-09.3a: the original discovery fixture through application functions -------------------------------

const { artistsAtShow, artistAttendanceTotals, normalizedArtistName } = await import('../../lib/artist-attendance.ts')
const { memberAttendanceStats } = await import('../../lib/entity-stats.ts')
const { readMemberProfile, readWallPage } = await import('../../lib/member-profile-read.ts')
const { GET: getMemberBadges } = await import('../../app/api/members/[id]/badges/route.ts')
const { GET: getMemberShows } = await import('../../app/api/members/[id]/shows/route.ts')
const { readAll, readLineups } = await import('../../lib/statistics-read.ts')
const { GET: getArtistPage } = await import('../../app/api/artists/[id]/route.ts')
const { toStoryRecap, buildRecapSlides } = await import('../../components/recap/stories/buildRecapSlides.ts')
const { generateCopySummary } = await import('../../components/recap/stories/recapCopy.ts')
const { recapArtworkInput } = await import('../../lib/artwork/recap/input.ts')
const artistId = (n) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const spotifyId = (n) => String(n).repeat(22)
function discoveryFixture() {
  resetStore()
  signInAs(A)
  const names = ['Aurora Vale', 'Kit Marlow', 'Echo', 'Echo', 'DJ Nova', 'Glass Pilot']
  store.artists = names.map((artist_name, i) => ({ id: artistId(i + 1), artist_name,
    spotify_id: i === 1 ? null : spotifyId(i + 1), disambiguation: i === 2 ? 'Boston' : i === 3 ? 'Berlin' : null, image_url: null }))
  store.profiles.push({ id: A, display_name: 'Member A', username: null, avatar_url: null, bio: null }, { id: B, display_name: 'Member B' })
  const add = (n, entries) => {
    addShow(n, `2026-0${n}-10T01:00:00Z`, { venue_id: `venue-${n % 3}`, show_artists: entries.map(([name, id, billing]) => ({ artist: name, artist_id: id ? artistId(id) : null, position: billing, spotify_id: id ? spotifyId(id) : null })) })
    store.show_lineup.push(...entries.map(([billed_name, id, billing], slot) => ({ show_id: sid(n), slot, billed_name, artist_id: id ? artistId(id) : null, billing })))
    rsvp(sid(n), A, 'going')
    cost(n, sid(n), 6000)
  }
  add(1, [['Aurora Vale', 1, 'Headliner'], ['The Larks', null, 'Support'], ['Kit Marlow', 2, 'Local']])
  add(2, [['Aurora Vale', 1, 'Headliner'], ['Echo', 3, 'Support'], ['DJ Nova', 5, 'Support']])
  add(3, [['Aurora Vale', 1, 'Headliner'], ['Aurora Vale', 1, 'Support'], ['dj nova', null, 'Local']])
  add(4, [['Echo', 4, 'Headliner'], ['Glass Pilot', 6, 'Headliner'], ['Aurora Vale', 1, 'Support'], ['D.J. Nova', null, 'Support'], ['The Larks', null, 'Support'], ['Kit Marlow', 2, 'Local'], ['Kit Marlow b2b DJ Nova', null, 'Local']])
  addShow(6, '2026-05-10T01:00:00Z', { show_artists: [{ artist: 'Aurora Vale', artist_id: artistId(1), position: 'Headliner', spotify_id: spotifyId(1) }, { artist: 'Glass Pilot', position: 'Support' }] })
  rsvp(sid(6), A, 'going'); cost(6, sid(6), 6000)
  addShow(5, '2026-08-10T01:00:00Z'); rsvp(sid(5), A, 'going')
  store.show_lineup.push({ show_id: sid(5), slot: 0, billed_name: 'Aurora Vale', artist_id: artistId(1), billing: 'Headliner' })
  rsvp(sid(2), B, 'going'); rsvp(sid(4), B, 'going')
  store.rsvps.push({ id: crypto.randomUUID(), show_id: sid(1), user_id: null, name: 'Old Friend', status: 'going' })
  store.venues = [0, 1, 2].map((n) => ({ id: `venue-${n}`, name: `Venue ${n}`, city: 'City', image_url: null }))
  store.secret_badge_definitions.push({ key: 'secret_aurora', spotify_id: spotifyId(1), name: 'Aurora fixture', description: 'Synthetic', scope: 'year' })
}

test('B-79: one shared artist total across Home, profiles, Recap, story, summary and all artwork inputs', async () => {
  discoveryFixture()
  await withNow(NOW, async () => {
    const h = await home()
    const profile = await readMemberProfile(client, A, new Date(NOW))
    const data = await recap(2026)
    const story = toStoryRecap(data, { id: A, displayName: 'Member A' }, [])
    const artwork = recapArtworkInput(data, { displayName: 'Member A', includeName: false, now: new Date(NOW) })
    const artistPageResponse = await getArtistPage(req('/api/artists/' + artistId(1)), { params: Promise.resolve({ id: artistId(1) }) })
    assert.equal(artistPageResponse.status, 200)
    const artistPage = await artistPageResponse.json()
    assert.equal(profile.status, 'ok')
    assert.deepEqual(profile.data.unavailable, [])
    assert.deepEqual([h.thisYear.uniqueArtists, profile.stats.byYear[2026].uniqueArtists, data.personal.artists.unique.total, story.uniqueArtists, Number(artwork.totals[1].value)], [10, 10, 10, 10, 10])
    assert.equal(data.personal.artists.ranking.length, 10)
    assert.equal(data.personal.totalShows, 5, 'missing lineup still counts as show attendance')
    assert.equal(data.personal.artistDiversity, 2)
    assert.match(generateCopySummary(story), /Artists seen: 10/)
    assert.doesNotMatch(JSON.stringify(buildRecapSlides(story)), /unlinked|with artist pages|other billed/i)
    assert.doesNotMatch(JSON.stringify(artwork), /unlinked|other billed/i)
    assert.deepEqual([artistPage.stats.personal.attended, artistPage.stats.community.attendances, data.community.artists.ranking.find((a) => a.artistId === artistId(1)).count], [4, 7, 7])
    assert.deepEqual(artistPage.billing, { Headliner: 4, Support: 1, Local: 0, Unspecified: 0 }, 'event billing includes the upcoming show; duplicate billing uses highest category')
    assert.equal(data.community.artists.ranking.reduce((sum, a) => sum + a.count, 0), 28)
    const summaryData = await summary()
    assert.equal(summaryData.attended_spend, 300)
    assert.equal(summaryData.cost_per_artist, 18.75, '300 recorded dollars / (15 recorded artist credits + 1 missing-lineup spending estimate)')
    await evaluate()
    assert.ok(store.user_badges.some((row) => row.badge_key === 'diverse_taste_5'))
    assert.ok(!store.user_badges.some((row) => row.badge_key === 'artist_devotee'), 'normalized history has four Aurora shows, not five JSON appearances')
    assert.ok(store.user_badges.some((row) => row.badge_key === 'secret_aurora'))
  })
})

test('"Seen by me" follows my Artists Seen, matches my personal figure, and exposes nobody else\'s selection', async () => {
  discoveryFixture()
  store.show_lineup.forEach((row) => { row.id = crypto.randomUUID() })
  const entry = (show, name) => store.show_lineup.find((row) => row.show_id === sid(show) && row.billed_name === name).id
  // I deselected Aurora Vale at show 2 (kept Echo); member B deselected her at show 4. B's choice must not change mine.
  store.show_attendance_selections.push({ show_id: sid(2), user_id: A }, { show_id: sid(4), user_id: B })
  store.show_attendance_entries.push({ show_id: sid(2), user_id: A, entry_id: entry(2, 'Echo') }, { show_id: sid(4), user_id: B, entry_id: entry(4, 'Echo') })
  await withNow(NOW, async () => {
    const response = await getArtistPage(req('/api/artists/' + artistId(1)), { params: Promise.resolve({ id: artistId(1) }) })
    assert.equal(response.status, 200)
    const page = await response.json()
    const seen = page.shows.filter((show) => show.seenByMe).map((show) => show.id).sort()
    assert.deepEqual(seen, [sid(1), sid(3), sid(4)], 'show 2 was attended, but I did not see this artist there')
    assert.equal(page.stats.personal.attended, seen.length, 'the filter agrees with my personal figure')
    assert.equal(page.shows.find((show) => show.id === sid(2)).seenByMe, false, 'All shows still lists it, as attended without her')
    assert.ok(!('seenByMe' in page.shows.find((show) => show.id === sid(5))), 'nothing is said of a show that has not started')
    assert.ok(page.shows.every((show) => !('seenBy' in show) && !('selections' in show)), 'only my own flag is sent')
    assert.doesNotMatch(JSON.stringify(page), new RegExp(entry(4, 'Echo')), "another member's selection never leaves the server")
    // B3: the unlinked "The Larks" and the unlinked "dj nova" never join an identity by name.
    const nova = await (await getArtistPage(req('/api/artists/' + artistId(5)), { params: Promise.resolve({ id: artistId(5) }) })).json()
    assert.deepEqual(nova.shows.map((show) => show.id), [sid(2)], 'only the show that links DJ Nova itself')
  })
})

test('an artist page has my own running goals for that artist, counted by the Goals rules', async () => {
  discoveryFixture()
  store.show_lineup.forEach((row) => { row.id = crypto.randomUUID() })
  const goal = (id, extra) => ({ id, user_id: A, kind: 'artist', artist_id: artistId(1), target: 3, period_kind: 'year', period_start: '2026-01-01', period_end: '2026-12-31', created_at: '2026-01-01T00:00:00Z', ...extra })
  store.member_goals.push(goal('mine'), goal('past', { period_start: '2025-01-01', period_end: '2025-12-31' }), goal('other-artist', { artist_id: artistId(2) }), goal('theirs', { user_id: B }))
  store.show_attendance_selections.push({ show_id: sid(2), user_id: A })
  const read = async () => (await getArtistPage(req('/api/artists/' + artistId(1)), { params: Promise.resolve({ id: artistId(1) }) })).json()
  await withNow(NOW, async () => {
    const page = await read()
    assert.deepEqual(page.goals.map(({ id, target, current, reached }) => ({ id, target, current, reached })), [{ id: 'mine', target: 3, current: 3, reached: true }], 'three shows seen; the show where I missed her is not progress')
    failedTable = 'member_goals'
    const without = await read()
    assert.deepEqual([without.goals, without.shows.length], [[], page.shows.length], 'the page works without them')
  })
})

test('a venue page has the artists I saw there and my own stamp, and nobody else\'s', async () => {
  discoveryFixture()
  store.show_lineup.forEach((row) => { row.id = crypto.randomUUID() })
  const entry = (show, name) => store.show_lineup.find((row) => row.show_id === sid(show) && row.billed_name === name).id
  // Venue 1: shows 1 and 4. I missed Glass Pilot at show 4 and kept Aurora Vale; member B kept only Echo there.
  store.show_attendance_selections.push({ show_id: sid(4), user_id: A }, { show_id: sid(4), user_id: B })
  store.show_attendance_entries.push({ show_id: sid(4), user_id: A, entry_id: entry(4, 'Aurora Vale') }, { show_id: sid(4), user_id: B, entry_id: entry(4, 'Echo') })
  const read = async () => {
    const response = await getVenuePage(req('/api/venues/venue-1?view=page'), { params: Promise.resolve({ id: VENUE }) })
    assert.equal(response.status, 200)
    return response.json()
  }
  const VENUE = '30000000-0000-4000-8000-000000000001'
  store.venues[1].id = VENUE
  for (const show of store.shows) if (show.venue_id === 'venue-1') show.venue_id = VENUE
  await withNow(NOW, async () => {
    const page = await read()
    assert.equal(page.stats.personal.attended, 2)
    assert.deepEqual(page.seenHere.map(({ name, shows }) => [name, shows]), [['Aurora Vale', 2], ['The Larks', 1], ['Kit Marlow', 1]])
    assert.deepEqual([page.stamp.key, page.stamp.planned, page.stamp.day], ['venue:' + VENUE, false, '2026-01-09'])
    assert.doesNotMatch(JSON.stringify(page), new RegExp(entry(4, 'Echo')), "another member's selection never leaves the server")

    // Member B was at show 4 only; someone who was never here gets no stamp and costs no extra read.
    signInAs(B)
    const theirs = await read()
    assert.deepEqual([theirs.seenHere.map(({ name }) => name), theirs.stamp.day], [['Echo'], '2026-04-09'])
    signInAs('20000000-0000-4000-8000-00000000000c')
    calls = []
    const stranger = await read()
    assert.deepEqual([stranger.seenHere, stranger.stamp], [[], null])
    assert.ok(!calls.some((call) => call.table === 'show_lineup'))

    // Going to a later show is an outline, not a stamp, and nobody is seen yet.
    rsvp(addShow(7, '2026-09-10T01:00:00Z', { venue_id: VENUE }), '20000000-0000-4000-8000-00000000000c', 'going')
    const planned = await read()
    assert.deepEqual([planned.seenHere, planned.stamp.planned, planned.stamp.day], [[], true, '2026-09-09'])

    // The venue's guide leaves the server only while the guides are shown (MIG-130); a preview says that it is one.
    Object.assign(store.venues[1], { entry_note: 'Small bags only.', latitude: 42.35, longitude: -71.06 })
    const guide = async (access) => { store.guideAccess = access; const { venue } = await read(); return ['entry_note' in venue, 'latitude' in venue, venue.guide_preview === true, venue.id === VENUE] }
    assert.deepEqual([await guide('off'), await guide('preview'), await guide('on')], [[false, false, false, true], [true, true, true, true], [true, true, false, true]])

    // The page works without the extras: a failed lineup read is told apart from "nobody".
    signInAs(A)
    failedTable = 'show_lineup'
    const without = await read()
    assert.deepEqual([without.seenHere, without.shows.length, without.stamp.planned], [null, 3, false])
  })
})

test('conservative normalization, aliases, same-name identities, duplicate billing and missing lineups', () => {
  const entry = (billed_name, artist_id = null, billing = 'Support') => ({ billed_name, artist_id, billing })
  assert.equal(normalizedArtistName('  DJ\t  NOVA  '), 'dj nova')
  assert.equal(normalizedArtistName('Cafe\u0301'), normalizedArtistName('Caf\u00e9'))
  const entries = [entry('Echo', artistId(3)), entry('Echo', artistId(4)), entry(' ECHO '), entry('echo'), entry('D.J. Nova'), entry('DJ Nova'), entry('DJ Nova', artistId(5)), entry('DJ Nova', artistId(5), 'Headliner'), entry('')]
  assert.equal(artistsAtShow(entries).length, 6)
  assert.equal(artistsAtShow(entries).find((a) => a.artistId === artistId(5)).billing, 'Headliner')
  assert.deepEqual(artistAttendanceTotals([{ lineup: entries }, { lineup: entries }, { lineup: [] }]), { uniqueArtists: 6, credits: 12 })
  assert.equal(memberAttendanceStats([{ id: 'x', date_time: NOW, venue_id: null, lineup: entries }]).allTime.uniqueArtists, 6)
})

test('identity linking corrects counts without extra credits; claims transfer attendance without duplication', async () => {
  discoveryFixture()
  await withNow(NOW, async () => {
    const before = await recap(2026)
    const linked = store.show_lineup.find((row) => row.billed_name === 'dj nova')
    linked.artist_id = artistId(5)
    const after = await recap(2026)
    assert.deepEqual([before.personal.artists.unique.total, after.personal.artists.unique.total], [10, 9])
    assert.equal(after.personal.artists.ranking.find((row) => row.artistId === artistId(5)).count, 2)
    // The existing claim RPC transfers ownership; the statistics engine consumes that result, not name guesses.
    store.rsvps.find((row) => row.name === 'Old Friend').user_id = '20000000-0000-4000-8000-00000000000c'
    const claimed = await recap(2026)
    assert.equal(claimed.community.attendances, before.community.attendances)
    assert.equal(claimed.community.artists.ranking.find((row) => row.artistId === artistId(1)).count, 7)
    assert.equal(claimed.community.attendees, before.community.attendees)
  })
})

test('current identity Spotify IDs govern new secret eligibility; system corrections preserve earned badges', async () => {
  discoveryFixture()
  store.user_badges.push({ user_id: A, badge_key: 'artist_devotee', scope_year: null, unlocked_at: '2026-01-01T00:00:00Z' })
  store.artists[0].spotify_id = 'Z'.repeat(22)
  store.secret_badge_definitions.push({ key: 'secret_current', spotify_id: 'Z'.repeat(22), name: 'Current fixture', description: 'Synthetic', scope: 'year' })
  const earned = structuredClone(store.user_badges[0])
  await evaluate()
  assert.ok(!store.user_badges.some((row) => row.badge_key === 'secret_aurora'), 'stale JSON Spotify ID grants nothing')
  assert.ok(store.user_badges.some((row) => row.badge_key === 'secret_current'))
  assert.deepEqual(store.user_badges.find((row) => row.badge_key === 'artist_devotee'), earned)
  assert.ok(calls.filter((call) => call.table === 'user_badges').every((call) => ['GET', 'POST'].includes(call.method)), 'no revocation or rewriting')
})

test('missing lineup estimates one financial credit only; no positive spend stays unavailable', async () => {
  resetStore(); signInAs(A)
  const id = addShow(1, '2026-01-10T01:00:00Z'); rsvp(id, A, 'going'); cost(1, id, 6000)
  await withNow(NOW, async () => {
    assert.equal((await summary()).cost_per_artist, 60)
    store.show_lineup.push({ show_id: id, slot: 0, billed_name: 'One', artist_id: null, billing: 'Headliner' })
    store.show_costs = []
    assert.equal((await summary()).cost_per_artist, null)
  })
})

test('paged reads exceed response caps for years of attendance and 200-artist lineups', async (t) => {
  resetStore(); signInAs(A); responseCap = 137
  store.profiles.push({ id: A, display_name: 'Member A', username: null, avatar_url: null, bio: null })
  store.artists.push({ id: artistId(1), artist_name: 'Scale fixture', spotify_id: spotifyId(1), image_url: null })
  store.secret_badge_definitions.push({ key: 'secret_scale', name: 'Scale badge', description: 'Synthetic', spotify_id: spotifyId(1), scope: 'year' })
  for (let n = 1; n <= 3205; n++) {
    const id = addShow(n, `${n <= 5 ? '2025' : '2026'}-01-10T01:00:00Z`); rsvp(id, A, 'going')
    store.show_lineup.push(...Array.from({ length: n <= 6 ? 200 : 1 }, (_, slot) => ({ show_id: id, slot, artist_id: slot === 0 ? artistId(1) : null, billed_name: `Act ${slot}`, billing: 'Support' })))
  }
  for (let n = 1; n <= 1005; n++) {
    const userId = `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    store.profiles.push({ id: userId, display_name: `Scale member ${n}`, username: null, avatar_url: null })
    rsvp(sid(6), userId, 'going')
  }
  const started = performance.now()
  await withNow(NOW, async () => {
    const h = await home()
    assert.deepEqual([h.allTime.pastShows, h.allTime.uniqueArtists], [3205, 200])
    assert.deepEqual([h.thisYear.pastShows, h.thisYear.uniqueArtists], [3200, 200])
    // V2.1 Task 6: one set per lineup entry when no lineup has a back-to-back group or a label.
    assert.deepEqual([h.allTime.b2bSets, h.allTime.specialtySets, h.allTime.repeatSets], [0, 0, 0])
    assert.ok(h.allTime.sets >= h.allTime.pastShows)
    const data = await recap(2026)
    assert.equal(data.personal.totalShows, 3200)
    assert.equal(data.personal.artists.unique.total, 200)
    assert.equal(data.community.attendances, 4205)
    assert.equal(data.community.leaderboard.length, 1006)
    assert.ok(data.community.leaderboard.every((entry) => entry.displayName !== 'Member'), 'every community name loads beyond ordinary response caps')
    const profile = await readMemberProfile(client, A, new Date(NOW))
    assert.deepEqual(profile.data.unavailable, [])
    assert.equal(profile.stats.allTime.uniqueArtists, 200)
    await evaluate()
    assert.ok(store.user_badges.some((row) => row.badge_key === 'shows_100'))
    assert.ok(store.user_badges.some((row) => row.badge_key === 'secret_scale'))
    const artistResponse = await getArtistPage(req('/api/artists/' + artistId(1)), { params: Promise.resolve({ id: artistId(1) }) })
    assert.equal(artistResponse.status, 200)
    const artist = await artistResponse.json()
    assert.equal(artist.stats.personal.attended, 3205)
    assert.equal(artist.stats.community.attendances, 4210)
    assert.equal(artist.stats.community.membersAttended, 1006)
    assert.ok(calls.some((call) => call.params.get('offset') > 0))
    assert.equal((await readLineups(client, store.shows.map((show) => show.id))).length, 4399)
  })
  t.diagnostic(`Scale: 3,205 shows, 4,399 lineup rows, 1,006 attendees; 137-row response cap; ${Math.round(performance.now() - started)} ms; ${calls.filter((call) => call.method === 'GET').length} synthetic GET requests across Home, Recap, profile, badges, artist page and lineup verification (includes automatic badge evaluation).`)
})

test('read failures produce unavailable statistics and never award badges from incomplete history', async () => {
  discoveryFixture(); failedTable = failedJoin = 'show_lineup'
  // A client is one request's: its shared reads are kept for that client only, so this request starts with a new one.
  const request = createClient('http://localhost:54321', 'fixture-key', { global: { fetch: (url, init) => handler(new URL(url), init) } })
  globalThis.routeTestSession = { supabase: request, user: { id: A } }
  await assert.rejects(fetchAttendance(request, A, new Date(NOW)), /complete statistics/)
  const response = await getRecap(req('/api/recap?year=2026'))
  assert.equal(response.status, 500)
  assert.equal((await getSummary(req('/api/costs/summary?year=2026'))).status, 500)
  const profile = await readMemberProfile(request, A, new Date(NOW))
  assert.deepEqual(profile.data.unavailable, ['shows'])
  await assert.rejects(evaluate(), /Could not evaluate badges/)
  assert.deepEqual(store.user_badges, [])
  await assert.rejects(readAll(async () => ({ data: [], count: 2, error: null }), (row) => row.id), /Incomplete/)
  await assert.rejects(readAll(async () => ({ data: [], count: null, error: null }), (row) => row.id), /complete/)
  let page = 0
  await assert.rejects(readAll(async () => ({ data: [{ id: String(page) }], count: ++page === 1 ? 3 : 4, error: null }), (row) => row.id), /changed/)
})

test('audit corrections: $300 / (4 + 3 + one missing-lineup estimate) = $37.50 without fictional artists', async () => {
  resetStore(); signInAs(A)
  for (const [index, count, amount] of [[1,4,10000],[2,3,15000],[3,0,5000]]) {
    const show = addShow(index, `2026-0${index}-10T01:00:00Z`)
    rsvp(show,A,'going'); cost(index,show,amount)
    for(let slot=0;slot<count;slot++) store.show_lineup.push({show_id:show,slot,billed_name:`Act ${index}-${slot}`,artist_id:null,billing:'Support'})
  }
  store.show_lineup.push({...store.show_lineup[0],slot:4,billing:'Headliner'})
  await withNow(NOW,async()=>{
    assert.equal((await summary()).cost_per_artist,37.5)
    assert.equal((await home()).thisYear.uniqueArtists,7)
    const data=await recap(2026)
    assert.equal(data.personal.artists.ranking.reduce((n,a)=>n+a.count,0),7)
    assert.equal(data.personal.totalShows,3)
  })
})

test('audit corrections: profiles and Recap count the same canonical and historical venues, excluding placeholders', async () => {
  discoveryFixture()
  const venueId=(n)=>`d0000000-0000-4000-8000-${String(n).padStart(12,'0')}`
  store.venues=[1,2,3].map((n)=>({id:venueId(n),name:`Venue ${n}`,city:'City',image_url:null}))
  for(const [i,n] of [1,2,3,1].entries()) Object.assign(store.shows[i],{venue_id:venueId(n),venue:`Venue ${n}`,city:'City'})
  Object.assign(store.shows.find(s=>s.id===sid(6)),{venue_id:null,venue:' Historical Hall ',city:' City '})
  await withNow(NOW,async()=>{
    const p=await readMemberProfile(client,A,new Date(NOW)); const r=await recap(2026)
    assert.deepEqual([p.stats.byYear[2026].uniqueVenues,r.personal.venues.unique.total],[4,4])
    const base={date_time:'2026-01-10T01:00:00Z',lineup:[]}
    const rows=[{...base,id:'a',venue_id:venueId(1),venue:'Same'}, {...base,id:'b',venue_id:venueId(2),venue:'Same'},
      {...base,id:'c',venue_id:null,venue:'Same',city:'C'}, {...base,id:'d',venue_id:null,venue:'Same',city:'D'},
      ...['TBA','unknown','-','?',''].map((venue,i)=>({...base,id:`p${i}`,venue_id:null,venue,city:'C'}))]
    assert.equal(memberAttendanceStats(rows).allTime.uniqueVenues,4,'distinct identities, no inferred name links, historical city distinction')
  })
})

test('audit corrections: backfill pages exact multiples, distinguishes zero awards and fails on reads or persistence', async () => {
  const {backfillAllUsers}=await import('../../lib/badges.ts')
  const {POST:backfill}=await import('../../app/api/badges/backfill/route.ts')
  discoveryFixture(); responseCap=2
  const saved=process.env.CRON_SECRET
  process.env.CRON_SECRET='synthetic-backfill'
  const request=()=>new NextRequest('http://localhost/api/badges/backfill',{method:'POST',headers:{authorization:'Bearer synthetic-backfill'}})
  try {
    await withNow(NOW,async()=>{
      const result=await backfillAllUsers()
      assert.deepEqual([result.processed,result.failed],[2,0])
      assert.ok(calls.some(c=>c.table==='rsvps'&&Number(c.params.get('offset'))>0))
      assert.deepEqual(await backfillAllUsers(),{processed:2,failed:0,totalNewBadges:0})
      assert.deepEqual(calls.filter(c=>c.table==='rpc/record_badge_backfill').at(-1).body,{p_summary:{members:2,failures:0,awards:0}},'the audit records counts only')
      assert.equal((await backfill(request())).status,200)
      store.user_badges=[]; failedTable='user_badges'; failedMethod='POST'
      const failure=await backfill(request())
      assert.equal(failure.status,500)
      const payload=await failure.json()
      assert.deepEqual([payload.processed,payload.failed,payload.totalNewBadges],[0,2,0])
      assert.deepEqual(store.user_badges,[])
      failedTable='rsvps'; failedMethod='GET'
      const incomplete=await backfill(request())
      assert.equal(incomplete.status,500)
      assert.deepEqual(await incomplete.json(),{error:'Internal server error'})
      assert.equal((await backfill(req('/api/badges/backfill','POST'))).status,401)
    })
    let pages=0
    const exact=await readAll(async(from)=>{pages++;return {data:Array.from({length:500},(_,i)=>({id:String(from+i)})),count:1000,error:null}},row=>row.id)
    assert.equal(exact.length,1000);assert.equal(pages,2)
    const source={code:'42501',message:'permission denied for table show_lineup'}
    await assert.rejects(readAll(async()=>({data:null,count:null,error:source}),row=>row.id),e=>e.cause===source)
  } finally {if(saved===undefined)delete process.env.CRON_SECRET;else process.env.CRON_SECRET=saved}
})

test('GET /api/recap?year=all and historic years compute full history without evaluating badges', async () => {
  resetStore()
  const s17 = addShow(1, '2017-04-10T23:00:00Z', { venue: 'Club 17' })
  const s22 = addShow(2, '2022-07-15T23:00:00Z', { venue: 'Club 22' })
  const s26 = addShow(3, '2026-03-10T23:00:00Z', { venue: 'Club 26' })
  const future = addShow(4, '2027-04-01T23:00:00Z', { venue: 'Future Club' })
  rsvp(s17, A, 'going'); rsvp(s22, A, 'going'); rsvp(s26, A, 'going'); rsvp(future, A, 'going')
  rsvp(s22, B, 'going')
  store.profiles.push({ id: A, display_name: 'Avery', avatar_url: null }, { id: B, display_name: 'Blake', avatar_url: null })
  cost(1, s17, 5000); cost(2, s26, 7500); cost(3, future, 9900)
  await withNow(NOW, async () => {
    const pre23 = await recap(2017)
    assert.equal(pre23.year, 2017)
    assert.equal(pre23.personal.totalShows, 1)
    assert.deepEqual(pre23.availableYears, [2026, 2022, 2017])
    store.user_badges.length = 0

    const all = await recap('all')
    assert.equal(all.year, 'all')
    assert.equal(all.currentYear, 2026)
    assert.deepEqual(all.availableYears, [2026, 2022, 2017])
    assert.equal(all.personal.totalShows, 3)
    assert.equal(all.community.showsHeld, 3)
    assert.equal(all.community.attendances, 4)
    assert.equal(store.user_badges.length, 0, 'All-time recap evaluates no badges')
    assert.equal(JSON.stringify(all).includes('5000') || JSON.stringify(all).includes('9900'), false)
  })
})

test('GET /api/costs/summary?year=all includes later-year expenses, lifetime ratios, and member isolation', async () => {
  resetStore()
  const s17 = addShow(1, '2017-04-10T23:00:00Z')
  const s25 = addShow(2, '2025-05-10T23:00:00Z')
  const future = addShow(3, '2027-04-01T23:00:00Z')
  rsvp(s17, A, 'going'); rsvp(s25, A, 'going'); rsvp(future, A, 'going')
  store.show_lineup.push(
    { id: crypto.randomUUID(), show_id: s17, slot: 0, billed_name: 'One', billing: 'Headliner', artist_id: null, added_revision: 0 },
    { id: crypto.randomUUID(), show_id: s17, slot: 1, billed_name: 'Two', billing: 'Support', artist_id: null, added_revision: 0 },
    { id: crypto.randomUUID(), show_id: s25, slot: 0, billed_name: 'Three', billing: 'Headliner', artist_id: null, added_revision: 0 },
  )
  cost(1, s17, 9000, A, 'ticket')
  cost(2, s25, 3000, A, 'ticket')
  cost(3, future, 10000, A, 'travel')
  cost(4, s25, 55500, B, 'ticket')
  await withNow(NOW, async () => {
    const allA = await summary('all')
    assert.equal(allA.year, 'all')
    assert.equal(allA.total_spend, 220)
    assert.equal(allA.attended_spend, 120)
    assert.equal(allA.total_attended_shows, 2)
    assert.equal(allA.average_per_show, 60)
    assert.equal(allA.cost_per_artist, 40)
    assert.equal(allA.most_expensive_show.show_id, future)
    signInAs(B)
    const allB = await summary('all')
    assert.equal(allB.total_spend, 555)
    assert.equal(allB.total_attended_shows, 0)
    assert.equal(allB.cost_per_artist, null)
  })
})

test('GET /api/costs/shows lists every upcoming show whatever year is chosen, while the past shows and the figures stay the year\'s (FT-0374)', async () => {
  resetStore()
  signInAs(A)
  const before = addShow(1, '2025-05-10T23:00:00Z'); rsvp(before, A, 'going'); cost(1, before, 1000)
  const attended = addShow(2, '2026-03-10T00:00:00Z'); rsvp(attended, A, 'going'); cost(2, attended, 2000)
  const soon = addShow(3, '2026-08-10T00:00:00Z'); rsvp(soon, A, 'going'); cost(3, soon, 3000)
  const nextYear = addShow(4, '2027-02-10T00:00:00Z'); rsvp(nextYear, A, 'going'); cost(4, nextYear, 4000)
  const onlyPaid = addShow(5, '2027-03-10T00:00:00Z'); cost(5, onlyPaid, 5000)
  const maybe = addShow(6, '2027-04-10T00:00:00Z'); rsvp(maybe, A, 'maybe')
  const theirs = addShow(7, '2027-05-10T00:00:00Z'); rsvp(theirs, B, 'going')
  await withNow(NOW, async () => {
    for (const [year, past, spent, shown] of [[2025, [before], 10, 1], [2026, [attended], 50, 1], [2024, [], 0, 0], ['all', [attended, before], 150, 2]]) {
      const body = await json(await getMyShows(req(`/api/costs/shows?year=${year}&include=summary`)))
      assert.deepEqual(ids(body.upcoming), [soon, nextYear, onlyPaid], `${year}: every upcoming show, soonest first; no Maybe and nobody else's`)
      assert.deepEqual(ids(body.past), past, `${year}: its own past shows`)
      assert.equal(body.upcoming[1].total_cents, 4000, 'with its expenses')
      assert.equal(body.summary.total_spend, spent, `${year}: another year's upcoming expense is not in the figures`)
      assert.equal(body.summary.total_attended_shows, shown)
    }
    const windows = calls.filter((call) => call.table === 'shows' && call.method === 'GET')
    assert.ok(windows.length > 0)
    calls = []
    await getMyShows(req('/api/costs/shows?year=2026'))
    const reads = calls.filter((call) => call.table === 'shows')
    assert.equal(reads.length, 1, 'one read finds the shows of the member\'s Going answers and of their expenses')
    const [found, when, ...more] = reads[0].params.getAll('or')
    assert.deepEqual([found, more], ['(going.not.is.null,costs.not.is.null)', []])
    assert.match(when, /^\(date_time\.gte\.[^,]+,lifecycle_status\.eq\.postponed\)$/, 'the current year and what is to come are one stretch, and a postponed show waits whatever its old date')
    for (const join of ['mine', 'going', 'costs']) assert.equal(reads[0].params.get(`${join}.user_id`), `eq.${A}`, `${join}: the member's own rows only`)
  })
})

test('GET /api/costs/shows?year=all lists every show of the member whatever its date, with the full attendance of a long history', async () => {
  resetStore()
  signInAs(A)
  const old = addShow(1, '2017-04-10T23:00:00Z')
  const recent = addShow(2, '2025-05-10T23:00:00Z')
  const future = addShow(3, '2027-04-01T23:00:00Z')
  const other = addShow(4, '2025-06-10T23:00:00Z')
  rsvp(old, A, 'going'); rsvp(recent, A, 'going'); rsvp(future, A, 'going'); rsvp(other, B, 'going')
  cost(1, old, 9000, A)
  // A history longer than one id chunk and one response page: every show still carries both members' Going.
  const many = Array.from({ length: 130 }, (_, i) => addShow(100 + i, `2024-01-${String(1 + (i % 27)).padStart(2, '0')}T23:00:00Z`))
  for (const id of many) { rsvp(id, A, 'going'); rsvp(id, B, 'going') }
  await withNow(NOW, async () => {
    const all = await myShows('all')
    assert.equal(all.error, undefined)
    assert.equal(all.upcoming.length, 1, 'the later-year show is upcoming')
    assert.equal(all.upcoming[0].id, future)
    assert.equal(all.past.length, 132, 'every past show, from every year')
    assert.ok(!ids(all.past).includes(other), 'a show the member has nothing to do with is not listed')
    assert.ok(all.past.some((s) => s.id === old) && all.past.some((s) => s.id === recent))
    for (const show of all.past.filter((s) => many.includes(s.id))) assert.equal(show.rsvps.going.length, 2, 'every show of a long history has both Going members')
    assert.equal(all.past.find((s) => s.id === old).total_cents, 9000)
    // A year still means that year only, and a bad value is still refused.
    assert.deepEqual(ids((await myShows(2025)).past), [recent])
    assert.equal((await getMyShows(req('/api/costs/shows?year=everything'))).status, 400)
    signInAs(B)
    const allB = await myShows('all')
    assert.equal(allB.past.length, 131, 'B sees only B\'s own shows')
    assert.ok(ids(allB.past).includes(other))
  })
})

test('requestedYear and validateDate accept historic years down to 2000 and reject earlier dates', async () => {
  const { requestedYear } = await import('../../lib/member-spending.ts')
  const { FIRST_SHOW_YEAR, validateDate } = await import('../../lib/validation.ts')
  assert.equal(FIRST_SHOW_YEAR, 2000)
  assert.equal(requestedYear('2000', new Date(NOW)), 2000)
  assert.equal(requestedYear('1900', new Date(NOW)), 1900)
  assert.equal(requestedYear('1899', new Date(NOW)), null)
  assert.equal(requestedYear('all', new Date(NOW)), null)
  assert.equal(validateDate('2000-01-01').isValid, true)
  assert.equal(validateDate('1999-12-31').isValid, false)
})

test('UX-B: My Shows names each Going member with the identity their profile link needs, and nothing more about them', async () => {
  resetStore()
  signInAs(A)
  store.profiles.push(
    { id: A, display_name: 'Member A', username: 'member_a', avatar_url: 'https://example.invalid/a.png', bio: 'private bio', email: 'a@example.invalid' },
    { id: B, display_name: 'Member B', username: null, avatar_url: null, bio: null },
  )
  const show = addShow(1, '2026-03-10T00:00:00Z', {
    show_artists: [{ artist: 'Aurora Vale', artist_id: artistId(1), position: 'Headliner', spotify_id: spotifyId(1) }, { artist: 'The Larks', position: 'Support' }],
  })
  rsvp(show, A, 'going'); rsvp(show, B, 'going'); cost(1, show, 6000)
  store.rsvps.push({ id: crypto.randomUUID(), show_id: show, user_id: null, name: 'Old Friend', status: 'going', updated_at: new Date(Date.UTC(2026, 1, 1)).toISOString() })
  await withNow(NOW, async () => {
    const [entry] = (await myShows()).past
    assert.deepEqual(entry.rsvps.going.map((m) => [m.userId, m.displayName, m.username ?? null]),
      [[A, 'Member A', 'member_a'], [B, 'Member B', null], [null, 'Old Friend', null]],
      'the viewer, another member without a username, and an unclaimed historical name')
    for (const member of entry.rsvps.going) assert.deepEqual(Object.keys(member).filter((k) => !['userId', 'displayName', 'username'].includes(k)), [], 'only the link identity')
    const body = JSON.stringify(entry)
    for (const withheld of ['private bio', 'a@example.invalid', 'example.invalid/a.png']) assert.ok(!body.includes(withheld), `${withheld} is not part of the response`)
    // The lineup already carries the artist identity the chips link by; the unresolved entry carries none.
    assert.equal(entry.show_artists.find((a) => a.artist === 'Aurora Vale').artist_id, artistId(1))
    assert.ok(!entry.show_artists.find((a) => a.artist === 'The Larks').artist_id)
  })
})

test('FT-0034: the shows-together count is past Going on both sides, never on the viewer\'s own profile, and an unreadable history shows nothing', async () => {
  resetStore()
  signInAs(A)
  store.profiles.push({ id: A, display_name: 'Member A', username: null, avatar_url: null, bio: null }, { id: B, display_name: 'Member B', username: null, avatar_url: null, bio: null })
  const past1 = addShow(1, '2026-03-10T00:00:00Z'); const past2 = addShow(2, '2026-04-10T00:00:00Z'); const past3 = addShow(3, '2026-05-10T00:00:00Z')
  const past4 = addShow(4, '2026-05-20T00:00:00Z'); const future = addShow(5, '2026-09-10T00:00:00Z')
  rsvp(past1, A, 'going'); rsvp(past1, B, 'going') // together
  rsvp(past2, A, 'maybe'); rsvp(past2, B, 'going') // a Maybe is not attendance
  rsvp(past3, A, 'not_going'); rsvp(past3, B, 'going')
  rsvp(past4, B, 'going') // the viewer has no RSVP
  rsvp(future, A, 'going'); rsvp(future, B, 'going') // not attended yet
  store.rsvps.push({ id: crypto.randomUUID(), show_id: past4, user_id: null, name: 'Old Friend', status: 'going' }) // an unclaimed name is nobody
  await withNow(NOW, async () => {
    const other = await readMemberProfile(client, B, new Date(NOW), A)
    assert.equal(other.status, 'ok')
    assert.equal(other.data.shared.count, 1)
    assert.equal(other.data.shared.recent.length, 1)
    assert.deepEqual(other.data.plans.map((plan) => [plan.id, plan.status, plan.mine]), [[future, 'going', 'going']], 'a plan both have answered')
    assert.deepEqual(other.stats.allTime.shows, 4, 'the member\'s own attended figures are unchanged')
    const mine = (await readMemberProfile(client, A, new Date(NOW), A)).data
    assert.deepEqual([mine.shared, mine.viewer], [null, null], 'own profile')
    assert.equal((await readMemberProfile(client, B, new Date(NOW))).data.shared, null, 'no viewer given')
    const own = JSON.stringify(Object.keys(other.data).sort())
    assert.equal(own, JSON.stringify(['badges', 'hallOfFame', 'plans', 'profile', 'shared', 'totals', 'unavailable', 'viewer', 'wall']), 'the approved field list')
    // When the member's shows cannot be read at all, no count is offered (never a wrong zero).
    failedTable = failedJoin = 'rsvps'; failedMethod = 'GET'
    const failed = await readMemberProfile(client, B, new Date(NOW), A)
    assert.deepEqual([failed.data.unavailable, failed.data.shared], [['shows'], null])
  })
})

test('community profile: the wall reads one Eastern year or the shared shows a page at a time, and never a plan, a Maybe or a Not Going', async () => {
  resetStore()
  signInAs(A)
  store.profiles.push({ id: A, display_name: 'Member A', username: 'member_a', avatar_url: null, bio: null, email: 'a@example.invalid' }, { id: B, display_name: 'Member B', username: null, avatar_url: null, bio: null })
  // 60 shows of B in one year, every third with A, two at the same instant; and the edges of the year in Eastern time.
  for (let n = 1; n <= 60; n++) {
    const show = addShow(n, new Date(Date.UTC(2025, 1, 1) + Math.max(n, 2) * 864e5).toISOString())
    rsvp(show, B, 'going'); if (n % 3 === 0) rsvp(show, A, 'going')
    cost(n, show, 5000)
  }
  rsvp(addShow(61, '2026-01-01T02:00:00Z'), B, 'going') // New Year's Eve 2025
  rsvp(addShow(62, '2026-01-01T06:00:00Z'), B, 'going') // New Year's Day 2026
  rsvp(addShow(63, '2025-05-05T00:00:00Z'), B, 'maybe'); rsvp(addShow(64, '2025-05-06T00:00:00Z'), B, 'not_going')
  const later = addShow(65, '2026-12-20T00:00:00Z'); rsvp(later, B, 'going'); rsvp(later, A, 'going')
  const declined = addShow(66, '2026-12-21T00:00:00Z'); rsvp(declined, B, 'not_going')
  const now = new Date(NOW)
  const first = await readWallPage(client, B, A, { year: 2025 }, 0, now)
  assert.deepEqual([first.shows.length, first.total, first.next], [36, 61, 36])
  assert.equal(first.shows[0].id, sid(61))
  const second = await readWallPage(client, B, A, { year: 2025 }, first.next, now)
  assert.deepEqual([second.shows.length, second.next], [25, null])
  const all = [...first.shows, ...second.shows]
  assert.equal(new Set(all.map((show) => show.id)).size, 61, 'no show twice or missing between pages')
  assert.ok(all.every((show, i) => !i || Date.parse(all[i - 1].date_time) >= Date.parse(show.date_time)), 'newest first')
  assert.equal(all.filter((show) => show.together).length, 20)
  const together = await readWallPage(client, B, A, { together: true }, 0, now)
  assert.deepEqual([together.total, together.shows.length, together.next, together.shows.every((show) => show.together)], [20, 20, null, true])
  assert.deepEqual(await readWallPage(client, B, B, { together: true }, 0, now), { shows: [], total: 0, next: null }, 'nobody shares shows with themselves')
  assert.deepEqual((await readWallPage(client, B, A, { year: 2026 }, 0, now)).shows.map((show) => show.id), [sid(62)], 'a show to come is not history')

  await withNow(NOW, async () => {
    const route = (query, id = B) => getMemberShows(req(`/api/members/${id}/shows?${query}`), { params: Promise.resolve({ id }) })
    const response = await route('year=2025&offset=36')
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store')
    const body = await response.json()
    assert.equal(body.shows.length, 25)
    assert.deepEqual(Object.keys(body.shows[0]).sort(), ['city', 'date_time', 'id', 'poster_url', 'slug', 'title', 'together', 'venue', 'venue_id'], 'show-level fields only')
    for (const query of ['', 'year=2025&with=me', 'with=them', 'year=abc', 'with=me&offset=-1']) assert.equal((await route(query)).status, 400, query)
    assert.equal((await route('year=2025', 'not-an-id')).status, 400)
    globalThis.routeTestSession = { supabase: client, user: null }
    assert.equal((await route('year=2025')).status, 401)
    signInAs(A)
    // The page itself: only the newest year's posters, and a Not Going of the member is nowhere in it.
    const { data } = await readMemberProfile(client, B, now, A)
    assert.deepEqual(data.wall.years, [{ year: 2026, shows: 1 }, { year: 2025, shows: 61 }])
    assert.deepEqual([data.wall.first.year, data.wall.first.shows.length], [2026, 1])
    assert.deepEqual([data.shared.count, data.shared.recent.length, data.shared.first.title], [20, 4, store.shows.find((show) => show.id === sid(3)).title])
    assert.deepEqual(data.totals, { shows: 62, artists: 0, venues: data.totals.venues, firstAttended: store.shows.find((show) => show.id === sid(1)).date_time, firstZone: null })
    const sent = JSON.stringify(data)
    for (const withheld of [sid(63), sid(64), declined, 'not_going', 'example.invalid', '5000', 'ticket', 'notes']) assert.ok(!sent.includes(withheld), `${withheld} is not sent`)
    failedTable = 'shows'
    const log = mock.method(console, 'error', () => {})
    assert.equal((await route('year=2025')).status, 500)
    log.mock.restore()
  })
})

test('community profile: the full badge list is the profile\'s own entries, for signed-in members only, and nothing beyond what was earned', async () => {
  resetStore()
  signInAs(A)
  store.profiles.push({ id: B, display_name: 'Member B', username: null, avatar_url: null, bio: null })
  const keys = ['first_show', 'marathon', 'night_owl', 'home_turf', 'shows_5', 'shows_10', 'diverse_taste_5', 'venue_master', 'artist_devotee', 'yearly_warrior', 'weekend_warrior', 'explorer', 'early_bird', 'festival_first', 'road_trip']
  store.member_badges = [...keys, 'secret_not_known_to_the_catalog'].map((badge_key, i) => ({ member: B, badge_key, scope_year: null, unlocked_at: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00Z`, metadata: null }))
  const { data } = await readMemberProfile(client, B, new Date(NOW), A)
  const route = (id = B) => getMemberBadges(req(`/api/members/${id}/badges`), { params: Promise.resolve({ id }) })
  const response = await route()
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const body = await response.json()
  assert.deepEqual(Object.keys(body), ['badges'])
  assert.equal(body.badges.length, data.badges.total, 'as many as the profile says')
  const ids = body.badges.map((badge) => badge.id)
  for (const badge of [...data.badges.featured, ...data.badges.more]) assert.ok(ids.includes(badge.id), badge.id)
  assert.ok(body.badges.every((badge, i) => !i || Date.parse(body.badges[i - 1].recordedAt) >= Date.parse(badge.recordedAt)), 'newest first')
  assert.ok(!JSON.stringify([body, data.badges]).includes('secret_not_known'), 'a secret without a definition is not named')
  assert.equal((await route('not-an-id')).status, 400)
  const log = mock.method(console, 'error', () => {})
  failedTable = 'member_badges'
  assert.equal((await route()).status, 500)
  log.mock.restore()
  failedTable = null
  globalThis.routeTestSession = { supabase: client, user: null }
  assert.equal((await route()).status, 401)
  signInAs(A)
})

// ---- Festival-wide expenses: counted once, at festival level ------------------------------------------------------------------

const festivalId = (n) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const festivalCostId = (n) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const addFestival = (n, name = `Festival ${n}`) => {
  store.show_series.push({ id: festivalId(n), slug: `festival-${n}`, name, type: 'festival' })
  return festivalId(n)
}
const festivalCost = (n, seriesId, cents, userId = A, category = 'lodging') =>
  store.festival_costs.push({ id: festivalCostId(n), series_id: seriesId, user_id: userId, category, amount_minor: cents, currency: 'USD', note: null, created_at: `2026-01-0${n % 9 + 1}T00:00:00Z`, updated_at: `2026-01-0${n % 9 + 1}T00:00:00Z` })

test('a festival-wide expense is counted once in the total, the category breakdown and attended spending, never per day', async () => {
  resetStore()
  signInAs(A)
  const fest = addFestival(1, 'Synthetic Fest')
  const day1 = addShow(1, '2026-05-01T20:00:00Z', { series_id: fest }); rsvp(day1, A, 'going'); cost(1, day1, 5000, A, 'food_drink')
  const day2 = addShow(2, '2026-05-02T20:00:00Z', { series_id: fest }); rsvp(day2, A, 'going')
  const day3 = addShow(3, '2026-05-03T20:00:00Z', { series_id: fest }); rsvp(day3, A, 'going')
  festivalCost(1, fest, 30000, A, 'ticket')
  festivalCost(2, fest, 60000, A, 'lodging')
  await withNow(NOW, async () => {
    const result = await summary(2026)
    assert.equal(result.total_spend, 950, 'day expense 50 + festival 300 + 600, each once')
    assert.equal(result.festival_spend, 900)
    assert.equal(result.attended_spend, 950, 'one attended day makes the festival spending attended spending, once')
    assert.equal(result.total_attended_shows, 3)
    assert.equal(result.average_per_show, Math.round((950 / 3) * 100) / 100)
    assert.equal(result.total_shows_with_costs, 1, 'a festival-wide expense does not make a day a day with expenses')
    assert.deepEqual(Object.fromEntries(result.spend_by_category.map((c) => [c.category, c.total])), { lodging: 600, ticket: 300, food_drink: 50 })
    assert.equal(result.most_expensive_show.show_id, day1, 'the priciest show is a day: a festival-wide amount is never a show')
    assert.equal(result.most_expensive_show.total, 50)
    const mine = await myShows(2026)
    assert.deepEqual(ids(mine.past), [day3, day2, day1])
    assert.equal(mine.past.find((s) => s.id === day1).total_cents, 5000, 'the day total never contains the festival-wide amount')
    assert.equal(mine.past.find((s) => s.id === day2).total_cents, 0)
    assert.equal(mine.festivals.length, 1)
    assert.deepEqual([mine.festivals[0].name, mine.festivals[0].day_count, mine.festivals[0].total_cents, mine.festivals[0].costs.length], ['Synthetic Fest', 3, 90000, 2])
  })
})

test('festival-wide spending counts as attended only when the member attended a day, and a festival with only expenses still lists no show', async () => {
  resetStore()
  signInAs(A)
  const fest = addFestival(1)
  const day1 = addShow(1, '2026-05-01T20:00:00Z', { series_id: fest }); rsvp(day1, A, 'maybe')
  const day2 = addShow(2, '2026-05-02T20:00:00Z', { series_id: fest })
  festivalCost(1, fest, 40000, A, 'travel')
  await withNow(NOW, async () => {
    const result = await summary(2026)
    assert.equal(result.total_spend, 400)
    assert.equal(result.attended_spend, 0, 'no day attended: recorded, but not attended spending')
    assert.equal(result.total_attended_shows, 0)
    assert.equal(result.average_per_show, 0)
    const mine = await myShows(2026)
    assert.deepEqual([mine.upcoming, mine.past], [[], []], 'the festival adds no show to the list')
    assert.equal(mine.festivals.length, 1)
    assert.ok(day2)
  })
})

test('a festival belongs to the year of its first day: counted once in that year, once in All time, and not again in the year of its later days', async () => {
  resetStore()
  signInAs(A)
  const fest = addFestival(1)
  const eve = addShow(1, '2026-12-31T20:00:00Z', { series_id: fest }); rsvp(eve, A, 'going')
  const dayAfter = addShow(2, '2027-01-02T20:00:00Z', { series_id: fest }); rsvp(dayAfter, A, 'going')
  festivalCost(1, fest, 25000, A, 'ticket')
  await withNow('2027-06-15T16:00:00Z', async () => {
    const first = await summary(2026)
    const second = await summary(2027)
    const all = await summary('all')
    assert.deepEqual([first.festival_spend, second.festival_spend, all.festival_spend], [250, 0, 250])
    assert.equal(first.total_spend + second.total_spend, all.total_spend, 'the years add up to All time: nothing is counted twice')
    assert.equal(first.attended_spend, 250, 'the member attended a day of the festival')
    assert.equal((await myShows(2027)).festivals.length, 0)
    assert.equal((await myShows('all')).festivals.length, 1)
  })
})

test('a festival with no live day is counted in All time only', async () => {
  resetStore()
  signInAs(A)
  const fest = addFestival(1)
  const recycled = addShow(1, '2026-05-01T20:00:00Z', { series_id: fest, recycled_at: '2026-06-01T00:00:00Z' })
  festivalCost(1, fest, 10000, A, 'other')
  await withNow(NOW, async () => {
    assert.equal((await summary(2026)).festival_spend, 0)
    const all = await summary('all')
    assert.equal(all.festival_spend, 100)
    assert.equal(all.total_spend, 100)
    assert.ok(recycled)
  })
})

test('another member\'s festival-wide expenses never reach a member\'s figures or lists', async () => {
  resetStore()
  const fest = addFestival(1)
  const day = addShow(1, '2026-05-01T20:00:00Z', { series_id: fest }); rsvp(day, A, 'going'); rsvp(day, B, 'going')
  festivalCost(1, fest, 11100, A)
  festivalCost(2, fest, 99900, B)
  await withNow(NOW, async () => {
    signInAs(A)
    assert.equal((await summary(2026)).festival_spend, 111)
    assert.deepEqual((await myShows(2026)).festivals.map((f) => f.total_cents), [11100])
    signInAs(B)
    assert.equal((await summary(2026)).festival_spend, 999)
    assert.ok(!JSON.stringify(await myShows(2026)).includes('11100'), 'no other member\'s amount in any response')
  })
})

test('a free pass alone is recorded spending of $0, not a year without expenses', async () => {
  resetStore()
  signInAs(A)
  const fest = addFestival(1, 'Synthetic Fest')
  rsvp(addShow(1, '2026-05-01T20:00:00Z', { series_id: fest }), A, 'going')
  await withNow(NOW, async () => {
    assert.equal(hasRecordedSpending(await summary(2026)), false)
    festivalCost(1, fest, 0, A, 'ticket')
    const result = await summary(2026)
    assert.deepEqual([result.total_spend, result.festival_spend, result.average_per_show, result.cost_per_artist], [0, 0, 0, null])
    assert.deepEqual(result.spend_by_category.map((c) => [c.category, c.total]), [['ticket', 0]])
    assert.equal(hasRecordedSpending(result), true)
  })
})

test('spendingTotals adds each festival once and treats the festival as attended when any one day was', () => {
  const NOW_DATE = new Date(NOW)
  const shows = [{ id: 's1', date_time: '2026-05-01T20:00:00Z' }]
  const status = new Map([['s1', 'going']])
  const festivals = [
    { days: [{ id: 's1', date_time: '2026-05-01T20:00:00Z' }, { id: 's2', date_time: '2026-05-02T20:00:00Z' }], costs: [{ amount_minor: 1000 }, { amount_minor: 2000 }] },
    { days: [{ id: 's9', date_time: '2026-05-09T20:00:00Z' }], costs: [{ amount_minor: 4000 }] },
    { days: [], costs: [] },
  ]
  const totals = spendingTotals(shows, status, [{ show_id: 's1', amount_minor: 500 }], NOW_DATE, festivals)
  assert.deepEqual([totals.totalCents, totals.festivalCents, totals.attendedSpendCents, totals.showsWithCosts], [7500, 7000, 3500, 1])
  assert.equal(spendingTotals(shows, status, [{ show_id: 's1', amount_minor: 500 }], NOW_DATE).totalCents, 500, 'without festivals nothing changes')
})
