// A file corrects shows (V2.3.1, MIG-139): title, start, venue and lineup, past ones included. From the file through the comparison, the preview of
// what it means for members and the saving, with the application's own routes and rules; requests are translated to SQL (not PostgREST), grants and
// functions are real. All data is synthetic.
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import './badge-permissions.mjs' // registers the session, admin client and badge-evaluation hooks used below
import { dbSession } from '../../helpers/database/db-session.mjs'
import { pgliteApi } from '../../helpers/database/pglite-api.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (family, n) => `f${family}000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const CASEY = id(0, 1), ADMIN = id(0, 2), PICKY = id(0, 3)
const [OLD, WEST, EAST] = [1, 2, 3].map((n) => id(1, n))
const show = (n) => id(2, n)
const [NOVA, TIDE] = [1, 2].map((n) => id(3, n))
const FEST = id(4, 1)
const NOW = new Date('2026-06-15T16:00:00Z')

export async function importCorrectionsChecks(db, ok) {
  const { q, one } = dbSession(db)
  await seedMembers(db, [[CASEY, 'casey', 'Casey Files'], [ADMIN, 'admin', 'Dana Files'], [PICKY, 'picky', 'Pat Picks']].map(([user, mail, name]) => ({ id: user, email: `ic-${mail}@example.test`, name })), [ADMIN])
  await q("insert into venues(id, name, city, country, time_zone) values ($1, 'Harbor Pavilion', 'Boston', 'US', null), ($2, 'Canyon Hall', 'Los Angeles', 'US', 'America/Los_Angeles'), ($3, 'Harbor Pavilion', 'Chicago', 'US', 'America/Chicago')", [OLD, WEST, EAST])
  await q("insert into venue_aliases(venue_id, alias, alias_key) values ($1, 'Harborlights', private.venue_key('Harborlights'))", [OLD])
  await q("insert into artists(id, artist_name, is_active) values ($1, 'Nova Lane', false), ($2, 'Low Tide', false)", [NOVA, TIDE])
  await q("insert into show_series(id, name, type) values ($1, 'Pier Fest', 'festival')", [FEST])
  // 1: entered at midnight, venue text from before its new name. 2: a show in a hall with another clock. 3: ahead. 4: ahead, and really last week.
  for (const [n, title, start, time, venue, city, record] of [[1, 'Barn Nite', '2025-08-02T04:00:00Z', '00:00', 'Harborlights', 'Boston', OLD], [2, 'Pier Night', '2025-09-13T00:00:00Z', '20:00', 'Harbor Pavilion', 'Boston', OLD],
    [3, 'Ahead', '2026-09-01T00:00:00Z', '20:00', 'Harbor Pavilion', 'Boston', OLD], [4, 'Wrong Year', '2027-06-06T00:00:00Z', '20:00', 'Harbor Pavilion', 'Boston', OLD]]) {
    await q('insert into shows(id, title, date_time, time_local, venue, city, venue_id) values ($1, $2, $3, $4, $5, $6, $7)', [show(n), title, start, time, venue, city, record])
    await q("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(n), CASEY])
  }
  await q("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going'), ($3, $2, 'maybe')", [show(1), PICKY, show(3)])

  const api = pgliteApi(db, { cap: 1000 })
  globalThis.permissionEvaluations = new Set()
  globalThis.permissionAdmin = api.client('service_role', null)
  globalThis.permissionAdminFor = (actor) => api.client('service_role', null, { 'x-audit-actor': actor })
  const signIn = (who) => { globalThis.permissionSession = { user: { id: who }, supabase: api.client('authenticated', who) } }
  const { NextRequest } = await import('next/server.js')
  const { POST } = await import('../../../app/api/data-transfer/admin/run/route.ts')
  const { readTransferRecords } = await import('../../../lib/data-transfer/records.server.ts')
  const { readTransferFile } = await import('../../../lib/data-transfer/file.ts')
  const { planTransfer, requestChanges } = await import('../../../lib/data-transfer/compare.ts')
  const { indexRecords } = await import('../../../lib/data-transfer/match.ts')
  const { evaluateAndUnlockBadges } = await import('../../../lib/badges.ts')

  let next = 1
  const review = async (kind, rows) => {
    const records = await readTransferRecords(api.client('authenticated', ADMIN), kind, NOW)
    const read = readTransferFile(JSON.stringify({ [kind]: rows }))
    assert.equal(read.ok, true, read.error)
    const index = indexRecords(kind, records.records), plan = planTransfer(index, read.file, { groups: records.groups, venues: records.venues, now: NOW })
    return { plan, index, request: { operation: id(9, next++), kind, format: 'json', file_name: 'x.json', rows: rows.length, changes: requestChanges(plan, new Set(plan.changes.map(({ key }) => key)), index) } }
  }
  const send = async (request) => { const response = await POST(new NextRequest('http://localhost/api/x', { method: 'POST', body: JSON.stringify(request) })); await api.idle(); return [response.status, await response.json()] }
  const evaluate = async (who = CASEY) => { await evaluateAndUnlockBadges(who, undefined, NOW, 'badges'); await api.idle() }
  const badges = async (who = CASEY) => (await q("select badge_key || coalesce(':' || scope_year, '') k, metadata ->> 'achievedOn' d from user_badges where user_id = $1 order by 1", [who])).map(({ k, d }) => `${k} ${d}`)
  const row = (n) => one('select title, date_time, time_local, venue, city, venue_id from shows where id = $1', [show(n)])

  const logged = mock.method(console, 'error', () => {})
  const realNow = Date.now
  mock.timers.enable({ apis: ['Date'], now: NOW })
  Date.now = realNow
  try {
    signIn(ADMIN)
    await evaluate(); await evaluate(PICKY)
    const earned = await badges()
    assert.ok(earned.includes('first_show 2025-08-02'), JSON.stringify(earned))

    // -- One file with a title, a start, an outdated venue name and a past lineup ----------------------------------------------------
    const file = [{ show_id: show(1), title: 'Barn Night', time: '19:30', venue: 'Harbor Pavilion', lineup: [{ artist: 'Nova Lane', artist_id: NOVA, billing: 'headliner' }, { artist: 'Low Tide', artist_id: TIDE }] }, { show_id: show(2) }]
    const first = await review('shows', file)
    assert.deepEqual(first.plan.changes.map((change) => [change.field, change.from, change.to, change.alone]), [
      ['title', 'Barn Nite', 'Barn Night', false], ['place', 'Harborlights, Boston', 'Harbor Pavilion, Boston', false], ['start', '2025-08-02 00:00', '2025-08-02 19:30', false],
      ['lineup', null, 'Nova Lane, headliner', false], ['lineup', null, 'Low Tide, support', false]])
    const before = await row(1)
    const [status, { effect }] = await send(first.request)
    assert.equal(status, 200)
    assert.deepEqual([effect.shows, effect.members, effect.years, effect.figures, effect.told], [1, 2, [], { artists: 2, venues: 0, cities: 0 }, { shows: 0, members: 0 }])
    assert.deepEqual([await row(1), await badges()], [before, earned], 'the preview writes nothing')
    // What the administrator saw is not the state any more: another member answered in the meantime.
    await q("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(1), ADMIN])
    const [stale, again] = await send({ ...first.request, print: effect.print })
    assert.deepEqual([stale, again.effect.members, (await row(1)).title], [409, 3, 'Barn Nite'])
    signIn(CASEY)
    assert.equal((await send({ ...first.request, print: again.effect.print }))[0], 403)
    signIn(ADMIN)
    const [saved, { result }] = await send({ ...first.request, print: again.effect.print })
    assert.deepEqual([saved, result.changed], [200, 1])
    const after = await row(1)
    assert.deepEqual([after.title, new Date(after.date_time).toISOString(), after.time_local, after.venue, after.venue_id], ['Barn Night', '2025-08-02T23:30:00.000Z', '19:30', 'Harbor Pavilion', OLD])
    assert.deepEqual((await q('select billed_name, billing, artist_id from show_lineup where show_id = $1 order by slot', [show(1)])).map((entry) => [entry.billed_name, entry.billing, entry.artist_id]), [['Nova Lane', 'Headliner', NOVA], ['Low Tide', 'Support', TIDE]])
    assert.equal((await q("select 1 from rsvps where show_id = $1 and status = 'going'", [show(1)])).length, 3)
    await evaluate()
    assert.deepEqual((await badges()).filter((badge) => earned.includes(badge)), earned, 'nothing earned is lost or gets another date')
    // Early Bird came from the midnight somebody typed for "unknown". It stays with its date, and no correction touches it.
    assert.equal(effect.keptDates, 2)
    assert.deepEqual(await q("select badge_key, kind, shows from private.badge_holds where user_id = $1", [CASEY]), [{ badge_key: 'early_bird_v2', kind: 'date', shows: [show(1)] }])
    // The same file again: nothing is left to change.
    assert.deepEqual([(await review('shows', file)).plan.changes.length, (await review('shows', file)).plan.unchanged], [0, 2])

    // -- Another venue with another clock: the show keeps its date and time as written -----------------------------------------------------
    const moved = await review('shows', [{ show_id: show(2), venue: 'Canyon Hall', city: 'Los Angeles' }])
    assert.deepEqual([moved.plan.changes[0].alone, /are then read on Los Angeles time/.test(moved.plan.changes[0].note)], [true, true])
    const [, movedEffect] = await send(moved.request)
    assert.deepEqual([movedEffect.effect.figures.venues, movedEffect.effect.figures.cities, movedEffect.effect.years], [1, 1, []])
    assert.equal((await send({ ...moved.request, print: movedEffect.effect.print }))[0], 200)
    const there = await row(2)
    assert.deepEqual([new Date(there.date_time).toISOString(), there.time_local, there.venue_id, there.city], ['2025-09-13T03:00:00.000Z', '20:00', WEST, 'Los Angeles'])

    // -- A venue name that leads to no record, and one of another town, are never guessed ----------------------------------------------------
    const lost = await review('shows', [{ show_id: show(2), venue: 'Nowhere Room' }, { show_id: show(1), venue: 'Canyon Hall' }])
    assert.deepEqual([lost.plan.changes.length, lost.plan.left.map(({ line, reason }) => [line, /Add it first|not in Boston/.test(reason)])], [0, [[1, true], [2, true]]])

    // -- Shows ahead: a new start is told, the venue's other name is not; the wrong year makes a show past ------------------------------------
    const ahead = await review('shows', [{ show_id: show(3), time: '21:00' }, { show_id: show(4), date: '2026-06-05' }])
    assert.deepEqual(ahead.plan.changes.map((change) => change.alone), [false, true])
    const [, aheadEffect] = await send(ahead.request)
    assert.deepEqual([aheadEffect.effect.told, aheadEffect.effect.years, aheadEffect.effect.shows], [{ shows: 1, members: 2 }, [{ year: 2026, members: 1 }], 1])
    assert.equal((await send({ ...ahead.request, print: aheadEffect.effect.print }))[0], 200)
    const renamed = await review('shows', [{ show_id: show(3), venue: 'Harborlights' }])
    const [, renamedEffect] = await send(renamed.request)
    assert.equal((await send({ ...renamed.request, print: renamedEffect.effect.print }))[0], 200)
    assert.deepEqual([(await row(3)).venue, renamedEffect.effect.told], ['Harborlights', { shows: 0, members: 0 }])

    // -- A past show put into a festival, and the city of a venue --------------------------------------------------------------------------
    const joined = await review('shows', [{ show_id: show(1), group: 'Pier Fest' }])
    const [, joinedEffect] = await send(joined.request)
    assert.deepEqual([joinedEffect.effect.shows, joinedEffect.effect.badges.map((badge) => `${badge.member}: ${badge.badge}`)], [1, ['Casey Files: Festival Debut', 'Dana Files: Festival Debut', 'Pat Picks: Festival Debut']])
    assert.equal((await send({ ...joined.request, print: joinedEffect.effect.print }))[0], 200)
    await evaluate()
    assert.ok(!(await badges()).some((badge) => badge.startsWith('festival')), 'a badge that only this file makes possible waits for an administrator')
    assert.equal((await q("select 1 from private.badge_holds where kind = 'award' and badge_key like 'festival%'")).length, 3)
    const place = await review('venues', [{ venue_id: WEST, city: 'Pasadena' }])
    const [, placeEffect] = await send(place.request)
    assert.deepEqual([placeEffect.effect.shows, placeEffect.effect.members], [1, 1])
    assert.equal((await send({ ...place.request, print: placeEffect.effect.print }))[0], 200)
    // What nobody's statistics count is saved at once, as before.
    assert.equal((await send((await review('venues', [{ venue_id: WEST, address: '1 Canyon Road' }])).request))[1].result?.changed, 1)
    assert.equal((await send((await review('shows', [{ show_id: show(3), title: 'Still ahead' }])).request))[1].result?.changed, 1)

    // -- One rule everywhere: an added artist counts for everyone who was Going, also for who had chosen their artists ------------------------
    const entry = async (name) => (await one('select id from show_lineup where show_id = $1 and billed_name = $2', [show(1), name])).id
    await q('insert into show_attendance_selections(show_id, user_id, reviewed_revision) select id, $2, lineup_revision from shows where id = $1', [show(1), PICKY])
    await q('insert into show_attendance_entries(show_id, user_id, entry_id) values ($1, $2, $3)', [show(1), PICKY, await entry('Nova Lane')])
    const chosen = () => q('select s.reviewed_revision, e.entry_id from show_attendance_selections s join show_attendance_entries e using (show_id, user_id) where s.show_id = $1 order by e.entry_id', [show(1)])
    const choice = await chosen()
    const byFile = await review('shows', [{ show_id: show(1), lineup: [{ artist: 'File Act' }] }])
    const [, fileEffect] = await send(byFile.request)
    assert.deepEqual([fileEffect.effect.members, fileEffect.effect.figures.artists], [3, 3], 'all three were Going; Pat had chosen the artists of this show, and gets the new one too')
    assert.equal((await send({ ...byFile.request, print: fileEffect.effect.print }))[0], 200)
    const pats = async () => (await q('select l.billed_name from show_attendance_entries e join show_lineup l on l.id = e.entry_id where e.show_id = $1 and e.user_id = $2 order by l.slot', [show(1), PICKY])).map((row) => row.billed_name)
    assert.deepEqual(await pats(), ['Nova Lane', 'File Act'], 'Low Tide stays left out')
    assert.deepEqual(new Set((await chosen()).map((row) => row.reviewed_revision)), new Set(choice.map((row) => row.reviewed_revision)), 'the added one stays marked as new')

    // An artist Pat left out goes in a correction and comes back in a later one: nobody's figures change for Pat, before and after saving.
    await q("update show_attendance_selections set left_out = array['name:gone act'] where show_id = $1 and user_id = $2", [show(1), PICKY])
    const back = await review('shows', [{ show_id: show(1), lineup: [{ artist: 'Gone  ACT' }] }])
    const [, backEffect] = await send(back.request)
    assert.deepEqual([backEffect.effect.members, backEffect.effect.figures.artists], [3, 2])
    assert.equal((await send({ ...back.request, print: backEffect.effect.print }))[0], 200)
    assert.deepEqual(await pats(), ['Nova Lane', 'File Act'])

    const { PUT } = await import('../../../app/api/shows/[id]/route.ts')
    const edit = async (added, extra = {}) => {
      const now = await one('select title, venue, city, venue_id, series_id, lineup_revision from shows where id = $1', [show(1)])
      const lineup = (await q('select id, billed_name, billing, artist_id from show_lineup where show_id = $1 order by slot', [show(1)])).map((row) => ({ artist: row.billed_name, position: row.billing, artist_id: row.artist_id, entry_id: row.id }))
      const { lineup_revision, ...rest } = now
      const response = await PUT(new NextRequest('http://localhost/api/x', { method: 'PUT', body: JSON.stringify({ ...rest, date_local: '2025-08-02', time_local: '19:30', lineup_revision, show_artists: [...lineup, ...added.map((artist) => ({ artist, position: 'Support' }))], ...extra }) }), { params: Promise.resolve({ id: show(1) }) })
      await api.idle()
      return [response.status, await response.json()]
    }
    const names = async () => (await q('select billed_name from show_lineup where show_id = $1 order by slot', [show(1)])).map((row) => row.billed_name)
    // Casey has seen five artists since show 2, and has the badge with that date. Two more at show 1 would move the date, and give Dana the badge.
    await q("insert into show_lineup(show_id, slot, billed_name, billing, added_revision) values ($1, 0, 'Late One', 'Headliner', 0), ($1, 1, 'Late Two', 'Support', 0)", [show(2)])
    await evaluate(); await evaluate(ADMIN)
    const held = await badges(), dana = await badges(ADMIN)
    assert.ok(held.some((badge) => /^diverse_taste_5 2025-09-1/.test(badge)) && !dana.some((badge) => badge.startsWith('diverse_taste')), JSON.stringify([held, dana]))
    const holds = () => q("select user_id, badge_key, kind, shows from private.badge_holds where reason = 'Corrected in Edit Show' order by user_id, badge_key")
    const [asked, shownEffect] = await edit(['Editor Act', 'Second Act'])
    assert.deepEqual([asked, shownEffect.reason, shownEffect.effect.members, shownEffect.effect.figures.artists, shownEffect.effect.keptDates, shownEffect.effect.badges.map(({ member }) => member)], [409, 'effect', 3, 3, 1, ['Dana Files']])
    assert.deepEqual(await names(), ['Nova Lane', 'Low Tide', 'File Act', 'Gone  ACT'], 'nothing is saved before the administrator has seen it')
    assert.equal((await edit(['Editor Act', 'Second Act'], { effect_print: '0'.repeat(64) }))[0], 409)
    assert.equal((await holds()).length, 0)
    assert.equal((await edit(['Editor Act', 'Second Act'], { effect_print: shownEffect.effect.print }))[0], 200)
    assert.deepEqual(await holds(), [{ user_id: CASEY, badge_key: 'diverse_taste_5', kind: 'date', shows: [show(1)] }, { user_id: ADMIN, badge_key: 'diverse_taste_5', kind: 'award', shows: [show(1)] }])
    // Nothing is added: saved at once. Another member adds one as before and is not told what it means for others.
    assert.equal((await edit([], { notes: 'Rain' }))[0], 200)
    signIn(CASEY)
    const [plain, answer] = await edit(['Member Act'])
    assert.deepEqual([plain, Object.hasOwn(answer, 'effect')], [200, false])
    signIn(ADMIN)
    assert.deepEqual(await names(), ['Nova Lane', 'Low Tide', 'File Act', 'Gone  ACT', 'Editor Act', 'Second Act', 'Member Act'])
    assert.deepEqual(await pats(), ['Nova Lane', 'File Act', 'Editor Act', 'Second Act', 'Member Act'], 'an artist somebody deselected stays deselected')
    await evaluate(); await evaluate(PICKY); await evaluate(ADMIN)
    assert.deepEqual([(await badges()).filter((badge) => held.includes(badge)), await badges(ADMIN)], [held, dana], 'earned badges keep their dates, and a new one waits for an answer')

    // -- One save with two questions: the show leaves its group and gets an artist -------------------------------------------------------
    const [tourA, tourB] = (await q("insert into show_series(name, type) values ('Two Questions A', 'tour'), ('Two Questions B', 'tour') returning id")).map((row) => row.id)
    const groupOf = async () => (await one('select series_id from shows where id = $1', [show(1)])).series_id
    assert.equal((await edit([], { series_id: tourA, series_from: FEST }))[0], 200, 'an agreed move without an added artist saves at once')
    signIn(CASEY)
    assert.equal((await edit([], { series_id: tourB, series_from: tourA }))[0], 403, 'a member changes no group')
    signIn(ADMIN)
    const [asksGroup, group] = await edit(['Third Act'], { series_id: tourB })
    assert.deepEqual([asksGroup, group.reason, group.moving.map((one) => one.group.id), group.to.id, Object.hasOwn(group, 'effect')], [409, 'group', [tourA], tourB, false])
    const [asksEffect, both] = await edit(['Third Act'], { series_id: tourB, series_from: tourA })
    assert.deepEqual([asksEffect, both.reason, await groupOf(), (await names()).includes('Third Act')], [409, 'effect', tourA, false], 'nothing is saved after the first answer')
    assert.equal((await edit(['Third Act'], { series_id: tourB, effect_print: both.effect.print }))[1].reason, 'group', 'the second answer alone is not enough')
    assert.equal((await edit(['Third Act'], { series_id: tourB, series_from: tourA, effect_print: both.effect.print }))[0], 200)
    assert.deepEqual([await groupOf(), (await names()).includes('Third Act')], [tourB, true])
    await evaluate(); await evaluate(ADMIN)
    assert.deepEqual((await badges()).filter((badge) => held.includes(badge)), held, 'earned badges keep their dates')

    // -- A refusal names the row and the record -------------------------------------------------------------------------------------------
    const bad = await review('shows', [{ show_id: show(1), lineup: [{ artist: 'Ghost', artist_id: id(3, 99) }] }])
    const [refused, { error }] = await send(bad.request)
    assert.deepEqual([refused, error], [400, 'Row 1, Barn Night: The artist_id of Ghost leads to no artist. Correct it, or leave it out.'])
    assert.deepEqual(logged.mock.calls.map((call) => String(call.arguments[0])).filter((text) => !text.includes('MODULE_TYPELESS')), [])
    ok('a file corrects titles, starts, venues and past lineups after its effect was seen, and keeps what hangs on them', true)
  } catch (error) {
    ok('a file corrects titles, starts, venues and past lineups after its effect was seen, and keeps what hangs on them', false, `${error.message}\n${error.stack}\n${JSON.stringify(logged.mock.calls.map((call) => call.arguments))}`)
  } finally {
    mock.timers.reset()
    logged.mock.restore()
  }
}
