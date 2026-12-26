import { dbSession } from '../../helpers/database/db-session.mjs'
import { migrationText } from '../../helpers/database/migration-source.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0226, FT-0227, FT-0295: the notification engine's tables and job functions. Synthetic data only. The rules under test:
// a member reads and marks only their own visible notifications and can create none except their own achievement unlock;
// scheduled reminders stay hidden until due and withdrawn ones never show; the push credentials of a device are unreadable
// to every API role; registering a device on a shared browser moves it to the signed-in member; the delivery worker leases
// each delivery once, settles stale ones, retries with back-off and removes a device the push service has dropped; the job
// ledger allows one live run per job; the show-change trigger records only a net change to an upcoming show; the service-role
// audience functions return only active members; the administrator summary carries no member or content.

const ADA = 'f2260000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f2260000-0000-4000-8000-000000000001'
const CAL = 'f2260000-0000-4000-8000-000000000002'
const OUTSIDER = 'f2260000-0000-4000-8000-0000000000ff' // an Auth account with no profile
const KEPT = 'f2260000-0000-4000-8000-0000000000c1' // lifecycle: the kept account of a consolidation
const DUP = 'f2260000-0000-4000-8000-0000000000c2' // its retired duplicate
const FROZEN = 'f2260000-0000-4000-8000-0000000000c3'
const GONE = 'f2260000-0000-4000-8000-0000000000c4' // a member who is removed
const SHOW = 'f2261000-0000-4000-8000-000000000001'
const PAST_SHOW = 'f2261000-0000-4000-8000-000000000002'
const PEOPLE = [{ id: ADA, email: 'ft226-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft226-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ft226-2@example.test', name: 'Cal Member' }]
const KEYS = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/synthetic-device-one'
const OTHER_ENDPOINT = 'https://updates.push.services.mozilla.com/wpush/v2/synthetic-device-two'

export async function notificationChecks(db, ok) {
  const { q, one, member, as, server, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e?.message ?? String(e)) } }
  await seedMembers(db, PEOPLE, [ADA])
  await db.query("update private.registration_policy set mode = 'open'")
  await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'ft226-out@example.test', now(), '{"provider":"email"}', '{}') on conflict do nothing`, [OUTSIDER])
  await db.query('delete from public.profiles where id = $1', [OUTSIDER])
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city) values
    ($1, 'Upcoming Fixture', now() + interval '3 days', '20:00', 'Hall', 'City'),
    ($2, 'Past Fixture', now() - interval '3 days', '20:00', 'Hall', 'City')`, [SHOW, PAST_SHOW])
  const code = (error) => error?.code ?? null
  const post = (user, key, extra = {}) => server(() => one(
    `insert into public.notifications (user_id, category, kind, title, body, url, reason, topic, dedup_key, visible_at, urgent, in_app)
     values ($1, $2, $3, $4, $5, $6, 'Fixture reason', $7, $8, coalesce($9::timestamptz, now()), $10, $11) returning id`,
    [user, extra.category ?? 'show_changes', extra.kind ?? 'show.changed', extra.title ?? 'A title', extra.body ?? 'A body', extra.url ?? `/shows/${SHOW}`, extra.topic ?? null, key, extra.visibleAt ?? null, extra.urgent ?? false, extra.inApp ?? true]))

  // -- History ----------------------------------------------------------------------------------------------------------
  const ben1 = await post(BEN, 'k-ben-1')
  const cal1 = await post(CAL, 'k-cal-1')
  await step('a member reads only their own notifications', async () => {
    const own = await member(BEN, () => q('select id from public.notifications'))
    return (own.length === 1 && own[0].id === ben1.id) || JSON.stringify(own)
  })
  await step('a member marks their own read and dismissed, and cannot change what it says, where it leads, or another member\'s', async () => {
    await member(BEN, () => q('update public.notifications set read_at = now(), dismissed_at = now() where id = $1', [ben1.id]))
    const text = await failure(() => member(BEN, () => q(`update public.notifications set title = 'Changed' where id = $1`, [ben1.id])))
    const link = await failure(() => member(BEN, () => q(`update public.notifications set url = '/elsewhere' where id = $1`, [ben1.id])))
    const theirs = await member(BEN, () => q('update public.notifications set read_at = now() where id = $1 returning id', [cal1.id]))
    const stored = await one('select read_at, dismissed_at from public.notifications where id = $1', [ben1.id])
    const calStored = await one('select read_at from public.notifications where id = $1', [cal1.id])
    return (stored.read_at && stored.dismissed_at && code(text) === '42501' && code(link) === '42501' && theirs.length === 0 && calStored.read_at === null) || JSON.stringify([code(text), code(link), theirs.length])
  })
  await step('the same dedup key creates one notification per member, never two', async () => {
    const duplicate = await failure(() => post(BEN, 'k-ben-1'))
    const other = await post(CAL, 'k-ben-1')
    return (code(duplicate) === '23505' && other.id !== undefined) || JSON.stringify([code(duplicate), other])
  })
  await step('a member cannot create a notification, except their own achievement unlock; the insert needs the member and category', async () => {
    const forged = await failure(() => member(BEN, () => q(`insert into public.notifications (user_id, category, kind, title, reason, dedup_key) values ($1, 'show_changes', 'show.changed', 'Forged', 'x', 'forged-1')`, [BEN])))
    const forOther = await failure(() => member(BEN, () => q(`insert into public.notifications (user_id, category, kind, title, reason, dedup_key) values ($1, 'achievements', 'achievement.unlocked', 'Forged', 'x', 'forged-2')`, [CAL])))
    const own = await member(BEN, () => q(`insert into public.notifications (user_id, category, kind, title, reason, dedup_key) values ($1, 'achievements', 'achievement.unlocked', 'Badge unlocked', 'You earned it', 'achievement:first') on conflict do nothing`, [BEN]))
    const again = await member(BEN, () => q(`insert into public.notifications (user_id, category, kind, title, reason, dedup_key) values ($1, 'achievements', 'achievement.unlocked', 'Badge unlocked', 'You earned it', 'achievement:first') on conflict do nothing`, [BEN]))
    const count = (await one(`select count(*)::int c from public.notifications where user_id = $1 and dedup_key = 'achievement:first'`, [BEN])).c
    return (code(forged) === '42501' && code(forOther) === '42501' && own.length === 0 && again.length === 0 && count === 1) || JSON.stringify([code(forged), code(forOther), count])
  })
  await step('a deep link must be a path inside the application', async () => {
    const outside = await Promise.all(['https://example.test/x', '//example.test/x', 'shows/1', '/a b', '/a\\b'].map((url) => failure(() => post(BEN, `k-url-${url}`, { url }))))
    return outside.every((e) => code(e) === '23514') || JSON.stringify(outside.map(code))
  })
  await step('a scheduled reminder stays hidden until it is due; a withdrawn or silent record never shows', async () => {
    await post(BEN, 'k-future', { visibleAt: new Date(Date.now() + 3600e3).toISOString() })
    const silent = await post(BEN, 'k-silent', { inApp: false })
    const withdrawn = await post(BEN, 'k-withdrawn')
    await server(() => q('update public.notifications set cancelled_at = now() where id = $1', [withdrawn.id]))
    const visible = await member(BEN, () => q(`select dedup_key from public.notifications where dedup_key in ('k-future', 'k-silent', 'k-withdrawn')`))
    const hidden = await member(BEN, () => q('update public.notifications set read_at = now() where id = $1 returning id', [silent.id]))
    return (visible.length === 0 && hidden.length === 0) || JSON.stringify([visible, hidden])
  })
  await step('a member deletes only their own notifications; anon and an Auth account without a profile read and write nothing', async () => {
    const gone = await member(BEN, () => q('delete from public.notifications where id = $1 returning id', [cal1.id]))
    const outsiderRead = await member(OUTSIDER, () => q('select id from public.notifications'))
    const outsiderWrite = await failure(() => member(OUTSIDER, () => q(`insert into public.notifications (user_id, category, kind, title, reason, dedup_key) values ($1, 'achievements', 'achievement.unlocked', 'x', 'x', 'out-1')`, [OUTSIDER])))
    const failures = []
    for (const sql of ['select 1 from public.notifications', 'select 1 from public.notification_preferences', 'select 1 from public.notification_settings', 'select 1 from public.push_subscriptions',
      'select 1 from public.notification_deliveries', 'select 1 from public.job_runs', 'select 1 from private.notification_events', 'select public.admin_notification_summary()']) {
      failures.push(code(await failure(() => as('anon', null, () => q(sql)))))
    }
    return (gone.length === 0 && outsiderRead.length === 0 && code(outsiderWrite) === '42501' && failures.every((c) => c === '42501')) || JSON.stringify([gone.length, outsiderRead.length, code(outsiderWrite), failures])
  })

  // -- Preferences and settings -----------------------------------------------------------------------------------------
  await step('a member saves category switches and settings together, reads them back, and nobody else sees them', async () => {
    await member(BEN, () => q(`select public.save_my_notification_settings($1::jsonb, $2::jsonb)`, [
      JSON.stringify([{ category: 'show_changes', in_app: true, push: false }, { category: 'achievements', in_app: false, push: false }]),
      JSON.stringify({ quiet_enabled: false, quiet_start: '23:00', quiet_end: '07:30', timezone: 'Europe/London', reminder_lead: 'morning_of', lock_screen_details: false }),
    ]))
    await member(BEN, () => q(`select public.save_my_notification_settings($1::jsonb, null)`, [JSON.stringify([{ category: 'show_changes', in_app: true, push: true }])]))
    const prefs = await member(BEN, () => q('select category, in_app, push from public.notification_preferences order by category'))
    const settings = await member(BEN, () => one('select quiet_enabled, quiet_start::text qs, timezone, reminder_lead, lock_screen_details from public.notification_settings'))
    const others = await member(CAL, () => q('select 1 from public.notification_preferences union all select 1 from public.notification_settings'))
    return (prefs.length === 2 && prefs[0].category === 'achievements' && prefs[0].in_app === false && prefs[1].push === true && settings.quiet_enabled === false
      && settings.qs.startsWith('23:00') && settings.timezone === 'Europe/London' && settings.reminder_lead === 'morning_of' && settings.lock_screen_details === false && others.length === 0) || JSON.stringify([prefs, settings, others])
  })
  await step('invalid choices are refused: equal quiet times, an unknown reminder timing, a malformed zone, a non-member', async () => {
    const attempt = (settings) => failure(() => member(BEN, () => q('select public.save_my_notification_settings(null, $1::jsonb)', [JSON.stringify({ quiet_enabled: true, quiet_start: '22:00', quiet_end: '08:00', timezone: 'America/New_York', reminder_lead: 'evening_before', lock_screen_details: true, ...settings })])))
    const results = [await attempt({ quiet_end: '22:00' }), await attempt({ reminder_lead: 'tomorrow' }), await attempt({ timezone: 'not a zone!' }),
      await failure(() => member(OUTSIDER, () => q('select public.save_my_notification_settings(null, $1::jsonb)', [JSON.stringify({ quiet_enabled: true, quiet_start: '22:00', quiet_end: '08:00', timezone: 'America/New_York', reminder_lead: 'off', lock_screen_details: true })])))]
    return (results.slice(0, 3).every((e) => code(e) === '23514') && code(results[3]) === '42501') || JSON.stringify(results.map(code))
  })

  // -- Push devices -----------------------------------------------------------------------------------------------------
  const register = (user, endpoint = ENDPOINT, label = 'Chrome on Windows') => member(user, () => one('select public.register_push_subscription($1, $2, $3, $4) id', [endpoint, KEYS.p256dh, KEYS.auth, label])).then((r) => r.id)
  await step('a member registers a device; its endpoint and keys are unreadable by any API role, only the digest is', async () => {
    const id = await register(BEN)
    const listed = await member(BEN, () => one('select id, label, endpoint_digest from public.push_subscriptions where id = $1', [id]))
    const reads = await Promise.all(['endpoint', 'p256dh', 'auth'].map((column) => failure(() => member(BEN, () => q(`select ${column} from public.push_subscriptions`)))))
    const star = await failure(() => member(BEN, () => q('select * from public.push_subscriptions')))
    const insert = await failure(() => member(BEN, () => q(`insert into public.push_subscriptions (user_id, endpoint, endpoint_digest, p256dh, auth) values ($1, 'https://fcm.googleapis.com/x', repeat('a', 64), $2, $3)`, [BEN, KEYS.p256dh, KEYS.auth])))
    const digest = await one(`select encode(sha256(convert_to($1, 'UTF8')), 'hex') d`, [ENDPOINT])
    return (listed.label === 'Chrome on Windows' && listed.endpoint_digest === digest.d && reads.every((e) => code(e) === '42501') && code(star) === '42501' && code(insert) === '42501') || JSON.stringify([listed, reads.map(code), code(star), code(insert)])
  })
  await step('registering the same device again updates it (no duplicate), keeping a label when none is given', async () => {
    const before = await one('select id from public.push_subscriptions where endpoint = $1', [ENDPOINT])
    const again = await member(BEN, () => one('select public.register_push_subscription($1, $2, $3, null) id', [ENDPOINT, KEYS.p256dh, KEYS.auth]))
    const rows = await q('select label from public.push_subscriptions where endpoint = $1', [ENDPOINT])
    return (again.id === before.id && rows.length === 1 && rows[0].label === 'Chrome on Windows') || JSON.stringify([again, rows])
  })
  await step('a device registered by another account on the same browser moves to the signed-in member', async () => {
    await register(CAL, ENDPOINT, 'Same browser')
    const rows = await q('select user_id from public.push_subscriptions where endpoint = $1', [ENDPOINT])
    const benNow = await member(BEN, () => q('select id from public.push_subscriptions'))
    return (rows.length === 1 && rows[0].user_id === CAL && benNow.length === 0) || JSON.stringify([rows, benNow])
  })
  await step('an invalid device is refused (not https, malformed keys), an Auth account without a profile cannot register, and a member holds at most ten', async () => {
    const http = await failure(() => member(BEN, () => q('select public.register_push_subscription($1, $2, $3, null)', ['http://fcm.googleapis.com/x', KEYS.p256dh, KEYS.auth])))
    const keys = await failure(() => member(BEN, () => q('select public.register_push_subscription($1, $2, $3, null)', [OTHER_ENDPOINT, 'short', KEYS.auth])))
    const outsider = await failure(() => member(OUTSIDER, () => q('select public.register_push_subscription($1, $2, $3, null)', [OTHER_ENDPOINT, KEYS.p256dh, KEYS.auth])))
    for (let i = 0; i < 10; i += 1) await register(BEN, `https://fcm.googleapis.com/fcm/send/limit-${i}`, `Device ${i}`)
    const eleventh = await failure(() => register(BEN, 'https://fcm.googleapis.com/fcm/send/limit-10'))
    const again = await register(BEN, 'https://fcm.googleapis.com/fcm/send/limit-3', 'Renamed')
    return (code(http) === '23514' && code(keys) === '23514' && code(outsider) === '42501' && code(eleventh) === '22023' && eleventh.hint === 'notifications' && Boolean(again)) || JSON.stringify([code(http), code(keys), code(outsider), code(eleventh)])
  })
  await step('a member removes their own device and no one else\'s', async () => {
    // A member can name a device only by its id (or the digest): the endpoint column is not readable, so it cannot be a filter.
    const byEndpoint = await failure(() => member(CAL, () => q('delete from public.push_subscriptions where endpoint = $1 returning id', [ENDPOINT])))
    const theirs = await member(CAL, () => q('delete from public.push_subscriptions where endpoint_digest = encode(sha256(convert_to($1, \'UTF8\')), \'hex\') returning id', [ENDPOINT]))
    const others = await member(BEN, () => q(`delete from public.push_subscriptions where label like 'Device %' or label = 'Renamed' returning id`))
    const calDevice = await register(CAL, OTHER_ENDPOINT, 'Firefox')
    const leftover = await member(BEN, () => q('delete from public.push_subscriptions where id = $1 returning id', [calDevice]))
    return (code(byEndpoint) === '42501' && theirs.length === 1 && others.length === 10 && leftover.length === 0) || JSON.stringify([code(byEndpoint), theirs.length, others.length, leftover.length])
  })

  // -- Delivery worker --------------------------------------------------------------------------------------------------
  await db.query('delete from public.push_subscriptions')
  const bendevice = await register(BEN, 'https://fcm.googleapis.com/fcm/send/ben-phone', 'Ben phone')
  const note = async (key, extra) => (await post(BEN, key, extra)).id
  const plan = (notification, subscription, scheduled = 'now()') => db.query(`insert into public.notification_deliveries (notification_id, user_id, subscription_id, scheduled_for) values ($1, $2, $3, ${scheduled})`, [notification, BEN, subscription])
  const claim = (limit = 25) => server(() => one('select public.claim_notification_deliveries($1) c', [limit])).then((r) => r.c)
  const complete = (id, outcome, error = null, retry = null) => server(() => one('select public.complete_notification_delivery($1, $2, $3, $4) done', [id, outcome, error, retry])).then((r) => r.done)
  const state = (notification) => one('select status, attempts, error_code, leased_until from public.notification_deliveries where notification_id = $1', [notification])

  await step('the delivery worker leases a due delivery once with what the sender needs, and a second worker gets nothing', async () => {
    const id = await note('d-1'); await plan(id, bendevice)
    const first = await claim()
    const second = await claim()
    const item = first[0]
    return (first.length === 1 && second.length === 0 && item.subscription.endpoint === 'https://fcm.googleapis.com/fcm/send/ben-phone' && item.subscription.p256dh === KEYS.p256dh
      && item.notification.title === 'A title' && item.lock_screen_details === false && item.attempts === 1 && (await state(id)).status === 'sending') || JSON.stringify([first, second])
  })
  await step('a sent delivery is recorded and the device remembers its last success', async () => {
    const id = (await one(`select id from public.notifications where dedup_key = 'd-1'`)).id
    const delivery = (await one('select id from public.notification_deliveries where notification_id = $1', [id])).id
    const done = await complete(delivery, 'sent')
    const again = await complete(delivery, 'sent')
    const device = await one('select last_success_at from public.push_subscriptions where id = $1', [bendevice])
    return (done === true && again === false && (await state(id)).status === 'sent' && device.last_success_at !== null) || JSON.stringify([done, again])
  })
  await step('a retried delivery waits and is attempted at most three times, then fails', async () => {
    const id = await note('d-retry'); await plan(id, bendevice)
    const delivery = (await one('select id from public.notification_deliveries where notification_id = $1', [id])).id
    const results = []
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const claimed = await claim()
      results.push(claimed.length === 1 && claimed[0].attempts === attempt)
      await complete(delivery, 'retry', 'push_service_unavailable', 30)
      if (attempt < 3) {
        const waiting = await state(id)
        results.push(waiting.status === 'pending' && (await claim()).length === 0)
        await db.query(`update public.notification_deliveries set scheduled_for = now() - interval '1 second' where id = $1`, [delivery])
      }
    }
    const final = await state(id)
    return (results.every(Boolean) && final.status === 'failed' && final.error_code === 'attempts_exhausted') || JSON.stringify([results, final])
  })
  await step('a device the push service dropped is removed and its delivery fails; five failures drop a device', async () => {
    const gone = await register(BEN, 'https://fcm.googleapis.com/fcm/send/ben-gone', 'Gone')
    const id = await note('d-gone'); await plan(id, gone)
    await claim()
    const delivery = (await one('select id from public.notification_deliveries where notification_id = $1', [id])).id
    await complete(delivery, 'gone')
    const removed = await q('select 1 from public.push_subscriptions where id = $1', [gone])
    const afterwards = await state(id)
    const flaky = await register(BEN, 'https://fcm.googleapis.com/fcm/send/ben-flaky', 'Flaky')
    for (let i = 0; i < 5; i += 1) {
      const n = await note(`d-flaky-${i}`); await plan(n, flaky)
      await claim()
      await complete((await one('select id from public.notification_deliveries where notification_id = $1', [n])).id, 'failed', 'rejected')
    }
    const dropped = await q('select 1 from public.push_subscriptions where id = $1', [flaky])
    return (removed.length === 0 && afterwards.status === 'failed' && afterwards.error_code === 'subscription_gone' && dropped.length === 0) || JSON.stringify([removed.length, afterwards, dropped.length])
  })
  await step('a delivery is not sent for a notification already read, dismissed or withdrawn, or more than a day late, or whose lease ran out three times', async () => {
    const read = await note('d-read'); const dismissed = await note('d-dismissed'); const withdrawn = await note('d-withdrawn'); const late = await note('d-late'); const stuck = await note('d-stuck')
    for (const n of [read, dismissed, withdrawn, late, stuck]) await plan(n, bendevice)
    await db.query('update public.notifications set read_at = now() where id = $1', [read])
    await db.query('update public.notifications set dismissed_at = now() where id = $1', [dismissed])
    await db.query('update public.notifications set cancelled_at = now() where id = $1', [withdrawn])
    await db.query(`update public.notification_deliveries set scheduled_for = now() - interval '25 hours' where notification_id = $1`, [late])
    await db.query(`update public.notification_deliveries set status = 'sending', attempts = 3, leased_until = now() - interval '1 minute' where notification_id = $1`, [stuck])
    const claimed = await claim()
    const states = Object.fromEntries(await Promise.all([['read', read], ['dismissed', dismissed], ['withdrawn', withdrawn], ['late', late], ['stuck', stuck]].map(async ([name, n]) => [name, (await state(n)).status])))
    return (claimed.length === 0 && states.read === 'cancelled' && states.dismissed === 'cancelled' && states.withdrawn === 'cancelled' && states.late === 'expired' && states.stuck === 'failed') || JSON.stringify([claimed.length, states])
  })
  await step('a member sees their delivery history without the device, the text or any credential; the worker functions are closed to members and anon', async () => {
    const own = await member(BEN, () => q('select status from public.notification_deliveries'))
    const hidden = await failure(() => member(BEN, () => q('select subscription_id from public.notification_deliveries')))
    const cal = await member(CAL, () => q('select status from public.notification_deliveries'))
    const closed = []
    for (const sql of ['select public.claim_notification_deliveries(1)', `select public.complete_notification_delivery('${BEN}', 'sent')`, `select public.start_job_run('x')`, 'select public.run_notification_maintenance()',
      'select public.read_due_notification_events(1)', 'select public.notification_active_members(null)']) {
      closed.push(code(await failure(() => member(BEN, () => q(sql)))), code(await failure(() => as('anon', null, () => q(sql)))))
    }
    return (own.length > 0 && code(hidden) === '42501' && cal.length === 0 && closed.every((c) => c === '42501')) || JSON.stringify([own.length, code(hidden), cal.length, closed])
  })

  // -- Job ledger -------------------------------------------------------------------------------------------------------
  await step('a job has one live run; a second start is refused until it finishes or its lease passes', async () => {
    const first = await server(() => one(`select public.start_job_run('fixture-job', 60) id`)).then((r) => r.id)
    const second = await server(() => one(`select public.start_job_run('fixture-job', 60) id`)).then((r) => r.id)
    const other = await server(() => one(`select public.start_job_run('other-job', 60) id`)).then((r) => r.id)
    const finished = await server(() => one(`select public.finish_job_run($1, 'succeeded', '{"sent": 2}'::jsonb) done`, [first])).then((r) => r.done)
    const third = await server(() => one(`select public.start_job_run('fixture-job', 60) id`)).then((r) => r.id)
    await db.query(`update public.job_runs set lease_until = now() - interval '1 second' where id = $1`, [third])
    const fourth = await server(() => one(`select public.start_job_run('fixture-job', 60) id`)).then((r) => r.id)
    const expired = await one('select status, error_code from public.job_runs where id = $1', [third])
    return (first && second === null && other && finished === true && third && fourth && expired.status === 'failed' && expired.error_code === 'lease_expired') || JSON.stringify([first, second, finished, third, fourth, expired])
  })
  await step('a job with its own lease lists its runs already finished, beside a live run, and an administrator reads them', async () => {
    const live = await server(() => one(`select public.start_job_run('apple-music-releases', 60) id`)).then((r) => r.id)
    await server(() => q(`insert into public.job_runs (job, status, started_at, lease_until, finished_at, summary, error_code)
      values ('apple-music-releases', 'succeeded', now(), now(), now(), '{"linked": 2}', null), ('apple-music-releases', 'skipped', now(), now(), now(), '{}', 'switched_off')`))
    const listed = await member(ADA, () => q(`select status, summary from public.job_runs where job = 'apple-music-releases' order by status`))
    const refused = await failure(() => member(ADA, () => q(`insert into public.job_runs (job, lease_until) values ('apple-music-releases', now())`)))
    await db.query('delete from public.job_runs where id = $1', [live])
    return (listed.map((r) => r.status).join() === 'running,skipped,succeeded' && listed[2].summary.linked === 2 && code(refused) === '42501') || JSON.stringify([listed, code(refused)])
  })
  await step('job names, leases and summaries are validated', async () => {
    const run = await server(() => one(`select public.start_job_run('validated-job') id`)).then((r) => r.id)
    const results = [await failure(() => server(() => q(`select public.start_job_run('Bad Name')`))), await failure(() => server(() => q(`select public.start_job_run('ok', 5)`))),
      await failure(() => server(() => q(`select public.finish_job_run($1, 'bogus')`, [run]))),
      await failure(() => server(() => q(`select public.finish_job_run($1, 'succeeded', ('{"x": "' || repeat('y', 5000) || '"}')::jsonb)`, [run])))]
    await server(() => q(`select public.finish_job_run($1, 'skipped')`, [run]))
    return results.map(code).join() === '22023,22023,22023,23514' || JSON.stringify(results.map(code))
  })

  // -- Show-change outbox -----------------------------------------------------------------------------------------------
  await step('moving an upcoming show records one outbox event with the previous values and the editor; other edits and past shows record none', async () => {
    await db.query('delete from private.notification_events')
    await member(ADA, () => q(`update public.shows set date_time = date_time + interval '2 hours' where id = $1`, [SHOW]))
    await member(ADA, () => q(`update public.shows set title = 'Renamed Fixture' where id = $1`, [SHOW]))
    await member(ADA, () => q(`update public.shows set date_time = date_time + interval '1 hour' where id = $1`, [PAST_SHOW]))
    await member(ADA, () => q(`update public.shows set venue = venue where id = $1`, [SHOW]))
    const events = await q('select kind, subject_id, actor_id, payload from private.notification_events')
    return (events.length === 1 && events[0].kind === 'show.changed' && events[0].subject_id === SHOW && events[0].actor_id === ADA && events[0].payload.venue === 'Hall' && 'date_time' in events[0].payload) || JSON.stringify(events)
  })
  await step('the job reads events only after the settle window and marks them handled; handled events are removed by retention after a week', async () => {
    const early = await server(() => one('select public.read_due_notification_events(10) e')).then((r) => r.e)
    await db.query(`update private.notification_events set process_after = now() - interval '1 minute'`)
    const due = await server(() => one('select public.read_due_notification_events(10) e')).then((r) => r.e)
    const done = await server(() => one('select public.complete_notification_events($1::bigint[]) n', [due.map((e) => e.id)])).then((r) => r.n)
    const after = await server(() => one('select public.read_due_notification_events(10) e')).then((r) => r.e)
    await db.query(`update private.notification_events set processed_at = now() - interval '8 days'`)
    const maintenance = await server(() => one('select public.run_notification_maintenance() m')).then((r) => r.m)
    return (early.length === 0 && due.length === 1 && done === 1 && after.length === 0 && maintenance.events === 1) || JSON.stringify([early.length, due.length, done, after.length, maintenance])
  })
  await step('members and anon cannot touch the outbox or any trigger function', async () => {
    const results = []
    for (const sql of ['select * from private.notification_events', 'select private.record_show_change()']) {
      results.push(code(await failure(() => member(BEN, () => q(sql)))), code(await failure(() => as('anon', null, () => q(sql)))))
    }
    return results.every((c) => c === '42501') || JSON.stringify(results)
  })

  // -- Retention --------------------------------------------------------------------------------------------------------
  await step('retention removes history after 90 days, finished deliveries and runs after 30, and keeps live ones', async () => {
    const old = await note('r-old'); const recent = await note('r-recent')
    await db.query(`update public.notifications set created_at = now() - interval '91 days' where id = $1`, [old])
    await plan(recent, bendevice)
    await db.query(`update public.notification_deliveries set created_at = now() - interval '31 days', status = 'sent' where notification_id = $1`, [recent])
    await db.query(`insert into public.notification_deliveries (notification_id, user_id, subscription_id, scheduled_for, created_at, status) select id, user_id, $2, now(), now() - interval '40 days', 'pending' from public.notifications where dedup_key = 'k-ben-1' and user_id = $1`, [BEN, bendevice])
    await db.query(`update public.job_runs set status = 'succeeded', finished_at = now() where job = 'other-job'`)
    await db.query(`update public.job_runs set started_at = now() - interval '31 days' where job = 'other-job'`)
    const result = await server(() => one('select public.run_notification_maintenance() m')).then((r) => r.m)
    const pending = await q(`select 1 from public.notification_deliveries where status = 'pending' and created_at < now() - interval '30 days'`)
    return (result.notifications === 1 && result.deliveries >= 1 && result.job_runs === 1 && pending.length === 1) || JSON.stringify([result, pending.length])
  })

  // -- Audience (active members only) -----------------------------------------------------------------------------------
  await step('the service-role audience functions return only active members and are closed to members', async () => {
    await db.query(`insert into public.rsvps (show_id, user_id, name, status) values ($1, $2, 'Ben Member', 'going'), ($1, $3, 'Cal Member', 'maybe')
      on conflict do nothing`, [SHOW, BEN, CAL])
    const audience = await server(() => q('select user_id, status from public.notification_show_audience($1) order by status', [SHOW]))
    const active = await server(() => one('select public.notification_active_members($1::uuid[]) ids', [[BEN, CAL, OUTSIDER]])).then((r) => r.ids)
    const candidates = await server(() => q(`select user_id from public.notification_reminder_candidates(now(), now() + interval '7 days')`))
    const wide = await failure(() => server(() => q(`select * from public.notification_reminder_candidates(now(), now() + interval '30 days')`)))
    const closed = await failure(() => member(BEN, () => q('select * from public.notification_show_audience($1)', [SHOW])))
    return (audience.length === 2 && active.length === 2 && !active.includes(OUTSIDER) && candidates.length === 1 && candidates[0].user_id === BEN && closed && code(closed) === '42501' && wide === null)
      || JSON.stringify([audience.length, active, candidates, code(closed), wide && wide.message])
  })

  // -- Account lifecycle: consolidation, freezing, removal -----------------------------------------------------------------------
  // What the hosted auth schema has and the stubs lack (consolidation signs the duplicate out).
  await db.exec(`alter table auth.users add column if not exists banned_until timestamptz;
    create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
      created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
  await seedMembers(db, [{ id: KEPT, email: 'ft226-kept@example.test', name: 'Kay Kept' }, { id: DUP, email: 'ft226-dup@example.test', name: 'Dee Duplicate' },
    { id: FROZEN, email: 'ft226-frozen@example.test', name: 'Fay Frozen' }, { id: GONE, email: 'ft226-gone@example.test', name: 'Gus Gone' }], [])
  await db.query(`update auth.users set email_confirmed_at = now() where id in ($1, $2)`, [KEPT, DUP])
  for (const [user, username] of [[KEPT, 'kept_name'], [DUP, 'dup_name'], [GONE, 'gone_name']]) await member(user, () => one('select public.set_my_username($1)', [username]))
  const device = (user, endpoint) => member(user, () => one('select public.register_push_subscription($1, $2, $3, $4) id', [endpoint, KEYS.p256dh, KEYS.auth, 'Fixture device'])).then((r) => r.id)
  const choose = (user, push) => member(user, () => one(`select public.save_my_notification_settings($1::jsonb, $2::jsonb)`, [JSON.stringify([{ category: 'show_changes', in_app: true, push }]),
    JSON.stringify({ quiet_enabled: false, quiet_start: '22:00', quiet_end: '08:00', timezone: 'America/New_York', reminder_lead: 'evening_before', lock_screen_details: push })]))
  const dueDelivery = async (user, key, subscription) => {
    const n = await post(user, key, { visibleAt: new Date(Date.now() - 60_000).toISOString() })
    await db.query(`insert into public.notification_deliveries (notification_id, user_id, subscription_id, scheduled_for) values ($1, $2, $3, now() - interval '1 minute')`, [n.id, user, subscription])
    return n.id
  }
  const kDevice = await device(KEPT, 'https://fcm.googleapis.com/fcm/send/synthetic-kept')
  const dDevice = await device(DUP, 'https://fcm.googleapis.com/fcm/send/synthetic-duplicate')
  await choose(KEPT, true); await choose(DUP, false)
  const keptDelivery = await dueDelivery(KEPT, 'k-kept-due', kDevice)
  const dupDelivery = await dueDelivery(DUP, 'k-dup-due', dDevice)
  const dupHistory = await post(DUP, 'k-dup-history')
  const dupReminder = await post(DUP, 'k-dup-reminder', { visibleAt: new Date(Date.now() + 86_400_000).toISOString(), topic: `reminder:${SHOW}` })
  await step('consolidating retires the duplicate\'s devices, choices and waiting reminders, keeps the kept account\'s own, and moves nothing to it', async () => {
    // Consolidation requires the duplicate to be frozen first.
    await db.query(`update auth.users set banned_until = now() + interval '1000 days' where id = $1`, [DUP])
    const preview = (await one('select private.preview_consolidation($1, $2, false, false) r', [KEPT, DUP])).r

    await db.query('select private.consolidate_accounts($1, $2, $3, $4, $5, $6, false, false)', [KEPT, DUP, ADA, 'signed_in_to_both', preview.digest, preview.confirm_with])
    const after = await one(`select
      (select count(*) from public.push_subscriptions where user_id = $1)::int dup_devices, (select count(*) from public.push_subscriptions where user_id = $2)::int kept_devices,
      (select count(*) from public.notification_preferences where user_id = $1)::int dup_prefs, (select count(*) from public.notification_settings where user_id = $1)::int dup_settings,
      (select count(*) from public.notification_preferences where user_id = $2)::int kept_prefs, (select count(*) from public.notification_settings where user_id = $2)::int kept_settings,
      (select status from public.notification_deliveries where id = (select id from public.notification_deliveries where notification_id = $3)) dup_delivery,
      (select cancelled_at is not null from public.notifications where id = $4) reminder_withdrawn,
      (select cancelled_at is null from public.notifications where id = $5) history_kept,
      (select count(*) from public.notifications where user_id = $2 and dedup_key like 'k-dup%')::int moved_to_kept`, [DUP, KEPT, dupDelivery, dupReminder.id, dupHistory.id])
    return (after.dup_devices === 0 && after.kept_devices === 1 && after.dup_prefs === 0 && after.dup_settings === 0 && after.kept_prefs === 1 && after.kept_settings === 1 &&
      after.dup_delivery === 'cancelled' && after.reminder_withdrawn === true && after.history_kept === true && after.moved_to_kept === 0) || JSON.stringify(after)
  })
  await step('a frozen or consolidated account is never sent a push planned for it earlier; an active member\'s due delivery is still leased', async () => {
    const fDevice = await device(FROZEN, 'https://fcm.googleapis.com/fcm/send/synthetic-frozen')
    const frozenDelivery = await dueDelivery(FROZEN, 'k-frozen-due', fDevice)
    await db.query(`update auth.users set banned_until = now() + interval '30 days' where id = $1`, [FROZEN])
    const claimed = await server(() => one('select public.claim_notification_deliveries(25, 90) c')).then((r) => r.c)
    const ids = claimed.map((c) => c.user_id)
    const frozen = await one('select status from public.notification_deliveries where notification_id = $1', [frozenDelivery])
    const kept = await one('select status, attempts from public.notification_deliveries where notification_id = $1', [keptDelivery])
    await db.query(`update auth.users set banned_until = null where id = $1`, [FROZEN])
    return (ids.includes(KEPT) && !ids.includes(FROZEN) && !ids.includes(DUP) && frozen.status === 'cancelled' && kept.status === 'sending' && kept.attempts === 1) || JSON.stringify([ids, frozen, kept])
  })
  await step('a push held for later is dropped if the member turns push off for its category before it is due', async () => {
    const lateDevice = await device(KEPT, 'https://fcm.googleapis.com/fcm/send/synthetic-kept-second')
    const note = await post(KEPT, 'k-kept-held', { visibleAt: new Date(Date.now() - 60_000).toISOString() })
    await db.query(`insert into public.notification_deliveries (notification_id, user_id, subscription_id, scheduled_for) values ($1, $2, $3, now() + interval '1 hour')`, [note.id, KEPT, lateDevice])
    await choose(KEPT, false)
    await db.query(`update public.notification_deliveries set scheduled_for = now() - interval '1 minute' where notification_id = $1`, [note.id])
    await server(() => one('select public.claim_notification_deliveries(25, 90) c'))
    const row = await one('select status from public.notification_deliveries where notification_id = $1', [note.id])
    await choose(KEPT, true)
    return row.status === 'cancelled' || JSON.stringify(row)
  })
  await step('removing a member deletes their notifications, choices, devices and deliveries with the profile', async () => {
    const gDevice = await device(GONE, 'https://fcm.googleapis.com/fcm/send/synthetic-gone')
    await choose(GONE, true)
    await dueDelivery(GONE, 'k-gone-due', gDevice)
    const plan = (await member(ADA, () => one('select public.admin_member_removal_preview($1) r', [GONE]))).r
    await member(ADA, () => q('select public.admin_remove_member($1, $2, $3)', [GONE, plan.confirm_with, plan.digest]))
    const left = await one(`select (select count(*) from public.notifications where user_id = $1)::int n, (select count(*) from public.push_subscriptions where user_id = $1)::int d,
      (select count(*) from public.notification_deliveries where user_id = $1)::int l, (select count(*) from public.notification_preferences where user_id = $1)::int p,
      (select count(*) from public.notification_settings where user_id = $1)::int s`, [GONE])
    return Object.values(left).every((n) => n === 0) || JSON.stringify(left)
  })

  // -- MIG-084: the stored default reminder timing ----------------------------------------------------------------------
  await step('MIG-084: the column defaults to the morning of the show; a stale evening-before row is repaired once, a later choice and every other timing are kept', async () => {
    const file = migrationText('20261225110000_reminder_timing_default.sql')
    await q('delete from public.notification_settings where user_id = any($1::uuid[])', [[ADA, BEN, CAL]])
    // Saved before the 9:00 AM default existed (pre-selected, never chosen), saved after it (a choice), and a timing that is not in question.
    await q(`insert into public.notification_settings (user_id, reminder_lead, updated_at) values
      ($1, 'evening_before', '2026-12-17 10:00:00-05'), ($2, 'evening_before', '2026-12-19 10:00:00-05'), ($3, 'off', '2026-12-17 10:00:00-05')`, [ADA, BEN, CAL])
    await db.exec(file)
    const lead = async (id) => (await one('select reminder_lead from public.notification_settings where user_id = $1', [id])).reminder_lead
    const repaired = [await lead(ADA), await lead(BEN), await lead(CAL)]
    await db.exec(file) // a second application changes nothing further
    const again = [await lead(ADA), await lead(BEN), await lead(CAL)]
    await q('delete from public.notification_settings where user_id = $1', [CAL])
    await q('insert into public.notification_settings (user_id) values ($1)', [CAL])
    const created = await lead(CAL)
    return (repaired.join() === 'morning_of,evening_before,off' && again.join() === repaired.join() && created === 'morning_of')
      || JSON.stringify({ repaired, again, created })
  })

  // -- Administrator summary --------------------------------------------------------------------------------------------
  await step('an administrator reads the push and job summary; members cannot, and the summary names no member or content', async () => {
    const summary = await member(ADA, () => one('select public.admin_notification_summary() s')).then((r) => r.s)
    const text = JSON.stringify(summary)
    const denied = await failure(() => member(BEN, () => q('select public.admin_notification_summary()')))
    const runs = await member(ADA, () => q('select job from public.job_runs'))
    const memberRuns = await member(BEN, () => q('select job from public.job_runs'))
    return (typeof summary.deliveries === 'object' && Array.isArray(summary.runs) && !text.includes(BEN) && !text.includes('A title') && code(denied) === '42501' && runs.length > 0 && memberRuns.length === 0)
      || JSON.stringify([text.slice(0, 200), code(denied), runs.length, memberRuns.length])
  })
}
