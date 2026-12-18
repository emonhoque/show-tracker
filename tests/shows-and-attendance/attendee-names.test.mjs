// Who is named outside the application (FT-0305, shared with the Discord reminder, FT-0306): how display names become a few
// short names, what the server module and the two routes pass on, and that nothing but names and a count leaves them.
// All data is synthetic. Who is included at all (the member's own opt-out) is enforced in the database and proved in
// tests/db/features/attendance-name-sharing-database.mjs.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const stubs = {
  'server-only': '',
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.attendeeTest.session',
}
registerHooks({ resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context) })

const root = new URL('../../', import.meta.url)
const load = (path) => import(new URL(path, root).href)
const { selectAttendeeNames, unnamedCountLabel, firstName, ATTENDEE_NAME_LIMIT } = await load('lib/attendee-names.ts')
const { readAttendeeNames } = await load('lib/attendee-names.server.ts')
const names = (...list) => selectAttendeeNames(list)

// Test vectors: `input` is the display names of the members who share their name, in RSVP order (members who opted out are never in
// it); `going` is the number of members who are Going in all, opted-out members included (default: the names given); `limit` is
// five unless a row says otherwise. `names` and `more` are the result, `more` is `going` minus the names shown, and `rest` is the
// text after the names (`unnamedCountLabel`; null: nothing). Another
// implementation of these rules (the Discord bot service) copies this table and must reproduce every row.
const VECTORS = [
  { input: [], names: [], more: 0, rest: null },
  { input: [], going: 3, names: [], more: 3, rest: '3 members' },
  { input: [], going: 1, names: [], more: 1, rest: '1 member' },
  { input: ['Avery Stone'], names: ['Avery'], more: 0, rest: null },
  { input: ['Avery Stone', 'Bea Lindqvist', 'Cal Okafor'], names: ['Avery', 'Bea', 'Cal'], more: 0, rest: null },
  { input: ['Avery Stone', 'Bea Lindqvist', 'Cal Okafor'], going: 6, names: ['Avery', 'Bea', 'Cal'], more: 3, rest: '+3 more' },
  { input: ['A One', 'B Two', 'C Three', 'D Four', 'E Five'], names: ['A', 'B', 'C', 'D', 'E'], more: 0, rest: null },
  { input: ['A One', 'B Two', 'C Three', 'D Four', 'E Five'], going: 6, names: ['A', 'B', 'C', 'D', 'E'], more: 1, rest: '+1 more' },
  { input: ['A One', 'B Two', 'C Three', 'D Four', 'E Five', 'F Six', 'G Seven'], names: ['A', 'B', 'C', 'D', 'E'], more: 2, rest: '+2 more' },
  { input: ['A One', 'B Two', 'C Three', 'D Four', 'E Five', 'F Six', 'G Seven'], going: 9, names: ['A', 'B', 'C', 'D', 'E'], more: 4, rest: '+4 more' },
  { input: ['A', 'B', 'C'], limit: 2, names: ['A', 'B'], more: 1, rest: '+1 more' },
  { input: ['Avery Stone', 'Bea Lindqvist'], going: 1, names: ['Avery', 'Bea'], more: 0, rest: null },
  { input: ['Zed Last', 'Amy First'], names: ['Zed', 'Amy'], more: 0, rest: null },
  { input: ['  Marlow   Vance ', 'Cher', '   ', ''], going: 4, names: ['Marlow', 'Cher'], more: 2, rest: '+2 more' },
  { input: ['Alex Morgan', 'Bea Lindqvist', 'Alex Reyes'], names: ['Alex M.', 'Bea', 'Alex R.'], more: 0, rest: null },
  { input: ['Alex Morgan', 'Alex Miller'], names: ['Alex Mo.', 'Alex Mi.'], more: 0, rest: null },
  { input: ['Alex', 'Alex Morgan'], names: ['Alex', 'Alex M.'], more: 0, rest: null },
  { input: ['alex Morgan', 'ALEX Reyes'], names: ['alex M.', 'ALEX R.'], more: 0, rest: null },
  { input: ['Alex Morgan', 'Alex Morgan Lee'], names: ['Alex Morgan', 'Alex Morgan L.'], more: 0, rest: null },
  { input: ['Zoë Ng', 'Zoë Nguyen'], names: ['Zoë Ng', 'Zoë Ngu.'], more: 0, rest: null },
  { input: ['Alex Morgan', 'Bea', 'Cal', 'Dee', 'Eli', 'Alex Reyes'], names: ['Alex', 'Bea', 'Cal', 'Dee', 'Eli'], more: 1, rest: '+1 more' },
  { input: ['Alex Morgan', 'Alex Morgan', 'Bea Lin'], names: ['Alex Morgan', 'Alex Morgan', 'Bea'], more: 0, rest: null },
  { input: ['José Álvarez', 'Zoë Ng', '李 小龍', 'Дарья Иванова'], names: ['José', 'Zoë', '李', 'Дарья'], more: 0, rest: null },
  { input: ['Maximiliano-Featherstonehaugh-Montgomery Smith'], names: ['Maximiliano-Featherstonehau…'], more: 0, rest: null },
]

test('test vectors: the rules every consumer must reproduce', () => {
  for (const { input, going, limit, names: expected, more, rest } of VECTORS) {
    const selection = selectAttendeeNames(input, going, limit)
    assert.deepEqual(selection, { names: expected, more }, JSON.stringify({ input, going, limit }))
    assert.equal(unnamedCountLabel(selection), rest, JSON.stringify({ input, going, limit }))
  }
})

test('first names, up to five, in the order given, then a count of the rest', () => {
  assert.equal(ATTENDEE_NAME_LIMIT, 5)
  assert.deepEqual(names('Avery Stone', 'Bea Lindqvist', 'Cal Okafor'), { names: ['Avery', 'Bea', 'Cal'], more: 0 })
  assert.deepEqual(names('A One', 'B Two', 'C Three', 'D Four', 'E Five'), { names: ['A', 'B', 'C', 'D', 'E'], more: 0 }, 'exactly five: no count')
  assert.deepEqual(names('A One', 'B Two', 'C Three', 'D Four', 'E Five', 'F Six', 'G Seven'), { names: ['A', 'B', 'C', 'D', 'E'], more: 2 })
  assert.deepEqual(selectAttendeeNames([], 0, 5), { names: [], more: 0 })
  assert.deepEqual(selectAttendeeNames(['A', 'B', 'C'], 3, 2), { names: ['A', 'B'], more: 1 }, 'the limit is a parameter, five by default')
})

test('members who opted out are counted in "+N more" and never named', () => {
  // Three share their name, two more are Going and opted out: the two are anonymous members in the count.
  assert.deepEqual(selectAttendeeNames(['Avery Stone', 'Bea Lindqvist', 'Cal Okafor'], 5), { names: ['Avery', 'Bea', 'Cal'], more: 2 })
  assert.deepEqual(selectAttendeeNames([], 4), { names: [], more: 4 }, 'everyone opted out: a count, no names')
  assert.deepEqual(selectAttendeeNames(['A One', 'B Two', 'C Three', 'D Four', 'E Five', 'F Six'], 8), { names: ['A', 'B', 'C', 'D', 'E'], more: 3 }, 'one unnamed sharer and two opt-outs')
  assert.equal(selectAttendeeNames(['A One'], -3).more, 0, 'never negative')
  assert.equal(selectAttendeeNames(['A One'], Number.NaN).more, 0, 'an unusable count falls back to the names')
})

test('the order is kept: nobody is moved by their name, and a hidden member is counted after the named', () => {
  assert.deepEqual(names('Zed Last', 'Amy First').names, ['Zed', 'Amy'])
})

test('a single display name is one first name; spacing, control characters and empty names are tidied away', () => {
  assert.equal(firstName('  Marlow   Vance '), 'Marlow')
  assert.equal(firstName('Cher'), 'Cher')
  assert.equal(firstName('   '), '')
  assert.deepEqual(names('  Dee\u0000   Park ', '', '   ', 'Eli​ Ford'), { names: ['Dee', 'Eli'], more: 2 }, 'empty names are skipped but still count as members who are Going')
})

test('first names that match get only as much of the rest of the name as tells them apart', () => {
  assert.deepEqual(names('Alex Morgan', 'Bea Lindqvist', 'Alex Reyes').names, ['Alex M.', 'Bea', 'Alex R.'])
  assert.deepEqual(names('Alex Morgan', 'Alex Miller').names, ['Alex Mo.', 'Alex Mi.'], 'the next letters, until they differ')
  assert.deepEqual(names('Alex', 'Alex Morgan').names, ['Alex', 'Alex M.'], 'a one-word name against a longer one')
  assert.deepEqual(names('alex Morgan', 'ALEX Reyes').names, ['alex M.', 'ALEX R.'], 'case does not tell first names apart')
  assert.deepEqual(names('Alex Morgan', 'Alex Morgan Lee').names, ['Alex Morgan', 'Alex Morgan L.'], 'one name inside another')
  // Only the members who are named count: a match with someone hidden behind "+N more" does not lengthen a name.
  assert.deepEqual(names('Alex Morgan', 'Bea', 'Cal', 'Dee', 'Eli', 'Alex Reyes'), { names: ['Alex', 'Bea', 'Cal', 'Dee', 'Eli'], more: 1 })
})

test('two members with the same whole name stay two names: nobody is merged or hidden', () => {
  assert.deepEqual(names('Alex Morgan', 'Alex Morgan', 'Bea Lin').names, ['Alex Morgan', 'Alex Morgan', 'Bea'])
  assert.deepEqual(names('Sam', 'Sam').names, ['Sam', 'Sam'])
})

test('a very long name is shortened with an ellipsis, so one name cannot take the line', () => {
  const [long] = names('Maximiliano-Featherstonehaugh-Montgomery Smith').names
  assert.ok(Array.from(long).length <= 28 && long.endsWith('…'), long)
})

test('letters of any script survive, and a name is cut between whole characters', () => {
  assert.deepEqual(names('José Álvarez', 'Zoë Ng', '李 小龍', 'Дарья Иванова').names, ['José', 'Zoë', '李', 'Дарья'])
  assert.deepEqual(names('Zoë Ng', 'Zoë Nguyen').names, ['Zoë Ng', 'Zoë Ngu.'])
})

// -- The server module ----------------------------------------------------------------------------------------------------
const rpcReturning = (result) => {
  const calls = []
  return { calls, supabase: { rpc: async (name, args) => { calls.push([name, args]); return result } } }
}

test('the server module asks the database for one show and shortens what comes back', async () => {
  const { calls, supabase } = rpcReturning({ data: [{ going_count: 5, shared_names: ['Avery Stone', 'Avery Reyes', 'Bea Lin'] }], error: null })
  assert.deepEqual(await readAttendeeNames(supabase, 'show-1'), { names: ['Avery S.', 'Avery R.', 'Bea'], more: 2 }, 'two Going members are not named')
  assert.deepEqual(calls, [['show_attendee_summary', { p_show_id: 'show-1' }]], 'one call, one show, no member identifier')
})

test('the server module returns null when the read fails or answers something else', async () => {
  assert.equal(await readAttendeeNames(rpcReturning({ data: null, error: { message: 'boom' } }).supabase, 's'), null)
  assert.equal(await readAttendeeNames(rpcReturning({ data: { not: 'a list' }, error: null }).supabase, 's'), null)
  assert.equal(await readAttendeeNames(rpcReturning({ data: [], error: null }).supabase, 's'), null)
  assert.equal(await readAttendeeNames(rpcReturning({ data: [{ going_count: 'x', shared_names: [] }], error: null }).supabase, 's'), null)
  assert.deepEqual(await readAttendeeNames(rpcReturning({ data: [{ going_count: 3, shared_names: [null, 7] }], error: null }).supabase, 's'), { names: [], more: 3 })
})

// -- The route ------------------------------------------------------------------------------------------------------------
const SHOW = '10000000-0000-4000-8000-000000000001'
const MEMBER = '20000000-0000-4000-8000-000000000002'
const namesRoute = await load('app/api/shows/[id]/attendee-names/route.ts')
const askNames = (id = SHOW) => namesRoute.GET(new Request(`http://localhost/api/shows/${id}/attendee-names`), { params: Promise.resolve({ id }) })
const as = (session) => { globalThis.attendeeTest = { session } }

test('route: a signed-out visitor and a malformed show id are refused before anything is read', async () => {
  const rpc = rpcReturning({ data: [], error: null })
  as({ supabase: rpc.supabase, user: null })
  assert.equal((await askNames()).status, 401)
  as({ supabase: rpc.supabase, user: { id: MEMBER } })
  assert.equal((await askNames('not-a-uuid')).status, 400)
  assert.deepEqual(rpc.calls, [])
})

test('route: only names and a count leave it, uncached, whatever the database sends back', async () => {
  const secret = 'PRIVATE-SENTINEL'
  const rpc = rpcReturning({ data: [{ going_count: 4, shared_names: ['Avery Stone', 'Bea Lin'], user_id: secret, share_attendance_names: false, email: secret }], error: null })
  as({ supabase: rpc.supabase, user: { id: MEMBER } })
  const response = await askNames()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const body = await response.json()
  assert.deepEqual(body, { names: ['Avery', 'Bea'], more: 2 })
  assert.doesNotMatch(JSON.stringify(body), new RegExp(secret))
})

test('route: a failed read is a 503 with no names', async () => {
  as({ supabase: rpcReturning({ data: null, error: { message: 'boom' } }).supabase, user: { id: MEMBER } })
  const originalError = console.error
  console.error = () => {}
  try {
    const response = await askNames()
    assert.equal(response.status, 503)
    assert.deepEqual(Object.keys(await response.json()), ['error'])
  } finally { console.error = originalError }
})

// -- The preference route -------------------------------------------------------------------------------------------------
const preferenceRoute = await load('app/api/profile/attendance-name-sharing/route.ts')
const patch = (body) => preferenceRoute.PATCH(new Request('http://localhost/api/profile/attendance-name-sharing', { method: 'PATCH', body: typeof body === 'string' ? body : JSON.stringify(body) }))

test('preference route: reads the caller\'s own row, and a missing row means the name is included', async () => {
  const reads = []
  const table = (row, error = null) => ({ from: (name) => ({ select: (columns) => ({ eq: (column, value) => ({ maybeSingle: async () => { reads.push([name, columns, column, value]); return { data: row, error } } }) }) }) })
  as({ supabase: table(null), user: { id: MEMBER } })
  assert.deepEqual(await (await preferenceRoute.GET()).json(), { share_attendance_names: true })
  as({ supabase: table({ share_attendance_names: false }), user: { id: MEMBER } })
  assert.deepEqual(await (await preferenceRoute.GET()).json(), { share_attendance_names: false })
  assert.deepEqual(reads.at(-1), ['member_preferences', 'share_attendance_names', 'user_id', MEMBER], 'only the session\'s own row')
  as({ supabase: table(null), user: null })
  assert.equal((await preferenceRoute.GET()).status, 401)
  const originalError = console.error
  console.error = () => {}
  try {
    as({ supabase: table(null, { message: 'boom' }), user: { id: MEMBER } })
    assert.equal((await preferenceRoute.GET()).status, 503, 'an unreadable preference is not read as "included"')
  } finally { console.error = originalError }
})

test('preference route: saving goes through the save function, takes one boolean, and refuses anything else', async () => {
  const rpc = rpcReturning({ data: false, error: null })
  as({ supabase: rpc.supabase, user: { id: MEMBER } })
  assert.deepEqual(await (await patch({ share_attendance_names: false })).json(), { share_attendance_names: false })
  assert.deepEqual(rpc.calls, [['set_my_attendance_name_sharing', { p_share: false }]])
  for (const bad of [{}, { share_attendance_names: 'no' }, { share_attendance_names: false, user_id: MEMBER }, '{broken', null]) {
    assert.equal((await patch(bad)).status, 400, JSON.stringify(bad))
  }
  assert.equal(rpc.calls.length, 1, 'refused input never reaches the database')
  as({ supabase: rpc.supabase, user: null })
  assert.equal((await patch({ share_attendance_names: true })).status, 401)
})
