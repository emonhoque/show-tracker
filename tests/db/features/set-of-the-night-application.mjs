// FT-0391 through the application on PostgreSQL: the show page's Set of the Night route reads the sets a member may choose
// from their own attendance sheet, saves and removes a pick, refuses what the database refuses with the member's words, shows others'
// current picks in lineup order with names, and leaves every attendance figure (Home, the member profile, Recap) exactly as it was.
// Requests are translated to SQL (not PostgREST); grants, row level security and functions are real. All data is synthetic.
import assert from 'node:assert/strict'
import './badge-permissions.mjs' // registers the session and admin client hooks used below
import { pgliteApi } from '../../helpers/database/pglite-api.mjs'

const id = (n) => `f3920000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ALEX = id(1), BEA = id(2), CY = id(3)
const NIGHT = id(101), DAY = id(102), SERIES = id(201), EXCISION = id(301)

export async function setOfTheNightApplicationChecks(db, ok) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  for (const [i, user] of [ALEX, BEA, CY].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`sotn-app${i}@example.test`, `sotn-app${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)", [user, `sotn-app${i}@example.test`, JSON.stringify({ invite_token: `sotn-app${i}`, display_name: ['Alex', 'Bea', 'Cy'][i] })])
  }
  await db.query("insert into artists(id, artist_name, is_active) values ($1, 'Ex Cision', false)", [EXCISION])
  await db.query("insert into show_series(id, name, slug, type) values ($1, 'App Fest', 'app-fest', 'festival')", [SERIES])
  await db.query(`insert into shows(id, title, date_time, time_local, venue, city, series_id) values
    ($1, 'Club Night', now() - interval '40 days', '21:00', 'Hall', 'City', null), ($2, 'App Fest Day', now() - interval '5 days', '14:00', 'Field', 'City', $3)`, [NIGHT, DAY, SERIES])
  const lineup = async (show, acts) => {
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${ALEX}', false)`)
    try {
      const revision = (await q('select lineup_revision r from shows where id = $1', [show]))[0].r
      await db.query('select public.set_show_lineup($1, $2, $3)', [show, JSON.stringify(acts), revision])
    } finally { await db.exec('reset role') }
  }
  const NIGHT_ACTS = [
    { name: 'Opener', position: 'Local', b2b_group: null },
    { name: 'Ex Cision', position: 'Headliner', artist_id: EXCISION, b2b_group: null },
    { name: 'Ex Cision', position: 'Headliner', artist_id: EXCISION, set_tag: 'Detox', b2b_group: null },
    { name: 'Pair One', position: 'Support', b2b_group: 1 },
    { name: 'Pair Two', position: 'Support', b2b_group: 1 },
  ]
  await lineup(NIGHT, NIGHT_ACTS)
  await lineup(DAY, [{ name: 'Day Headliner', position: 'Headliner' }])
  for (const [user, show] of [[ALEX, NIGHT], [CY, NIGHT], [ALEX, DAY]]) await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show, user])
  const entries = await q('select id, billed_name, set_tag from show_lineup where show_id = $1 order by slot', [NIGHT])
  const [opener, main, detox, pairOne, pairTwo] = entries

  const api = pgliteApi(db, { cap: 50 })
  globalThis.permissionEvaluations = new Set()
  const signIn = (user) => { globalThis.permissionSession = { user: user ? { id: user } : null, supabase: api.client(user ? 'authenticated' : 'anon', user) } }
  globalThis.permissionAdmin = api.client('service_role', null)
  const { NextRequest } = await import('next/server.js')
  const route = await import('../../../app/api/shows/[id]/set-of-the-night/route.ts')
  const { GET: recap } = await import('../../../app/api/recap/route.ts')
  const { fetchAttendance } = await import('../../../lib/dashboard/queries.ts')
  const { readMemberProfile } = await import('../../../lib/member-profile-read.ts')
  const params = (show) => ({ params: Promise.resolve({ id: show }) })
  const request = (method = 'GET', body) => new NextRequest('http://localhost/x', body === undefined ? { method } : { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
  const read = async (response) => ({ status: response.status, body: await response.json(), cache: response.headers.get('cache-control') })
  const get = async (show = NIGHT) => read(await route.GET(request(), params(show)))
  const put = async (body, show = NIGHT) => read(await route.PUT(request('PUT', body), params(show)))
  const del = async (show = NIGHT) => read(await route.DELETE(request('DELETE'), params(show)))
  const names = (board) => board.picks.map((row) => `${row.set.artists.join('+')}${row.set.tag ? `(${row.set.tag})` : ''}:${row.members.map((m) => `${m.name}${m.you ? '*' : ''}`).join(',')}`)
  const figures = async () => {
    signIn(ALEX)
    const supabase = globalThis.permissionSession.supabase
    const home = await fetchAttendance(supabase, ALEX, new Date())
    const profile = await readMemberProfile(supabase, ALEX)
    const year = new Date().getUTCFullYear()
    const recapped = (await read(await recap(new NextRequest(`http://localhost/api/recap?year=${year}`)))).body
    return JSON.stringify({ home: home.thisYear, all: home.allTime ?? null, profile: profile.stats, recap: recapped.personal })
  }

  const logs = []
  const originalError = console.error
  console.error = (...args) => logs.push(args)
  try {
    const before = await figures()

    signIn(ALEX)
    const first = await get()
    assert.equal(first.status, 200)
    assert.match(first.cache, /private, no-store/)
    assert.deepEqual([first.body.eligible, first.body.mine, first.body.picks], [true, null, []])
    assert.deepEqual(first.body.choices.map((set) => [set.artists.join(' + '), set.tag, set.b2b, set.entryIds.length]), [
      ['Opener', null, false, 1], ['Ex Cision', null, false, 1], ['Ex Cision', 'Detox', false, 1], ['Pair One + Pair Two', null, true, 2],
    ])
    ok('the sets a member may choose are those of Artists Seen: a back-to-back set is one, a Detox set is its own, nothing chosen yet', true)

    assert.equal(first.body.lineupRevision, (await q('select lineup_revision r from shows where id = $1', [NIGHT]))[0].r)
    const pair = first.body.choices.find((set) => set.b2b)
    const chosen = await put({ entryIds: pair.entryIds })
    assert.equal(chosen.status, 200, JSON.stringify(chosen.body))
    assert.deepEqual([chosen.body.mine.state, chosen.body.mine.label, chosen.body.mine.set.key], ['current', 'Pair One b2b Pair Two', pair.key])
    assert.deepEqual(names(chosen.body), ['Pair One+Pair Two:Alex*'])
    signIn(CY)
    const detoxSet = (await get()).body.choices.find((set) => set.tag === 'Detox')
    const cy = await put({ entryIds: detoxSet.entryIds })
    assert.deepEqual(names(cy.body), ['Ex Cision(Detox):Cy*', 'Pair One+Pair Two:Alex'], 'in lineup order, whoever chose first')
    ok('choosing a set answers with the board: the member\'s own pick and every current pick in lineup order, with names', true)

    signIn(BEA)
    const bea = await get()
    assert.deepEqual([bea.status, bea.body.eligible, bea.body.choices, bea.body.mine], [200, false, [], null])
    assert.deepEqual(names(bea.body), ['Ex Cision(Detox):Cy', 'Pair One+Pair Two:Alex'])
    const refused = await put({ entryIds: [opener.id] })
    assert.deepEqual([refused.status, refused.body.reason], [403, 'not_attended'])
    const removedNothing = await del()
    assert.equal(removedNothing.status, 200)
    signIn(ALEX)
    assert.deepEqual(names((await get()).body), ['Ex Cision(Detox):Cy', 'Pair One+Pair Two:Alex*'], 'another member removed nothing of anyone else')
    ok('a signed-in member who did not go sees the picks, cannot choose, and cannot touch anyone else\'s', true)

    signIn(ALEX)
    const malformed = await Promise.all([put({ entryIds: pair.entryIds, member: CY }), put({ entryIds: [] }), put({ entryIds: ['not-a-uuid'] }), put(null), read(await route.GET(request(), params('nope')))])
    assert.deepEqual(malformed.map((answer) => answer.status), [400, 400, 400, 400, 400])
    const partial = await put({ entryIds: [pairOne.id] })
    assert.deepEqual([partial.status, partial.body.reason], [409, 'lineup'])
    ok('a request that names another member, no set, a part of a back-to-back set or a malformed id is refused', true)

    signIn(null)
    const anonymous = await Promise.all([get(), put({ entryIds: [opener.id] }), del()])
    assert.deepEqual(anonymous.map((answer) => answer.status), [401, 401, 401])
    assert.ok(anonymous.every((answer) => !JSON.stringify(answer.body).includes('Pair One')))
    ok('a signed-out request gets nothing and changes nothing', true)

    assert.equal(await figures(), before)
    ok('Home, the member profile and Recap report exactly the same figures after picks were chosen, changed and refused', true)

    // Alex unticks the pair in Artists Seen: the pick is theirs alone until it is ticked again, and the pair is no longer a choice.
    await db.query('insert into show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 1)', [ALEX, NIGHT])
    await db.query('insert into show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3), ($1, $2, $4)', [ALEX, NIGHT, opener.id, main.id])
    signIn(ALEX)
    const unseen = (await get()).body
    assert.deepEqual([unseen.mine.state, unseen.choices.map((set) => set.artists.join('+'))], ['not_seen', ['Opener', 'Ex Cision']])
    assert.deepEqual(names(unseen), ['Ex Cision(Detox):Cy'])
    const notSeen = await put({ entryIds: [detox.id] })
    assert.deepEqual([notSeen.status, notSeen.body.reason, notSeen.body.error], [403, 'not_seen', 'Only a set you saw can be your Set of the Night. Tick it in Artists Seen first.'])
    await db.query('delete from show_attendance_selections where user_id = $1 and show_id = $2', [ALEX, NIGHT])
    ok('an unticked set: the pick is the member\'s alone, marked not seen, and a set they did not see is refused in their words', true)

    // The pair is split: Alex's pick is not moved to either artist.
    await lineup(NIGHT, (await q('select id, billed_name, billing, artist_id, set_tag from show_lineup where show_id = $1 order by slot', [NIGHT]))
      .map((row) => ({ entry_id: row.id, name: row.billed_name, position: row.billing, artist_id: row.artist_id, set_tag: row.set_tag, b2b_group: null })))
    const split = (await get()).body
    assert.deepEqual([split.mine.state, split.mine.set, split.mine.label], ['lineup_changed', null, 'Pair One b2b Pair Two'])
    assert.deepEqual(names(split), ['Ex Cision(Detox):Cy'])
    assert.equal(split.lineupRevision, first.body.lineupRevision + 1, 'the board says which lineup it is for: grouping alone is a new one')
    assert.equal(split.choices.length, 5, 'each artist of the former pair is now a set of its own')
    ok('a back-to-back set split by a lineup edit: the pick keeps how it read, is shown to nobody else, and is moved nowhere', true)

    const changed = await put({ entryIds: [pairTwo.id] })
    assert.deepEqual([changed.status, changed.body.mine.state, names(changed.body)], [200, 'current', ['Ex Cision(Detox):Cy', 'Pair Two:Alex*']])
    // The chosen set leaves the lineup: gone, not changed.
    const whole = await q('select id, billed_name, billing, artist_id, set_tag from show_lineup where show_id = $1 order by slot', [NIGHT])
    const acts = (list) => list.map((row) => ({ entry_id: row.id, name: row.billed_name, position: row.billing, artist_id: row.artist_id, set_tag: row.set_tag, b2b_group: null }))
    await lineup(NIGHT, acts(whole.filter((row) => row.id !== pairTwo.id)))
    const gone = (await get()).body
    assert.deepEqual([gone.mine.state, gone.mine.set, gone.mine.label, names(gone)], ['removed', null, 'Pair Two', ['Ex Cision(Detox):Cy']])
    ok('a pick whose set left the lineup is told apart from one whose set changed, and is still shown to nobody else', true)
    const removed = await del()
    assert.deepEqual([removed.status, removed.body.mine, names(removed.body)], [200, null, ['Ex Cision(Detox):Cy']])
    ok('a dormant pick is replaced by choosing again, and removed', true)

    // A festival day has its own pick, beside the club night's.
    const day = (await get(DAY)).body
    const dayPick = await put({ entryIds: day.choices[0].entryIds }, DAY)
    assert.deepEqual([dayPick.status, names(dayPick.body)], [200, ['Day Headliner:Alex*']])
    await db.query('update shows set recycled_at = now() where id = $1', [DAY])
    const binned = await Promise.all([get(DAY), put({ entryIds: day.choices[0].entryIds }, DAY), del(DAY)])
    assert.deepEqual(binned.map((answer) => answer.status), [404, 404, 404])
    await db.query('update shows set recycled_at = null where id = $1', [DAY])
    assert.deepEqual(names((await get(DAY)).body), ['Day Headliner:Alex*'], 'restored with the show')
    ok('a festival day has its own pick; in the recycling bin the show is not found, and its pick comes back with it', true)

    assert.deepEqual(logs.filter((args) => /Set of the Night/.test(String(args[0]))), [], 'nothing failed on the way')
  } catch (error) {
    ok('Set of the Night through the application', false, error.stack ?? error.message)
  } finally {
    console.error = originalError
    delete globalThis.permissionSession; delete globalThis.permissionAdmin; delete globalThis.permissionEvaluations
  }
}
