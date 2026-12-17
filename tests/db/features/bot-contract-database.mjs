import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// docs/operations/BOT-SERVICE-CONTRACT.md sections 3 and 4, executed as the bot service would run them: as service_role, with the
// statements the contract states, against the real migration chain. Synthetic data only. PGlite is one session: two sessions
// racing a claim (for update skip locked) cannot be shown here and are covered by the bot repository's own integration run
// against a throwaway database built from this chain; what is shown is that the statements are valid, take exactly the rows
// they should, and that every later claim sees the earlier one. The privileges of real API roles are checked by `npm run test:auth`.

const ADA = 'f3060000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f3060000-0000-4000-8000-000000000001'
const CAL = 'f3060000-0000-4000-8000-000000000002'
const GUILD = '523456789012345678'
const CHANNEL = '623456789012345678'
const SHOW_GUILD = '723456789012345678'
const SHOW_CHANNEL = '823456789012345678'
const PEOPLE = [{ id: ADA, email: 'ft306-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft306-1@example.test', name: 'Ben Brown' }, { id: CAL, email: 'ft306-2@example.test', name: 'Cal Cole' }]
const DAY = 86400000

export async function botContractChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  const bot = (fn) => as('service_role', null, fn)
  await seedMembers(db, PEOPLE, [ADA])
  const iso = (days, minutes = 0) => new Date(Date.now() + days * DAY + minutes * 60000).toISOString()
  const hasSummary = (await one(`select to_regclass('public.show_attendance_public_summary') is not null v`)).v
  const hasOptOut = (await one(`select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'member_preferences' and column_name = 'share_attendance_names') v`)).v
  let standIn = false
  if (!hasSummary) {
    // The attendance projection is added by the attendance-name migration (FT-0305). Where it is not in the chain yet, a stand-in
    // with the contract's shape is used so the payload function can run; the checks marked "opt-out" run only against the real one.
    standIn = true
    await db.exec(`create view public.show_attendance_public_summary as
      select r.show_id, count(*)::integer as going_count, coalesce(array_agg(p.display_name order by r.updated_at, r.id), '{}'::text[]) as shared_names
        from public.rsvps r join public.profiles p on p.id = r.user_id where r.status = 'going' group by r.show_id;
      revoke all on public.show_attendance_public_summary from public, anon, authenticated, service_role;
      grant select on public.show_attendance_public_summary to service_role`)
  }

  // ===================================================================================================================
  // Section 3: presale announcements
  // ===================================================================================================================
  await db.query(`insert into public.presale_guild_settings (guild_id, role_id, configured_by, channel_id) values ($1, '923456789012345678', '123456789012345670', $2)`, [GUILD, CHANNEL])
  const SHOW = (await one(`insert into public.shows (title, date_time, venue, time_local, city) values ('Contract Night', now() + interval '60 days', 'Hall', '20:00', 'City') returning id`)).id
  const add = (user, over = {}) => member(user, () => one('select public.save_show_presale($1, $2, $3, $4, $5, $6, $7, $8) id', [
    SHOW, over.presale ?? null, over.type ?? 'fan_club', over.starts ?? iso(20), over.zone ?? 'America/New_York', over.provider ?? 'Provider',
    over.link === undefined ? null : over.link, over.code === undefined ? null : over.code])).then((r) => r.id)
  const cancel = (user, id) => member(user, () => q('select public.cancel_show_presale($1)', [id]))
  const rem = (presale) => one('select r.* from public.presale_reminders r join public.show_presales p on p.id = $1 and p.reminder_id = r.id', [presale])
  // The contract's atomic claim (3.4): the previous state comes back with the row.
  const claim = (n = 10) => bot(() => q(`with c as (
      select id, announcement_state as previous from public.presale_reminders
       where announcement_state in ('pending', 'update_pending', 'cancel_pending') order by created_at limit ${n} for update skip locked)
    update public.presale_reminders r set announcement_state = 'claiming', announcement_claimed_at = now()
      from c where r.id = c.id returning r.*, c.previous`))
  const finish = (id, state, extra = '') => bot(() => q(`update public.presale_reminders set announcement_state = $2 ${extra} where id = $1 and announcement_state = 'claiming' returning id`, [id, state]))

  const p1 = await add(BEN, { provider: 'Contract One', code: 'CODE1', link: 'https://example.test/one' })
  const r1 = await rem(p1)
  await step('3.3: an app-created row is in the bot\'s shape, managed (announcement_state pending), in the one configured guild and channel', async () =>
    r1.announcement_state === 'pending' && r1.announcement_claimed_at === null && r1.announcement_message_id === null && r1.status === 'pending' && r1.created_by === 'show-tracker' &&
    r1.guild_id === GUILD && r1.channel_id === CHANNEL && r1.role_id === '923456789012345678' && r1.presale_code === 'CODE1' && r1.description.length <= 200 && !/[<>@]/.test(r1.description))
  await step('3.4: the atomic claim takes the pending row once, returns its previous state and stamps the claim time; a second claim finds nothing', async () => {
    const first = await claim()
    const second = await claim()
    return first.length === 1 && first[0].id === r1.id && first[0].previous === 'pending' && first[0].announcement_state === 'claiming' && first[0].announcement_claimed_at !== null && second.length === 0
  })
  await step('3.4: while the bot holds the claim the application refuses to edit or cancel (presale_locked) and changes nothing', async () => {
    const edit = await failure(() => add(BEN, { presale: p1, provider: 'Changed' }))
    const stop = await failure(() => cancel(BEN, p1))
    const r = await rem(p1)
    return /presale_locked/.test(edit?.message) && /presale_locked/.test(stop?.message) && r.announcement_state === 'claiming' && !/Changed/.test(r.description)
  })
  await step('3.4: the bot records the post (announced, message id); the application then marks an edit update_pending and moves the one row', async () => {
    await finish(r1.id, 'announced', `, announcement_message_id = '1111111111111111111'`)
    await db.query(`insert into public.presale_reminder_subscribers (reminder_id, user_id) values ($1, '1000000000000000001')`, [r1.id])
    const newStart = iso(21)
    await add(BEN, { presale: p1, provider: 'Contract One', starts: newStart, code: 'CODE2', link: null })
    const r = await rem(p1)
    return r.id === r1.id && r.announcement_state === 'update_pending' && r.announcement_message_id === '1111111111111111111' && r.presale_code === 'CODE2' &&
      new Date(r.event_at).toISOString() === newStart && new Date(r.remind_at).getTime() === new Date(newStart).getTime() - 15 * 60000 && r.display_id === r1.display_id &&
      Number((await one('select count(*) n from public.presale_reminder_subscribers where reminder_id = $1', [r1.id])).n) === 1
  })
  await step('3.4: a second edit stays update_pending; the claim reports update_pending as the previous state; the bot applies it (announced)', async () => {
    await add(BEN, { presale: p1, provider: 'Contract One', starts: iso(21), code: 'CODE2', link: null })
    const [c] = await claim()
    await finish(r1.id, 'announced')
    return c.previous === 'update_pending' && (await rem(p1)).announcement_state === 'announced'
  })
  await step('3.4: cancelling an announced presale is cancel_pending and cancels the pending reminder; the bot retracts it (cancelled); no edit is possible after', async () => {
    await cancel(BEN, p1)
    const mid = await rem(p1)
    const [c] = await claim()
    await finish(r1.id, 'cancelled')
    const end = await rem(p1)
    const edit = await failure(() => add(BEN, { presale: p1, provider: 'Late' }))
    return mid.announcement_state === 'cancel_pending' && mid.status === 'cancelled' && c.previous === 'cancel_pending' && end.announcement_state === 'cancelled' && /presale_locked/.test(edit?.message)
  })
  await step('3.4: cancelling a presale that was never announced cancels it directly, with nothing for the bot to do', async () => {
    const id = await add(CAL, { provider: 'Never Posted' })
    await cancel(CAL, id)
    const r = await rem(id)
    return r.announcement_state === 'cancelled' && r.status === 'cancelled' && (await claim()).length === 0
  })
  await step('3.4: failed announcements: an edit returns one with no message to pending and one with a message to update_pending; neither is re-announced on its own', async () => {
    const a = await add(CAL, { provider: 'Failed No Message', starts: iso(22) })
    const b = await add(CAL, { provider: 'Failed With Message', starts: iso(23) })
    const claimed = await claim()
    const [ra, rb] = [await rem(a), await rem(b)]
    await finish(ra.id, 'failed', `, last_error = 'Discord refused'`)
    await finish(rb.id, 'announced', `, announcement_message_id = '2222222222222222222'`)
    await bot(() => q(`update public.presale_reminders set announcement_state = 'update_pending' where id = $1`, [rb.id]))
    const [c2] = await claim()
    await finish(rb.id, 'failed', `, last_error = 'Discord refused'`)
    const none = await claim()
    await add(CAL, { presale: a, provider: 'Failed No Message', starts: iso(22), code: 'AGAIN' })
    await add(CAL, { presale: b, provider: 'Failed With Message', starts: iso(23), code: 'AGAIN' })
    return claimed.length === 2 && none.length === 0 && c2.id === rb.id && (await rem(a)).announcement_state === 'pending' && (await rem(b)).announcement_state === 'update_pending'
  })
  await step('3.4: a claim older than 10 minutes is failed by the bot\'s stale rule and is never claimed again', async () => {
    const id = await add(BEN, { provider: 'Stale Claim', starts: iso(24) })
    await claim() // takes this row and anything else still pending from earlier steps
    const r = await rem(id)
    await db.query(`update public.presale_reminders set announcement_state = 'claiming', announcement_claimed_at = now() - interval '11 minutes' where id = $1`, [r.id])
    const failed = await bot(() => q(`update public.presale_reminders set announcement_state = 'failed', last_error = 'stale claim' where announcement_state = 'claiming' and announcement_claimed_at < now() - interval '10 minutes' returning id`))
    return failed.some((f) => f.id === r.id) && !(await claim()).some((c) => c.id === r.id)
  })
  await step('3.5: the application writes only presale_reminders columns the bot\'s table already has, and the bot cannot read or write the application\'s presale table', async () => {
    const read = await failure(() => bot(() => q('select * from public.show_presales')))
    const write = await failure(() => bot(() => q('delete from public.show_presales')))
    return /permission denied/.test(read?.message) && /permission denied/.test(write?.message)
  })
  await step('3: anon and signed-in members cannot read or claim the announcement fields', async () => {
    for (const run of [(fn) => as('anon', null, fn), (fn) => member(BEN, fn)]) {
      const e = await failure(() => run(() => q('select announcement_state from public.presale_reminders')))
      const u = await failure(() => run(() => q(`update public.presale_reminders set announcement_state = 'claiming'`)))
      if (!/permission denied/.test(e?.message) || !/permission denied/.test(u?.message)) return false
    }
    return true
  })

  // -- The presale bot that is deployed today, unchanged ---------------------------------------------------------------------
  await step('compatibility: the deployed presale bot\'s statements run unchanged: create, subscribe, claim pending to sending, mark sent or failed, guild settings', async () => {
    const created = await bot(() => one(`insert into public.presale_reminders (code, guild_id, channel_id, created_by, description, remind_at, timezone, role_id, event_at, presale_code)
      values ('deadbee1', $1, $2, '123456789012345671', 'Made by the bot', now() - interval '1 minute', 'America/New_York', '923456789012345678', now() + interval '14 minutes', 'BOTCODE') returning *`, [GUILD, CHANNEL]))
    await bot(() => q('insert into public.presale_reminder_subscribers (reminder_id, user_id) values ($1, $2) on conflict do nothing', [created.id, '1000000000000000002']))
    const claimed = await bot(() => q(`update public.presale_reminders set status = 'sending', claimed_at = now(), attempts = attempts + 1
      where id in (select id from public.presale_reminders where status = 'pending' and remind_at <= now() and (next_attempt_at is null or next_attempt_at <= now()) order by remind_at limit 5 for update skip locked) returning *`))
    const sent = await bot(() => q(`update public.presale_reminders set status = 'sent', sent_at = now(), claimed_at = null where id = $1 and status = 'sending' returning id`, [created.id]))
    const other = await bot(() => one(`insert into public.presale_reminders (code, guild_id, channel_id, created_by, description, remind_at, timezone, event_at) values ('deadbee2', $1, $2, '123456789012345671', 'Second', now() - interval '1 minute', 'UTC', now() + interval '5 minutes') returning id`, [GUILD, CHANNEL]))
    await bot(() => q(`update public.presale_reminders set status = 'sending', claimed_at = now() where id = $1 and status = 'pending'`, [other.id]))
    const failed = await bot(() => q(`update public.presale_reminders set status = 'failed', last_error = 'delivery uncertain', claimed_at = null where id = $1 and status = 'sending' returning id`, [other.id]))
    const settings = await bot(() => q(`insert into public.presale_guild_settings (guild_id, role_id, timezone, configured_by) values ('111111111111111111', '222222222222222222', 'UTC', '333333333333333333')
      on conflict (guild_id) do update set role_id = excluded.role_id, timezone = excluded.timezone, updated_at = now() returning channel_id`))
    const row = await one('select announcement_state, announcement_claimed_at, announcement_message_id, display_id from public.presale_reminders where id = $1', [created.id])
    return created.announcement_state === null && created.display_id >= 1 && claimed.some((c) => c.id === created.id) && sent.length === 1 && failed.length === 1 &&
      settings[0].channel_id === null && row.announcement_state === null && row.announcement_claimed_at === null &&
      !(await claim()).some((c) => c.id === created.id)
  })
  await step('compatibility: the 15-minute reminder of an app-created row is delivered by the deployed claim, and the application then refuses to change that row', async () => {
    const id = await add(BEN, { provider: 'Legacy Delivery', starts: iso(25) })
    const r = await rem(id)
    await db.query(`update public.presale_reminders set remind_at = now() - interval '1 minute' where id = $1`, [r.id])
    const claimed = await bot(() => q(`update public.presale_reminders set status = 'sending', claimed_at = now(), attempts = attempts + 1 where id in (select id from public.presale_reminders where status = 'pending' and remind_at <= now() for update skip locked) returning id`))
    const edit = await failure(() => add(BEN, { presale: id, provider: 'Legacy Delivery', starts: iso(26) }))
    return claimed.some((c) => c.id === r.id) && /presale_locked/.test(edit?.message)
  })

  // ===================================================================================================================
  // Section 4: upcoming-show announcements
  // ===================================================================================================================
  const jobs = (show) => q('select * from public.show_announcement_jobs where show_id = $1 order by created_at, event_at', [show])
  const newShow = async (days, title = 'Announced Night', extra = '') => (await one(`insert into public.shows (title, date_time, venue, time_local, city ${extra ? ', ' + extra.split('=')[0] : ''}) values ($1, $2, 'Venue', '20:00', 'City' ${extra ? ', ' + extra.split('=')[1] : ''}) returning id`, [title, iso(days)])).id
  const move = (show, days) => db.query('update public.shows set date_time = $2 where id = $1', [show, iso(days)])

  await step('4.2: with no destination configured no job is made for a new show', async () => {
    const early = await newShow(30, 'Before Destination')
    return (await jobs(early)).length === 0
  })
  await db.query(`insert into private.show_announcement_destination (guild_id, channel_id) values ($1, $2)`, [SHOW_GUILD, SHOW_CHANNEL])
  await step('4.2: the backfill (owner-run) makes jobs for existing future shows once, and only for those still announceable', async () => {
    const n1 = (await one('select private.show_announcement_time(now() + interval \'100 days\') > now() ok')).ok
    const before = Number((await one('select count(*) n from public.show_announcement_jobs')).n)
    const made = (await one('select private.backfill_show_announcement_jobs() n')).n
    const again = (await one('select private.backfill_show_announcement_jobs() n')).n
    return n1 && made >= 1 && again === 0 && Number((await one('select count(*) n from public.show_announcement_jobs')).n) === before + made
  })
  await step('4.2: the time is 12:00 New York three calendar days before the show\'s New York date, through both daylight saving changes', async () => {
    const t = async (event) => (await one('select private.show_announcement_time($1) t', [event])).t.toISOString()
    return (await t('2027-03-15T02:00:00Z')) === '2027-03-11T17:00:00.000Z' && // 14 Mar 2027 22:00 EDT is the 14th: job 11 Mar noon EST
      (await t('2027-03-20T00:00:00Z')) === '2027-03-16T16:00:00.000Z' && // 19 Mar 20:00 EDT: job 16 Mar noon EDT
      (await t('2027-11-10T01:00:00Z')) === '2027-11-06T16:00:00.000Z' && // 9 Nov 20:00 EST: job 6 Nov noon EDT (clocks go back 7 Nov)
      (await t('2027-11-20T01:00:00Z')) === '2027-11-16T17:00:00.000Z' // 19 Nov 20:00 EST: job 16 Nov noon EST
  })
  const S1 = await newShow(30, 'Announced Night')
  await step('4.2: a show added three or more days ahead gets one pending job with the destination copied and the key show id @ UTC time', async () => {
    const [j] = await jobs(S1)
    const s = await one('select date_time from public.shows where id = $1', [S1])
    const nyDate = (await one(`select (($1::timestamptz at time zone 'America/New_York')::date - 3) d`, [s.date_time])).d
    const nyNoon = (await one(`select (($1::timestamptz at time zone 'America/New_York')::date - $2::date) days, (($3::timestamptz at time zone 'America/New_York')::time) tm`, [s.date_time, nyDate, j.scheduled_for])).tm
    return (await jobs(S1)).length === 1 && j.status === 'pending' && j.attempts === 0 && j.guild_id === SHOW_GUILD && j.channel_id === SHOW_CHANNEL &&
      j.idempotency_key === `${S1}@${new Date(s.date_time).toISOString()}` && new Date(j.event_at).getTime() === new Date(s.date_time).getTime() && nyNoon === '12:00:00' && j.next_attempt_at === null && j.message_id === null
  })
  await step('4.2: a show added fewer than three days ahead, or in the past, gets no job', async () => {
    const near = await newShow(2, 'Too Near'), past = await newShow(-5, 'Past')
    return (await jobs(near)).length === 0 && (await jobs(past)).length === 0
  })
  await step('4.2: a member or administrator writing a show (as authenticated) creates and moves the job without any extra privilege', async () => {
    const id = (await member(BEN, () => one(`insert into public.shows (title, date_time, venue, time_local, city) values ('Member Added', $1, 'V', '20:00', 'C') returning id`, [iso(40)]))).id
    const before = await jobs(id)
    await member(BEN, () => q('update public.shows set date_time = $2 where id = $1', [id, iso(45)]))
    const after = await jobs(id)
    return before.length === 1 && after.length === 2 && after[0].status === 'cancelled' && after[1].status === 'pending'
  })
  await step('4.2: changing anything but the date leaves the job alone', async () => {
    const before = (await jobs(S1))[0]
    await db.query(`update public.shows set title = 'Renamed Night', venue = 'Other Venue' where id = $1`, [S1])
    const after = await jobs(S1)
    return after.length === 1 && after[0].id === before.id && after[0].status === 'pending'
  })
  await step('4.2: rescheduling cancels the pending job and makes one for the new timestamp; under three days away makes none; moving back to a cancelled timestamp revives that job', async () => {
    const id = await newShow(50, 'Moves Around')
    const first = (await jobs(id))[0]
    await move(id, 60)
    const second = (await jobs(id)).filter((j) => j.status === 'pending')
    await move(id, 1)
    const none = (await jobs(id)).filter((j) => j.status === 'pending')
    // Back to the first timestamp exactly.
    await db.query('update public.shows set date_time = $2 where id = $1', [id, first.event_at])
    const revived = (await jobs(id)).filter((j) => j.status === 'pending')
    const all = await jobs(id)
    return second.length === 1 && second[0].event_at.toISOString() !== first.event_at.toISOString() && none.length === 0 &&
      revived.length === 1 && revived[0].id === first.id && all.length === 2 && all.filter((j) => j.status === 'cancelled').length === 1
  })
  await step('4.3: the bot\'s claim takes only due pending jobs, once, and a job claimed stays claimed', async () => {
    const id = await newShow(31, 'Due Night')
    await db.query(`update public.show_announcement_jobs set scheduled_for = now() - interval '1 minute' where show_id = $1`, [id])
    const claimOne = () => bot(() => q(`update public.show_announcement_jobs set status = 'claiming', claimed_at = now() where id in (
        select id from public.show_announcement_jobs where status = 'pending' and scheduled_for <= now() and (next_attempt_at is null or next_attempt_at <= now()) order by scheduled_for limit 5 for update skip locked) returning *`))
    const first = await claimOne()
    const again = await claimOne()
    const notDue = (await jobs(S1))[0]
    return first.some((j) => j.show_id === id && j.status === 'claiming' && j.claimed_at) && again.length === 0 && notDue.status === 'pending' && !first.some((j) => j.show_id === S1)
  })

  // A show with a lineup and attendance, a claimed job, and the payload.
  const SHOWP = (await one(`insert into public.shows (title, date_time, venue, time_local, city, show_artists) values ('@everyone <@123456789012345678> Payload Night', $1, 'Hall <b>', '20:00', 'City',
    '[{"artist":"Headline Act","position":"Headliner"},{"artist":"@here Support","position":"Support"}]'::jsonb) returning id`, [iso(35)])).id
  const jobP = (await jobs(SHOWP))[0]
  await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going'), ($1, $3, 'going')`, [SHOWP, BEN, CAL])
  const payload = (id) => bot(() => q('select * from public.show_announcement_payload($1)', [id]))
  await step('4.4: the payload is empty unless the job is claiming', async () => (await payload(jobP.id)).length === 0)
  await bot(() => q(`update public.show_announcement_jobs set status = 'claiming', claimed_at = now() where id = $1`, [jobP.id]))
  await step('4.4: for a claiming job the payload gives the current show data, sanitized, with a path from the slug, lineup names and the attendance summary', async () => {
    const [p] = await payload(jobP.id)
    const slug = (await one('select slug from public.shows where id = $1', [SHOWP])).slug
    return p && p.job_id === jobP.id && p.show_id === SHOWP && !/[@<>]/.test(p.title + p.venue + p.lineup_names.join('')) && p.title.includes('Payload Night') && p.city === 'City' &&
      p.show_path === `/shows/${slug}` && p.lineup_names.length === 2 && p.lineup_names[0] === 'Headline Act' && /^\d{4}-\d{2}-\d{2}$/.test(p.show_date) && /^\d{2}:\d{2}$/.test(p.show_time) &&
      p.going_count === 2 && p.shared_names.length === 2 && p.shared_names.includes('Ben Brown') && p.poster_url === null
  })
  await step('4.4: opt-out at delivery time: a member who opts out after the job was queued is counted but not named', async () => {
    if (!hasOptOut) return true // checked once the attendance-name migration is in the chain
    await member(CAL, () => q('select public.set_my_attendance_name_sharing(false)'))
    const [p] = await payload(jobP.id)
    await member(CAL, () => q('select public.set_my_attendance_name_sharing(true)'))
    const [back] = await payload(jobP.id)
    return p.going_count === 2 && p.shared_names.length === 1 && !p.shared_names.includes('Cal Cole') && back.shared_names.includes('Cal Cole')
  })
  await step('4.4: a changed date, or a deleted show, empties the payload so the bot cancels the job', async () => {
    await db.query('update public.shows set date_time = $2 where id = $1', [SHOWP, iso(36)])
    const moved = await payload(jobP.id)
    // The claimed job is not cancelled by the trigger (only pending jobs are); the bot finds nothing and cancels it itself.
    const claimedStill = (await one('select status from public.show_announcement_jobs where id = $1', [jobP.id])).status
    await db.query('delete from public.shows where id = $1', [SHOWP])
    return moved.length === 0 && claimedStill === 'claiming' && (await payload(jobP.id)).length === 0
  })
  await step('4.3: delivery outcomes: sent; retry goes back to pending with attempts and a backoff that the next claim respects; the fifth failure is failed; a claim older than 10 minutes is failed', async () => {
    const mk = async (title) => { const id = await newShow(32, title); await db.query(`update public.show_announcement_jobs set scheduled_for = now() - interval '1 minute' where show_id = $1`, [id]); return (await jobs(id))[0].id }
    const claimJob = (id) => bot(() => q(`update public.show_announcement_jobs set status = 'claiming', claimed_at = now() where id = $1 and status = 'pending' returning id`, [id]))
    const a = await mk('Sent One'), b = await mk('Retry One'), c = await mk('Stale One')
    await claimJob(a)
    await bot(() => q(`update public.show_announcement_jobs set status = 'sent', sent_at = now(), message_id = '3333333333333333333' where id = $1 and status = 'claiming'`, [a]))
    await claimJob(b)
    await bot(() => q(`update public.show_announcement_jobs set status = 'pending', attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes', last_error = 'timeout', claimed_at = null where id = $1`, [b]))
    const early = await bot(() => q(`select id from public.show_announcement_jobs where id = $1 and status = 'pending' and scheduled_for <= now() and (next_attempt_at is null or next_attempt_at <= now())`, [b]))
    await db.query(`update public.show_announcement_jobs set next_attempt_at = now() - interval '1 second', attempts = 4 where id = $1`, [b])
    await claimJob(b)
    await bot(() => q(`update public.show_announcement_jobs set status = 'failed', attempts = attempts + 1, last_error = 'gave up' where id = $1`, [b]))
    await claimJob(c)
    await db.query(`update public.show_announcement_jobs set claimed_at = now() - interval '11 minutes' where id = $1`, [c])
    await bot(() => q(`update public.show_announcement_jobs set status = 'failed', last_error = 'claim expired' where status = 'claiming' and claimed_at < now() - interval '10 minutes'`))
    const rows = await q('select id, status, attempts, sent_at, message_id from public.show_announcement_jobs where id = any($1)', [[a, b, c]])
    const by = (id) => rows.find((r) => r.id === id)
    return by(a).status === 'sent' && by(a).sent_at !== null && by(a).message_id === '3333333333333333333' && early.length === 0 && by(b).status === 'failed' && by(b).attempts === 5 && by(c).status === 'failed'
  })
  await step('4.3: stale guard: the bot cancels a claiming job whose show is gone or moved, and may cancel a pending job; the database accepts both', async () => {
    const id = await newShow(33, 'To Cancel')
    const [j] = await jobs(id)
    await bot(() => q(`update public.show_announcement_jobs set status = 'claiming', claimed_at = now() where id = $1`, [j.id]))
    await bot(() => q(`update public.show_announcement_jobs set status = 'cancelled', last_error = 'stale' where id = $1`, [j.id]))
    const id2 = await newShow(34, 'To Cancel Pending')
    await bot(() => q(`update public.show_announcement_jobs set status = 'cancelled' where show_id = $1`, [id2]))
    return (await jobs(id))[0].status === 'cancelled' && (await jobs(id2))[0].status === 'cancelled'
  })
  await step('4.3: the transition guard rejects every illegal move by the service role', async () => {
    const mk = async (title, status) => { const id = await newShow(36, title); await db.query('update public.show_announcement_jobs set status = $2 where show_id = $1', [id, status]); return (await jobs(id))[0].id }
    const attempts = [['sent', 'pending'], ['sent', 'claiming'], ['cancelled', 'claiming'], ['cancelled', 'pending'], ['failed', 'pending'], ['failed', 'claiming'], ['pending', 'sent'], ['pending', 'failed']]
    for (const [from, to] of attempts) {
      const id = await mk(`Guard ${from} ${to}`, from)
      const e = await failure(() => bot(() => q('update public.show_announcement_jobs set status = $2 where id = $1', [id, to])))
      if (!/Illegal announcement job status change/.test(e?.message)) return `${from} -> ${to}: ${e?.message}`
    }
    return true
  })
  await step('4: the owner is not limited by the guard (a repair can reopen a job)', async () => {
    const id = await newShow(37, 'Owner Repair')
    await db.query(`update public.show_announcement_jobs set status = 'failed' where show_id = $1`, [id])
    await db.query(`update public.show_announcement_jobs set status = 'pending' where show_id = $1`, [id])
    return (await jobs(id))[0].status === 'pending'
  })
  await step('4.1: a show and timestamp is never queued twice: the key is unique, a sent job is never re-made, and the same timestamp after a send is not announced again', async () => {
    const id = await newShow(38, 'Sent Then Moved')
    const [j] = await jobs(id)
    await bot(() => q(`update public.show_announcement_jobs set status = 'claiming' where id = $1`, [j.id]))
    await bot(() => q(`update public.show_announcement_jobs set status = 'sent', sent_at = now() where id = $1`, [j.id]))
    await move(id, 48)
    await db.query('update public.shows set date_time = $2 where id = $1', [id, j.event_at])
    const all = await jobs(id)
    const dup = await failure(() => db.query(`insert into public.show_announcement_jobs (show_id, event_at, scheduled_for, idempotency_key, guild_id, channel_id) values ($1, now(), now(), $2, '1', '1')`, [id, j.idempotency_key]))
    return all.length === 2 && all.filter((r) => r.status === 'sent').length === 1 && all.filter((r) => r.status === 'cancelled').length === 1 && all.filter((r) => r.status === 'pending').length === 0 && dup?.code === '23505'
  })
  await step('4.2: a deleted show cancels its pending job and keeps a sent one as history', async () => {
    const pendingShow = await newShow(39, 'Deleted Pending'), sentShow = await newShow(40, 'Deleted Sent')
    const [sj] = await jobs(sentShow)
    await bot(() => q(`update public.show_announcement_jobs set status = 'claiming' where id = $1`, [sj.id]))
    await bot(() => q(`update public.show_announcement_jobs set status = 'sent' where id = $1`, [sj.id]))
    await db.query('delete from public.shows where id = any($1)', [[pendingShow, sentShow]])
    return (await jobs(pendingShow))[0].status === 'cancelled' && (await jobs(pendingShow))[0].last_error === 'show deleted' && (await jobs(sentShow))[0].status === 'sent'
  })
  await step('4.2: a failure to maintain a job never blocks a show write (it is a warning)', async () => {
    await db.exec(`alter table public.show_announcement_jobs add constraint show_announcement_jobs_test_block check (false) not valid`)
    let id
    try { id = (await one(`insert into public.shows (title, date_time, venue, time_local, city) values ('Blocked Job', $1, 'V', '20:00', 'C') returning id`, [iso(41)])).id }
    finally { await db.exec('alter table public.show_announcement_jobs drop constraint show_announcement_jobs_test_block') }
    return Boolean(id) && (await jobs(id)).length === 0
  })

  // -- Privileges of the queue ---------------------------------------------------------------------------------------------------------
  await step('4: the service role may read the queue and update only its delivery columns; it cannot insert, delete or change the schedule, the key or the show', async () => {
    const [j] = await jobs(S1)
    const reads = await bot(() => q('select id from public.show_announcement_jobs limit 1'))
    const denied = []
    for (const sql of [
      `insert into public.show_announcement_jobs (show_id, event_at, scheduled_for, idempotency_key, guild_id, channel_id) values ('${S1}', now(), now(), 'x', '1', '1')`,
      `delete from public.show_announcement_jobs where id = '${j.id}'`, `update public.show_announcement_jobs set scheduled_for = now() where id = '${j.id}'`,
      `update public.show_announcement_jobs set idempotency_key = 'y' where id = '${j.id}'`, `update public.show_announcement_jobs set show_id = '${S1}' where id = '${j.id}'`,
      `update public.show_announcement_jobs set guild_id = '1' where id = '${j.id}'`, 'select * from private.show_announcement_destination',
    ]) { const e = await failure(() => bot(() => q(sql))); if (!/permission denied/.test(e?.message ?? '')) denied.push(sql) }
    const delivery = await bot(() => q(`update public.show_announcement_jobs set attempts = attempts, last_error = last_error, message_id = message_id where id = $1 returning id`, [j.id]))
    return reads.length === 1 && denied.length === 0 && delivery.length === 1
  })
  await step('4: anon and signed-in members cannot read the queue, the payload, the destination or the attendance summary, or run the claim', async () => {
    const j = (await jobs(S1))[0]
    for (const run of [(fn) => as('anon', null, fn), (fn) => member(BEN, fn)]) {
      for (const sql of ['select * from public.show_announcement_jobs', 'select * from public.show_attendance_public_summary', 'select * from private.show_announcement_destination',
        `select * from public.show_announcement_payload('${j.id}')`, `update public.show_announcement_jobs set status = 'claiming'`, 'select private.backfill_show_announcement_jobs()']) {
        const e = await failure(() => run(() => q(sql)))
        if (!/permission denied/.test(e?.message ?? '')) return `${sql}: ${e?.message}`
      }
    }
    return true
  })
  await step('4: the destination row accepts only a single well-formed row', async () => {
    const second = await failure(() => db.query(`insert into private.show_announcement_destination (singleton, guild_id, channel_id) values (false, '1', '2')`))
    const bad = await failure(() => db.query(`update private.show_announcement_destination set channel_id = 'not-an-id'`))
    return Boolean(second) && Boolean(bad)
  })
  if (standIn) await db.exec('drop view public.show_attendance_public_summary')
}
