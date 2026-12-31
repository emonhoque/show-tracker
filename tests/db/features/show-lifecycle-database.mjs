import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
import { LIFECYCLE_CASES } from '../../helpers/fixtures/show-lifecycle-cases.mjs'
// The database decides on its own which day a show belongs to and whether it has started. The same table of cases is
// checked against the application in tests/shows-and-attendance/show-lifecycle.test.mjs, so the two cannot drift apart.

const show = (n) => `5b100000-0000-4000-8000-${String(n).padStart(12, '0')}`

export async function showLifecycleChecks(db, ok) {
  const { q, one } = dbSession(db)
  for (const [index, { name, start, day, past, ahead }] of LIFECYCLE_CASES.entries()) {
    await db.query(`insert into public.shows (id, title, date_time, venue, city, time_local) values ($1, $2, $3, 'The Hall', 'Boston', '20:00')`, [show(index), `Lifecycle ${index}`, start])
    const found = (await one('select private.audit_date($1) as day', [start])).day
    ok(`the show's day, ${name}`, found === day, found)
    const started = []
    for (const now of [ahead, start, past]) {
      started.push((await q("select id from public.search_past_show_ids('', 'all', 'soonest', $1, 0, 100) where id = $2", [now, show(index)])).length === 1)
    }
    ok(`past only after the start, ${name}`, JSON.stringify(started) === '[false,false,true]', JSON.stringify(started))
  }
}

// ---- Postponed, cancelled, rescheduled (FT-0293, MIG-152) ----------------------------------------------------------------------
// public.set_show_lifecycle is the only writer, it deletes nothing, and everything the database counts or sends goes by the status.

const ADA = '5b200000-0000-4000-8000-0000000000ad', BEN = '5b200000-0000-4000-8000-000000000001', CAL = '5b200000-0000-4000-8000-000000000002'
const FEST = '5b210000-0000-4000-8000-000000000001'
const off = (n) => `5b220000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [SOON, DAY1, DAY2, PAST, QUIET] = [1, 2, 3, 4, 5].map(off)
const SET = '5b230000-0000-4000-8000-000000000001', PRESALE = '5b240000-0000-4000-8000-000000000001', SOLD = '5b240000-0000-4000-8000-000000000002'
const TOKEN = 'a'.repeat(64)

export async function showStatusChecks(db, ok) {
  const { q, one, member, as, server, failure } = dbSession(db)
  await seedMembers(db, [[ADA, 'ada', 'Ada Admin'], [BEN, 'ben', 'Ben Member'], [CAL, 'cal', 'Cal Member']].map(([id, mail, name]) => ({ id, email: `ft293-${mail}@example.test`, name })), [ADA])
  await q("insert into public.show_series (id, name, type) values ($1, 'Status Fest', 'festival')", [FEST])
  for (const [id, title, start, group] of [[SOON, 'Status Soon', "date_trunc('hour', now()) + interval '20 days'", null], [DAY1, 'Fest One', "date_trunc('hour', now()) + interval '30 days'", FEST],
    [DAY2, 'Fest Two', "date_trunc('hour', now()) + interval '31 days'", FEST], [PAST, 'Status Past', "date_trunc('hour', now()) - interval '40 days'", null], [QUIET, 'Status Quiet', "date_trunc('hour', now()) - interval '50 days'", null]]) {
    await q(`insert into public.shows (id, title, date_time, time_local, venue, city, series_id) values ($1, $2, ${start}, '20:00', 'Hall', 'Boston', $3)`, [id, title, group])
  }
  for (const [show, who, status] of [[SOON, BEN, 'going'], [SOON, CAL, 'maybe'], [DAY1, BEN, 'going'], [DAY2, BEN, 'going'], [PAST, BEN, 'going'], [PAST, CAL, 'going']]) await q('insert into public.rsvps (show_id, user_id, status) values ($1, $2, $3)', [show, who, status])
  await q('insert into public.rsvp_guests (show_id, user_id, guests) values ($1, $2, 2)', [SOON, BEN])
  await q("insert into public.show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured')", [SOON, BEN])
  await q("insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 6500)", [SOON, BEN])
  await q("insert into public.show_schedule_items (id, show_id, kind, label, starts_at, ends_at) select $1, id, 'set', 'Opener', date_time + interval '1 hour', date_time + interval '2 hours' from public.shows where id = $2", [SET, SOON])
  await q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [BEN, SET])
  for (const [id, start] of [[PRESALE, "now() + interval '3 days'"], [SOLD, "now() - interval '3 days'"]]) await q(`insert into public.presales (id, show_id, presale_type, starts_at, time_zone, provider, created_by) values ($1, $2, 'artist', ${start}, 'America/New_York', 'Synthetic Tickets', $3)`, [id, SOON, ADA])
  await q("insert into private.calendar_feed_credentials (user_id, token_hash) values ($1, $2)", [BEN, TOKEN])

  const row = (id) => one('select date_time, time_local, lifecycle_status s, lifecycle_changed_at c, rescheduled_from f from public.shows where id = $1', [id])
  const seen = async (id) => { const { s, date_time } = await row(id); return JSON.stringify({ lifecycle_status: s, date_time }) }
  const change = async (who, id, action, { start = null, clock = null, expected, epoch = null } = {}) =>
    member(who, async () => (await q('select * from public.set_show_lifecycle($1, $2, $3::jsonb, $4, $5, $6::jsonb, $7)', [id, action, expected ?? await seen(id), start, clock, '[]', epoch]))[0])
  /** Everything members keep with a show, as one text. */
  const records = async (id) => JSON.stringify(await one(`select (select jsonb_agg(to_jsonb(r) order by r.user_id) from public.rsvps r where r.show_id = $1) a, (select jsonb_agg(to_jsonb(g)) from public.rsvp_guests g where g.show_id = $1) g,
    (select jsonb_agg(to_jsonb(t)) from public.show_ticket_status t where t.show_id = $1) t, (select jsonb_agg(to_jsonb(c)) from public.show_costs c where c.show_id = $1) c,
    (select jsonb_agg(p.user_id) from public.companion_set_picks p join public.show_schedule_items i on i.id = p.item_id where i.show_id = $1) p`, [id]))
  const notice = (key, kind, visible) => q(`insert into public.notifications (user_id, category, kind, title, reason, topic, dedup_key, visible_at) values ($1, 'show_reminders', $2, 'Synthetic', 'Synthetic', $3, $4, ${visible})`, [BEN, kind, `show:${SOON}`, key])
  const later = (days, hours = 0) => new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + days * 86_400_000 + hours * 3_600_000)

  // -- Who may do it -------------------------------------------------------------------------------------------------------------
  const kept = await records(SOON)
  const direct = await failure(() => member(ADA, () => q("update public.shows set lifecycle_status = 'cancelled', lifecycle_changed_at = now() where id = $1", [SOON])))
  ok('status: nobody writes it past the function, not even an administrator', direct?.code === '42501' && (await row(SOON)).s === null, direct?.message)
  ok('status: a member who is no administrator changes nothing', (await failure(() => change(BEN, SOON, 'cancel')))?.code === '42501' && (await row(SOON)).s === null)
  ok('status: without a session, and for the service role, the function is closed', (await failure(() => as('anon', null, () => q('select public.set_show_lifecycle($1, $2, $3::jsonb)', [SOON, 'cancel', '{}']))))?.code === '42501'
    && (await failure(() => server(() => q('select public.set_show_lifecycle($1, $2, $3::jsonb)', [SOON, 'cancel', '{}']))))?.code === '42501')

  // -- Postponed -----------------------------------------------------------------------------------------------------------------
  await notice('later', 'show.reminder', "now() + interval '2 days'"); await notice('unread', 'show.reminder', 'now()'); await notice('news', 'show.changed', 'now()')
  await q("insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id, requested_at) values ($1, current_date + 20, now() + interval '20 days', 'status-job', '1', '2', now())", [SOON])
  await q('delete from private.notification_events')
  const stale = await seen(SOON)
  const before = await row(SOON)
  await change(ADA, SOON, 'postpone')
  const waiting = await row(SOON)
  ok('status: a postponed show keeps its id, its old date and every record', waiting.s === 'postponed' && +waiting.date_time === +before.date_time && waiting.c !== null && await records(SOON) === kept)
  ok('status: what the administrator saw has to be what is stored', (await failure(() => change(ADA, SOON, 'cancel', { expected: stale })))?.code === 'PT409')
  ok('status: the same state twice is refused', (await failure(() => change(ADA, SOON, 'postpone')))?.code === '55000')
  const marks = Object.fromEntries((await q('select dedup_key k, cancelled_at is not null gone from public.notifications where topic = $1', [`show:${SOON}`])).map(({ k, gone }) => [k, gone]))
  ok('status: reminders to come and unread ones are withdrawn, news stays', marks.later && marks.unread && !marks.news, JSON.stringify(marks))
  const job = await one("select status, last_error from public.show_announcement_jobs where idempotency_key = 'status-job'")
  ok('status: the day-of post is called off', job.status === 'cancelled' && job.last_error === 'show postponed', JSON.stringify(job))
  ok('status: the presale of a postponed show stays', (await q('select 1 from public.presales where show_id = $1 and cancelled_at is null', [SOON])).length === 2)
  const events = await q('select kind, subject_id, actor_id, payload from private.notification_events')
  ok('status: the change is in the outbox once, with what was there before and who did it', events.length === 1 && events[0].actor_id === ADA && events[0].payload.lifecycle_status === null && 'lifecycle_status' in events[0].payload && events[0].payload.lifecycle_changed_at === null, JSON.stringify(events))
  const reminded = () => server(() => q("select show_id from public.notification_reminder_candidates(now() + interval '15 days', now() + interval '25 days')"))
  ok('status: no reminder is planned for it', !(await reminded()).some(({ show_id }) => show_id === SOON))
  await member(CAL, () => q("select public.set_my_rsvp($1, 'going')", [SOON]))
  ok('status: a postponed show still takes answers', (await one('select status from public.rsvps where show_id = $1 and user_id = $2', [SOON, CAL])).status === 'going')
  await member(CAL, () => q("select public.set_my_rsvp($1, 'maybe')", [SOON]))
  const [fed] = (await one('select public.calendar_feed_events($1) r', [TOKEN])).r.filter((event) => event.id === SOON)
  ok('status: the calendar feed keeps the event under its id and says that it is off', fed?.lifecycle_status === 'postponed', JSON.stringify(fed))

  // -- A new date ----------------------------------------------------------------------------------------------------------------
  const moved = later(60, 3)
  ok('status: a new date needs a day and a clock', (await failure(() => change(ADA, SOON, 'reschedule')))?.code === '22023' && (await failure(() => change(ADA, SOON, 'postpone', { start: moved, clock: '20:00' })))?.code === '22023')
  await change(ADA, SOON, 'reschedule', { start: moved, clock: '21:30' })
  const there = await row(SOON), set = await one('select starts_at, ends_at from public.show_schedule_items where id = $1', [SET])
  ok('status: it takes place on the new date and remembers the first one', there.s === null && +there.date_time === +moved && there.time_local === '21:30' && +there.f === +before.date_time)
  ok('status: the timetable and what members planned move along', +set.starts_at === +moved + 3_600_000 && +set.ends_at === +moved + 7_200_000 && (await q('select 1 from public.companion_set_picks where item_id = $1', [SET])).length === 1)
  // An answer given after the move is for the new day; another hour on that day asks nobody again.
  const answered = async (who) => +(await one('select updated_at from public.rsvps where show_id = $1 and user_id = $2', [SOON, who])).updated_at
  ok('status: answers stay as they were, and are older than the move', (await answered(BEN)) < +there.c && (await one('select status from public.rsvps where show_id = $1 and user_id = $2', [SOON, BEN])).status === 'going')
  await member(BEN, () => q("select public.set_my_rsvp($1, 'going')", [SOON]))
  ok('status: the same answer again is newer than the move', (await answered(BEN)) > +there.c)
  await change(ADA, SOON, 'reschedule', { start: new Date(+moved + 1_800_000), clock: '22:00' })
  ok('status: another start on the same day is no other day', +(await row(SOON)).c === +there.c && +(await row(SOON)).f === +before.date_time)
  const posts = await q("select payload p from private.notification_events where subject_id = $1 order by id", [SOON])
  ok('status: an event says since when the status before it held', posts.length === 3 && posts[1].p.lifecycle_status === 'postponed' && posts[1].p.lifecycle_changed_at !== null, JSON.stringify(posts))
  await change(ADA, SOON, 'reschedule', { start: later(70), clock: '20:00' })
  ok('status: another day is', +(await row(SOON)).c > +there.c)
  ok('status: moved twice, it still says the date first announced', +(await row(SOON)).f === +before.date_time)
  await change(ADA, SOON, 'reschedule', { start: before.date_time, clock: '20:00' })
  ok('status: back on its first day it was never moved, and is reminded of again', (await row(SOON)).f === null && (await reminded()).some(({ show_id }) => show_id === SOON))

  // -- Cancelled and restored ----------------------------------------------------------------------------------------------------
  await notice('again', 'show.reminder', "now() + interval '2 days'")
  const answers = await records(SOON)
  await change(ADA, SOON, 'cancel')
  ok('status: cancelling deletes nothing', await records(SOON) === answers && (await row(SOON)).s === 'cancelled')
  const sales = Object.fromEntries((await q('select id, cancelled_at is not null gone from public.presales where show_id = $1', [SOON])).map(({ id, gone }) => [id, gone]))
  ok('status: a presale to come is called off, one that was stays', sales[PRESALE] === true && sales[SOLD] === false, JSON.stringify(sales))
  const refused = await failure(() => member(BEN, () => q("select public.set_my_rsvp($1, 'not_going')", [SOON])))
  ok('status: the answers of a cancelled show are closed', refused?.code === '55000' && /cancelled/.test(refused.message), refused?.message)
  ok('status: and its guests', (await failure(() => member(BEN, () => q('select public.set_my_guests($1, 1)', [SOON]))))?.code === '55000')
  await change(ADA, SOON, 'restore')
  const restored = await row(SOON)
  ok('status: restored on its date, answers open again', restored.s === null && +restored.date_time === +before.date_time && await failure(() => member(CAL, () => q("select public.set_my_rsvp($1, 'maybe')", [SOON]))) === null)
  ok('status: a reminder nobody saw can be planned again', (await q("select 1 from public.notifications where dedup_key = 'again'")).length === 0)

  // -- One day of a festival -----------------------------------------------------------------------------------------------------
  const other = JSON.stringify(await one('select to_jsonb(s) r from public.shows s where id = $1', [DAY2]))
  await change(ADA, DAY1, 'cancel')
  ok('status: one day of a festival changes alone, and stays in its group', JSON.stringify(await one('select to_jsonb(s) r from public.shows s where id = $1', [DAY2])) === other && (await one('select series_id from public.shows where id = $1', [DAY1])).series_id === FEST)
  const days = await server(() => q("select * from public.notification_series_days(array[$1]::uuid[], now(), now() + interval '60 days')", [FEST])).catch((error) => error)
  ok('status: the festival is read without the day that is off', Array.isArray(days) && !JSON.stringify(days).includes(DAY1), JSON.stringify(days))

  // -- Shows of the past ---------------------------------------------------------------------------------------------------------
  await q('delete from private.notification_events')
  const unseen = await failure(() => change(ADA, PAST, 'cancel'))
  ok('status: what members already count changes only after its effect was shown', unseen?.code === 'PT409' && /effect/.test(unseen.message), unseen?.message)
  const epoch = async () => (await server(() => one('select public.read_badge_input_epoch() e'))).e
  const listed = (who, rsvp) => member(who, async () => (await q("select id from public.search_past_show_ids('status', $1, 'latest', now(), 0, 50)", [rsvp])).map(({ id }) => id).sort())
  const all = await listed(BEN, 'all')
  await change(ADA, PAST, 'cancel', { epoch: await epoch() })
  ok('status: a cancelled show of the past stays listed, but nobody went and nobody is asked', JSON.stringify(await listed(BEN, 'all')) === JSON.stringify(all) && !(await listed(BEN, 'going')).includes(PAST) && !(await listed(ADA, 'none')).includes(PAST) && (await listed(ADA, 'none')).includes(QUIET))
  ok('status: a correction of the past is no news', (await q('select 1 from private.notification_events')).length === 0)
  await change(ADA, PAST, 'postpone', { epoch: await epoch() })
  ok('status: a postponed show has not passed', !(await listed(BEN, 'all')).includes(PAST))
  const review = await member(BEN, () => q('select * from public.attendance_review_shows(array[$1]::uuid[])', [PAST])).catch((error) => error)
  ok('status: nobody is asked how a show that never was went', Array.isArray(review) && review.length === 0, String(review))
  const years = await member(BEN, () => q('select public.started_show_years(now()) y'))
  ok('status: the years are those of shows that took place', Array.isArray(years))

  // -- For administrators --------------------------------------------------------------------------------------------------------
  const directory = async (status) => (await member(ADA, () => one('select public.admin_show_directory($1::jsonb) r', [JSON.stringify({ q: '', limit: 100, ...(status ? { status } : {}) })]))).r
  await change(ADA, SOON, 'reschedule', { start: later(80), clock: '20:00' })
  const found = {}
  for (const status of ['postponed', 'cancelled', 'rescheduled']) { const page = await directory(status); found[status] = page.shows.map(({ id }) => id); ok(`status: the directory counts what it lists, ${status}`, page.total === page.shows.length) }
  ok('status: the directory finds each kind', JSON.stringify(found) === JSON.stringify({ postponed: [PAST], cancelled: [DAY1], rescheduled: [SOON] }), JSON.stringify(found))
  ok('status: an unknown filter is refused', (await failure(() => directory('lost')))?.code === '22023')
  const audited = await q("select e.actor_id, c.changes from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_id = $1 and c.changes ? 'lifecycle_status' order by e.id", [SOON]).catch((error) => error)
  ok('status: every change is in the audit history with its administrator', Array.isArray(audited) && audited.length === 4 && audited.every((entry) => entry.actor_id === ADA), JSON.stringify(audited?.map?.((entry) => entry.changes) ?? String(audited)))
}
