// FT-0315: optional guest attendance. The rules the application owns: the route that saves the member's own count, how the
// counts reach the attendee lists (Going members only), what a failed read does, what an RSVP change does to the member's own
// copy, and that no reader of attendance (statistics, Recap, badges, leaderboards, Discord, calendar exports) reads the guest table.
// The database rules (1 to 5, Going only, the 24 hour window, cleared whenever Going ends) are in
// tests/db/features/show-guests-database.mjs. Nothing here reaches a network: a local HTTP double stands in for PostgREST.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import '../helpers/app/load-app-typescript.mjs'
import { baselinesOf, loadLineages } from '../../scripts/lib/migration-lineage.mjs'
import { migrationRel } from '../helpers/database/migration-source.mjs'

const me = '20000000-0000-4000-8000-000000000002'
const other = '20000000-0000-4000-8000-000000000003'
const SHOW = '10000000-0000-4000-8000-000000000001'

let handleRequest
const client = createClient('http://localhost:54321', 'fixture-key', { global: { fetch: (url, init) => handleRequest(new URL(url), init) } })
globalThis.guestTestSession = { supabase: client, user: { id: me } }
const stubs = {
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.guestTestSession',
  'server-only': '',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const guests = await import('../../lib/show-guests.ts')
const server = await import('../../lib/show-guests.server.ts')
const display = await import('../../lib/rsvp-display.ts')
const tickets = await import('../../lib/tickets.ts')
const schemas = await import('../../lib/api-schemas.ts')
const route = await import('../../app/api/shows/[id]/guests/route.ts')

const put = (body) => new Request('http://localhost/x', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const ctx = (id = SHOW) => ({ params: Promise.resolve({ id }) })
const signedOut = async (fn) => {
  const saved = globalThis.guestTestSession
  globalThis.guestTestSession = { supabase: client, user: null }
  try { return await fn() } finally { globalThis.guestTestSession = saved }
}
const quietly = async (fn) => {
  const original = console.error
  console.error = () => {}
  try { return await fn() } finally { console.error = original }
}

test('the shared rules: five guests at most, editable until 24 hours after the start, and a count is a number only', () => {
  assert.equal(guests.MAX_GUESTS, 5)
  const start = Date.parse('2027-06-13T00:00:00Z')
  assert.equal(guests.canEditGuests('2027-06-13T00:00:00Z', start - 3_600_000), true, 'before the show')
  assert.equal(guests.canEditGuests('2027-06-13T00:00:00Z', start + 23 * 3_600_000), true, 'during the first day')
  assert.equal(guests.canEditGuests('2027-06-13T00:00:00Z', start + 24 * 3_600_000), true, 'at exactly 24 hours')
  assert.equal(guests.canEditGuests('2027-06-13T00:00:00Z', start + 24 * 3_600_000 + 1), false, 'afterwards the count is read-only')
  assert.equal(guests.guestMark(2), '+2')
  assert.equal(guests.guestMark(0), '')
  assert.equal(guests.guestMark(undefined), '')
  assert.equal(guests.guestsText(1), '1 guest')
  assert.equal(guests.guestsText(3), '3 guests')
  assert.equal(guests.totalGuests([{ guests: 2 }, {}, { guests: 3 }]), 5)
  assert.equal(guests.totalGuests([]), 0)
})

test('the guest route: the body is validated before any database call, identity is the session, and the count is saved through set_my_guests', async () => {
  handleRequest = () => assert.fail('an invalid request must not reach the database')
  for (const body of [{ guests: 6 }, { guests: -1 }, { guests: 1.5 }, { guests: '2' }, { guests: null }, {}, { guests: 2, user_id: other }, [2], 'not json', null]) {
    assert.equal((await route.PUT(put(body), ctx())).status, 400, JSON.stringify(body))
  }
  assert.equal((await route.PUT(put({ guests: 1 }), ctx('not-a-uuid'))).status, 400)
  assert.equal((await signedOut(() => route.PUT(put({ guests: 1 }), ctx()))).status, 401)
  assert.equal(schemas.guestCountBody.safeParse({ guests: 5 }).success, true)
  assert.equal(schemas.guestCountBody.safeParse({ guests: 6 }).success, false)

  const calls = []
  handleRequest = async (url, init) => {
    calls.push({ path: url.pathname, body: JSON.parse(init.body) })
    return Response.json(JSON.parse(init.body).p_guests)
  }
  for (const count of [0, 1, 5]) {
    const response = await route.PUT(put({ guests: count }), ctx())
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { guests: count })
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
  }
  assert.deepEqual(calls.map((call) => call.path), Array(3).fill('/rest/v1/rpc/set_my_guests'))
  assert.deepEqual(calls[1].body, { p_show_id: SHOW, p_guests: 1 }, 'the show and the count only: the member comes from the session in the database')
})

test('the guest route maps each database refusal to its own answer and never leaks details', async () => {
  const refuse = (code) => { handleRequest = () => Response.json({ code, message: 'secret detail' }, { status: 400 }) }
  const answer = async () => { const response = await quietly(() => route.PUT(put({ guests: 2 }), ctx())); return [response.status, (await response.json()).error] }
  refuse('P0002'); assert.deepEqual(await answer(), [404, 'Show not found'])
  refuse('22023'); assert.deepEqual(await answer(), [400, 'Choose between 0 and 5 guests'])
  refuse('55000'); const [status, message] = await answer()
  assert.equal(status, 409)
  assert.match(message, /going/i)
  refuse('XX000'); assert.deepEqual(await answer(), [500, 'Could not save guests'])
  handleRequest = () => Response.json('not a number')
  assert.equal((await quietly(() => route.PUT(put({ guests: 2 }), ctx()))).status, 500, 'an unexpected answer is not reported as saved')
})

const rows = [
  { name: null, status: 'going', user_id: me },
  { name: null, status: 'going', user_id: other },
  { name: null, status: 'maybe', user_id: 'maybe-member' },
  { name: 'Old Name', status: 'going', user_id: null },
]
const profiles = new Map([[me, { display_name: 'Me' }], [other, { display_name: 'Other' }], ['maybe-member', { display_name: 'Maybe' }]])

test('attendee lists carry a guest count for Going members only; unclaimed rows, other statuses and a missing map carry none', () => {
  const counts = new Map([[me, 2], [other, 1], ['maybe-member', 4]])
  const { rsvps } = display.summarizeRsvps(rows, profiles, me, undefined, counts)
  assert.deepEqual(rsvps.going.map((m) => [m.displayName, m.guests]), [['Me', 2], ['Other', 1], ['Old Name', undefined]])
  assert.equal(rsvps.maybe[0].guests, undefined, 'a stale count on a Maybe member is never shown')
  assert.ok(!('guests' in display.summarizeRsvps(rows, profiles, me).rsvps.going[0]), 'without counts the identities are exactly as before')
  assert.ok(!('guests' in display.summarizeRsvps(rows, profiles, me, undefined, new Map([[me, 0]])).rsvps.going[0]), 'a zero count shows nothing')
  assert.deepEqual(display.summarizeRsvps(rows, profiles, me, undefined, counts).rsvps.going.map((m) => m.guests ?? 0).reduce((a, b) => a + b, 0), 3)
})

test('reading the counts: grouped by show and member, read under the session, and a failure shows the shows without guests', async () => {
  const urls = []
  handleRequest = (url) => {
    urls.push(url)
    return Response.json([{ show_id: SHOW, user_id: me, guests: 2 }, { show_id: SHOW, user_id: other, guests: 1 }], { headers: { 'Content-Range': '0-1/2' } })
  }
  const counts = await server.readShowGuests(client, [SHOW, SHOW])
  assert.deepEqual([...counts.get(SHOW)], [[me, 2], [other, 1]])
  assert.equal(urls[0].searchParams.get('select'), 'show_id,user_id,guests', 'nothing else is read')
  assert.equal(urls[0].searchParams.get('show_id'), `in.(${SHOW})`, 'a show is asked about once')
  handleRequest = () => Response.json({ message: 'relation "rsvp_guests" does not exist' }, { status: 404 })
  const failed = await quietly(() => server.readShowGuests(client, [SHOW]))
  assert.equal(failed.size, 0, 'a read that fails (or a database without the table) is not an error for the page')
  assert.equal((await server.readShowGuests(client, [])).size, 0)
})

test('the member\'s own copy: an RSVP other than Going clears the guest count, Going keeps it, and a show with none is untouched', () => {
  const going = { myStatus: 'going', myGuests: 3 }
  assert.deepEqual(tickets.afterRsvp(going, 'going'), { myStatus: 'going', myGuests: 3 })
  for (const status of ['maybe', 'not_going', null]) assert.equal(tickets.afterRsvp(going, status).myGuests, 0, String(status))
  assert.ok(!('myGuests' in tickets.afterRsvp({ myStatus: 'going' }, 'maybe')), 'a show without guests gains no field')
})

// ---- Guests are never attendance ---------------------------------------------------------------------------------------------

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  if (['node_modules', '.next', '.local'].includes(name)) return []
  const path = join(dir, name)
  return statSync(path).isDirectory() ? walk(path) : [path]
})
const appRoot = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

test('only the attendee lists and the member\'s own control touch the guest table or function; every attendance reader is untouched', () => {
  const allowed = new Set([
    'app/api/shows/[id]/guests/route.ts', 'lib/show-guests.server.ts', 'lib/show-guests.ts', 'lib/show-read.ts', 'tests/shows-and-attendance/show-guests.test.mjs', 'tests/shows-and-attendance/series-calendar.test.mjs',
    'tests/db/features/show-guests-database.mjs', 'tests/db/baseline.test.mjs', 'tests/local-auth/localreg.mjs', 'tests/local-auth/acl-guard.mjs', 'demo/seed.mjs',
    // Asks every table for the rows of others and names the ones members share.
    'tests/local-auth/authorization-sweep.mjs',
    migrationRel('20261219130000_show_guest_attendance.sql'),
    // Account consolidation moves a duplicate's counts to the kept account's answer, and says so in the archive.
    migrationRel('20261219140000_consolidation_guests_and_checklist.sql'), 'tests/db/features/account-consolidation-database.mjs',
    // The calendar feed migration (FT-0053) carries the same consolidation function with one more statement (the duplicate's calendar link).
    migrationRel('20261219150000_calendar_feed.sql'),
    // The notification engine migration (FT-0226) carries it again with a block that retires the duplicate's notification data.
    migrationRel('20261220100000_notification_engine.sql'),
    // The post-show review migration (FT-0074) carries it once more with a block for the duplicate's review answers.
    migrationRel('20261221100000_performances_and_attendance_review.sql'),
    // FT-0304: a recycled show hides its guest records like every other show record (row-level security and a before-insert check),
    // and the administrator's recycling preview counts them. Counts only; no member or guest is named.
    migrationRel('20261222100000_show_recycling_bin.sql'), 'tests/db/features/show-recycling-database.mjs',
    // V2.1 Task 8 replaces private.consolidate_accounts with the latest definition plus the pronouns statement, so it repeats the guest handling.
    migrationRel('20261223100000_profile_pronouns.sql'),
    // MIG-085 (performance pass) rewrites the USING of the guest table's recycled-show policy with the same expression as the other twelve tables.
    migrationRel('20261226100000_recycled_show_check_once_per_query.sql'),
    // FT-0058 and FT-0097 (MIG-088, MIG-089): the creator self-delete and festival expense functions repeat the recycling and guest handling they share with the other show records.
    migrationRel('20261228100000_creator_show_self_delete.sql'), migrationRel('20261228110000_festival_expenses.sql'), 'tests/db/features/show-self-deletion-database.mjs',
    // MIG-099 (V2.2) replaces private.consolidate_accounts with the latest definition plus the V2.2 member data, so it repeats the guest handling.
    migrationRel('20261231160000_consolidation_v22_member_data.sql'),
    // MIG-107 (FT-0140) replaces it once more, adding only the bucket list's history.
    migrationRel('20270101000000_bucket_list_history.sql'),
    // FT-0250: a member's export of their own data reads their own count, always with their own id.
    'lib/personal-export/sections/shows.server.ts', 'tests/db/features/personal-export-database.mjs',
    // MIG-137 (V2.3.0) replaces private.consolidate_accounts once more, adding only the Journal's cards and photos.
    migrationRel('20270111000200_journal_switch_and_accounts.sql'),
    // MIG-149 replaces it once more, adding only the Sets of the Night.
    migrationRel('20270114000000_set_of_the_night.sql'),
    // MIG-152 (V2.3.4, FT-0293) replaces set_my_guests with the same rules for a postponed or cancelled show.
    migrationRel('20270120000000_show_lifecycle.sql'), 'tests/db/features/show-lifecycle-database.mjs',
    // The Studio migration (V2.3.5) does the same, adding only the ticket stubs and dream festivals.
    migrationRel('20270121000100_studio_switch_and_accounts.sql'),
    // V2.3.6 (MIG-156, MIG-159): the same joining of two accounts again, with permissions and corrections in it.
    migrationRel('20270122000000_admin_permissions.sql'), migrationRel('20270122000300_corrections.sql'),
    // DR-474 (5): the offline copy lists attendees as the pages do; the digest that stands for it covers the same counts and returns none of them.
    migrationRel('20270127000000_offline_copy_version.sql'), 'tests/offline/offline-version.test.mjs',
    // V2.3.7 (MIG-173, MIG-174): hides the rows of a member who is leaving, and deletes them with the account.
    migrationRel('20270123000200_account_states.sql'), migrationRel('20270123000300_account_deletion.sql'), 'tests/db/features/account-states-database.mjs', 'tests/db/features/account-deletion-database.mjs',
    // MIG-180 takes the time of a guest count away from the Data API: it narrows a right on the table and reads nothing.
    migrationRel('20270125000000_answer_visibility.sql'), 'tests/db/features/answer-visibility-database.mjs',
    // MIG-192 (FT-0412) counts how many members bring guests, for full administrators: a number of answers, never how many guests, whose, or for which show. The benchmark beside it uses made-up members.
    migrationRel('20270129000000_feature_usage.sql'), 'scripts/perf/feature-usage/seed.sql', 'scripts/perf/feature-usage/sources.mjs',
    // One made-up guest count, so that new migrations are tried on a database that holds one.
    'tests/db/existing-data.test.mjs',
    // The files of the later baseline revisions hold the final state of all of the above.
    ...baselinesOf(loadLineages()).slice(1).flatMap(([, l]) => l.files).map(migrationRel),
  ])
  const hits = walk(appRoot)
    .filter((file) => /\.(ts|tsx|mjs|sql)$/.test(file) && !file.includes(`${sep}docs${sep}`))
    .filter((file) => /rsvp_guests|set_my_guests/.test(readFileSync(file, 'utf8')))
    .map((file) => relative(appRoot, file).split(sep).join('/'))
    .filter((file) => !allowed.has(file))
  assert.deepEqual(hits.sort(), [], 'guest counts may be read only where attendees are listed (show-guests.server.ts callers) and nowhere else')
  const readers = walk(appRoot)
    .filter((file) => /\.(ts|tsx)$/.test(file) && /readShowGuests|show-guests\.server/.test(readFileSync(file, 'utf8')))
    .map((file) => relative(appRoot, file).split(sep).join('/')).sort()
  assert.deepEqual(readers, ['app/api/rsvps/[show_id]/route.ts', 'lib/show-guests.server.ts'], 'lib/show-read.ts reads them joined to its RSVPs')
})
