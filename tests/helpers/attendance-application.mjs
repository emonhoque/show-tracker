// MAINT-09 Batch 2 through the application on PostgreSQL: the attendance routes, the badge preview and save, and every
// statistics reader over one fixture. Requests are translated to SQL (not PostgREST); grants, row level security,
// functions and transactions are real. All data is synthetic.
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import './badge-permissions.mjs' // registers the session, admin client and badge-evaluation hooks used below
import { pgliteApi } from './pglite-api.mjs'

const ALEX = 'f0000000-0000-4000-8000-000000000001'
const BEA = 'f0000000-0000-4000-8000-000000000002'
const CARA = 'f0000000-0000-4000-8000-000000000003'
const artist = (n) => `f1000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const show = (n) => `f2000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOW = new Date('2026-06-15T16:00:00Z')

export async function attendanceApplicationChecks(db, ok) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  for (const [i, id] of [ALEX, BEA, CARA].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`app${i}@example.test`, `app${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)", [id, `app${i}@example.test`, JSON.stringify({ invite_token: `app${i}`, display_name: `Fixture ${i}` })])
  }
  for (const [n, name, spotify] of [[1, 'Aurora Vale', null], [2, 'Kit Marlow', null], [3, 'Glass Pilot', null], [4, 'Act 1', 'S'.repeat(22)]]) {
    await db.query('insert into artists(id, artist_name, spotify_id, is_active) values ($1, $2, $3, false)', [artist(n), name, spotify])
  }
  await db.query("insert into secret_badge_definitions(key, spotify_id, name, description, scope) values ('secret_big_fx', $1, 'Held Secret', 'Synthetic.', 'lifetime'), ('secret_locked_fx', $2, 'Locked Secret', 'Never shown.', 'lifetime')", ['S'.repeat(22), 'L'.repeat(22)])
  const lineups = {
    1: [['Aurora Vale', 1, 'Headliner'], ['Kit Marlow', 2, 'Support'], ['The Larks', null, 'Local'], ['Aurora Vale', 1, 'Support']],
    2: [['Glass Pilot', 3, 'Headliner'], ['Kit Marlow', 2, 'Support']],
    3: [],
    4: Array.from({ length: 200 }, (_, i) => [`Act ${i + 1}`, i === 0 ? 4 : null, i === 0 ? 'Headliner' : 'Support']),
  }
  for (const [n, acts] of Object.entries(lineups)) {
    await db.query('insert into shows(id, title, date_time, time_local, venue, city) values ($1, $2, $3, $4, $5, $6)', [show(n), `Fixture ${n}`, `2026-0${n}-11T01:00:00Z`, '21:00', 'Hall', 'City'])
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${ALEX}', false)`)
    try {
      await db.query('select public.set_show_lineup($1, $2)', [show(n), JSON.stringify(acts.map(([name, a, position]) => ({ name, position, artist_id: a ? artist(a) : null })))])
    } finally { await db.exec('reset role') }
    await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(n), ALEX])
    await db.query("insert into show_costs(show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 6000)", [show(n), ALEX])
  }
  await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(1), BEA])
  const entry = async (n) => (await q('select id, billed_name from show_lineup where show_id = $1 order by slot', [show(n)]))
  const one = await entry(1)
  const two = await entry(2)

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
  const sheetRoute = await import('../../app/api/shows/[id]/attendance/route.ts')
  const { POST: previewRoute } = await import('../../app/api/shows/[id]/attendance/preview/route.ts')
  const { GET: recap } = await import('../../app/api/recap/route.ts')
  const { GET: summary } = await import('../../app/api/costs/summary/route.ts')
  const { fetchAttendance } = await import('../../lib/dashboard/queries.ts')
  const { readMemberProfile } = await import('../../lib/member-profile-read.ts')
  const { evaluateAndUnlockBadges } = await import('../../lib/badges.ts')

  const params = (id) => ({ params: Promise.resolve({ id }) })
  const request = (path, method = 'GET', body) => new NextRequest(`http://localhost${path}`, body === undefined ? { method } : { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
  const read = async (response) => { const body = await response.json(); await drain(); return { status: response.status, body, cache: response.headers.get('cache-control') } }
  const getSheet = async (n) => read(await sheetRoute.GET(request('/x'), params(show(n))))
  const preview = async (n, body) => read(await previewRoute(request('/x', 'POST', body), params(show(n))))
  const put = async (n, body) => read(await sheetRoute.PUT(request('/x', 'PUT', body), params(show(n))))
  /** A save body from the sheet the member is looking at. */
  const choose = async (n, entryIds, custom = true) => {
    const { body } = await getSheet(n)
    return { custom, entryIds, lineupRevision: body.lineupRevision, stateVersion: body.stateVersion }
  }
  const held = async (user = ALEX) => (await q("select badge_key || coalesce(':' || scope_year, '') k from user_badges where user_id = $1 order by 1", [user])).map((r) => r.k)
  const selections = async () => JSON.stringify(await q('select xmin::text, * from show_attendance_selections order by user_id, show_id'))

  /** Every place that counts artists, for Alex, as Alex and as another member sees it. */
  const figures = async () => {
    signIn(ALEX)
    const home = await fetchAttendance(globalThis.permissionSession.supabase, ALEX, NOW)
    const own = await readMemberProfile(globalThis.permissionSession.supabase, ALEX)
    const review = (await read(await recap(request('/api/recap?year=2026')))).body
    const costs = (await read(await summary(request('/api/costs/summary?year=2026')))).body
    signIn(BEA)
    const seenByBea = await readMemberProfile(globalThis.permissionSession.supabase, ALEX)
    const community = (await read(await recap(request('/api/recap?year=2026')))).body.community
    signIn(ALEX)
    const count = (name) => community.artists.ranking.find((a) => a.name === name)?.count ?? 0
    return {
      unique: [home.thisYear.uniqueArtists, own.data.stats.byYear[2026].uniqueArtists, review.personal.artists.unique.total, seenByBea.data.stats.byYear[2026].uniqueArtists],
      community: [count('Aurora Vale'), count('Kit Marlow'), count('The Larks')],
      perArtist: costs.cost_per_artist,
      shows: [home.thisYear.pastShows, review.personal.totalShows, community.attendances],
    }
  }

  const logs = [], originalLog = console.error
  console.error = (...args) => logs.push(args)
  mock.timers.enable({ apis: ['Date'], now: NOW })
  try {
    await evaluateAndUnlockBadges(ALEX)
    await drain()
    const earned = await held()
    assert.ok(['diverse_taste_5', 'diverse_taste_100', 'secret_big_fx', 'first_show'].every((k) => earned.includes(k)), earned.join())

    // -- Default ---------------------------------------------------------------------------------------------------
    const start = await figures()
    assert.deepEqual(start.unique, [204, 204, 204, 204])
    assert.deepEqual(start.community, [2, 3, 2])
    assert.equal(start.perArtist, Math.round((240 / (3 + 2 + 1 + 200)) * 100) / 100)
    const sheet = await getSheet(1)
    assert.equal(sheet.status, 200)
    assert.equal(sheet.cache, 'private, no-store')
    assert.deepEqual([sheet.body.eligible, sheet.body.custom, sheet.body.artists.map((a) => [a.name, a.billing, a.entryIds.length, a.selected])],
      [true, false, [['Aurora Vale', 'Headliner', 2, true], ['Kit Marlow', 'Support', 1, true], ['The Larks', 'Local', 1, true]]])
    ok('default attendance: Home, profiles, Recap and the cost summary agree (204 artists, 200-artist lineup included)', true)

    // -- Authorization and validation ------------------------------------------------------------------------------
    const body = await choose(1, [one[0].id])
    for (const [label, extra] of [['user_id', { user_id: BEA }], ['userId', { userId: BEA }], ['p_revoke', { p_revoke: [] }]]) {
      assert.equal((await put(1, { ...body, acknowledged: [], ...extra })).status, 400, label)
      assert.equal((await preview(1, { ...body, ...extra })).status, 400, label)
    }
    assert.equal((await put(1, body)).status, 400, 'a save must say which removals were accepted')
    assert.equal((await put(1, { ...body, entryIds: Array(201).fill(one[0].id), acknowledged: [] })).status, 400)
    assert.equal((await sheetRoute.PUT(request('/x', 'PUT', { ...body, acknowledged: [] }), params('not-a-uuid'))).status, 400)
    signIn(null)
    assert.deepEqual([(await getSheet(1)).status, (await preview(1, body)).status, (await put(1, { ...body, acknowledged: [] })).status], [401, 401, 401])
    signIn(ALEX)
    assert.equal(await selections(), '[]')
    ok('the routes require a session and refuse any body that names a member or a removal list of its own', true)

    // -- A selection, everywhere -----------------------------------------------------------------------------------
    assert.deepEqual((await preview(1, body)).body, { badges: [] })
    assert.equal(await selections(), '[]', 'a preview writes nothing')
    const saved = await put(1, { ...body, acknowledged: [] })
    assert.deepEqual([saved.status, saved.body], [200, { stateVersion: 1 }])
    const chosen = await figures()
    assert.deepEqual(chosen.unique, [203, 203, 203, 203])
    assert.deepEqual(chosen.community, [2, 2, 1])
    assert.equal(chosen.perArtist, Math.round((240 / (1 + 2 + 1 + 200)) * 100) / 100)
    assert.deepEqual(chosen.shows, start.shows, 'attendance of the show itself does not change')
    assert.deepEqual((await getSheet(1)).body.artists.map((a) => a.selected), [true, false, false])
    ok('one selection moves every reader together, for the member and for others; show attendance is unchanged', true)

    // -- Stale pages -----------------------------------------------------------------------------------------------
    const untouched = await selections()
    const noop = await put(1, { ...body, acknowledged: [] })
    assert.deepEqual([noop.status, noop.body.stateVersion, await selections()], [200, 1, untouched])
    const stale = await put(1, { ...body, entryIds: [one[1].id], acknowledged: [] })
    assert.deepEqual([stale.status, stale.body.reason], [409, 'attendance'])
    const old = await put(1, { ...(await choose(1, [one[1].id])), lineupRevision: 0, acknowledged: [] })
    assert.deepEqual([old.status, old.body.reason], [409, 'lineup'])
    assert.equal(await selections(), untouched)
    ok('an unchanged stale save is a no-op; a changed one is refused (attendance and lineup)', true)

    // -- Another member cannot reach it ----------------------------------------------------------------------------
    signIn(BEA)
    assert.equal((await put(1, { ...(await choose(1, [])), acknowledged: [] })).status, 200)
    assert.deepEqual((await q('select user_id, count(*)::int c from show_attendance_entries group by 1')), [{ user_id: ALEX, c: 1 }])
    assert.equal((await put(2, { ...(await choose(2, [])), acknowledged: [] })).status, 403, 'not Going')
    assert.equal((await put(1, { ...(await choose(1, [], false)), acknowledged: [] })).status, 200)
    signIn(ALEX)
    ok('saving as another member changes only their own selection; a show they did not attend is refused', true)

    // -- Badges ----------------------------------------------------------------------------------------------------
    const empty = await choose(4, [])
    const warned = await preview(4, empty)
    const removed = warned.body.badges.map((b) => b.key).sort()
    for (const key of ['diverse_taste_5', 'diverse_taste', 'diverse_taste_50', 'diverse_taste_100', 'secret_big_fx']) assert.ok(removed.includes(key), key)
    assert.ok(!removed.includes('first_show') && !JSON.stringify(warned.body).includes('Locked'), JSON.stringify(warned.body))
    assert.deepEqual(await held(), earned, 'a preview removes nothing')
    const acknowledged = warned.body.badges.map(({ key, scope_year }) => ({ key, scope_year }))
    for (const list of [[], acknowledged.slice(1), [...acknowledged, { key: 'first_show', scope_year: null }]]) {
      const refused = await put(4, { ...empty, acknowledged: list })
      assert.deepEqual([refused.status, refused.body.reason, refused.body.badges.map((b) => b.key).sort()], [409, 'badges', removed])
    }
    assert.deepEqual(await held(), earned)
    assert.equal((await put(4, { ...empty, acknowledged })).status, 200)
    const after = await held()
    assert.deepEqual(after, earned.filter((k) => !removed.includes(k)))
    await evaluateAndUnlockBadges(ALEX)
    await drain()
    assert.deepEqual(await held(), after, 'a later evaluation does not give them back')
    ok('the preview names exactly what a save removes, writes nothing, hides locked secrets, and must be accepted as shown', true)

    const none = await figures()
    assert.deepEqual(none.unique, [3, 3, 3, 3])
    assert.equal(none.perArtist, 60, '1 + 2 + 1 estimate + 0 for the explicit empty show')
    assert.deepEqual(none.shows, start.shows)
    ok('an explicit empty selection counts the show, no artists and no estimated credit', true)

    assert.equal((await put(4, { ...(await choose(4, [], false)), acknowledged: [] })).status, 200)
    const again = await held()
    assert.ok(['diverse_taste_100', 'secret_big_fx'].every((k) => again.includes(k)), 'earned again on reset')
    assert.deepEqual((await figures()).unique, [203, 203, 203, 203])
    ok('reset restores the default, and the badges are earned again', true)

    // A badge the selection never supported is left alone, even though the member no longer qualifies for it.
    await db.query("insert into user_badges(user_id, badge_key) values ($1, 'diverse_taste_500')", [ALEX])
    const narrow = await choose(2, [two[0].id])
    assert.deepEqual((await preview(2, narrow)).body, { badges: [] })
    assert.equal((await put(2, { ...narrow, acknowledged: [] })).status, 200)
    assert.ok((await held()).includes('diverse_taste_500'))
    ok('a badge that was already unsupported is not removed along the way', true)

    // -- Added later -----------------------------------------------------------------------------------------------
    const entries = (await entry(2)).map((e) => ({ entry_id: e.id, name: e.billed_name, position: 'Support' }))
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${BEA}', false)`)
    try {
      await db.query('select public.set_show_lineup($1, $2, $3)', [show(2), JSON.stringify([...entries, { name: 'Late Addition', position: 'Local' }]), (await q('select lineup_revision r from shows where id = $1', [show(2)]))[0].r])
    } finally { await db.exec('reset role') }
    const grown = (await getSheet(2)).body
    assert.deepEqual(grown.artists.filter((a) => a.isNew).map((a) => a.name), ['Late Addition'])
    assert.ok(!grown.artists.find((a) => a.name === 'Late Addition').selected)
    ok('an artist added after a customization is shown as new and does not count', true)

    // -- Years of history ------------------------------------------------------------------------------------------
    await db.exec(`insert into shows(id, title, date_time, time_local, venue, city)
      select ('f3000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'History ' || n, timestamptz '2019-01-01 01:00Z' + n * interval '5 days', '21:00', 'Hall', 'City' from generate_series(1, 400) n;
      insert into show_lineup(show_id, slot, billed_name, billing)
      select ('f3000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, s, 'Hist ' || n || '-' || s, 'Support' from generate_series(1, 400) n, generate_series(0, 2) s;
      insert into rsvps(show_id, user_id, status)
      select ('f3000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '${CARA}', 'going' from generate_series(1, 400) n;
      insert into show_attendance_selections(user_id, show_id, reviewed_revision)
      select '${CARA}', ('f3000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 0 from generate_series(1, 400, 2) n;
      insert into show_attendance_entries(user_id, show_id, entry_id)
      select '${CARA}', l.show_id, l.id from show_lineup l join show_attendance_selections s on s.show_id = l.show_id and s.user_id = '${CARA}' where l.slot = 0;`)
    signIn(CARA)
    const long = await fetchAttendance(globalThis.permissionSession.supabase, CARA, NOW)
    const profile = await readMemberProfile(globalThis.permissionSession.supabase, CARA)
    signIn(ALEX)
    const asOther = await readMemberProfile(globalThis.permissionSession.supabase, CARA)
    // 200 customized shows with one artist, 200 default shows with three.
    assert.deepEqual([long.allTime.pastShows, long.allTime.uniqueArtists, profile.data.stats.allTime.uniqueArtists, asOther.data.stats.allTime.uniqueArtists], [400, 800, 800, 800])
    ok('400 past shows with 200 selections, read in pages of 50: 800 artists for the member and for others', true)
    assert.deepEqual(logs, [])
  } finally {
    await drain(); mock.timers.reset(); console.error = originalLog
    delete globalThis.permissionSession; delete globalThis.permissionAdmin; delete globalThis.permissionEvaluations
  }
}
