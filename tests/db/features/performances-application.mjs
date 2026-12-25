// V2.1 Task 6 through the application on PostgreSQL: every place that counts shows, sets and artists reads one fixture (a back-to-back
// set, an artist's second "Detox" set, a festival edition), the attendance sheet lists sets with the member's planned picks, and the
// optional post-show review (Home prompts, Confirm, Not now) never changes attendance. Requests are translated to SQL (not
// PostgREST); grants, row level security, functions and transactions are real. All data is synthetic.
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import './badge-permissions.mjs' // registers the session, admin client and badge-evaluation hooks used below
import { pgliteApi } from '../../helpers/database/pglite-api.mjs'

const ALEX = 'e0000000-0000-4000-8000-000000000001'
const BEA = 'e0000000-0000-4000-8000-000000000002'
const artist = (n) => `e1000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const show = (n) => `e2000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const SERIES = 'e3000000-0000-4000-8000-000000000001'
const NOW = new Date('2026-06-15T16:00:00Z')

export async function performanceApplicationChecks(db, ok) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  for (const [i, id] of [ALEX, BEA].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`perf${i}@example.test`, `perf${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)", [id, `perf${i}@example.test`, JSON.stringify({ invite_token: `perf${i}`, display_name: `Perf ${i}` })])
  }
  for (const [n, name] of [[1, 'Ex Cision'], [2, 'Pair One'], [3, 'Pair Two'], [4, 'Opener']]) {
    await db.query('insert into artists(id, artist_name, is_active) values ($1, $2, false)', [artist(n), name])
  }
  await db.query("insert into show_series(id, name, slug, type) values ($1, 'Synthetic Fest', 'synthetic-fest', 'festival')", [SERIES])

  // [show, date, series, lineup]. 1: club night with a main set, a Detox set and a back-to-back pair. 2-4: a festival edition.
  // 5: last night's show (its companion has closed). 6: far in the future (the database clock is real, so it must be past neither clock).
  const nights = [
    [1, '2026-03-11T01:00:00Z', null, [
      { name: 'Opener', position: 'Local', artist_id: artist(4) },
      { name: 'Ex Cision', position: 'Headliner', artist_id: artist(1) },
      { name: 'Ex Cision', position: 'Headliner', artist_id: artist(1), set_tag: 'Detox' },
      { name: 'Pair One', position: 'Support', artist_id: artist(2), b2b_group: 1 },
      { name: 'Pair Two', position: 'Support', artist_id: artist(3), b2b_group: 1 },
    ]],
    [2, '2026-06-05T19:00:00Z', SERIES, [{ name: 'Pair Two', position: 'Headliner', artist_id: artist(3) }]],
    [3, '2026-06-06T19:00:00Z', SERIES, [{ name: 'Ex Cision', position: 'Headliner', artist_id: artist(1) }, { name: 'Pair One', position: 'Support', artist_id: artist(2) }]],
    [4, '2026-06-07T19:00:00Z', SERIES, [{ name: 'Pair Two', position: 'Headliner', artist_id: artist(3) }]],
    [5, '2026-06-15T01:00:00Z', null, [{ name: 'Opener', position: 'Headliner', artist_id: artist(4) }]],
    [6, '2030-07-20T01:00:00Z', null, [{ name: 'Ex Cision', position: 'Headliner', artist_id: artist(1) }]],
  ]
  for (const [n, when, series, acts] of nights) {
    await db.query('insert into shows(id, title, date_time, time_local, venue, city, series_id) values ($1, $2, $3, $4, $5, $6, $7)', [show(n), `Fixture ${n}`, when, '21:00', 'Hall', 'City', series])
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${ALEX}', false)`)
    try {
      await db.query('select public.set_show_lineup($1, $2)', [show(n), JSON.stringify(acts)])
    } finally { await db.exec('reset role') }
  }
  // Alex goes to 1, the last two festival days, 5 and 6 (not yet); Bea to the first festival day.
  for (const n of [1, 3, 4, 5, 6]) await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(n), ALEX])
  await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(2), BEA])
  const entries = async (n) => q('select id, billed_name, set_tag, b2b_group from show_lineup where show_id = $1 order by slot', [show(n)])
  const one = await entries(1)

  const api = pgliteApi(db, { cap: 50 })
  globalThis.permissionEvaluations = new Set()
  const drain = async () => {
    while (globalThis.permissionEvaluations.size) await Promise.allSettled([...globalThis.permissionEvaluations])
    await api.idle()
  }
  const signIn = (id) => { globalThis.permissionSession = { user: id ? { id } : null, supabase: api.client('authenticated', id) } }
  globalThis.permissionAdmin = api.client('service_role', null)
  signIn(ALEX)

  const { NextRequest } = await import('next/server.js')
  const sheetRoute = await import('../../../app/api/shows/[id]/attendance/route.ts')
  const { POST: reviewRoute } = await import('../../../app/api/shows/[id]/attendance/review/route.ts')
  const { GET: recap } = await import('../../../app/api/recap/route.ts')
  const { GET: artistRoute } = await import('../../../app/api/artists/[id]/route.ts')
  const { fetchAttendance } = await import('../../../lib/dashboard/queries.ts')
  const { readMemberProfile } = await import('../../../lib/member-profile-read.ts')
  const { fetchReviewPrompts } = await import('../../../lib/attendance-review/read.ts')
  const { evaluateAndUnlockBadges } = await import('../../../lib/badges.ts')

  const params = (id) => ({ params: Promise.resolve({ id }) })
  const request = (path, method = 'GET', body) => new NextRequest(`http://localhost${path}`, body === undefined ? { method } : { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
  const read = async (response) => { const body = await response.json(); await drain(); return { status: response.status, body } }
  const getSheet = async (n) => read(await sheetRoute.GET(request('/x'), params(show(n))))
  const put = async (n, body) => read(await sheetRoute.PUT(request('/x', 'PUT', body), params(show(n))))
  const review = async (n, status) => read(await reviewRoute(request('/x', 'POST', { status }), params(show(n))))

  /** The set figures as each surface reports them. */
  const figures = async () => {
    signIn(ALEX)
    const home = await fetchAttendance(globalThis.permissionSession.supabase, ALEX, NOW)
    const profile = await readMemberProfile(globalThis.permissionSession.supabase, ALEX)
    const recapped = (await read(await recap(request('/api/recap?year=2026')))).body
    const pick = ({ pastShows, shows, totalShows, uniqueArtists, sets, b2bSets, specialtySets, repeatSets, festivalDays }) =>
      ({ shows: pastShows ?? shows ?? totalShows, uniqueArtists, sets, b2bSets, specialtySets, repeatSets, festivalDays })
    const mine = profile.stats.byYear[2026]
    return {
      home: pick(home.thisYear),
      // The profile shows no festival days, so it does not read which shows belong to a festival.
      profile: { ...pick(mine), festivalDays: home.thisYear.festivalDays },
      recap: pick({ totalShows: recapped.personal.totalShows, uniqueArtists: recapped.personal.artists.unique.total, ...recapped.personal.sets }),
    }
  }

  const logs = []
  const originalError = console.error
  console.error = (...args) => logs.push(args)
  const engineNow = Date.now
  mock.timers.enable({ apis: ['Date'], now: NOW })
  Date.now = engineNow
  try {
    await evaluateAndUnlockBadges(ALEX)
    await drain()

    // -- Default: one show is one show, however many sets it has ---------------------------------------------------------
    // Attended and started: 1, 3, 4, 5 (6 has not happened). Sets: 4 + 2 + 1 + 1 = 8; Opener, Ex Cision, Pair One, Pair Two = 4 artists.
    const expected = { shows: 4, uniqueArtists: 4, sets: 8, b2bSets: 1, specialtySets: 1, repeatSets: 1, festivalDays: 2 }
    const start = await figures()
    assert.deepEqual(start, { home: expected, profile: expected, recap: expected })
    ok('Home, the member profile and Recap agree: four shows, eight sets, one back-to-back, one Detox, one repeat, two festival days', true)

    // -- The sheet lists sets, with the member's plans as hints only ------------------------------------------------------
    const detox = one.find((row) => row.set_tag === 'Detox')
    const unplanned = (await getSheet(1)).body
    assert.equal(unplanned.review, null)
    assert.deepEqual(unplanned.performances.map((p) => [p.artists.join(' + '), p.tag, p.b2b, p.entryIds.length, p.selected, p.planned]), [
      ['Opener', null, false, 1, true, false], ['Ex Cision', null, false, 1, true, false], ['Ex Cision', 'Detox', false, 1, true, false], ['Pair One + Pair Two', null, true, 2, true, false],
    ])
    assert.equal(unplanned.artists.length, 4, 'the artist list is unchanged for existing callers: an artist per entry group')
    await db.query("insert into show_schedule_items(id, show_id, kind, label, entry_id, stage, starts_at) values ('e4000000-0000-4000-8000-000000000001', $1, 'set', 'Ex Cision', $2, 'Main', '2026-03-11T04:00:00Z')", [show(1), detox.id])
    await db.query("insert into companion_set_picks(user_id, item_id) values ($1, 'e4000000-0000-4000-8000-000000000001')", [ALEX])
    const planned = (await getSheet(1)).body.performances.find((p) => p.tag === 'Detox')
    assert.deepEqual([planned.planned, planned.stage, new Date(planned.startsAt).toISOString()], [true, 'Main', '2026-03-11T04:00:00.000Z'])
    assert.deepEqual(await figures(), { home: expected, profile: expected, recap: expected }, 'a planned set changes no figure')
    ok('the sheet lists sets (a joint set is one row, a second set its own); a planned set is a hint and changes no figure', true)

    // -- A selection counts sets, never shows ------------------------------------------------------------------------------
    const sheet = (await getSheet(1)).body
    const choice = { custom: true, entryIds: [detox.id], lineupRevision: sheet.lineupRevision, stateVersion: sheet.stateVersion }
    // The retention policy is unchanged: a selection that no longer supports an earned badge is refused until the member accepts that.
    const refused = await put(1, { ...choice, acknowledged: [] })
    assert.deepEqual([refused.status, refused.body.reason, refused.body.badges.map((b) => b.key)], [409, 'badges', ['moved_up']])
    const saved = await put(1, { ...choice, acknowledged: refused.body.badges.map(({ key, scope_year }) => ({ key, scope_year })), confirmation: refused.body.confirmation })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    // Show 1 now counts only the Detox set: 1 + 2 + 1 + 1 = 5 sets, no back-to-back, no repeat. Shows and artists are unchanged.
    const after = { shows: 4, uniqueArtists: 4, sets: 5, b2bSets: 0, specialtySets: 1, repeatSets: 0, festivalDays: 2 }
    assert.deepEqual(await figures(), { home: after, profile: after, recap: after })
    ok('after choosing only the Detox set: five sets, no back-to-back, no repeat; shows, festival days and artists do not change', true)

    // -- The artist page ---------------------------------------------------------------------------------------------------
    signIn(ALEX)
    const page = await read(await artistRoute(request(`/api/artists/${artist(1)}`), params(artist(1))))
    assert.equal(page.status, 200)
    assert.deepEqual(page.body.stats.personal.sets, { shows: 2, sets: 2, b2bSets: 0, tags: [{ tag: 'Detox', count: 1 }] }, 'Detox on show 1 and the festival set')
    const pair = await read(await artistRoute(request(`/api/artists/${artist(2)}`), params(artist(2))))
    assert.deepEqual([pair.body.stats.personal.sets.shows, pair.body.stats.personal.sets.sets], [1, 1], 'the back-to-back set was not selected, so only the festival set counts')
    ok('the artist page counts the member\'s own sets, labels and back-to-back sets of that artist', true)
    // -- A partly selected back-to-back set -------------------------------------------------------------------------------------
    // Only one artist of the pair is ticked (a stored selection can say that, though the sheet ticks a joint set as one row): the joint
    // set was seen once, and both artists were on stage, on every surface alike.
    const pairOne = one.find((row) => row.billed_name === 'Pair One')
    const sheetPair = (await getSheet(1)).body
    const pairChoice = { custom: true, entryIds: [pairOne.id], lineupRevision: sheetPair.lineupRevision, stateVersion: sheetPair.stateVersion }
    const pairFirst = await put(1, { ...pairChoice, acknowledged: [] })
    const pairSaved = pairFirst.status === 200 ? pairFirst : await put(1, { ...pairChoice, acknowledged: pairFirst.body.badges.map(({ key, scope_year }) => ({ key, scope_year })), confirmation: pairFirst.body.confirmation })
    assert.equal(pairSaved.status, 200, JSON.stringify(pairSaved.body))
    const partly = { shows: 4, uniqueArtists: 4, sets: 5, b2bSets: 1, specialtySets: 0, repeatSets: 0, festivalDays: 2 }
    assert.deepEqual(await figures(), { home: partly, profile: partly, recap: partly }, 'one joint set, both artists, no Detox, no repeat')
    for (const [n, shows, sets] of [[2, 2, 2], [3, 2, 2]]) {
      const partner = await read(await artistRoute(request(`/api/artists/${artist(n)}`), params(artist(n))))
      assert.deepEqual([partner.body.stats.personal.sets.shows, partner.body.stats.personal.sets.sets, partner.body.stats.personal.sets.b2bSets], [shows, sets, 1], `artist ${n}: the joint set counts for the artist who was not ticked too`)
    }
    assert.equal((await getSheet(1)).body.performances.find((row) => row.b2b).selected, true, 'the sheet shows the joint set as seen')
    ok('a partly selected back-to-back set is one set, both artists were seen, and every surface and artist page agrees', true)
    // Back to the default so the review checks start from the historical state.
    const again = (await getSheet(1)).body
    await put(1, { custom: false, entryIds: [], lineupRevision: again.lineupRevision, stateVersion: again.stateVersion, acknowledged: [] })
    assert.deepEqual(await figures(), { home: expected, profile: expected, recap: expected })

    // -- The optional post-show review -------------------------------------------------------------------------------------
    const prompts = await fetchReviewPrompts(globalThis.permissionSession.supabase, ALEX, NOW)
    await drain()
    assert.deepEqual(prompts.map((p) => [p.festival, p.shows.map((s) => s.id)]), [[true, [show(3), show(4)]], [false, [show(5)]]],
      'the festival edition (Alex went to two of its three days) and last night\'s show; the March show is too old and the 2030 one has not happened')
    assert.deepEqual(prompts[0].dedupeKey, `attendance-review:${show(2)}`, 'keyed on the edition\'s first day, which Alex did not attend')
    const before = JSON.stringify(await q("select user_id, show_id, status from rsvps where user_id = $1 order by show_id", [ALEX]))
    const attendanceBefore = JSON.stringify(await q('select * from show_attendance_selections order by show_id'))

    const confirmed = await put(5, { custom: false, entryIds: [], lineupRevision: (await getSheet(5)).body.lineupRevision, stateVersion: (await getSheet(5)).body.stateVersion, acknowledged: [], review: 'confirmed' })
    assert.deepEqual([confirmed.status, confirmed.body.review], [200, 'confirmed'])
    assert.equal((await getSheet(5)).body.review, 'confirmed')
    const plain = await put(5, { custom: false, entryIds: [], lineupRevision: (await getSheet(5)).body.lineupRevision, stateVersion: (await getSheet(5)).body.stateVersion, acknowledged: [] })
    assert.deepEqual(plain.body, { stateVersion: plain.body.stateVersion }, 'a save without a review answers exactly as before')
    assert.equal((await review(3, 'dismissed')).status, 200)
    assert.equal((await review(4, 'dismissed')).status, 200)
    assert.deepEqual(await fetchReviewPrompts(globalThis.permissionSession.supabase, ALEX, NOW), [])
    await drain()
    assert.equal(JSON.stringify(await q("select user_id, show_id, status from rsvps where user_id = $1 order by show_id", [ALEX])), before, 'no RSVP changed')
    assert.equal(JSON.stringify(await q('select * from show_attendance_selections order by show_id')), attendanceBefore, 'no selection changed')
    assert.deepEqual(await figures(), { home: expected, profile: expected, recap: expected }, 'a review changes no figure')
    ok('Confirm and Not now end the prompt for their show only; RSVPs, selections and every figure are untouched', true)

    // -- Who may review ----------------------------------------------------------------------------------------------------
    assert.equal((await review(6, 'dismissed')).status, 403, 'a show that has not happened')
    signIn(BEA)
    assert.equal((await review(1, 'confirmed')).status, 403, 'a show the member did not go to')
    assert.equal((await review(1, 'maybe')).status, 400)
    signIn(null)
    assert.equal((await review(5, 'confirmed')).status, 401)
    signIn(ALEX)
    assert.equal((await read(await reviewRoute(request('/x', 'POST', { status: 'dismissed', user_id: BEA }), params(show(5))))).status, 400, 'a body naming a member is refused')
    assert.deepEqual((await q('select user_id, show_id, status from attendance_reviews where show_id = any ($1) order by show_id', [[show(1), show(2), show(3), show(4), show(5), show(6)]])).map((r) => [r.user_id, r.show_id, r.status]),
      [[ALEX, show(1), 'confirmed'], [ALEX, show(3), 'dismissed'], [ALEX, show(4), 'dismissed'], [ALEX, show(5), 'confirmed']])
    ok('only a member who went to a started show can review it, and only their own review is written', true)

    // -- What other members can read (DR-416 review of the set-level reader) ---------------------------------------------------------
    // Alex chooses only the Detox set of show 1 and has also planned it on the companion. Bea reads Alex's selection through the
    // member-visible reader: the entries chosen, nothing about plans; a member who is not Going sees nothing; a show that has not started nothing.
    const sheet1 = (await getSheet(1)).body
    const attempt = { custom: true, entryIds: [detox.id], lineupRevision: sheet1.lineupRevision, stateVersion: sheet1.stateVersion }
    const first = await put(1, { ...attempt, acknowledged: [] })
    const saved1 = first.status === 200 ? first : await put(1, { ...attempt, acknowledged: first.body.badges.map(({ key, scope_year }) => ({ key, scope_year })), confirmation: first.body.confirmation })
    assert.equal(saved1.status, 200, JSON.stringify(saved1.body))
    signIn(BEA)
    const seen = await api.client('authenticated', BEA).rpc('attendance_overrides', { p_show_ids: [show(1), show(6)] })
    await drain()
    const visible = (seen.data ?? []).filter((row) => row.user_id === ALEX)
    assert.deepEqual(visible.map((row) => [row.show_id, row.entry_ids]), [[show(1), [detox.id]]], 'the entries Alex chose, as chosen')
    assert.deepEqual(Object.keys(visible[0]).sort(), ['entry_ids', 'show_id', 'user_id'], 'no plan, pick, ticket or note travels with it')
    const anon = await api.client('anon', null).rpc('attendance_overrides', { p_show_ids: [show(1)] })
    await drain()
    assert.deepEqual(anon.data ?? [], [], 'anon reads nothing')
    ok('another member reads only the entries a Going member chose for a started show: no plans, nothing for anon', true)
    signIn(ALEX)
    await put(1, { custom: false, entryIds: [], lineupRevision: (await getSheet(1)).body.lineupRevision, stateVersion: (await getSheet(1)).body.stateVersion, acknowledged: [] })

    // -- "I wasn't there" -----------------------------------------------------------------------------------------------------------
    // The one explicit correction: the member's own Going answer is removed (the same route as the show page). Opening, confirming or
    // putting the review aside never does this. Badges already earned stay (insert-only); the show stops counting everywhere at once;
    // the prompt ends because the member is no longer Going; the review record is not what changed attendance.
    await db.query("insert into user_badges(user_id, badge_key, unlocked_at) values ($1, 'first_show', now()) on conflict do nothing", [ALEX])
    const badgesBefore = JSON.stringify(await q('select badge_key, scope_year from user_badges where user_id = $1 order by 1, 2', [ALEX]))
    // The route (app/api/rsvp/remove) runs this one statement under the member's own session; the request translator of this suite
    // reads deletes as selects, so the statement itself is run here under the same role, policies and triggers.
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${ALEX}', false)`)
    try {
      const removed = await db.query('delete from public.rsvps where show_id = $1 and user_id = $2', [show(5), ALEX])
      assert.equal(removed.affectedRows, 1)
      const others = await db.query('delete from public.rsvps where show_id = $1 and user_id = $2', [show(2), BEA])
      assert.equal(others.affectedRows, 0, "a member's removal never reaches another member's answer")
    } finally { await db.exec('reset role') }
    await drain()
    assert.deepEqual(await q('select status from rsvps where user_id = $1 and show_id = $2', [ALEX, show(5)]), [], 'the Going answer for that show is gone')
    assert.equal(JSON.stringify(await q('select badge_key, scope_year from user_badges where user_id = $1 order by 1, 2', [ALEX])), badgesBefore, 'no badge was removed')
    const reduced = { ...expected, shows: 3, sets: 7 }
    assert.deepEqual(await figures(), { home: reduced, profile: reduced, recap: reduced }, 'one show fewer, and its one set, on every surface at once')
    assert.deepEqual(await fetchReviewPrompts(globalThis.permissionSession.supabase, ALEX, NOW), [])
    await drain()
    assert.deepEqual((await q('select user_id, show_id from rsvps where user_id = $1 and show_id = any ($2) order by show_id', [ALEX, [show(1), show(3), show(4)]])).length, 3, 'every other Going answer is untouched')
    ok('"I wasn\'t there" removes only that Going answer: the show stops counting on every surface, earned badges stay, no other RSVP changes', true)

    assert.deepEqual(logs, [], 'nothing was logged as an error')
  } finally {
    console.error = originalError
    Date.now = engineNow
    mock.timers.reset()
    globalThis.permissionSession = undefined
  }
}
