// The notification job end to end against the throwaway local stack (FT-0226, FT-0227, FT-0295). Called by localreg.mjs with its helpers; not
// run on its own. What is real: Postgres with every migration, PostgREST, the service-role key, the application's own store
// (lib/notifications/supabase-store.server.ts), engine, consumers and job. What is replaced: only the push service, by a recorder, so nothing
// is sent anywhere. Recipients are synthetic members of this stack. The in-process suites prove the rules; this proves the TypeScript store and
// the database functions agree about names, types, privileges and the outbox.
import { registerHooks } from 'node:module'
import { createClient } from '@supabase/supabase-js'
import '../helpers/app/load-app-typescript.mjs'

let hooked = false

export async function notificationJob({ rec, psql, rows, API, SEC, rest, member, other, admin }) {
  if (!hooked) {
    hooked = true
    registerHooks({
      resolve(specifier, context, next) {
        return specifier === 'server-only' ? { shortCircuit: true, url: 'data:text/javascript,' } : next(specifier, context)
      },
    })
  }
  const { createSupabaseNotificationStore } = await import('../../lib/notifications/supabase-store.server.ts')
  const { runNotificationJob } = await import('../../lib/notifications/job.ts')
  const db = createClient(API, SEC, { auth: { persistSession: false, autoRefreshToken: false } })
  const store = createSupabaseNotificationStore(db)
  const sent = []
  const sender = { async send(target, message) { sent.push({ endpoint: target.endpoint, message }); return { status: 'sent' } } }

  // A show a few days out, answered Going by one member and Maybe by another; the first has one registered device.
  const show = psql(`insert into public.shows (title, date_time, venue, city, time_local) values ('Job Fixture Fest', now() + interval '5 days', 'Old Hall', 'Brooklyn', '20:00') returning id`).split('\n')[0]
  psql(`insert into public.rsvps (show_id, user_id, name, status) values ('${show}', '${member.id}', 'Member', 'going'), ('${show}', '${other.id}', 'Other', 'maybe')`)
  psql(`delete from public.push_subscriptions where user_id in ('${member.id}', '${other.id}')`)
  const endpoint = 'https://fcm.googleapis.com/fcm/send/lr-job-device'
  const registered = await rest('/rpc/register_push_subscription', { method: 'POST', body: { p_endpoint: endpoint, p_p256dh: 'B'.repeat(87), p_auth: 'a'.repeat(22), p_label: 'Synthetic phone' }, token: member.token })
  // LR-142 left this member with show-change pushes off and a generic lock screen. Turn pushes back on, with the details shown.
  await rest('/rpc/save_my_notification_settings', { method: 'POST', body: { p_categories: [{ category: 'show_changes', in_app: true, push: true }], p_settings: { quiet_enabled: false, quiet_start: '23:00', quiet_end: '07:00', timezone: 'America/Chicago', reminder_lead: 'morning_of', lock_screen_details: true } }, token: member.token })
  // Quiet hours are off for them (LR-142 and the call above), so a push is due at once whatever the time of day.
  const quietOff = psql(`select count(*) from public.notification_settings where user_id = '${member.id}' and quiet_enabled = false`) === '1'

  // Editing the venue of an upcoming show writes an outbox event in the same transaction; nothing is due for ten minutes.
  psql(`update public.shows set venue = 'New Hall' where id = '${show}'`)
  const events = rows(`select kind, subject_id, payload->>'venue' venue, process_after > now() later from private.notification_events where subject_id = '${show}'`)
  const early = await runNotificationJob(store, sender, new Date())
  psql(`update private.notification_events set process_after = now() - interval '1 minute' where subject_id = '${show}'`)

  // A live run holds the lease: an overlapping call answers busy and changes nothing.
  psql(`insert into public.job_runs (job, lease_until) values ('notifications', now() + interval '5 minutes')`)
  const busy = await runNotificationJob(store, sender, new Date())
  psql(`delete from public.job_runs where job = 'notifications' and status = 'running'`)

  const first = await runNotificationJob(store, sender, new Date())
  // Other earlier fixtures may leave their own notifications due once pushes are on, so judge the pushes about this show only.
  const pushes = sent.filter((push) => push.message.url === `/shows/${show}`)
  const created = rows(`select user_id, category, kind, title, url, reason, in_app, urgent, planned_at is not null planned from public.notifications where kind = 'show.changed' and url = '/shows/${show}' order by reason`)
  const deliveries = rows(`select d.status, d.attempts, d.error_code from public.notification_deliveries d join public.notifications n on n.id = d.notification_id where n.url = '/shows/${show}'`)
  const run = rows(`select status, summary, error_code from public.job_runs where job = 'notifications' order by started_at desc limit 1`)[0]
  const eventsLeft = Number(psql(`select count(*) from private.notification_events where subject_id = '${show}' and processed_at is null`))

  const again = await runNotificationJob(store, sender, new Date())
  const pushesAfter = sent.filter((push) => push.message.url === `/shows/${show}`).length
  const memberView = await rest(`/notifications?select=title,reason,url,read_at&kind=eq.show.changed&url=eq./shows/${show}`, { token: member.token })
  const otherView = await rest(`/notifications?select=title,reason&kind=eq.show.changed&url=eq./shows/${show}`, { token: other.token })

  rec('LR-143', 'the notification job against the real database: a venue edit becomes one notification for the member who is Going and one for the member who answered Maybe (reasons stated, link to the show), waits out its settle window, pushes once to the one registered device with the notification\'s own words, records the run with counts only, answers busy during a live run, and a second run adds and sends nothing',
    registered.status < 300 && quietOff && events.length === 1 && events[0].kind === 'show.changed' && events[0].venue === 'Old Hall' && events[0].later === true &&
    early.status === 'succeeded' && early.counts.changes_events === 0 && busy.status === 'busy' &&
    first.status === 'succeeded' && first.counts.changes_notified === 2 && first.counts.plan_deliveries === 1 && first.counts.send_sent === 1 &&
    created.length === 2 && created.every((n) => n.category === 'show_changes' && n.in_app && n.planned && n.url === `/shows/${show}` && /has a new venue/.test(n.title)) &&
    created.map((n) => n.reason).join('|') === 'You answered Maybe for this show.|You are going to this show.' &&
    pushes.length === 1 && pushes[0].endpoint === endpoint && /New Hall/.test(pushes[0].message.body) &&
    deliveries.length === 1 && deliveries[0].status === 'sent' && deliveries[0].attempts === 1 && deliveries[0].error_code === null &&
    run?.status === 'succeeded' && Object.values(run.summary).every((v) => typeof v === 'number') && run.error_code === null && eventsLeft === 0 &&
    again.status === 'succeeded' && again.counts.changes_notified === 0 && again.counts.send_sent === 0 && pushesAfter === 1 &&
    memberView.json?.length === 1 && /You are going/.test(memberView.json[0].reason) && otherView.json?.length === 1 && /Maybe/.test(otherView.json[0].reason),
    `register ${registered.status}, quiet off ${quietOff}, events ${JSON.stringify(events)}, early ${early.status}/${early.counts?.changes_events}, busy ${busy.status}, first ${first.status} ${JSON.stringify(first.counts)}, created ${created.length}, pushes ${pushes.length} of ${sent.length} (${sent.map((p) => p.message.url).join(' ')}), deliveries ${JSON.stringify(deliveries)}, run ${run?.status}, left ${eventsLeft}, again ${JSON.stringify(again.counts)}, views ${memberView.json?.length}/${otherView.json?.length}`)

  // A show starting soon gets a reminder for the member who is Going: created in advance, hidden until its time, once.
  const soon = psql(`insert into public.shows (title, date_time, venue, city, time_local) values ('Reminder Fixture', now() + interval '20 hours', 'Hall', 'City', '20:00') returning id`).split('\n')[0]
  psql(`insert into public.rsvps (show_id, user_id, name, status, updated_at) values ('${soon}', '${member.id}', 'Member', 'going', now() - interval '2 days'), ('${soon}', '${other.id}', 'Other', 'maybe', now() - interval '2 days')`)
  const reminders = await runNotificationJob(store, sender, new Date())
  const repeat = await runNotificationJob(store, sender, new Date())
  const reminder = rows(`select user_id, category, visible_at, cancelled_at from public.notifications where kind = 'show.reminder' and url = '/shows/${soon}'`)
  // A new venue with the same start: the reminder stands again with the new venue. A member who takes the answer back is not reminded, and is when they are Going again.
  const state = () => rows(`select cancelled_at is null standing, planned_at is null waiting, body from public.notifications where kind = 'show.reminder' and url = '/shows/${soon}'`)
  psql(`update public.shows set venue = 'Other Hall' where id = '${soon}'`)
  psql(`update private.notification_events set process_after = now() - interval '1 minute' where subject_id = '${soon}'`)
  const venueRun = await runNotificationJob(store, sender, new Date())
  const afterVenue = state()
  psql(`update public.rsvps set status = 'maybe', updated_at = now() - interval '2 days' where show_id = '${soon}' and user_id = '${member.id}'`)
  await runNotificationJob(store, sender, new Date())
  const afterMaybe = state()
  psql(`update public.rsvps set status = 'going' where show_id = '${soon}' and user_id = '${member.id}'`)
  await runNotificationJob(store, sender, new Date())
  const afterGoing = state()
  rec('LR-144b', 'a reminder that is not delivered yet follows the show and the answer in the real database: a new venue keeps the one reminder with the new venue in it, a member who is no longer Going loses it and one who is Going again has it back',
    venueRun.status === 'succeeded' && afterVenue.length === 1 && afterVenue[0].standing && afterVenue[0].waiting && /Other Hall/.test(afterVenue[0].body) &&
    afterMaybe.length === 1 && !afterMaybe[0].standing && afterGoing.length === 1 && afterGoing[0].standing && afterGoing[0].waiting,
    `${venueRun.status} ${JSON.stringify(venueRun.counts)}, ${JSON.stringify([afterVenue, afterMaybe, afterGoing])}`)
  // Cancelled, then on again for the same day (FT-0293): nobody is reminded of a show that is off, and the reminder stands again when it takes place.
  const status = (value) => {
    psql(`update public.shows set lifecycle_status = ${value}, lifecycle_changed_at = clock_timestamp() where id = '${soon}'`)
    psql(`update private.notification_events set process_after = now() - interval '1 minute' where subject_id = '${soon}'`)
  }
  status("'cancelled'")
  const offRun = await runNotificationJob(store, sender, new Date())
  const whileOff = state()
  status('null')
  const onRun = await runNotificationJob(store, sender, new Date())
  const onAgain = state()
  rec('LR-144c', 'a show that is cancelled and restored for the same day: its reminder is withdrawn while it is off, and the same one stands again afterwards',
    offRun.status === 'succeeded' && offRun.counts.changes_notified === 2 && whileOff.length === 1 && !whileOff[0].standing &&
    onRun.status === 'succeeded' && onRun.counts.changes_notified === 2 && onAgain.length === 1 && onAgain[0].standing && onAgain[0].waiting,
    `${offRun.status} ${JSON.stringify(offRun.counts)}, ${onRun.status} ${JSON.stringify(onRun.counts)}, ${JSON.stringify([whileOff, onAgain])}`)
  // Moving the show withdraws the reminder that is not yet visible; the next run schedules one for the new start.
  psql(`update public.shows set date_time = date_time + interval '1 day' where id = '${soon}'`)
  psql(`update private.notification_events set process_after = now() - interval '1 minute' where subject_id = '${soon}'`)
  await runNotificationJob(store, sender, new Date())
  const afterMove = rows(`select visible_at > now() later, cancelled_at is not null cancelled from public.notifications where kind = 'show.reminder' and url = '/shows/${soon}' order by created_at`)
  rec('LR-144', 'show reminders against the real database: only the member who is Going gets one, created ahead and kept for later (a second run adds none), and moving the show withdraws the one that was kept for later',
    reminders.status === 'succeeded' && reminders.counts.reminders_created === 1 && repeat.counts.reminders_created === 0 &&
    reminder.length === 1 && reminder[0].user_id === member.id && reminder[0].category === 'show_reminders' && reminder[0].cancelled_at === null &&
    afterMove.length >= 1 && afterMove[0].cancelled === true,
    `first ${reminders.status} ${JSON.stringify(reminders.counts)}, repeat ${repeat.counts?.reminders_created}, reminder ${JSON.stringify(reminder)}, after move ${JSON.stringify(afterMove)}`)

  // ---- LR-145: what an idle run costs, and what concurrency cannot break ----------------------------------------------------------
  const { produce } = await import('../../lib/notifications/engine.ts')
  // Settle anything the fixtures above left due, then count the requests of a run that has nothing to do.
  await runNotificationJob(store, sender, new Date())
  await runNotificationJob(store, sender, new Date())
  // On a busy computer the shows of the checks above are older than the 2 minutes after which they are announced, and that is repeated for 15 (MIG-134).
  psql("insert into private.new_show_notices (show_id, announced_at) select id, now() - interval '1 hour' from public.shows on conflict (show_id) do update set announced_at = excluded.announced_at")
  let requests = 0
  const paths = {}
  const counting = createClient(API, SEC, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (...args) => { requests += 1; const key = String(args[0]).replace(/^.*\/(rest|auth)\/v1\//, '').replace(/\?.*$/, ''); paths[key] = (paths[key] ?? 0) + 1; return fetch(...args) } } })
  const t0 = Date.now()
  const idle = await runNotificationJob(createSupabaseNotificationStore(counting), sender, new Date())
  const idleMs = Date.now() - t0
  // A review prompt another fixture of this stack already created is found again and not created again (reviews_created stays 0).
  const idleQuiet = Object.entries(idle.counts ?? {}).filter(([name]) => !name.startsWith('retention') && !['reminders_candidates', 'reviews_candidates', 'reviews_prompts'].includes(name)).every(([, value]) => value === 0 || typeof value !== 'number')

  // Two overlapping runs: the lease lets one work and turns the other away.
  const [one, two] = await Promise.all([runNotificationJob(store, sender, new Date()), runNotificationJob(createSupabaseNotificationStore(db), sender, new Date())])
  const statuses = [one.status, two.status].sort().join('+')

  // The same notification produced by two workers at once is stored once, and the second is counted as a duplicate.
  const key = `lr145-${Date.now()}`
  const asked = { userId: member.id, category: 'show_changes', kind: 'show.changed', title: 'Concurrent fixture', body: 'Same event.', url: '/shows', reason: 'Fixture.', dedupKey: key }
  const made = await Promise.all([produce(store, [asked], new Date()), produce(createSupabaseNotificationStore(db), [asked], new Date()), produce(store, [asked], new Date())])
  const stored = Number(psql(`select count(*) from public.notifications where user_id = '${member.id}' and dedup_key = '${key}'`))
  const createdTotal = made.reduce((sum, m) => sum + m.created, 0)

  // An idle run makes 17 requests (one announces new shows, one reads the presales about to start, one reads the standing show reminders, one the standing festival reminders). Two things depend on the clock and not on the code: from 03:00 to 10:00 UTC the reminder of the fixture moved
  // above is inside the look-ahead and is asked for again (4 more, nothing created), and the clean-up runs in the first five minutes of 03, 09, 15
  // and 21 UTC (1 more). So 22 is the most, at 03:00; with 21 this check would fail at night.
  rec('LR-145', 'the notification job costs a handful of requests and no work when nothing is due, overlapping runs never both work, and the same notification produced by concurrent workers is stored once',
    idle.status === 'succeeded' && requests >= 4 && requests <= 22 && idleQuiet && idleMs < 5000 &&
    statuses === 'busy+succeeded' && stored === 1 && createdTotal === 1,
    `idle ${idle.status} ${requests} requests ${JSON.stringify(paths)} in ${idleMs} ms counts ${JSON.stringify(idle.counts)}, overlapping ${statuses}, stored ${stored}, created ${createdTotal}`)

  // ---- LR-146: the post-show attendance review as a producer of the engine (V2.1 Task 6, FT-0074, DR-416) ----------------------------
  // A show that started two days ago, with its companion closed: Going for the member and for a second member who has answered the
  // review; a two-day festival over for a day, Going on both days for the member. Nothing here sends anything: push is off by default.
  const past = psql(`insert into public.shows (title, date_time, venue, city, time_local) values ('Review Fixture Night', now() - interval '2 days', 'Hall', 'City', '20:00') returning id`).split('\n')[0]
  psql(`insert into public.rsvps (show_id, user_id, name, status) values ('${past}', '${member.id}', 'Member', 'going'), ('${past}', '${other.id}', 'Other', 'going')`)
  const answered = await rest('/rpc/save_attendance_review', { method: 'POST', body: { p_show_id: past, p_status: 'dismissed' }, token: other.token })
  const series = psql(`insert into public.show_series (name, type) values ('Review Fixture Festival', 'festival') returning id`).split('\n')[0]
  psql(`insert into public.shows (title, date_time, venue, city, time_local, series_id) values
    ('Review Fest Day 1', now() - interval '3 days', 'Park', 'City', '14:00', '${series}'),
    ('Review Fest Day 2', now() - interval '2 days', 'Park', 'City', '14:00', '${series}')`)
  psql(`insert into public.rsvps (show_id, user_id, name, status) select id, '${member.id}', 'Member', 'going' from public.shows where series_id = '${series}'`)
  const firstDay = psql(`select id from public.shows where series_id = '${series}' order by date_time limit 1`).split('\n')[0]
  const sentBefore = sent.length
  const review = await runNotificationJob(store, sender, new Date())
  const reviewAgain = await runNotificationJob(store, sender, new Date())
  const mine = rows(`select category, kind, url, reason, in_app, urgent, dedup_key, topic from public.notifications where user_id = '${member.id}' and kind = 'attendance.review' order by dedup_key`)
  const others = Number(psql(`select count(*) from public.notifications where user_id = '${other.id}' and kind = 'attendance.review' and dedup_key = 'attendance-review:${past}'`))
  const answeredShow = rows(`select status from public.attendance_reviews where user_id = '${other.id}' and show_id = '${past}'`)
  const goingStill = rows(`select status from public.rsvps where show_id = '${past}' and user_id = '${member.id}'`)
  const visible = await rest(`/notifications?select=title,url&kind=eq.attendance.review`, { token: member.token })
  const direct = await db.from('attendance_reviews').select('show_id').limit(1)
  const schedules = await db.from('show_schedule_items').select('id').limit(1)
  const pushedForReview = sent.slice(sentBefore).filter((push) => /Which sets/.test(push.message.body ?? '') || /Which sets/.test(push.message.title ?? '')).length
  rec('LR-146', 'the post-show attendance review through the notification job on the real database: one in-app notification for a member who was Going to a show that is over, none for the member who already answered, one for a whole festival edition keyed on its first day, nothing twice, no push by default, no RSVP or review answer changed, and the job reads the review table and timetables only through its three functions',
    answered.status < 300 && review.status === 'succeeded' && review.counts.reviews_created >= 2 && reviewAgain.counts.reviews_created === 0 &&
    mine.some((n) => n.dedup_key === `attendance-review:${past}`) && mine.some((n) => n.dedup_key === `attendance-review:${firstDay}`) &&
    mine.every((n) => n.category === 'attendance_review' && n.url === '/' && n.in_app === true && n.urgent === false && n.topic?.startsWith('show:') && /You were going/.test(n.reason)) &&
    mine.filter((n) => n.dedup_key === `attendance-review:${past}`).length === 1 && mine.filter((n) => n.dedup_key === `attendance-review:${firstDay}`).length === 1 &&
    others === 0 && answeredShow.length === 1 && answeredShow[0].status === 'dismissed' && goingStill.length === 1 && goingStill[0].status === 'going' &&
    visible.json?.length >= 2 && pushedForReview === 0 &&
    direct.error !== null && schedules.error !== null,
    `answered ${answered.status}, run ${review.status} ${JSON.stringify(review.counts)}, again ${reviewAgain.counts?.reviews_created}, mine ${JSON.stringify(mine)}, others ${others}, answered ${JSON.stringify(answeredShow)}, going ${JSON.stringify(goingStill)}, visible ${visible.json?.length}, pushes ${pushedForReview}, direct ${direct.error?.code}/${schedules.error?.code}`)
  void admin
}
