// The time zone of a venue with shows changes only together with their start times (FT-0404, DEC-957, MIG-127): the preview, the saving, the
// badges held because of it, and every shortcut that is refused. The routes, the badge rules and the evaluation are the application's own;
// requests are translated to SQL (not PostgREST), grants and functions are real. All data is synthetic.
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import './badge-permissions.mjs' // registers the session, admin client and badge-evaluation hooks used below
import { dbSession } from '../../helpers/database/db-session.mjs'
import { pgliteApi } from '../../helpers/database/pglite-api.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (family, n) => `e${family}000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const CASEY = id(0, 1), ADMIN = id(0, 2)
const [HALL, TWIN, EASTERN, EMPTY] = [1, 2, 3, 4].map((n) => id(1, n))
const show = (n) => id(2, n)
const NOW = new Date('2026-06-15T16:00:00Z')
const LA = 'America/Los_Angeles'

export async function venueDatesChecks(db, ok) {
  const { q, one, member } = dbSession(db)
  await seedMembers(db, [{ id: CASEY, email: 'dates-casey@example.test', name: 'Casey Dates' }, { id: ADMIN, email: 'dates-admin@example.test', name: 'Dana Dates' }], [ADMIN])
  await q("insert into venues(id, name, city, time_zone) values ($1, 'Canyon Hall', 'Los Angeles', null), ($2, 'Canyon Room', 'Los Angeles', $5), ($3, 'Dates Pier', 'Boston', null), ($4, 'New Hall', 'Los Angeles', null)", [HALL, TWIN, EASTERN, EMPTY, LA])
  // All written while the hall had no zone. 1: "21:30" on New York's clock. 2: the written time and the stored start disagree. 3: entered as
  // the exact moment, so 1:30 AM on New Year's Day in New York was 10:30 PM on New Year's Eve in the hall. 4 is in the recycling bin, 5 ahead.
  for (const [n, start, time, venue] of [[1, '2025-11-21T02:30:00Z', '21:30', HALL], [2, '2026-03-07T03:00:00Z', '20:00', HALL], [3, '2026-01-01T06:30:00Z', '01:30', HALL], [4, '2026-02-01T01:00:00Z', '20:00', HALL], [5, '2026-09-02T00:00:00Z', '20:00', HALL], [6, '2026-02-10T01:00:00Z', '20:00', EASTERN]]) {
    await q("insert into shows(id, title, date_time, time_local, venue, city, venue_id) values ($1, $2, $3, $4, 'As written', 'Los Angeles', $5)", [show(n), `Dates ${n}`, start, time, venue])
    await q("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(n), CASEY])
  }
  await q('update shows set recycled_at = now(), recycled_by = $2 where id = $1', [show(4), ADMIN]).catch(() => q('update shows set recycled_at = now() where id = $1', [show(4)]))
  await q("insert into show_schedule_items(show_id, kind, label, starts_at, ends_at) values ($1, 'doors', 'Doors', '2025-11-21T01:00:00Z', null), ($1, 'other', 'Afters', '2025-11-21T04:00:00Z', '2025-11-21T05:00:00Z')", [show(1)])
  await q("insert into member_goals(user_id, kind, target, period_kind, period_start, period_end) values ($1, 'shows', 2, 'year', '2025-01-01', '2025-12-31')", [CASEY])

  const api = pgliteApi(db, { cap: 1000 })
  globalThis.permissionEvaluations = new Set()
  globalThis.permissionAdmin = api.client('service_role', null)
  globalThis.permissionAdminFor = (actor) => api.client('service_role', null, { 'x-audit-actor': actor })
  const signIn = (who) => { globalThis.permissionSession = { user: who ? { id: who } : null, supabase: api.client('authenticated', who) } }
  const { NextRequest } = await import('next/server.js')
  const routes = { dates: (await import('../../../app/api/venues/[id]/dates/route.ts')).POST, zone: (await import('../../../app/api/venues/[id]/time-zone/route.ts')).PUT, merge: (await import('../../../app/api/venues/merge/route.ts')).POST }
  const call = async (route, venue, body) => {
    const response = await routes[route](new NextRequest('http://localhost/api/x', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: venue }) })
    await api.idle()
    return [response.status, await response.json()]
  }
  const { evaluateAndUnlockBadges } = await import('../../../lib/badges.ts')
  const evaluate = async () => { const granted = await evaluateAndUnlockBadges(CASEY, undefined, NOW, 'badges'); await api.idle(); return granted }
  const badges = async () => Object.fromEntries((await q('select badge_key || coalesce(\':\' || scope_year, \'\') k, metadata ->> \'achievedOn\' d from user_badges where user_id = $1', [CASEY])).map(({ k, d }) => [k, d]))
  const stored = async () => (await q('select id, date_time, time_local from shows where venue_id = $1 order by id', [HALL])).map((row) => [new Date(row.date_time).toISOString().slice(0, 16), row.time_local])

  const logged = mock.method(console, 'error', () => {})
  const realNow = Date.now
  mock.timers.enable({ apis: ['Date'], now: NOW })
  Date.now = realNow
  try {
    await evaluate()
    const before = await badges(), untouched = await stored()
    assert.equal(before.first_show, '2025-11-20')
    assert.ok(!('new_years_eve:2025' in before))

    // -- The shortcuts ------------------------------------------------------------------------------------------------------------
    signIn(CASEY)
    assert.equal((await call('dates', HALL, { time_zone: LA }))[0], 403)
    signIn(ADMIN)
    const [status, refusal] = await call('zone', HALL, { time_zone: LA })
    assert.deepEqual([status, refusal.code], [409, 'has_shows'])
    assert.equal((await call('zone', EMPTY, { time_zone: LA }))[0], 200, 'a venue without shows gets its zone at once')
    // Naming the clock it is read on already: the server works out that nothing changes, one confirmation saves it, and every show stays as it was.
    assert.equal((await call('zone', EASTERN, { time_zone: 'America/New_York' }))[0], 409)
    const eastern = () => q('select id, date_time, time_local from shows where venue_id = $1 order by id', [EASTERN])
    const [, plain] = await call('dates', EASTERN, { time_zone: 'America/New_York' }), asItWas = await eastern()
    assert.equal(plain.preview.unchanged, true)
    assert.deepEqual(await call('dates', EASTERN, { time_zone: 'America/New_York', print: plain.preview.print }), [200, { time_zone: 'America/New_York', shows: 0 }])
    assert.deepEqual([await eastern(), await badges(), (await one('select time_zone from venues where id = $1', [EASTERN])).time_zone], [asItWas, before, 'America/New_York'])
    assert.equal((await call('dates', HALL, { time_zone: LA }))[1].preview.unchanged, false)
    // Toronto keeps the same hours: another name for the same clock, so no show is asked about.
    assert.equal((await call('dates', EASTERN, { time_zone: 'America/Toronto' }))[1].preview.unchanged, true)
    const imported = await member(ADMIN, () => q("select public.run_data_import(gen_random_uuid(), 'venues', 'csv', 'x.csv', 1, $1)", [JSON.stringify([{ id: HALL, expected: { time_zone: null }, set: { time_zone: LA } }])])).then(() => 'saved', (error) => error.message)
    assert.match(imported, /Canyon Hall has shows/)
    const [mergeStatus, merged] = await call('merge', HALL, { source_id: HALL, target_id: TWIN, expected_shows: 4 })
    assert.equal(mergeStatus, 409); assert.match(merged.error, /different clocks/)
    assert.deepEqual(await stored(), untouched)
    ok('MIG-127: the zone of a venue with shows is refused by the zone route, a directory import and a merge; an empty or Eastern venue still gets one', true)

    // -- The preview --------------------------------------------------------------------------------------------------------------
    const [, first] = await call('dates', HALL, { time_zone: LA })
    const by = (preview) => new Map(preview.shows.map((row) => [row.id, row]))
    assert.deepEqual([...by(first.preview).values()].map((row) => row.answer), ['written', 'written', 'written', null, 'written'], 'only the show whose two times disagree has no suggestion')
    assert.deepEqual([by(first.preview).get(show(2)).storedClock, by(first.preview).get(show(4)).recycled], ['22:00', true])
    assert.deepEqual([1, 2, 4].map((n) => by(first.preview).get(show(n)).sets), [2, 0, null], 'set times are counted with the session of the administrator, who cannot read those of a recycled show')
    assert.deepEqual([first.preview.badges, first.preview.years, first.preview.goals.changed, first.preview.keptDates], [[], [], 0, 0], 'the written times kept: no date moves, so nothing else does')
    assert.equal((await call('dates', HALL, { time_zone: LA, print: first.preview.print }))[0], 400, 'an unanswered show')
    const answers = { [show(2)]: 'written', [show(3)]: 'start' }
    const [, second] = await call('dates', HALL, { time_zone: LA, answers })
    const late = by(second.preview).get(show(3))
    assert.deepEqual([late.start.date, late.start.time], ['2025-12-31', '22:30'])
    assert.ok(second.preview.badges.some((row) => row.member === 'Casey Dates' && row.badge === "New Year's Eve" && row.year === 2025), JSON.stringify(second.preview.badges))
    assert.deepEqual([second.preview.years, second.preview.goals], [[{ year: 2025, members: 1 }, { year: 2026, members: 1 }], { changed: 1, reached: 1, noLongerReached: 0 }])
    assert.deepEqual(await stored(), untouched, 'a preview writes nothing')

    // -- Saving -------------------------------------------------------------------------------------------------------------------
    await q('update shows set title = $2 where id = $1', [show(5), 'Dates 5, renamed'])
    const [stale, again] = await call('dates', HALL, { time_zone: LA, answers, print: second.preview.print })
    assert.equal(stale, 409); assert.deepEqual(await stored(), untouched, 'a show that changed since is shown again')
    const [saved, body] = await call('dates', HALL, { time_zone: LA, answers, print: again.preview.print })
    assert.deepEqual([saved, body], [200, { time_zone: LA, shows: 5 }])
    assert.deepEqual(await stored(), [['2025-11-21T05:30', '21:30'], ['2026-03-07T04:00', '20:00'], ['2026-01-01T06:30', '22:30'], ['2026-02-01T04:00', '20:00'], ['2026-09-02T03:00', '20:00']])
    assert.deepEqual((await q('select starts_at, ends_at from show_schedule_items where show_id = $1 order by starts_at', [show(1)])).map((row) => [row.starts_at, row.ends_at].map((at) => at && new Date(at).toISOString().slice(11, 16))), [['04:00', null], ['07:00', '08:00']], 'the timetable moved with its show')
    assert.equal((await one("select count(*)::int n from private.notification_events where kind = 'show.changed' and subject_id = $1", [show(5)])).n, 0, 'the day and time members read are the same')
    assert.equal((await one('select time_zone from venues where id = $1', [HALL])).time_zone, LA)

    // -- The held badge -----------------------------------------------------------------------------------------------------------
    assert.deepEqual(await evaluate(), [], 'nothing new without a decision')
    assert.deepEqual(await badges(), before, 'and no badge or date of before is touched')
    const holds = async () => (await member(ADMIN, () => one('select public.admin_badge_holds() h'))).h
    const eve = (await holds()).find((row) => row.badge_key === 'new_years_eve')
    assert.deepEqual([eve.member, eve.scope_year, eve.awarded, eve.shows.includes('Dates 3')], ['Casey Dates', 2025, null, true])
    await assert.rejects(member(CASEY, () => q('select public.admin_badge_holds()')), /administrator/)
    await assert.rejects(member(CASEY, () => q('select public.decide_badge_hold($1, true)', [eve.id])), /administrator/)

    // -- The dry run of the rule (scripts/venue-dates-dry-run.mjs): New York's dates against the venue's, over the same records ---------
    const { venueDateDryRun } = await import('../../../lib/venue-dates/dry-run.server.ts')
    const { dryRunReport, holdsSql } = await import('../../../lib/venue-dates/dry-run-report.ts')
    const holdRows = () => q('select badge_key, scope_year, kind, shows, awarded from private.badge_holds where user_id = $1 order by 1, 2, 3', [CASEY])
    const waiting = await holdRows()
    const run = await venueDateDryRun(NOW)
    const own = run.moved.filter((row) => row.title.startsWith('Dates '))
    assert.deepEqual(own.map((row) => [row.title, row.from, row.to, row.past, row.going]), [['Dates 1', '2025-11-21', '2025-11-20', true, 1], ['Dates 3', '2026-01-01', '2025-12-31', true, 1]])
    assert.ok(run.effects.badges.some((row) => row.member === 'Casey Dates' && row.badge === "New Year's Eve" && row.year === 2025))
    assert.ok(run.goalsCounted && run.effects.goals.reached >= 1)
    assert.ok(!run.unequal.some((row) => row.title.startsWith('Dates ')), 'every corrected show prints its start')
    assert.match(dryRunReport(run).details, /2026-01-01 -> 2025-12-31 {2}Dates 3, As written \(America\/Los_Angeles\); Going: 1/)
    assert.deepEqual(await holdRows(), waiting, 'the dry run writes nothing')
    // Production has no MIG-127 when it is first asked: the service role reads no name or picture of a venue there.
    await q('revoke select (name, image_url, stamp_design) on table public.venues from service_role')
    try { assert.deepEqual(await venueDateDryRun(NOW), run, 'the same list without the grants of MIG-127') } finally { await q('grant select (name, image_url, stamp_design) on table public.venues to service_role') }
    // What lies in the recycling bin is in no figure of a member, so it changes none.
    await q('update shows set recycled_at = now(), recycled_by = $2 where id = $1', [show(3), ADMIN])
    const without = await venueDateDryRun(NOW)
    await q('update shows set recycled_at = null, recycled_by = null where id = $1', [show(3)])
    assert.ok(!without.moved.some((row) => row.title === 'Dates 3'))
    // Other checks on this database may have members of their own in these years: Casey alone makes the difference.
    const changing = (list, year) => list.effects.years.find((row) => row.year === year)?.members ?? 0
    for (const year of [2025, 2026]) assert.equal(changing(run, year) - changing(without, year), 1, `${year}: ${JSON.stringify([run.effects.years, without.effects.years])}`)
    await q(holdsSql(run))
    assert.deepEqual((await holdRows()).filter((row) => row.badge_key === 'new_years_eve'), waiting.filter((row) => row.badge_key === 'new_years_eve'), 'storing the list twice holds a badge once')
    ok('FT-0404: the dry run lists each moved show, badge, year and goal and writes nothing; its list of holds can be stored', true)

    await member(ADMIN, () => q('select public.decide_badge_hold($1, false)', [eve.id]))
    assert.deepEqual(await evaluate(), [], 'no stays no')
    await member(ADMIN, () => q('select public.decide_badge_hold($1, true)', [eve.id]))
    assert.deepEqual(await evaluate(), ['new_years_eve:2025'])
    assert.equal((await badges())['new_years_eve:2025'], '2025-12-31')
    ok('MIG-127: zone, start times and timetable are saved together as previewed; new badges wait for a yes, old ones and their dates stay', true)

    // Earned without the moved show: another New Year's Eve makes the same badge for another year; and a hold does not stop what a later show earns.
    await q("insert into private.badge_holds(user_id, badge_key, scope_year, kind, shows, reason) values ($1, 'new_years_eve', 2024, 'award', array[$2::uuid], 'test')", [CASEY, show(3)])
    await q("insert into shows(id, title, date_time, time_local, venue, city, venue_id) values ($1, 'Dates 7', '2025-01-01T03:00:00Z', '19:00', 'Canyon Hall', 'Los Angeles', $2)", [show(7), HALL])
    await q("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(7), CASEY])
    assert.ok((await evaluate()).includes('new_years_eve:2024'), 'a held badge the member earns by another show is awarded like any other')
    ok('MIG-127: a held badge is awarded as soon as the member earns it without the moved show', true)
    assert.deepEqual(logged.mock.calls.map((entry) => entry.arguments).filter(([first]) => !String(first).startsWith('(node:')), [], 'nothing was logged as an error')
  } finally {
    logged.mock.restore()
    Date.now = realNow
    mock.timers.reset()
    globalThis.permissionSession = undefined
    globalThis.permissionAdminFor = undefined
  }
}
