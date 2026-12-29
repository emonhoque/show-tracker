// What a member chose by hand (Set of the Night FT-0391, Hall of Fame FT-0389) while a show is cancelled, postponed or moved to a coming date
// (FT-0293, MIG-152): nobody went to it, so nobody else sees the choice and none is added; the row itself stays, and the choice is back,
// unchanged, when the show takes place after all. Real roles and functions on PostgreSQL. All data is synthetic.
import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (family, n) => `ef${family}93000-0000-4000-8000-${String(n).padStart(12, '0')}`
const FAN = id(0, 1), ADMIN = id(0, 2), FRIEND = id(0, 3)
const NIGHT = id(1, 1), DAY1 = id(1, 2), DAY2 = id(1, 3), OTHER = id(1, 4)
const FEST = id(2, 1)
const act = (n) => id(3, n)

export async function showStatusFavoritesChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db)
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const check = (title, cond, detail) => ok(`status and favorites: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  await seedMembers(db, [[FAN, 'fan', 'Fern Fan'], [ADMIN, 'admin', 'Dina Desk'], [FRIEND, 'friend', 'Finn Friend']].map(([user, mail, name]) => ({ id: user, email: `sf-${mail}@example.test`, name })), [ADMIN])
  await q("insert into public.show_series (id, name, slug, type) values ($1, 'Kept Fest', 'kept-fest', 'festival')", [FEST])
  for (const [show, title, days, group] of [[NIGHT, 'Kept Night', 30, null], [DAY1, 'Kept Fest One', 21, FEST], [DAY2, 'Kept Fest Two', 20, FEST], [OTHER, 'Other Night', 10, null]]) {
    await q("insert into public.shows (id, title, date_time, time_local, venue, city, series_id) values ($1, $2, date_trunc('hour', now()) - make_interval(days => $3), '20:00', 'Hall', 'City', $4)", [show, title, days, group])
    await q("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')", [show, FAN])
  }
  for (const [n, show, name] of [[1, NIGHT, 'Alpha'], [2, NIGHT, 'Beta'], [3, DAY1, 'Gamma'], [4, OTHER, 'Delta']]) await q("insert into public.show_lineup (id, show_id, slot, billed_name, billing) values ($1, $2, $3, $4, 'Headliner')", [act(n), show, n, name])

  const change = async (show, action, start = null) => {
    const { s, d } = await one('select lifecycle_status s, date_time d from public.shows where id = $1', [show])
    const epoch = (await one('select epoch::text e from private.badge_input_epoch')).e
    return member(ADMIN, () => one('select * from public.set_show_lifecycle($1, $2, $3::jsonb, $4, $5, $6::jsonb, $7)', [show, action, JSON.stringify({ lifecycle_status: s, date_time: d }), start, start && '20:00', '[]', epoch]))
  }
  const pick = (show, entries) => member(FAN, () => one('select public.save_set_of_the_night($1, $2::uuid[]) r', [show, entries]))
  const picks = (viewer, show) => member(viewer, () => q('select user_id, entry_ids, state from public.show_sets_of_the_night($1)', [show]))
  const hall = async (viewer) => (await member(viewer, () => one('select public.member_hall_of_fame($1) v', [FAN]))).v
  const own = async () => (await one('select hall_of_fame v from public.member_preferences where user_id = $1', [FAN]))?.v ?? {}
  const saveHall = async (value) => (await member(FAN, async () => one('select public.set_my_hall_of_fame($1::jsonb, $2::jsonb) v', [JSON.stringify(value), JSON.stringify(await stored)]))).v
  const rows = () => one('select (select jsonb_agg(to_jsonb(s) order by s.show_id) from public.sets_of_the_night s where s.user_id = $1) sets, (select hall_of_fame from public.member_preferences where user_id = $1) hall', [FAN])
  const ids = (list, key = 'show') => (list ?? []).map((entry) => entry[key])

  await pick(NIGHT, [act(1)])
  let stored = own()
  const full = { concerts: [{ show: OTHER }, { show: NIGHT }], sets: [{ show: NIGHT, entries: [act(1)] }, { show: OTHER, entries: [act(4)] }], festivals: [{ series: FEST, show: DAY1 }] }
  await saveHall(full)
  const before = await rows()
  const [friendSees, hallShown] = [await picks(FRIEND, NIGHT), await hall(FRIEND)]
  check('the choices are there to begin with', friendSees.length === 1 && same(ids(hallShown.concerts), [OTHER, NIGHT]) && hallShown.sets.length === 2 && hallShown.festivals.length === 1, { friendSees, hallShown })

  for (const [action, word] of [['cancel', 'cancelled'], ['postpone', 'postponed']]) {
    await change(NIGHT, action)
    check(`others see no pick at a ${word} show, and its member still has theirs, not as a current one`, (await picks(FRIEND, NIGHT)).length === 0 && (await picks(FAN, NIGHT)).every((row) => row.state !== 'current'), await picks(FAN, NIGHT))
    const now = await hall(FRIEND)
    check(`the Hall of Fame leaves a ${word} show and its set out, and keeps the rest in order`, same(ids(now.concerts), [OTHER]) && same(ids(now.sets), [OTHER]) && now.festivals.length === 1, now)
    check(`no set can be chosen at a ${word} show`, !!(await failure(() => pick(NIGHT, [act(2)]))))
    check('nothing the member stored was touched', same(await rows(), before))
  }
  await change(NIGHT, 'restore')
  check('taking place after all, the pick and both choices are back as they were', same(await picks(FRIEND, NIGHT), friendSees) && same(await hall(FRIEND), hallShown) && same(await rows(), before), await hall(FRIEND))

  // A festival edition is held by its first day: while that day is off the edition is hidden; another day being off changes nothing.
  await change(DAY2, 'cancel')
  check('another day of the festival cancelled leaves the edition shown', (await hall(FRIEND)).festivals.length === 1)
  await change(DAY1, 'cancel')
  check('the day an edition is held by being cancelled hides the edition', (await hall(FRIEND)).festivals.length === 0)
  await change(DAY1, 'restore')
  await change(DAY2, 'restore')
  check('and restoring it brings the edition back', same(await hall(FRIEND), hallShown))

  // Saving the list while a chosen show is off keeps that choice in its place, and refuses to add one that is off.
  await change(NIGHT, 'cancel')
  stored = own()
  const saved = await saveHall({ ...full, concerts: [{ show: NIGHT }, { show: OTHER }] }).catch((error) => error)
  check('a save keeps the hidden choice where the member puts it', same(ids(saved.concerts), [NIGHT, OTHER]) && same(ids((await hall(FRIEND)).concerts), [OTHER]), saved?.message ?? saved)
  await change(DAY2, 'cancel')
  stored = own()
  check('a show that is off cannot be newly chosen', !!(await failure(() => saveHall({ ...full, concerts: [{ show: DAY2 }] }))))
  await change(DAY2, 'restore')

  // Moved to a coming date: it has not happened yet, so the choice waits.
  await change(NIGHT, 'reschedule', new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 40 * 86_400_000).toISOString())
  check('a show moved to a coming date holds the choices back until it has taken place', (await picks(FRIEND, NIGHT)).length === 0 && same(ids((await hall(FRIEND)).concerts), [OTHER]), await hall(FRIEND))
  const kept = await rows()
  check('and they are still the member’s own', kept.sets.length === 1 && kept.hall.concerts.length === 2, kept)
}
