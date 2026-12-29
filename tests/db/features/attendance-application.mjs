// MAINT-09 Batch 2 through the application on PostgreSQL: the attendance routes, the badge preview and save, and every
// statistics reader over one fixture. Requests are translated to SQL (not PostgREST); grants, row level security,
// functions and transactions are real. All data is synthetic.
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import './badge-permissions.mjs' // registers the session, admin client and badge-evaluation hooks used below
import { pgliteApi } from '../../helpers/database/pglite-api.mjs'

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
  const sheetRoute = await import('../../../app/api/shows/[id]/attendance/route.ts')
  const { POST: previewRoute } = await import('../../../app/api/shows/[id]/attendance/preview/route.ts')
  const { GET: recap } = await import('../../../app/api/recap/route.ts')
  const { GET: summary } = await import('../../../app/api/costs/summary/route.ts')
  const { GET: artistRoute } = await import('../../../app/api/artists/[id]/route.ts')
  const { GET: pastRoute } = await import('../../../app/api/shows/past/route.ts')
  const { fetchAttendance } = await import('../../../lib/dashboard/queries.ts')
  const { readMemberProfile } = await import('../../../lib/member-profile-read.ts')
  const { evaluateAndUnlockBadges } = await import('../../../lib/badges.ts')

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
      unique: [home.thisYear.uniqueArtists, own.stats.byYear[2026].uniqueArtists, review.personal.artists.unique.total, seenByBea.stats.byYear[2026].uniqueArtists],
      community: [count('Aurora Vale'), count('Kit Marlow'), count('The Larks')],
      perArtist: costs.cost_per_artist,
      shows: [home.thisYear.pastShows, review.personal.totalShows, community.attendances],
    }
  }

  const logs = [], originalLog = console.error
  console.error = (...args) => logs.push(args)
  // Fake only the application's clock (`new Date()`). PostgreSQL inside PGlite times its own interrupts with
  // `Date.now()`; moving that months back while one of its timers is pending overflows `setTimeout`, and Node prints
  // the warning through `console.error`, where it fails the "no errors logged" assertion below.
  const engineNow = Date.now
  mock.timers.enable({ apis: ['Date'], now: NOW })
  Date.now = engineNow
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
    // R-10 (MIG-040): the correction applies to an archived secret as to any other; archiving never bypasses it.
    await db.query("update secret_badge_definitions set archived_at = now() where key = 'secret_big_fx'")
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
    assert.equal((await put(4, { ...empty, acknowledged, confirmation: warned.body.confirmation })).status, 200)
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
    await drain()
    const whileArchived = await held()
    assert.ok(whileArchived.includes('diverse_taste_100') && !whileArchived.includes('secret_big_fx'), 'a revoked archived secret is not earned again while archived')
    await db.query("update secret_badge_definitions set archived_at = null where key = 'secret_big_fx'")
    await evaluateAndUnlockBadges(ALEX)
    await drain()
    ok('R-10: an archived secret award is revoked by a selection correction and earned again only after the definition is restored', true)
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
    assert.ok(grown.artists.find((a) => a.name === 'Late Addition').selected, 'it counts already, and is marked as new')
    assert.deepEqual(grown.artists.filter((a) => a.selected).map((a) => a.name).length, 2, 'what was left out stays left out')
    const pastCard = async (n) => (await read(await pastRoute(request('/api/shows/past')))).body.shows.find((row) => row.id === show(n))
    assert.equal((await pastCard(2)).artistsSeenReview, true)
    assert.equal((await pastCard(4)).artistsSeenReview, undefined, 'default attendance needs no review')
    signIn(BEA)
    assert.equal((await pastCard(2)).artistsSeenReview, undefined, 'the indicator is owner only')
    signIn(ALEX)
    // Saving the same choice confirms it: nothing else changes, and the artist is no longer new.
    const same = await choose(2, grown.performances.filter((row) => row.selected).flatMap((row) => row.entryIds))
    const chosenNow = () => q('select entry_id from show_attendance_entries where user_id = $1 and show_id = $2 order by 1', [ALEX, show(2)])
    const kept = [await chosenNow(), await held()]
    assert.equal((await put(2, { ...same, lineupRevision: same.lineupRevision - 1, acknowledged: [] })).status, 200)
    assert.equal((await pastCard(2)).artistsSeenReview, true, 'a page with an older lineup confirms nothing')
    assert.equal((await put(2, { ...same, acknowledged: [] })).status, 200)
    assert.equal((await pastCard(2)).artistsSeenReview, undefined)
    const confirmed = (await getSheet(2)).body
    assert.deepEqual([confirmed.artists.filter((a) => a.isNew), confirmed.artists.filter((a) => a.selected).length, [await chosenNow(), await held()]], [[], 2, kept])
    // An artist the member left out, taken off and added again: not selected, and the sheet can say why (MIG-140). Nobody else is said to be left out.
    const edited = async (list) => {
      await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${BEA}', false)`)
      try {
        await db.query('select public.set_show_lineup($1, $2, $3)', [show(2), JSON.stringify(list), (await q('select lineup_revision r from shows where id = $1', [show(2)]))[0].r])
      } finally { await db.exec('reset role') }
    }
    const listed = (await q('select id, billed_name, artist_id from show_lineup where show_id = $1 order by slot', [show(2)])).map((e) => ({ entry_id: e.id, name: e.billed_name, position: 'Support', artist_id: e.artist_id }))
    const skipped = listed.find((e) => !confirmed.artists.find((a) => a.entryIds.includes(e.entry_id)).selected)
    await edited(listed.filter((e) => e !== skipped))
    await edited([...listed.filter((e) => e !== skipped), { name: skipped.name, position: 'Support', artist_id: skipped.artist_id }, { name: 'Later Still', position: 'Local' }])
    assert.deepEqual((await getSheet(2)).body.performances.filter((row) => row.isNew).map((row) => [row.artists[0], row.selected, row.leftOut]), [[skipped.name, false, true], ['Later Still', true, false]])
    assert.equal((await put(2, { ...(await choose(2, [], false)), acknowledged: [] })).status, 200)
    assert.equal((await pastCard(2)).artistsSeenReview, undefined)
    ok('a later artist addition marks the owner action and sheet; default, other users and Reset have no marker', true)

    // -- A competing full-history write after the real removal calculation but before the write RPC -----------------
    await db.query(`insert into shows(id, title, date_time, time_local, venue, city) values
      ($1, 'Fixture Supporting Show', '2026-05-01T01:00:00Z', '21:00', 'Hall', 'City')`, [show(5)])
    await db.query("insert into show_lineup(show_id, slot, billed_name, billing, artist_id) values ($1, 0, 'Act 1', 'Headliner', $2)", [show(5), artist(4)])
    await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'not_going')", [show(5), ALEX])
    await db.query(`update user_badges set unlocked_at = '2024-01-01T00:00:00Z', metadata = '{"preserve":true}'
      where user_id = $1 and badge_key = 'secret_big_fx'`, [ALEX])
    const awardRow = () => q("select * from user_badges where user_id = $1 and badge_key = 'secret_big_fx'", [ALEX])
    const originalAward = await awardRow()
    assert.equal(originalAward.length, 1)
    const service = globalThis.permissionAdmin
    const oldWriter = await service.from('user_badges').insert({ user_id: ALEX, badge_key: 'shows_100' })
    assert.equal(oldWriter.error?.code, '42501')
    const raceSave = async (mutate, changedAward = false) => {
      const initialSelection = await selections()
      const proposal = await choose(4, [])
      const warning = (await preview(4, proposal)).body
      assert.ok(warning.badges.some((badge) => badge.key === 'secret_big_fx'))
      let fenced = false
      let attempted = false
      let protectedAward
      globalThis.permissionAdmin = {
        from: (...args) => service.from(...args),
        rpc: async (name, ...args) => {
          if (name !== 'save_attendance_selection' || attempted) return service.rpc(name, ...args)
          attempted = true
          await api.idle()
          await mutate()
          protectedAward = await awardRow()
          const result = await service.rpc(name, ...args)
          fenced = result.error?.message === 'badges_changed'
          assert.deepEqual(await awardRow(), protectedAward, 'the stale RPC must not delete even transiently')
          return result
        },
      }
      try {
        const result = await put(4, {
          ...proposal, confirmation: warning.confirmation,
          acknowledged: warning.badges.map(({ key, scope_year }) => ({ key, scope_year })),
        })
        assert.deepEqual([result.status, result.body.reason, fenced], [409, 'badges', true])
        assert.equal(result.body.badges.some((badge) => badge.key === 'secret_big_fx'), changedAward)
        if (changedAward) assert.notEqual(result.body.confirmation, warning.confirmation)
        assert.equal(await selections(), initialSelection)
        assert.deepEqual(await awardRow(), protectedAward)
        if (!changedAward) assert.deepEqual(protectedAward, originalAward)
      } finally { globalThis.permissionAdmin = service }
    }
    await raceSave(() => db.query('update artists set spotify_id = $2 where id = $1', [artist(4), 'C'.repeat(22)]))
    await db.query('update artists set spotify_id = $2 where id = $1', [artist(4), 'S'.repeat(22)])
    await raceSave(() => db.query("update rsvps set status = 'going' where show_id = $1", [show(5)]))
    await db.query("update rsvps set status = 'not_going' where show_id = $1", [show(5)])
    // MIG-040: an awarded secret's artist can no longer change, so that race cannot happen (the archived revocation is
    // checked in the badge flow above).
    await assert.rejects(db.query("update secret_badge_definitions set spotify_id = $1 where key = 'secret_big_fx'", ['D'.repeat(22)]), /secret_badge_locked/)
    await db.query("update rsvps set status = 'going' where show_id = $1", [show(5)])
    await db.query("update show_lineup set artist_id = null where show_id = $1", [show(5)])
    await raceSave(() => db.query('update show_lineup set artist_id = $2 where show_id = $1', [show(5), artist(4)]))
    await db.query("update shows set date_time = '2099-05-01T01:00:00Z' where id = $1", [show(5)])
    await raceSave(() => db.query("update shows set date_time = '2026-05-01T01:00:00Z' where id = $1", [show(5)]))
    await db.query('delete from shows where id = $1', [show(5)])
    await raceSave(() => db.query(`update user_badges set unlocked_at = '2024-02-01T00:00:00Z', metadata = '{"revised":true}'
      where user_id = $1 and badge_key = 'secret_big_fx'`, [ALEX]), true)
    ok('concurrent Spotify, RSVP, definition, other lineup/date and award changes preserve the actual earned row and require fresh consent', true)

    // -- Confirmed identity projection through artist stats and the actual returned cards ----------------------------
    await db.query(`insert into legacy_identities(legacy_name, user_id, claimed_at) values
      ('Earlier Fixture Alias', $1, now()), ('Other Fixture Alias', $1, now()), ('True Unclaimed', null, null)`, [BEA])
    await db.query(`insert into rsvps(show_id, name, status) values
      ($1, 'Earlier Fixture Alias', 'going'), ($1, 'Other Fixture Alias', 'going'),
      ($1, 'Fixture 1', 'going'), ($1, 'True Unclaimed', 'going')`, [show(1)])
    const artistPage = async () => read(await artistRoute(request('/api/artists/fixture'), params(artist(1))))
    const first = await artistPage()
    assert.equal(first.status, 200, JSON.stringify(logs.slice(-2)))
    assert.deepEqual([first.body.stats.community.attendances, first.body.shows[0].rsvps.going.length], [4, 4])
    assert.equal(first.body.stats.personal.attended, 1)
    assert.equal(first.body.shows[0].rsvps.going.filter((r) => r.displayName === 'Fixture 1').length, 2)
    await db.query("update rsvps set status = 'maybe' where show_id = $1 and user_id = $2", [show(1), BEA])
    const conflicting = await artistPage()
    assert.deepEqual([conflicting.body.stats.community.attendances, conflicting.body.shows[0].rsvps.going.length, conflicting.body.shows[0].rsvps.maybe.length], [3, 3, 1])
    assert.equal((await pastCard(1)).rsvps.going.length, 3)
    ok('artist statistics and show cards share the confirmed-identity projection; conflicting account status wins', true)

    await db.query(`insert into shows(id, title, date_time, time_local, venue, city)
      values ($1, 'Unicode Fixture', '2026-05-02T01:00:00Z', '21:00', 'Hall', 'City')`, [show(6)])
    await db.query(`insert into show_lineup(show_id, slot, billed_name, billing) values
      ($1, 0, 'ΟΣ', 'Headliner'), ($1, 1, 'οσ', 'Support'), ($1, 2, 'ος', 'Support'),
      ($1, 3, 'İ', 'Support'), ($1, 4, 'i̇', 'Support'),
      ($1, 5, 'Café  A', 'Local'), ($1, 6, 'Café A', 'Local')`, [show(6)])
    await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(6), ALEX])
    const unicode = (await getSheet(6)).body
    assert.equal(unicode.artists.length, 6, 'NFC and whitespace agree without merging different sigma or dotted-I variants')
    assert.equal(unicode.artists.find((artist) => artist.name === 'ΟΣ').entryIds.length, 1)
    const beforeUnicode = (await figures()).unique
    assert.equal((await put(6, { ...(await choose(6, unicode.artists[0].entryIds)), acknowledged: [] })).status, 200)
    assert.deepEqual((await figures()).unique, beforeUnicode.map((n) => n - 5))
    const { readLineups, readOverrides, readSelections } = await import('../../../lib/statistics-read.ts')
    const { entriesSeen } = await import('../../../lib/artist-attendance.ts')
    const lineup = await readLineups(service, [show(6)])
    const fromPublic = (await readOverrides(globalThis.permissionSession.supabase, [show(6)])).get(show(6)).get(ALEX)
    const fromBadgeEvaluator = (await readSelections(service, ALEX)).get(show(6))
    assert.deepEqual(entriesSeen(lineup, fromPublic).map((row) => row.billed_name), ['ΟΣ'])
    assert.deepEqual(entriesSeen(lineup, fromBadgeEvaluator), entriesSeen(lineup, fromPublic))
    ok('explicit Unicode partial selection stays partial in PostgreSQL and private badge, Home, Recap and member readers', true)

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
    assert.deepEqual([long.allTime.pastShows, long.allTime.uniqueArtists, profile.stats.allTime.uniqueArtists, asOther.stats.allTime.uniqueArtists], [400, 800, 800, 800])
    ok('400 past shows with 200 selections, read in pages of 50: 800 artists for the member and for others', true)
    // V2.2: the Past list's months, read with its first page: the whole list, whatever the page size, and the caller's own answers only.
    const monthsFor = async (path) => (await read(await pastRoute(request(path)))).body
    const all = await monthsFor('/api/shows/past?months=1&limit=5')
    const sum = (months, key) => months.reduce((total, month) => total + month[key], 0)
    assert.equal(all.shows.length, 5)
    assert.equal(sum(all.months, 'shows'), all.pagination.total)
    const alexWent = (await q("select count(*)::int n from rsvps r join shows s on s.id = r.show_id where r.user_id = $1 and r.status = 'going' and s.date_time < $2", [ALEX, NOW]))[0].n
    assert.equal(sum(all.months, 'mine'), alexWent)
    const going = await monthsFor('/api/shows/past?months=1&limit=5&rsvp=going')
    assert.deepEqual([sum(going.months, 'shows'), sum(going.months, 'mine')], [going.pagination.total, alexWent])
    assert.equal((await monthsFor('/api/shows/past?months=1&page=2&limit=5')).months, undefined, 'only with the first page')
    assert.equal((await monthsFor('/api/shows/past?limit=5')).months, undefined, 'only when asked')
    ok('the Past list answers what each of its months holds, for the whole list and the caller only', true)
    assert.deepEqual(logs, [])
  } finally {
    await drain(); mock.timers.reset(); console.error = originalLog
    delete globalThis.permissionSession; delete globalThis.permissionAdmin; delete globalThis.permissionEvaluations
  }
}
