// MIG-180: what the Data API answers a member about other members' arrivals and guests is what the application shows of them.
// The end of a show's companion is worked out twice, in SQL and in lib/show-lifecycle.ts: both are compared here. Synthetic data only.
import './badge-permissions.mjs' // registers the application loader
import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (n) => `f1610000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(1), BEN = id(2), OUTSIDER = id(9)
const HOUR = 3_600_000

export async function answerVisibilityChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db)
  const { showWindow } = await import('../../../lib/show-lifecycle.ts')
  await seedMembers(db, [[ADA, 'av-ada', 'Ada'], [BEN, 'av-ben', 'Ben']].map(([user, mail, name]) => ({ id: user, email: `${mail}@example.test`, name })), [])
  const now = Date.now()
  const at = (hours) => new Date(now + hours * HOUR).toISOString()

  // Start (hours from now) and timetable (kind, start, end; hours from now) of each show.
  const cases = [
    ['on now, no timetable', -2, []],
    ['over by the default six hours and the grace', -8.5, []],
    ['kept open by a late set', -10, [['set', -1, 0]]],
    ['a set without an end counts an hour', -10, [['set', -2.5, null]]],
    ['closed after an early end', -5, [['set', -5, -3]]],
    ['a timetable that ends before the show starts', -4, [['set', -9, -8]]],
    ['doors alone publish no end', -7, [['doors', -8, null]]],
    ['a timetable left on a later date', -61, [['set', -2, 1]]],
    ['more than sixty hours ago', -62.5, [['set', -2, 1]]],
    ['starts tonight', 5, []],
    ['cancelled while it would be on', -2, [], 'cancelled'],
    ['postponed while it would be on', -2, [], 'postponed'],
  ]
  const shows = []
  for (const [index, [name, start, schedule, lifecycle = null]] of cases.entries()) {
    const show = id(100 + index)
    await q(`insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, $2, $3, '20:00', 'Hall', 'Boston')`, [show, name, at(start)])
    for (const [kind, from, to] of schedule) await q('insert into public.show_schedule_items (show_id, kind, label, starts_at, ends_at) values ($1, $2, $2, $3, $4)', [show, kind, at(from), to === null ? null : at(to)])
    await q('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [BEN, show])
    const window = showWindow(at(start), schedule.map(([kind, from, to]) => ({ kind, starts_at: at(from), ends_at: to === null ? null : at(to) })))
    if (lifecycle) await q('update public.shows set lifecycle_status = $2, lifecycle_changed_at = now() where id = $1', [show, lifecycle])
    shows.push({ show, name, open: !lifecycle && now < Date.parse(window.closesAt) })
  }
  const seen = new Set((await member(ADA, () => q('select show_id from public.companion_arrivals'))).map((row) => row.show_id))
  for (const { show, name, open } of shows) ok(`answer visibility: "${name}": another member's mark is ${open ? 'there' : 'gone'}, as on the page`, seen.has(show) === open)
  ok('answer visibility: some of these shows are open and some are not', shows.some((show) => show.open) && shows.some((show) => !show.open))
  ok('answer visibility: one’s own marks stay readable', (await member(BEN, () => q('select show_id from public.companion_arrivals'))).length === cases.length)
  ok('answer visibility: one’s own old mark can still be taken back', (await member(BEN, () => q('delete from public.companion_arrivals where user_id = $1 and show_id = $2 returning show_id', [BEN, id(108)]))).length === 1)

  const NIGHT = id(100), NEXT = id(109)
  await member(BEN, () => q("select public.set_my_rsvp($1, 'going')", [NIGHT]))
  await member(BEN, () => q("select public.set_my_rsvp($1, 'going')", [NEXT]))
  await member(BEN, () => q('select public.set_my_guests($1, 2)', [NEXT]))
  await member(ADA, () => q("select public.set_my_rsvp($1, 'not_going')", [NEXT]))
  const answers = await member(BEN, () => q('select user_id, name, status from public.rsvps where show_id = $1 order by status', [NEXT]))
  ok('answer visibility: every answer a page shows stays readable, Not going included', answers.map((row) => row.status).join() === 'going,not_going', JSON.stringify(answers))
  ok('answer visibility: so do guests', (await member(ADA, () => one('select guests from public.rsvp_guests where show_id = $1', [NEXT]))).guests === 2)
  for (const [what, sql] of [['when guests changed', 'select updated_at from public.rsvp_guests'], ['the order of guests in time', 'select user_id from public.rsvp_guests order by updated_at'],
    ['every column of the guests at once', 'select * from public.rsvp_guests']]) {
    for (const user of [ADA, BEN]) ok(`answer visibility: ${what} is refused`, (await failure(() => member(user, () => q(sql))))?.code === '42501')
  }
  ok('answer visibility: somebody who is no member reads no arrivals', (await member(OUTSIDER, () => q('select show_id from public.companion_arrivals'))).length === 0)
  for (const role of ['anon', 'service_role']) ok(`answer visibility: ${role} cannot ask which companions are open`, (await failure(() => as(role, null, () => q('select private.open_companion_show_ids()'))))?.code === '42501')
}
