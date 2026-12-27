// FT-0053: the personal Going calendar subscription. Real route handlers, the real migration on PGlite, the real gateway
// module and the real serializer, wired together the way production wires them (gateway -> feed route -> database function).
// Only the network is replaced. All data is synthetic. What a real calendar application does with the feed, and what
// Cloudflare and Vercel record about requests, cannot be shown here (see the verification notes of the assignment).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test, { after, before } from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'
import { pgliteApi } from '../helpers/database/pglite-api.mjs'
import { seedMembers } from '../helpers/database/synthetic-members.mjs'
import { dbSession } from '../helpers/database/db-session.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fixturefixturefixture'
process.env.SUPABASE_URL = 'http://localhost:54321'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_fixturefixturefixturefixture'

const ADA = 'fe540000-0000-4000-8000-000000000001'
const BEN = 'fe540000-0000-4000-8000-000000000002'
const show = (n) => `fe541000-0000-4000-8000-${String(n).padStart(12, '0')}`
const APP = 'https://app.example.test'
const GATEWAY = 'https://gateway.example.test'

let api, db, q
let session = { user: null, supabase: null }
globalThis.calendarFeedTest = {
  admin: () => api.client('service_role', null),
  session: () => session,
}
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      'server-only': '',
      '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => globalThis.calendarFeedTest.admin()',
      '@/lib/supabase/server': `export const getAuthenticatedUser = async () => globalThis.calendarFeedTest.session()
        export const readAsMember = async (read) => { const session = globalThis.calendarFeedTest.session(); return { user: session.user, value: await read(session) } }`,
    }, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const { NextRequest } = await import('next/server')
const feedRoute = await import('../../app/api/calendar/feed/route.ts')
const subscriptionRoute = await import('../../app/api/calendar/subscription/route.ts')
const credential = await import('../../lib/calendar-credential.ts')
const calendar = await import('../../lib/calendar.ts')
const feedLib = await import('../../lib/calendar-feed.ts')
const subscriptionLib = await import('../../lib/calendar-subscription.ts')
const exportRoute = await import('../../app/api/calendar/export/[id]/route.ts')
const worker = await import('../../gateway/calendar-feed/worker.mjs')

const asMember = (userId) => { session = { user: { id: userId }, supabase: api.client('authenticated', userId) } }
const signedOut = () => { session = { user: null, supabase: api.client('anon', null) } }
const withGateway = (value = GATEWAY) => { process.env.CALENDAR_FEED_BASE_URL = value }

const feedRequest = (headers = {}, url = `${APP}/api/calendar/feed`) => new NextRequest(url, { headers: { host: 'app.example.test', ...headers } })
const bearer = (token) => ({ authorization: `Bearer ${token}` })
const manage = (method, { origin = APP, host = 'app.example.test', extra = {} } = {}) =>
  new NextRequest(`${APP}/api/calendar/subscription`, { method, headers: { host, ...(origin ? { origin } : {}), ...extra } })

/** Unfolds an iCalendar body into logical lines and checks the framing every client relies on. */
function parseIcs(text) {
  assert.ok(text.endsWith('\r\n'), 'ends with CRLF')
  assert.ok(!/(^|[^\r])\n/.test(text), 'every line break is CRLF')
  const lines = text.slice(0, -2).split('\r\n')
  for (const line of lines) assert.ok(new TextEncoder().encode(line).length <= 75, `a line of 75 octets or fewer: ${line}`)
  const unfolded = text.slice(0, -2).replace(/\r\n[ \t]/g, '').split('\r\n')
  assert.equal(unfolded[0], 'BEGIN:VCALENDAR')
  assert.equal(unfolded.at(-1), 'END:VCALENDAR')
  const events = []
  let current = null
  for (const line of unfolded) {
    if (line === 'BEGIN:VEVENT') current = {}
    else if (line === 'END:VEVENT') { events.push(current); current = null }
    else if (current) { const i = line.indexOf(':'); current[line.slice(0, i)] = line.slice(i + 1) }
  }
  const first = unfolded.indexOf('BEGIN:VEVENT')
  return { head: first === -1 ? unfolded : unfolded.slice(0, first), events }
}

before(async () => {
  db = await buildV2Target()
  ;({ q } = dbSession(db))
  api = pgliteApi(db, { cap: 1000 })
  await seedMembers(db, [{ id: ADA, email: 'ft54-0@example.test', name: 'Ada Route' }, { id: BEN, email: 'ft54-1@example.test', name: 'Ben Route' }])
  const insert = (n, title, interval, time = '20:00', notes = 'SECRET-NOTE') => db.query(
    `insert into public.shows (id, title, date_time, venue, city, time_local, notes, ticket_url) values ($1, $2, now() + $3::interval, 'Venue, Hall', 'Boston', $4, $5, 'https://tickets.example.test/SECRET-TICKET')`,
    [show(n), title, interval, time, notes])
  await insert(1, 'Soon', '5 days')
  await insert(2, 'Late Show', '30 days', '18:30')
  await insert(3, 'Maybe Show', '6 days')
  await insert(4, 'Ben Only', '7 days')
  await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $3, 'going'), ($2, $3, 'going'), ($4, $3, 'maybe'), ($5, $6, 'going')`, [show(1), show(2), ADA, show(3), show(4), BEN])
})
after(async () => { await db?.close() })

// The feed answers only where a gateway is configured; every feed test below runs with one.
test.beforeEach(() => { if (!process.env.CALENDAR_FEED_BASE_URL) withGateway() })

test('feed: without a configured gateway the whole feature is off, even for a credential issued earlier', async () => {
  const token = await issue(ADA)
  assert.equal((await feedRoute.GET(feedRequest(bearer(token)))).status, 200)
  const saved = process.env.CALENDAR_FEED_BASE_URL
  try {
    delete process.env.CALENDAR_FEED_BASE_URL
    const off = await feedRoute.GET(feedRequest(bearer(token)))
    assert.equal(off.status, 404)
    assert.equal(await off.text(), '')
    process.env.CALENDAR_FEED_BASE_URL = APP
    assert.equal((await feedRoute.GET(feedRequest(bearer(token)))).status, 404, 'a gateway address equal to the application\'s own host does not count')
  } finally { process.env.CALENDAR_FEED_BASE_URL = saved }
  assert.equal((await feedRoute.GET(feedRequest(bearer(token)))).status, 200, 'and the same credential works again when it is switched back on')
})

// -- The credential ---------------------------------------------------------------------------------------------------
test('credential: a token is 43 random URL-safe characters, never repeats, and is stored only as its SHA-256 digest', () => {
  const tokens = new Set(Array.from({ length: 500 }, () => credential.newCalendarToken()))
  assert.equal(tokens.size, 500)
  for (const token of tokens) assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  const token = credential.newCalendarToken()
  assert.equal(credential.calendarTokenHash(token), createHash('sha256').update(token).digest('hex'))
  assert.match(credential.calendarTokenHash(token), /^[0-9a-f]{64}$/)
})

test('credential: the feed accepts a Bearer header of exactly one well-formed token and nothing else', () => {
  const token = credential.newCalendarToken()
  assert.equal(credential.calendarBearerToken(`Bearer ${token}`), token)
  assert.equal(credential.calendarBearerToken(`bearer ${token}`), token, 'the scheme is case-insensitive (RFC 9110)')
  for (const bad of [null, '', token, `Basic ${token}`, `Bearer ${token.slice(1)}`, `Bearer ${token}x`, `Bearer  ${token}`, `Bearer ${token} `, `Bearer ${token}\n`, `Bearer ${token}, Bearer ${token}`, `Bearer ${'+'.repeat(43)}`, `Bearer ${token.slice(1)}=`]) {
    assert.equal(credential.calendarBearerToken(bad), null, JSON.stringify(bad))
  }
})

test('credential: the gateway and the application agree on what a token is, and the application issues no URL form of its own', () => {
  const token = credential.newCalendarToken()
  const url = new URL(feedLib.calendarFeedUrl(GATEWAY, token))
  assert.equal(url.pathname, `/feed/${token}.ics`)
  assert.ok(credential.calendarTokenPattern.test(token))
  const source = readFileSync(new URL('../../gateway/calendar-feed/worker.mjs', import.meta.url), 'utf8')
  assert.ok(source.includes(String.raw`/^\/feed\/([A-Za-z0-9_-]{43})\.ics$/`), 'the worker uses the same 43-character alphabet')
  assert.equal(subscriptionLib.calendarFeedPath, '/api/calendar/feed')
})

// -- The serializer ---------------------------------------------------------------------------------------------------
test('serializer: text is escaped, control characters are dropped and long or non-ASCII lines fold without splitting a character', () => {
  const nasty = 'A, B; C \\ D\nE\r\nF\u0007G\u0000H'
  const emoji = 'Lineup 🎸🎶 '.repeat(12) + '日本語のとても長いタイトル'.repeat(4)
  const text = calendar.serializeCalendar([
    { uid: 'show-1', title: nasty, start: new Date('2026-12-20T01:00:00Z'), end: new Date('2026-12-20T03:00:00Z'), location: 'Hall, Boston' },
    { uid: 'show-2', title: emoji, start: new Date('2026-12-21T01:00:00Z'), location: '' },
  ], new Date('2026-12-17T00:00:00Z'))
  const { events } = parseIcs(text)
  assert.equal(events[0].SUMMARY, 'A\\, B\\; C \\\\ D\\nE\\nFGH')
  assert.equal(events[0].LOCATION, 'Hall\\, Boston')
  assert.ok(!/\u0007|\u0000/.test(text))
  assert.equal(events[1].SUMMARY, emoji.replace(/,/g, '\\,'), 'the unfolded text is the original, character for character')
  assert.ok(!text.includes('�'), 'no character was split')
  assert.equal(events[0].DTSTART, '20261220T010000Z')
})

test('serializer: a subscription feed carries its calendar name, read-only method and advisory refresh hints; the single export does not change', () => {
  const event = { uid: 'show-1', title: 'T', start: new Date('2026-12-20T01:00:00Z'), end: new Date('2026-12-20T03:00:00Z'), location: 'L' }
  const feed = calendar.serializeCalendar([event], new Date('2026-12-17T00:00:00Z'), feedLib.calendarFeedOptions)
  const { head } = parseIcs(feed)
  for (const line of ['VERSION:2.0', 'METHOD:PUBLISH', 'X-WR-CALNAME:Show Tracker: Going', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H']) assert.ok(head.includes(line), line)
  const single = calendar.serializeCalendar([event], new Date('2026-12-17T00:00:00Z'))
  assert.ok(!/METHOD|X-WR-CALNAME|REFRESH-INTERVAL/.test(single), 'the individual export is unchanged')
})

test('feed events: stable identifiers, UTC instants that survive daylight saving, and an end four hours later without a timetable', () => {
  const base = { id: show(9), title: 'Zone', venue: 'Hall', city: 'Boston' }
  const origin = 'https://app.example.test'
  const winter = feedLib.feedShowToEvent({ ...base, date_time: '2027-01-01T04:30:00.000+00:00', time_local: '23:30' }, origin)
  const summer = feedLib.feedShowToEvent({ ...base, date_time: '2026-07-04T00:00:00Z', time_local: '20:00' }, origin)
  const early = feedLib.feedShowToEvent({ ...base, date_time: '2026-12-20T20:00:00Z', time_local: '15:00' }, origin)
  assert.equal(winter.uid, `show-${show(9)}`)
  assert.equal(winter.uid, calendar.showToCalendarEvent({ ...base, date_time: '2027-01-01T04:30:00Z', time_local: '23:30' }).uid, 'the same identifier as the individual export, so an event is replaced, not duplicated')
  const { events } = parseIcs(calendar.serializeCalendar([winter, summer, early], new Date('2026-12-17T00:00:00Z')))
  assert.deepEqual(events.map((e) => e.DTSTART), ['20270101T043000Z', '20260704T000000Z', '20261220T200000Z'], 'the instant is the stored instant, whatever the viewer\'s zone or the season')
  for (const event of [winter, summer, early]) assert.equal((event.end - event.start) / 3600000, 4)
  assert.equal(events[0].URL, `${origin}/shows/${show(9)}`)
  assert.equal(feedLib.feedShowToEvent({ ...base, date_time: 'not a date', time_local: '20:00' }, origin), null, 'an unreadable time is left out, not a crash')
})

test('a place abroad carries its country in the feed, as in the single entry; a database without the two fields gives the city as typed (FT-0368)', () => {
  const at = { id: show(9), title: 'T', venue: 'Hall', city: 'Toronto', date_time: '2027-06-13T00:00:00Z', time_local: '20:00' }
  const place = (row) => feedLib.feedShowToEvent(row, 'https://app.example.test').location
  assert.equal(place({ ...at, region: 'ON', country: 'CA' }), 'Hall, Toronto, Canada')
  assert.equal(place({ ...at, region: 'ON', country: 'CA' }), calendar.showToCalendarEvent({ ...at, venue_place: { region: 'ON', country: 'CA' } }).location)
  assert.equal(place({ ...at, city: 'Boston', region: 'MA', country: 'US' }), 'Hall, Boston, MA')
  assert.equal(place({ ...at, region: null, country: null }), 'Hall, Toronto')
  assert.equal(place(at), 'Hall, Toronto')
})

// -- Where the subscription URL may point ------------------------------------------------------------------------------
test('gateway address: only an https origin that is not the application itself is accepted', () => {
  const accept = (value, host = 'app.example.test') => feedLib.calendarFeedBaseUrl(host, value)
  assert.equal(accept('https://gateway.example.test'), 'https://gateway.example.test')
  assert.equal(accept('https://gateway.example.test/'), 'https://gateway.example.test')
  assert.equal(accept('  https://gateway.example.test  '), 'https://gateway.example.test')
  assert.equal(accept('http://127.0.0.1:8787'), 'http://127.0.0.1:8787', 'plain http only for a loopback address')
  for (const bad of [null, '', '   ', 'gateway.example.test', 'http://gateway.example.test', 'ftp://gateway.example.test', 'https://user:pw@gateway.example.test', 'https://gateway.example.test/feed', 'https://gateway.example.test/?a=1', 'https://gateway.example.test/#x', 'https://app.example.test', 'https://APP.example.test', 'javascript:alert(1)']) {
    assert.equal(accept(bad), null, String(bad))
  }
  assert.equal(accept('http://localhost:3000', 'localhost:3000'), null, 'never the application\'s own host, even on loopback')
})

test('app links: Apple, Google and Outlook open the same subscription, as webcal or an encoded URL', () => {
  const url = `${GATEWAY}/feed/${'a'.repeat(43)}.ics`
  const links = subscriptionLib.calendarAppLinks(url)
  assert.equal(links.apple, `webcal://gateway.example.test/feed/${'a'.repeat(43)}.ics`)
  assert.equal(new URL(links.google).searchParams.get('cid'), links.apple)
  assert.equal(new URL(links.outlook).searchParams.get('url'), url)
  assert.equal(new URL(links.outlook).hostname, 'outlook.live.com')
})

// -- The feed route, on the real database function --------------------------------------------------------------------
async function issue(userId) {
  const token = credential.newCalendarToken()
  asMember(userId)
  const { error } = await session.supabase.rpc('rotate_my_calendar_feed', { p_token_hash: credential.calendarTokenHash(token) })
  assert.equal(error, null)
  return token
}
const titles = async (response) => parseIcs(await response.text()).events.map((e) => e.SUMMARY)

test('feed: no credential, a credential in the wrong place or a wrong one gets nothing and says nothing', async () => {
  const token = await issue(ADA)
  const cases = [
    ['no header', feedRequest(), 401],
    ['Basic scheme', feedRequest({ authorization: 'Basic ' + Buffer.from('calendar:' + token).toString('base64') }), 401],
    ['malformed bearer', feedRequest({ authorization: 'Bearer short' }), 401],
    ['token in the query string', feedRequest({}, `${APP}/api/calendar/feed?token=${token}`), 401],
    ['token as a query value', feedRequest({}, `${APP}/api/calendar/feed?authorization=Bearer%20${token}`), 401],
    ['well-formed but unknown token', feedRequest(bearer(credential.newCalendarToken())), 404],
  ]
  for (const [label, request, status] of cases) {
    const response = await feedRoute.GET(request)
    assert.equal(response.status, status, label)
    assert.equal(await response.text(), '', `${label}: empty body`)
    assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0', label)
  }
  assert.match((await feedRoute.GET(feedRequest())).headers.get('www-authenticate'), /^Bearer realm=/)
})

test('feed: a valid token returns that member\'s Going shows as a calendar, with only the intended information', async () => {
  const token = await issue(ADA)
  const response = await feedRoute.GET(feedRequest(bearer(token)))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'text/calendar; charset=utf-8')
  const body = await response.text()
  const { head, events } = parseIcs(body)
  assert.ok(head.includes('METHOD:PUBLISH'))
  assert.deepEqual(events.map((e) => e.SUMMARY), ['Soon', 'Late Show'], 'Going only, in time order; Maybe and another member\'s show are absent')
  assert.deepEqual(events.map((e) => e.UID), [`show-${show(1)}`, `show-${show(2)}`])
  assert.equal(events[0].LOCATION, 'Venue\\, Hall\\, Boston')
  assert.equal(events[0].URL, `${APP}/shows/${show(1)}`)
  assert.ok(events.every((e) => /^\d{8}T\d{6}Z$/.test(e.DTSTART) && /^\d{8}T\d{6}Z$/.test(e.DTEND)))
  for (const forbidden of ['SECRET-NOTE', 'SECRET-TICKET', 'tickets.example', 'Ben Only', 'Maybe Show', 'Ada Route', 'Ben Route', 'DESCRIPTION', ADA, BEN]) assert.ok(!body.includes(forbidden), `the feed never contains ${forbidden}`)
})

test('feed: responses are private, uncacheable, unindexed and carry no referrer, cookie or cross-origin grant', async () => {
  const token = await issue(ADA)
  for (const response of [await feedRoute.GET(feedRequest(bearer(token))), await feedRoute.GET(feedRequest()), await feedRoute.GET(feedRequest(bearer(credential.newCalendarToken())))]) {
    assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0')
    assert.equal(response.headers.get('vary'), 'Authorization')
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
    assert.equal(response.headers.get('set-cookie'), null)
    assert.equal(response.headers.get('access-control-allow-origin'), null)
  }
})

test('feed: RSVP changes, show edits and deleted shows appear on the next refresh; a replaced token stops at once', async () => {
  const token = await issue(ADA)
  const fetchTitles = async () => titles(await feedRoute.GET(feedRequest(bearer(token))))
  assert.deepEqual(await fetchTitles(), ['Soon', 'Late Show'])
  await db.query("update public.rsvps set status = 'going' where show_id = $1 and user_id = $2", [show(3), ADA])
  assert.deepEqual(await fetchTitles(), ['Soon', 'Maybe Show', 'Late Show'], 'newly Going')
  await db.query("update public.rsvps set status = 'not_going' where show_id = $1 and user_id = $2", [show(1), ADA])
  assert.deepEqual(await fetchTitles(), ['Maybe Show', 'Late Show'], 'no longer going')
  await db.query("update public.shows set title = 'Late Show (moved)', date_time = date_time + interval '2 days' where id = $1", [show(2)])
  const edited = parseIcs(await (await feedRoute.GET(feedRequest(bearer(token)))).text()).events.find((e) => e.UID === `show-${show(2)}`)
  assert.equal(edited.SUMMARY, 'Late Show (moved)', 'an edit keeps the identifier and changes the details')
  await db.query('delete from public.shows where id = $1', [show(3)])
  assert.deepEqual(await fetchTitles(), ['Late Show (moved)'], 'a deleted show disappears')
  // Restore the shared fixtures for the tests that follow.
  await db.query("update public.rsvps set status = 'going' where show_id = $1 and user_id = $2", [show(1), ADA])
  await db.query("update public.shows set title = 'Late Show', date_time = date_time - interval '2 days' where id = $1", [show(2)])
  await db.query(`insert into public.shows (id, title, date_time, venue, city, time_local) values ($1, 'Maybe Show', now() + interval '6 days', 'V', 'B', '20:00')`, [show(3)])
  await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'maybe')", [show(3), ADA])
  const next = await issue(ADA)
  assert.equal((await feedRoute.GET(feedRequest(bearer(token)))).status, 404, 'the replaced token is dead')
  assert.equal((await feedRoute.GET(feedRequest(bearer(next)))).status, 200)
})

test('feed: two members\' tokens each open their own feed and never the other\'s', async () => {
  const adaToken = await issue(ADA)
  const benToken = await issue(BEN)
  assert.deepEqual(await titles(await feedRoute.GET(feedRequest(bearer(adaToken)))), ['Soon', 'Late Show'])
  assert.deepEqual(await titles(await feedRoute.GET(feedRequest(bearer(benToken)))), ['Ben Only'])
  assert.equal((await feedRoute.GET(feedRequest(bearer(credential.calendarTokenHash(adaToken).slice(0, 43))))).status, 404, 'a digest is not a token')
})

test('feed: many simultaneous requests all get the same complete answer, including during a rotation', async () => {
  const token = await issue(ADA)
  const responses = await Promise.all(Array.from({ length: 24 }, () => feedRoute.GET(feedRequest(bearer(token)))))
  const bodies = await Promise.all(responses.map((r) => r.text()))
  assert.ok(responses.every((r) => r.status === 200))
  assert.equal(new Set(bodies.map((b) => b.replace(/DTSTAMP:\S+/g, ''))).size, 1)
  const [rotated, ...during] = await Promise.all([issue(ADA), ...Array.from({ length: 12 }, () => feedRoute.GET(feedRequest(bearer(token))))])
  assert.ok(during.every((r) => r.status === 200 || r.status === 404), 'during a rotation a request is answered by the old or the new state, never an error')
  assert.equal((await feedRoute.GET(feedRequest(bearer(token)))).status, 404)
  assert.equal((await feedRoute.GET(feedRequest(bearer(rotated)))).status, 200)
})

test('feed: a database fault is a bare 500 and nothing the request carried is written anywhere', async () => {
  const token = await issue(ADA)
  const written = []
  const stdout = process.stdout.write.bind(process.stdout)
  const stderr = process.stderr.write.bind(process.stderr)
  const originals = ['log', 'info', 'warn', 'error', 'debug'].map((name) => [name, console[name]])
  for (const [name] of originals) console[name] = (...args) => { written.push(args.map(String).join(' ')) }
  process.stdout.write = (chunk, ...rest) => { written.push(String(chunk)); return stdout(chunk, ...rest) }
  process.stderr.write = (chunk, ...rest) => { written.push(String(chunk)); return stderr(chunk, ...rest) }
  const saved = globalThis.calendarFeedTest.admin
  try {
    await feedRoute.GET(feedRequest(bearer(token)))
    await feedRoute.GET(feedRequest({ ...bearer(token), cookie: `x=${token}` }, `${APP}/api/calendar/feed?t=${token}`))
    await feedRoute.GET(feedRequest(bearer(credential.newCalendarToken())))
    globalThis.calendarFeedTest.admin = () => ({ rpc: async () => ({ data: null, error: { message: `boom ${token} ${credential.calendarTokenHash(token)}`, code: 'XX000' } }) })
    const failed = await feedRoute.GET(feedRequest(bearer(token)))
    assert.equal(failed.status, 500)
    assert.equal(await failed.text(), '')
    globalThis.calendarFeedTest.admin = () => ({ rpc: async () => ({ data: { not: 'an array' }, error: null }) })
    assert.equal((await feedRoute.GET(feedRequest(bearer(token)))).status, 500)
  } finally {
    globalThis.calendarFeedTest.admin = saved
    for (const [name, fn] of originals) console[name] = fn
    process.stdout.write = stdout
    process.stderr.write = stderr
  }
  const everything = written.join('\n')
  assert.ok(written.length > 0, 'the failure path does log, with a fixed message')
  assert.ok(!everything.includes(token) && !everything.includes(credential.calendarTokenHash(token)), 'neither the token nor its digest reaches a log')
  assert.ok(written.every((line) => line.trim() === 'Calendar feed failed' || line.trim() === ''), JSON.stringify(written))
})

test('feed and settings: Demo Mode connects nothing', async () => {
  const keys = ['SHOW_TRACKER_DEMO', 'NEXT_PUBLIC_SHOW_TRACKER_DEMO', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY', 'DEMO_SESSION_SECRET', 'CALENDAR_FEED_BASE_URL']
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
  const guard = await import('../../lib/supabase/project-guard.ts')
  assert.ok(guard.DEMO_FORBIDDEN_VARIABLES.includes('CALENDAR_FEED_BASE_URL'), 'a demo build refuses the gateway address')
  process.env.CALENDAR_FEED_BASE_URL = GATEWAY
  assert.throws(() => Object.assign(process.env, { SHOW_TRACKER_DEMO: '1', NEXT_PUBLIC_SHOW_TRACKER_DEMO: '1' }) && guard.isDemoMode(), /CALENDAR_FEED_BASE_URL must not be set in Demo Mode/)
  delete process.env.CALENDAR_FEED_BASE_URL
  Object.assign(process.env, {
    SHOW_TRACKER_DEMO: '1', NEXT_PUBLIC_SHOW_TRACKER_DEMO: '1', NEXT_PUBLIC_SUPABASE_URL: guard.DEMO_SUPABASE_URL, SUPABASE_URL: guard.DEMO_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: guard.DEMO_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: guard.DEMO_SECRET_KEY, DEMO_SESSION_SECRET: 'x'.repeat(64),
  })
  try {
    assert.equal((await feedRoute.GET(feedRequest(bearer(credential.newCalendarToken())))).status, 404)
    asMember(ADA)
    for (const method of ['GET', 'POST', 'DELETE']) {
      const response = await subscriptionRoute[method](manage(method))
      assert.equal(response.status, 403, method)
      assert.equal((await response.json()).demo, true)
    }
  } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
  }
})

// -- The member's controls ---------------------------------------------------------------------------------------------
test('settings route: a signed-out caller gets 401 on every method', async () => {
  withGateway(); signedOut()
  for (const method of ['GET', 'POST', 'DELETE']) assert.equal((await subscriptionRoute[method](manage(method))).status, 401, method)
})

test('settings route: no gateway configured means no link is issued and nothing is stored', async () => {
  await db.query('delete from private.calendar_feed_credentials')
  delete process.env.CALENDAR_FEED_BASE_URL
  asMember(ADA)
  const status = await subscriptionRoute.GET(manage('GET'))
  assert.deepEqual(await status.json(), { available: false, active: false, created_at: null, last_fetched_at: null })
  assert.equal((await subscriptionRoute.POST(manage('POST'))).status, 503)
  assert.equal((await q('select 1 from private.calendar_feed_credentials')).length, 0)
  withGateway(APP)
  assert.equal((await subscriptionRoute.POST(manage('POST'))).status, 503, 'the application\'s own host is refused: no link that would be logged there')
  assert.equal((await q('select 1 from private.calendar_feed_credentials')).length, 0)
})

test('settings route: turning on returns the link once, the database keeps only its digest, and replacing and revoking work immediately', async () => {
  await db.query('delete from private.calendar_feed_credentials')
  withGateway(); asMember(ADA)
  const first = await subscriptionRoute.POST(manage('POST'))
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('cache-control'), 'private, no-store')
  const issued = await first.json()
  assert.equal(issued.active, true)
  assert.equal(issued.last_fetched_at, null)
  const url = new URL(issued.url)
  assert.equal(url.origin, GATEWAY)
  const token = url.pathname.match(/^\/feed\/([A-Za-z0-9_-]{43})\.ics$/)?.[1]
  assert.ok(token, 'the link has the gateway shape')
  assert.equal(url.search + url.hash, '')
  const stored = await q('select user_id, token_hash from private.calendar_feed_credentials')
  assert.deepEqual(stored, [{ user_id: ADA, token_hash: credential.calendarTokenHash(token) }])
  assert.ok(!JSON.stringify(stored).includes(token))

  const status = await (await subscriptionRoute.GET(manage('GET'))).json()
  assert.equal(status.active, true)
  assert.equal(status.url, undefined, 'the link cannot be read back')
  assert.ok(!JSON.stringify(status).includes(token))

  assert.equal((await feedRoute.GET(feedRequest(bearer(token)))).status, 200, 'the issued link works')
  const replaced = await (await subscriptionRoute.POST(manage('POST'))).json()
  const next = replaced.url.match(/\/feed\/([A-Za-z0-9_-]{43})\.ics$/)[1]
  assert.notEqual(next, token)
  assert.equal((await feedRoute.GET(feedRequest(bearer(token)))).status, 404, 'the old link stops at once')
  assert.equal((await feedRoute.GET(feedRequest(bearer(next)))).status, 200)
  const revoked = await subscriptionRoute.DELETE(manage('DELETE'))
  assert.deepEqual(await revoked.json(), { available: true, active: false, created_at: null, last_fetched_at: null })
  assert.equal((await feedRoute.GET(feedRequest(bearer(next)))).status, 404, 'a revoked link is dead')
  assert.equal((await subscriptionRoute.DELETE(manage('DELETE'))).status, 200, 'revoking twice is fine')
})

test('settings route: status shows when a calendar app last used the link', async () => {
  withGateway(); asMember(ADA)
  const token = new URL((await (await subscriptionRoute.POST(manage('POST'))).json()).url).pathname.match(/feed\/(.{43})\.ics/)[1]
  assert.equal((await (await subscriptionRoute.GET(manage('GET'))).json()).last_fetched_at, null, 'issued, not yet used')
  await feedRoute.GET(feedRequest(bearer(token)))
  assert.equal(typeof (await (await subscriptionRoute.GET(manage('GET'))).json()).last_fetched_at, 'string', 'a real fetch is recorded')
})

test('settings route: changes need the application\'s own origin, and a refused change changes nothing', async () => {
  withGateway(); asMember(ADA)
  await subscriptionRoute.POST(manage('POST'))
  const before = await q('select token_hash from private.calendar_feed_credentials')
  for (const [method, request] of [
    ['POST', manage('POST', { origin: 'https://evil.example.test' })],
    ['POST', manage('POST', { origin: null })],
    ['POST', manage('POST', { origin: 'null' })],
    ['DELETE', manage('DELETE', { origin: 'https://evil.example.test' })],
    ['DELETE', manage('DELETE', { origin: 'https://app.example.test.evil.test' })],
  ]) assert.equal((await subscriptionRoute[method](request)).status, 403, `${method} ${request.headers.get('origin')}`)
  assert.deepEqual(await q('select token_hash from private.calendar_feed_credentials'), before)
  assert.equal((await subscriptionRoute.POST(manage('POST', { origin: null, extra: { 'sec-fetch-site': 'same-origin' } }))).status, 200, 'a same-origin browser signal without an Origin header is accepted')
  assert.equal((await subscriptionRoute.GET(manage('GET', { origin: null }))).status, 200, 'reading status needs no origin')
})

test('settings route: a request value never chooses the member', async () => {
  withGateway(); asMember(BEN)
  await db.query('delete from private.calendar_feed_credentials')
  const request = new NextRequest(`${APP}/api/calendar/subscription?user_id=${ADA}`, { method: 'POST', headers: { host: 'app.example.test', origin: APP, 'content-type': 'application/json' }, body: JSON.stringify({ user_id: ADA }) })
  assert.equal((await subscriptionRoute.POST(request)).status, 200)
  assert.deepEqual((await q('select user_id from private.calendar_feed_credentials')).map((r) => r.user_id), [BEN])
})

// -- The gateway ----------------------------------------------------------------------------------------------------------
const env = { UPSTREAM_ORIGIN: APP }
const gatewayRequest = (path, init = {}) => new Request(`${GATEWAY}${path}`, init)
const recordUpstream = (answer) => {
  const calls = []
  return { calls, fetch: async (url, init) => { calls.push({ url, init }); return typeof answer === 'function' ? answer(url, init) : answer } }
}
const calendarResponse = (body = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n') => new Response(body, { status: 200, headers: { 'content-type': 'text/calendar; charset=utf-8', 'set-cookie': 'x=1', 'x-vercel-id': 'abc' } })

test('gateway: the token moves from the URL into one Authorization header, and nothing else is forwarded', async () => {
  const token = credential.newCalendarToken()
  const upstream = recordUpstream(calendarResponse())
  const response = await worker.handle(gatewayRequest(`/feed/${token}.ics?x=1&y=2#frag`, { headers: { cookie: 'session=abc', referer: 'https://evil.example/', 'x-forwarded-for': '1.2.3.4', authorization: 'Bearer other', 'if-none-match': 'v1' } }), env, upstream.fetch)
  assert.equal(response.status, 200)
  assert.equal(upstream.calls.length, 1)
  const [{ url, init }] = upstream.calls
  assert.equal(url, `${APP}/api/calendar/feed`, 'the fixed route, no incoming path or query')
  assert.equal(init.method, 'GET')
  assert.equal(init.redirect, 'manual')
  assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'Authorization', 'User-Agent'])
  assert.equal(init.headers.Authorization, `Bearer ${token}`)
  assert.deepEqual(init.cf, { cacheTtl: 0, cacheEverything: false })
})

test('gateway: the answer has fixed headers, no upstream cookie or platform header, and is never cacheable', async () => {
  const response = await worker.handle(gatewayRequest(`/feed/${'A'.repeat(43)}.ics`), env, recordUpstream(calendarResponse()).fetch)
  assert.equal(await response.text(), 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n')
  assert.equal(response.headers.get('content-type'), 'text/calendar; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
  assert.equal(response.headers.get('set-cookie'), null)
  assert.equal(response.headers.get('x-vercel-id'), null)
})

test('gateway: anything but a well-formed feed path is a bare 404 and never reaches the application', async () => {
  const token = 'a'.repeat(43)
  for (const path of ['/', '/feed', '/feed/', `/feed/${token}`, `/feed/${token}.ics/`, `/feed/${token}.ics/extra`, `/feed/${'a'.repeat(42)}.ics`, `/feed/${'a'.repeat(44)}.ics`, `/feed/${token.slice(1)}+.ics`, `/feed/${token.slice(1)}%2F.ics`, `/Feed/${token}.ics`, '/api/calendar/feed', '/favicon.ico']) {
    const upstream = recordUpstream(calendarResponse())
    const response = await worker.handle(gatewayRequest(path), env, upstream.fetch)
    assert.equal(response.status, 404, path)
    assert.equal(await response.text(), '', path)
    assert.equal(upstream.calls.length, 0, `${path} is not forwarded`)
  }
})

test('gateway: only GET and HEAD; HEAD returns the headers without the calendar', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const upstream = recordUpstream(calendarResponse())
    const response = await worker.handle(gatewayRequest(`/feed/${'a'.repeat(43)}.ics`, { method }), env, upstream.fetch)
    assert.equal(response.status, 405, method)
    assert.equal(response.headers.get('allow'), 'GET, HEAD')
    assert.equal(upstream.calls.length, 0)
  }
  const head = await worker.handle(gatewayRequest(`/feed/${'a'.repeat(43)}.ics`, { method: 'HEAD' }), env, recordUpstream(calendarResponse()).fetch)
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
  assert.equal(head.headers.get('content-type'), 'text/calendar; charset=utf-8')
})

test('gateway: a rejected, replaced or revoked token is a plain 404; an upstream fault is a retryable 503; redirects and wrong content are never relayed', async () => {
  const path = `/feed/${'a'.repeat(43)}.ics`
  const answer = (upstreamResponse) => worker.handle(gatewayRequest(path), env, recordUpstream(upstreamResponse).fetch)
  for (const status of [401, 404]) assert.equal((await answer(new Response(null, { status }))).status, 404, String(status))
  for (const status of [500, 502, 429, 403]) {
    const response = await answer(new Response('oops', { status }))
    assert.equal(response.status, 503, String(status))
    assert.equal(await response.text(), '')
    assert.equal(response.headers.get('retry-after'), '300')
  }
  const redirect = await answer(new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }))
  assert.equal(redirect.status, 503)
  assert.equal(redirect.headers.get('location'), null)
  assert.equal((await answer(new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }))).status, 503, 'only a calendar is relayed')
  assert.equal((await worker.handle(gatewayRequest(path), env, async () => { throw new Error('network down') })).status, 503)
})

test('gateway: a missing or unsafe upstream setting fails closed', async () => {
  const path = `/feed/${'a'.repeat(43)}.ics`
  for (const value of [undefined, '', 'app.example.test', 'http://app.example.test', 'https://user:pw@app.example.test', 'https://app.example.test/api', 'https://app.example.test/?q=1']) {
    const upstream = recordUpstream(calendarResponse())
    const response = await worker.handle(gatewayRequest(path), { UPSTREAM_ORIGIN: value }, upstream.fetch)
    assert.equal(response.status, 503, String(value))
    assert.equal(upstream.calls.length, 0)
  }
})

test('gateway: it never writes anything, so no log can hold the URL or the token', async () => {
  const source = readFileSync(new URL('../../gateway/calendar-feed/worker.mjs', import.meta.url), 'utf8')
  assert.ok(!/\bconsole\b/.test(source.replace(/\/\/.*$/gm, '')), 'no console call in the worker')
  const config = readFileSync(new URL('../../gateway/calendar-feed/wrangler.toml', import.meta.url), 'utf8')
  assert.match(config, /\[observability\]\s*\nenabled = false/)
  assert.match(config, /invocation_logs = false/)
  assert.match(config, /preview_urls = false/)
  assert.match(config, /workers_dev = true/)
  assert.ok(!/(route|routes|pattern|zone)/.test(config.replace(/#.*$/gm, '')), 'no custom domain or zone: nothing but the workers.dev address')
  const written = []
  const originals = ['log', 'info', 'warn', 'error', 'debug'].map((name) => [name, console[name]])
  for (const [name] of originals) console[name] = (...args) => { written.push(args.join(' ')) }
  try {
    const token = credential.newCalendarToken()
    await worker.handle(gatewayRequest(`/feed/${token}.ics`), env, async () => { throw new Error(token) })
    await worker.handle(gatewayRequest(`/feed/${token}.ics`), env, recordUpstream(calendarResponse()).fetch)
  } finally { for (const [name, fn] of originals) console[name] = fn }
  assert.deepEqual(written, [])
})

// -- When an entry ends (DEC-908) ---------------------------------------------------------------------------------------
test('the end of an entry: the timetable\'s, else four hours after the start, and the same in the feed and the single file', async () => {
  const start = '2099-06-13T00:00:00.000Z'
  const cases = [
    ['no timetable', [], '20990613T040000Z', false],
    ['doors alone', [['doors', '2099-06-12T23:00:00Z', null]], '20990613T040000Z', false],
    ['set times', [['doors', '2099-06-12T23:00:00Z', null], ['set', '2099-06-13T00:00:00Z', '2099-06-13T00:45:00Z'], ['set', '2099-06-13T01:15:00Z', '2099-06-13T02:45:00Z']], '20990613T024500Z', true],
    ['a last set without an end counts one hour', [['set', '2099-06-13T01:00:00Z', null]], '20990613T020000Z', true],
    ['past midnight', [['set', '2099-06-13T03:30:00Z', '2099-06-13T06:00:00Z']], '20990613T060000Z', true],
    ['a real end in another entry', [['set', '2099-06-13T01:00:00Z', null], ['other', '2099-06-13T03:00:00Z', '2099-06-13T03:15:00Z']], '20990613T031500Z', true],
  ]
  const id = (n) => show(50 + n)
  // The single file reads the show and its timetable as the member; PostgREST's embedding is the only part played here.
  const reading = { from: (table) => ({ select: (columns) => {
    assert.equal(table, 'shows')
    assert.match(columns, /schedule:show_schedule_items\(kind, starts_at, ends_at\)/)
    return { eq: (_, wanted) => ({ single: async () => ({ error: null, data: (await q(`select s.*, coalesce((select jsonb_agg(jsonb_build_object('kind', i.kind, 'starts_at', i.starts_at, 'ends_at', i.ends_at)) from public.show_schedule_items i where i.show_id = s.id), '[]'::jsonb) as schedule from public.shows s where s.id = $1`, [wanted])).map((row) => ({ ...row, date_time: row.date_time.toISOString() }))[0] }) }) }
  } }) }
  const single = (n, query = '') => { session = { user: { id: ADA }, supabase: reading }; return exportRoute.GET(new Request(`${APP}/api/calendar/export/${id(n)}${query}`), { params: Promise.resolve({ id: id(n) }) }) }
  const endOf = async (response) => { assert.equal(response.status, 200); return parseIcs(await response.text()).events[0].DTEND }
  try {
    for (const [n, [name, entries]] of cases.entries()) {
      await db.query(`insert into public.shows (id, title, date_time, venue, city, time_local) values ($1, $2, $3, 'V', 'Boston', '20:00')`, [id(n), name, start])
      await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')`, [id(n), ADA])
      for (const [kind, from, to] of entries) await db.query(`insert into public.show_schedule_items (show_id, kind, label, starts_at, ends_at) values ($1, $2, 'SECRET-LABEL', $3, $4)`, [id(n), kind, from, to])
    }
    const token = await issue(ADA)
    const body = await (await feedRoute.GET(feedRequest(bearer(token)))).text()
    assert.ok(!body.includes('SECRET-LABEL'), 'the feed says when a show ends and nothing else of the timetable')
    const { events } = parseIcs(body)
    for (const [n, [name, , end, published]] of cases.entries()) {
      assert.equal(events.find((e) => e.UID === `show-${id(n)}`).DTEND, end, `feed: ${name}`)
      assert.equal(await endOf(await single(n)), end, `single file: ${name}`)
      const answer = await (await single(n, '?format=end')).json()
      assert.deepEqual([answer.ends_at.replace(/[-:]|\.\d{3}/g, ''), answer.published], [end, published], `the window: ${name}`)
      assert.equal(await endOf(await single(n, '?duration=1.5')), '20990613T013000Z', 'a length sent with the request wins, as in older links')
    }
    for (const bad of ['0', '-1', '25', 'long']) assert.equal((await single(0, `?duration=${bad}`)).status, 400, bad)
  } finally { await db.query('delete from public.shows where id = any($1)', [cases.map((_, n) => id(n))]) }
})

test('feed: a database that does not send the timetable yet still ends every entry after four hours', () => {
  const event = feedLib.feedShowToEvent({ id: show(9), title: 'T', venue: 'V', city: 'B', date_time: '2027-06-13T00:00:00Z', time_local: '20:00' }, APP)
  assert.equal(event.end.toISOString(), '2027-06-13T04:00:00.000Z')
})

test('gateway to application to database: a subscription URL issued in Settings serves the member\'s calendar, and stops when revoked', async () => {
  withGateway(); asMember(ADA)
  await db.query('delete from private.calendar_feed_credentials')
  const issued = (await (await subscriptionRoute.POST(manage('POST'))).json()).url
  const path = new URL(issued).pathname
  const seen = []
  // The only thing between the gateway and the route is the network: the gateway's own upstream request is handed to the route unchanged.
  const upstream = async (url, init) => { seen.push(url); return feedRoute.GET(new NextRequest(url, { headers: init.headers })) }
  const ok = await worker.handle(gatewayRequest(path), env, upstream)
  assert.equal(ok.status, 200)
  const { events } = parseIcs(await ok.text())
  assert.ok(events.length >= 1 && events.every((e) => /^show-/.test(e.UID)))
  assert.deepEqual(seen, [`${APP}/api/calendar/feed`], 'the application is called on its fixed path with no query')
  await subscriptionRoute.DELETE(manage('DELETE'))
  const gone = await worker.handle(gatewayRequest(path), env, upstream)
  assert.equal(gone.status, 404)
  assert.equal(await gone.text(), '')
})
