// An administrator cancels, postpones, moves and restores a show of the past (FT-0293): the route shows first what that means for members, and
// then figures, badges and goals follow, with the dates of earned badges kept (V2.3.1). The application's own route and rules on real grants and
// functions; requests are translated to SQL (not PostgREST). All data is synthetic.
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import './badge-permissions.mjs' // registers the session, admin client and badge-evaluation hooks used below
import { dbSession } from '../../helpers/database/db-session.mjs'
import { pgliteApi } from '../../helpers/database/pglite-api.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (family, n) => `e${family}930000-0000-4000-8000-${String(n).padStart(12, '0')}`
const FAN = id(0, 1), ADMIN = id(0, 2), FRIEND = id(0, 3)
const HALL = id(1, 1), FEST = id(4, 1)
const show = (n) => id(2, n)
const NOW = new Date('2026-06-15T16:00:00Z')

export async function showStatusApplicationChecks(db, ok) {
  const { q, one } = dbSession(db)
  await seedMembers(db, [[FAN, 'fan', 'Fay Fan'], [ADMIN, 'admin', 'Dana Desk'], [FRIEND, 'friend', 'Fred Friend']].map(([user, mail, name]) => ({ id: user, email: `ss-${mail}@example.test`, name })), [ADMIN])
  await q("insert into venues(id, name, city, country, time_zone) values ($1, 'Status Hall', 'Boston', 'US', 'America/New_York')", [HALL])
  await q("insert into show_series(id, name, type) values ($1, 'Status Weekend', 'festival')", [FEST])
  // 1 to 5: nights Fay went to; the fifth makes the "5 shows" badge. 6 and 7: a festival's two days.
  for (const [n, start, group] of [[1, '2025-02-01T01:00:00Z', null], [2, '2025-03-01T01:00:00Z', null], [3, '2025-04-01T00:00:00Z', null], [4, '2025-05-01T00:00:00Z', null], [5, '2025-06-01T00:00:00Z', null], [6, '2025-08-02T00:00:00Z', FEST], [7, '2025-08-03T00:00:00Z', FEST]]) {
    await q("insert into shows(id, title, date_time, time_local, venue, city, venue_id, series_id) values ($1, $2, $3, '20:00', 'Status Hall', 'Boston', $4, $5)", [show(n), `Status ${n}`, start, HALL, group])
    if (n <= 5) await q("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(n), FAN])
  }
  await q("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(1), FRIEND])

  const api = pgliteApi(db, { cap: 1000 })
  globalThis.permissionEvaluations = new Set()
  globalThis.permissionAdmin = api.client('service_role', null)
  globalThis.permissionAdminFor = (actor) => api.client('service_role', null, { 'x-audit-actor': actor })
  const signIn = (who) => { globalThis.permissionSession = { user: { id: who }, supabase: api.client('authenticated', who) } }
  const { NextRequest } = await import('next/server.js')
  const { POST } = await import('../../../app/api/shows/[id]/lifecycle/route.ts')
  const { evaluateAndUnlockBadges } = await import('../../../lib/badges.ts')
  const { fetchAttendance } = await import('../../../lib/dashboard/queries.ts')

  const state = async (n) => { const { lifecycle_status, date_time } = await one('select lifecycle_status, date_time from shows where id = $1', [show(n)]); return { lifecycle_status, date_time: new Date(date_time).toISOString() } }
  const send = async (n, body) => {
    const response = await POST(new NextRequest('http://localhost/api/x', { method: 'POST', body: JSON.stringify({ expected: await state(n), ...body }) }), { params: Promise.resolve({ id: show(n) }) })
    await api.idle()
    return [response.status, await response.json()]
  }
  /** Asks for the effect, checks that nothing was written, and saves it. */
  const confirm = async (n, body) => {
    const before = await state(n)
    const [status, answer] = await send(n, body)
    assert.deepEqual([status, answer.reason], [409, 'effect'], JSON.stringify(answer))
    assert.deepEqual(await state(n), before, 'the preview writes nothing')
    const [saved, done] = await send(n, { ...body, effect_print: answer.effect.print })
    assert.equal(saved, 200, JSON.stringify(done))
    return { effect: answer.effect, show: done.show }
  }
  const evaluate = async (who = FAN) => { await evaluateAndUnlockBadges(who, undefined, NOW, 'badges'); await api.idle() }
  const badges = async (who = FAN) => (await q("select badge_key || coalesce(':' || scope_year, '') k, metadata ->> 'achievedOn' d from user_badges where user_id = $1 order by 1", [who])).map(({ k, d }) => `${k} ${d}`)
  const attended = async (who = FAN) => (await fetchAttendance(api.client('authenticated', who), who, NOW)).allTime.pastShows

  const logged = mock.method(console, 'error', () => {})
  const realNow = Date.now
  mock.timers.enable({ apis: ['Date'], now: NOW })
  Date.now = realNow
  try {
    signIn(ADMIN)
    await evaluate(); await evaluate(FRIEND)
    const earned = await badges()
    assert.ok(earned.includes('first_show 2025-01-31') && earned.some((badge) => badge.startsWith('shows_5 ')), JSON.stringify(earned))
    assert.equal(await attended(), 5)

    signIn(FAN)
    assert.equal((await send(1, { action: 'cancel' }))[0], 403)
    signIn(ADMIN)
    for (const [body, why] of [[{ action: 'lose' }, 'an unknown action'], [{ action: 'reschedule' }, 'no date'], [{ action: 'reschedule', date_local: '2025-02-30', time_local: '25:00' }, 'no such time'], [{ action: 'cancel', date_local: '2025-02-02' }, 'a date where none belongs']]) {
      assert.equal((await send(1, body))[0], 400, why)
    }

    // -- Cancelled: the first show of both, and the fifth of one ------------------------------------------------------------------
    const cancelled = await confirm(1, { action: 'cancel' })
    assert.deepEqual([cancelled.effect.shows, cancelled.effect.members, cancelled.effect.told], [1, 2, { shows: 0, members: 0 }])
    assert.equal(cancelled.show.lifecycle_status, 'cancelled')
    assert.deepEqual([await attended(), await attended(FRIEND)], [4, 0], 'no attendance for a show that never was')
    await evaluate(); await evaluate(FRIEND)
    assert.deepEqual((await badges()).filter((badge) => earned.includes(badge)), earned, 'what was earned stays, with its date')
    assert.ok((await badges(FRIEND)).some((badge) => badge.startsWith('first_show ')), 'also for a member who has no other show')
    assert.equal((await q("select 1 from rsvps where show_id = $1 and status = 'going'", [show(1)])).length, 2, 'the answers stay')
    ok('show status, past: a cancelled show stops counting, and earned badges keep their dates', true)

    // -- What was looked at is not the state any more -----------------------------------------------------------------------------
    const [, seen] = await send(2, { action: 'cancel' })
    await q("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(2), FRIEND])
    const [late, again] = await send(2, { action: 'cancel', effect_print: seen.effect.print })
    assert.deepEqual([late, again.reason, again.effect.members, (await state(2)).lifecycle_status], [409, 'effect', 2, null])
    // The answer is taken back: it moves a badge of its own (Flying Solo), which is not this test's matter.
    await q('delete from rsvps where show_id = $1 and user_id = $2', [show(2), FRIEND])
    const old = await state(3)
    await q("update shows set date_time = date_time + interval '1 hour' where id = $1", [show(3)])
    const [, moved] = await send(3, { action: 'postpone', expected: old })
    const [refused, why] = await send(3, { action: 'postpone', expected: old, effect_print: moved.effect.print })
    assert.deepEqual([refused, why.error, (await state(3)).lifecycle_status], [409, 'The show changed since you opened it. Reload it and try again.', null])
    ok('show status, past: an answer or an edit since the preview is noticed, and nothing is saved', true)

    // -- Restored, and held on another day ----------------------------------------------------------------------------------------
    await confirm(1, { action: 'restore' })
    assert.deepEqual([await attended(), await attended(FRIEND)], [5, 1])
    const held = await confirm(4, { action: 'reschedule', date_local: '2025-09-10', time_local: '19:30' })
    assert.equal(new Date(held.show.date_time).toISOString(), '2025-09-10T23:30:00.000Z')
    assert.equal(new Date(held.show.rescheduled_from).toISOString(), '2025-05-01T00:00:00.000Z')
    await evaluate()
    assert.deepEqual((await badges()).filter((badge) => earned.includes(badge)), earned)
    ok('show status, past: restored it counts again, and held on another day it counts there', true)

    // -- One day of a festival ----------------------------------------------------------------------------------------------------
    await q("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(6), FAN])
    const day = await confirm(7, { action: 'cancel' })
    assert.deepEqual([day.effect.members, (await state(6)).lifecycle_status, (await state(7)).lifecycle_status], [0, null, 'cancelled'])
    assert.ok(day.effect.badges.every((badge) => badge.member === 'Fay Fan'), 'whoever went to another day is looked at as well')
    ok('show status, past: a festival day is cancelled alone', true)

    // -- A show ahead needs no preview --------------------------------------------------------------------------------------------
    await q("update shows set date_time = '2099-01-10T01:00:00Z' where id = $1", [show(5)])
    const [plain, answer] = await send(5, { action: 'postpone' })
    assert.deepEqual([plain, answer.show?.lifecycle_status], [200, 'postponed'], JSON.stringify(answer))
    assert.deepEqual((await send(5, { action: 'postpone' })), [409, { error: 'This show is already postponed.', reason: 'state' }])
    ok('show status, ahead: saved at once', true)

    // -- Moved: who had answered is asked once whether it holds ---------------------------------------------------------------------
    const { readShow } = await import('../../../lib/show-read.ts')
    const asked = async () => { const read = await readShow(api.client('authenticated', FAN), FAN, show(5)); assert.equal(read.status, 'ok'); return [read.show.myStatus, read.show.reconfirm ?? false] }
    assert.deepEqual(await asked(), ['going', false], 'not while it waits for a date')
    assert.equal((await send(5, { action: 'reschedule', date_local: '2028-06-10', time_local: '20:00' }))[0], 200)
    assert.deepEqual(await asked(), ['going', true], 'the answer is kept, and asked about')
    assert.deepEqual(await asked(), ['going', true], 'reading changes nothing')
    await api.client('authenticated', FAN).rpc('set_my_rsvp', { p_show_id: show(5), p_status: 'going' })
    assert.deepEqual(await asked(), ['going', false], 'the same answer settles it')
    assert.equal((await send(5, { action: 'reschedule', date_local: '2028-06-10', time_local: '21:00' }))[0], 200)
    assert.deepEqual(await asked(), ['going', false], 'another hour asks nothing')
    ok('show status, moved: the answer stays and is asked about once', true)

    // -- The Journal: which shows can have a card, and what an existing card follows ---------------------------------------------------
    const { readCardShow, readCardShows } = await import('../../../lib/journal/server/facts.server.ts')
    const cardFor = async (n) => { const fan = api.client('authenticated', FAN); return [(await readCardShows(fan, FAN, NOW)).some(({ showId }) => showId === show(n)), (await readCardShow(fan, FAN, show(n)))?.facts.day ?? null] }
    assert.deepEqual(await cardFor(2), [true, '2025-02-28'])
    await confirm(2, { action: 'cancel' })
    assert.deepEqual(await cardFor(2), [false, null], 'none is offered, and one that exists keeps what it says')
    await confirm(2, { action: 'restore' })
    assert.deepEqual(await cardFor(2), [true, '2025-02-28'], 'restored it can have one again')
    await confirm(2, { action: 'reschedule', date_local: '2028-06-01', time_local: '20:00' })
    assert.deepEqual(await cardFor(2), [false, null], 'moved to a day still to come it waits for that day')
    ok('show status: a Journal card is for a show that took place', true)
  } finally {
    mock.timers.reset()
    logged.mock.restore()
  }
}
