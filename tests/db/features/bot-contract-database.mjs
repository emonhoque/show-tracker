import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// docs/operations/BOT-SERVICE-CONTRACT.md (version 3) sections 4 and 5, executed as the bot service would run them: as service_role,
// through the functions of 5.5 with named arguments (the shape a Data API RPC call takes) and, for the deployed presale bot, with its
// direct table statements, against the real migration chain. The regressions of section 8 are marked R1 to R12. Synthetic data only.
// PGlite is one session: two connections racing a claim (for update skip locked, an edit during a claim) cannot be shown here. R7 runs
// the two orders one after the other and shows that each sees the other's committed result; the race with real connections belongs to
// the bot repository's integration run against a throwaway database built from this chain. current_user inside `set role service_role`
// is service_role, as under PostgREST (checked below). The grants of the real API roles are also checked by `npm run test:auth`.

const ADA = 'f3060000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f3060000-0000-4000-8000-000000000001'
const CAL = 'f3060000-0000-4000-8000-000000000002'
const MISSING = 'f3060000-0000-4000-8000-0000000000ff'
const GUILD = '523456789012345678'
const CHANNEL = '623456789012345678'
const SHOW_GUILD = '723456789012345678'
const SHOW_CHANNEL = '823456789012345678'
const SHOW_CHANNEL_2 = '923456789012345678'
const PEOPLE = [{ id: ADA, email: 'ft306-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft306-1@example.test', name: 'Ben Brown' }, { id: CAL, email: 'ft306-2@example.test', name: 'Cal Cole' }]
const DAY = 86400000
const BOT_FUNCTIONS = ['claim_presale_announcements', 'finish_presale_announcement', 'claim_show_announcement_jobs', 'finish_show_announcement_job', 'show_announcement_payload', 'recover_stale_announcement_claims']

export async function botContractChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  const bot = (fn) => as('service_role', null, fn)
  const denied = (e) => /permission denied/.test(e?.message ?? '')
  await seedMembers(db, PEOPLE, [ADA])
  const iso = (days, minutes = 0) => new Date(Date.now() + days * DAY + minutes * 60000).toISOString()
  const hasSummary = (await one(`select to_regclass('public.show_attendance_public_summary') is not null v`)).v
  const hasOptOut = (await one(`select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'member_preferences' and column_name = 'share_attendance_names') v`)).v
  let standIn = false
  if (!hasSummary) {
    // The attendance projection comes with the attendance-name migration (FT-0305). Where it is not in the chain, a stand-in with the
    // contract's shape lets the payload function run; the opt-out half of R8 needs the real column.
    standIn = true
    await db.exec(`create view public.show_attendance_public_summary as
      select r.show_id, count(*)::integer as going_count, coalesce(array_agg(p.display_name order by r.updated_at, r.id), '{}'::text[]) as shared_names
        from public.rsvps r join public.profiles p on p.id = r.user_id where r.status = 'going' group by r.show_id;
      revoke all on public.show_attendance_public_summary from public, anon, authenticated, service_role;
      grant select on public.show_attendance_public_summary to service_role`)
  }

  // The bot's calls, with named arguments.
  const claimPresales = (limit = 50) => bot(() => q('select * from public.claim_presale_announcements(p_limit => $1)', [limit]))
  const finishPresale = (id, outcome, message = null, error = null) => bot(() => one('select public.finish_presale_announcement(p_id => $1, p_outcome => $2, p_message_id => $3, p_error => $4) r', [id, outcome, message, error])).then((r) => r.r)
  const claimJobs = (limit = 50) => bot(() => q('select * from public.claim_show_announcement_jobs(p_limit => $1)', [limit]))
  const finishJob = (id, outcome, message = null, error = null) => bot(() => one('select public.finish_show_announcement_job(p_id => $1, p_outcome => $2, p_message_id => $3, p_error => $4) r', [id, outcome, message, error])).then((r) => r.r)
  const recover = () => bot(() => one('select * from public.recover_stale_announcement_claims()'))
  const payload = (id) => bot(() => q('select * from public.show_announcement_payload(p_job_id => $1)', [id]))

  // ===================================================================================================================
  // Section 4: presale announcements
  // ===================================================================================================================
  await db.query(`insert into public.presale_guild_settings (guild_id, role_id, configured_by, channel_id) values ($1, '923456789012345678', '123456789012345670', $2)`, [GUILD, CHANNEL])
  const SHOW = (await one(`insert into public.shows (title, date_time, venue, time_local, city) values ('Contract Night', now() + interval '60 days', 'Hall', '20:00', 'City') returning id`)).id
  const add = (user, over = {}) => member(user, () => one('select public.save_show_presale($1, $2, $3, $4, $5, $6, $7, $8) id', [
    SHOW, over.presale ?? null, over.type ?? 'fan_club', over.starts ?? iso(20), over.zone ?? 'America/New_York', over.provider ?? 'Provider',
    over.link === undefined ? null : over.link, over.code === undefined ? null : over.code])).then((r) => r.id)
  const cancel = (user, id) => member(user, () => q('select public.cancel_show_presale($1)', [id]))
  const rem = (presale) => one('select r.* from public.presale_reminders r join public.show_presales p on p.id = $1 and p.reminder_id = r.id', [presale])
  const stateOf = async (presale) => (await rem(presale)).announcement_state
  /** Claims all pending work and posts everything except `keep`, so a later step starts from an empty queue. */
  const drain = async (keep = []) => { for (const r of await claimPresales()) if (!keep.includes(r.id)) await finishPresale(r.id, 'announced', '1000000000000000009') }

  await step('the harness runs bot statements with current_user = service_role, as PostgREST does', async () =>
    (await bot(() => one('select current_user u'))).u === 'service_role')

  const p1 = await add(BEN, { provider: 'Contract One', code: 'CODE1', link: 'https://example.test/one' })
  const r1 = await rem(p1)
  await step('4.2/4.4: an app-created row is in the bot\'s shape, managed (announcement_state pending), in the one configured guild and channel, created_by the literal marker', async () =>
    r1.announcement_state === 'pending' && r1.announcement_claimed_at === null && r1.announcement_message_id === null && r1.status === 'pending' && r1.created_by === 'show-tracker' &&
    r1.guild_id === GUILD && r1.channel_id === CHANNEL && r1.role_id === '923456789012345678' && r1.presale_code === 'CODE1' && r1.description.length <= 200 && !/[<>@]/.test(r1.description))
  await step('R11 (4.3, 5.5): claim_presale_announcements returns the contract\'s columns and previous_state, claims the row once, and a second claim finds nothing', async () => {
    const first = await claimPresales()
    const second = await claimPresales()
    const columns = 'id,code,display_id,guild_id,channel_id,description,remind_at,event_at,timezone,role_id,presale_code,announcement_message_id,previous_state'
    const row = await rem(p1)
    return first.length === 1 && first[0].id === r1.id && first[0].previous_state === 'pending' && Object.keys(first[0]).join() === columns &&
      row.announcement_state === 'claiming' && row.announcement_claimed_at !== null && second.length === 0
  })
  await step('R7 (4.3): while the announcement is claimed the application refuses to edit or cancel (presale_locked) and changes nothing', async () => {
    const edit = await failure(() => add(BEN, { presale: p1, provider: 'Changed' }))
    const stop = await failure(() => cancel(BEN, p1))
    const r = await rem(p1)
    return /presale_locked/.test(edit?.message) && /presale_locked/.test(stop?.message) && r.announcement_state === 'claiming' && !/Changed/.test(r.description)
  })
  await step('R11: finish codes its errors: 22023 for an unknown outcome, a bad message id or an announced post without one, P0002 for an unknown row, 55000 for a row that is not claiming', async () => {
    const bad = await failure(() => finishPresale(r1.id, 'posted'))
    const badId = await failure(() => finishPresale(r1.id, 'announced', 'not-an-id'))
    const noId = await failure(() => finishPresale(r1.id, 'announced'))
    const missing = await failure(() => finishPresale(MISSING, 'failed'))
    const done = await finishPresale(r1.id, 'announced', '1111111111111111111')
    const again = await failure(() => finishPresale(r1.id, 'failed'))
    return bad?.code === '22023' && badId?.code === '22023' && noId?.code === '22023' && missing?.code === 'P0002' && done === 'announced' && again?.code === '55000' && (await stateOf(p1)) === 'announced'
  })
  await step('4.3: an edit of an announced presale is update_pending and moves the one row, keeping id, display id, message id and subscribers', async () => {
    await bot(() => q(`insert into public.presale_reminder_subscribers (reminder_id, user_id) values ($1, '1000000000000000001')`, [r1.id]))
    const newStart = iso(21)
    await add(BEN, { presale: p1, provider: 'Contract One', starts: newStart, code: 'CODE2', link: null })
    const r = await rem(p1)
    return r.id === r1.id && r.announcement_state === 'update_pending' && r.announcement_message_id === '1111111111111111111' && r.presale_code === 'CODE2' &&
      new Date(r.event_at).toISOString() === newStart && new Date(r.remind_at).getTime() === new Date(newStart).getTime() - 15 * 60000 && r.display_id === r1.display_id &&
      Number((await one('select count(*) n from public.presale_reminder_subscribers where reminder_id = $1', [r1.id])).n) === 1
  })
  await step('R7 (4.3): edit then claim: the claim sees the latest data and says update_pending; the bot applies it', async () => {
    await add(BEN, { presale: p1, provider: 'Contract One', starts: iso(21), code: 'LATEST', link: null })
    const [c] = await claimPresales()
    const done = await finishPresale(r1.id, 'announced')
    return c.previous_state === 'update_pending' && c.presale_code === 'LATEST' && c.announcement_message_id === '1111111111111111111' && done === 'announced'
  })
  await step('4.3: cancelling an announced presale is cancel_pending and cancels the pending reminder; the bot is handed the retraction and no edit is possible after', async () => {
    await cancel(BEN, p1)
    const mid = await rem(p1)
    const [c] = await claimPresales()
    const done = await finishPresale(r1.id, 'cancelled')
    const edit = await failure(() => add(BEN, { presale: p1, provider: 'Late' }))
    return mid.announcement_state === 'cancel_pending' && mid.status === 'cancelled' && c.previous_state === 'cancel_pending' && done === 'cancelled' && /presale_locked/.test(edit?.message)
  })
  await step('4.3: cancelling a presale that was never announced leaves nothing for the bot to do', async () => {
    const id = await add(CAL, { provider: 'Never Posted' })
    await cancel(CAL, id)
    const r = await rem(id)
    return r.announcement_state === 'cancelled' && r.status === 'cancelled' && (await claimPresales()).length === 0
  })
  await step('R4 (4.3): a confirmed failure is failed and a timeout or crash is uncertain; neither is claimed again, and a missing message id alone requeues nothing', async () => {
    const a = await add(CAL, { provider: 'Confirmed Failure', starts: iso(22) })
    const b = await add(CAL, { provider: 'Uncertain Outcome', starts: iso(23) })
    await claimPresales()
    await finishPresale((await rem(a)).id, 'failed', null, 'Discord rejected the post')
    await finishPresale((await rem(b)).id, 'uncertain', null, 'timeout after the request was sent')
    const again = await claimPresales()
    const rb = await rem(b)
    return again.length === 0 && (await stateOf(a)) === 'failed' && rb.announcement_state === 'uncertain' && rb.announcement_message_id === null
  })
  await step('R5 (4.3): editing a failed announcement retries it (pending with no message id, update_pending with one); editing or cancelling an uncertain one saves the data and requeues nothing', async () => {
    const noMessage = await add(CAL, { provider: 'Failed No Message', starts: iso(24) })
    const withMessage = await add(CAL, { provider: 'Failed With Message', starts: iso(25) })
    const uncertain = await add(CAL, { provider: 'Uncertain Edit', starts: iso(26) })
    const uncertainCancel = await add(CAL, { provider: 'Uncertain Cancel', starts: iso(27) })
    await claimPresales()
    await finishPresale((await rem(noMessage)).id, 'failed')
    await finishPresale((await rem(withMessage)).id, 'announced', '2222222222222222222')
    await finishPresale((await rem(uncertain)).id, 'uncertain')
    await finishPresale((await rem(uncertainCancel)).id, 'uncertain')
    await add(CAL, { presale: withMessage, provider: 'Failed With Message', starts: iso(25), code: 'EDIT0' })
    await claimPresales()
    await finishPresale((await rem(withMessage)).id, 'failed', null, 'Discord rejected the edit')
    await add(CAL, { presale: noMessage, provider: 'Failed No Message', starts: iso(24), code: 'AGAIN1' })
    await add(CAL, { presale: withMessage, provider: 'Failed With Message', starts: iso(25), code: 'AGAIN2' })
    await add(CAL, { presale: uncertain, provider: 'Uncertain Edit', starts: iso(26), code: 'KEPT1' })
    await cancel(CAL, uncertainCancel)
    const u = await rem(uncertain), uc = await rem(uncertainCancel)
    const requeued = (await claimPresales()).map((r) => r.id)
    const nm = await rem(noMessage), wm = await rem(withMessage)
    for (const id of requeued) await finishPresale(id, 'announced', '1000000000000000009')
    return requeued.length === 2 && requeued.includes(nm.id) && requeued.includes(wm.id) && u.announcement_state === 'uncertain' && u.presale_code === 'KEPT1' && u.status === 'pending' &&
      uc.announcement_state === 'uncertain' && uc.status === 'cancelled'
  })
  await step('R6 (2): the one stale-claim function: at 9 minutes a presale claim is untouched, at 11 it is uncertain and never claimed again', async () => {
    const id = await add(BEN, { provider: 'Stale Claim', starts: iso(28) })
    await claimPresales()
    const r = await rem(id)
    await db.query(`update public.presale_reminders set announcement_claimed_at = now() - interval '9 minutes' where id = $1`, [r.id])
    const early = await recover()
    const held = await stateOf(id)
    await db.query(`update public.presale_reminders set announcement_claimed_at = now() - interval '11 minutes' where id = $1`, [r.id])
    const late = await recover()
    return early.presale_announcements === 0 && held === 'claiming' && late.presale_announcements === 1 && (await stateOf(id)) === 'uncertain' && (await claimPresales()).length === 0
  })
  await step('4.3: the legal moves of announcement_state hold for every writer, and an owner settles an uncertain outcome to announced or failed', async () => {
    const id = await add(CAL, { provider: 'Guarded', starts: iso(29) })
    const r = await rem(id)
    const set = async (state) => {
      await db.query('alter table public.presale_reminders disable trigger presale_reminders_guard_announcement_state')
      await db.query('update public.presale_reminders set announcement_state = $2 where id = $1', [r.id, state])
      await db.query('alter table public.presale_reminders enable trigger presale_reminders_guard_announcement_state')
    }
    const bad = []
    for (const [from, to] of [['pending', 'announced'], ['pending', 'failed'], ['pending', 'uncertain'], ['announced', 'pending'], ['announced', 'claiming'], ['cancelled', 'pending'], ['cancelled', 'claiming'], ['uncertain', 'pending'], ['uncertain', 'claiming'], ['failed', 'claiming']]) {
      await set(from)
      const e = await failure(() => bot(() => q('update public.presale_reminders set announcement_state = $2 where id = $1', [r.id, to])))
      if (e?.code !== '55000') bad.push(`${from}>${to}`)
    }
    await set('uncertain')
    await db.query(`update public.presale_reminders set announcement_state = 'announced', announcement_message_id = '4444444444444444444' where id = $1`, [r.id])
    return bad.length === 0 && (await stateOf(id)) === 'announced'
  })

  // -- R9: the presale bot that is deployed today, with its direct table statements ----------------------------------------------
  const botRow = () => bot(() => one(`insert into public.presale_reminders (code, guild_id, channel_id, created_by, description, remind_at, timezone, role_id, event_at, presale_code)
      values (substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), $1, $2, '123456789012345671', 'Made by the bot', now() - interval '1 minute', 'America/New_York', '923456789012345678', now() + interval '14 minutes', 'BOTCODE') returning *`, [GUILD, CHANNEL]))
  const legacyClaim = () => bot(() => q(`update public.presale_reminders set status = 'sending', claimed_at = now(), attempts = attempts + 1
      where id in (select id from public.presale_reminders where status = 'pending' and remind_at <= now() and (next_attempt_at is null or next_attempt_at <= now()) order by remind_at limit 5 for update skip locked) returning *`))
  await step('R9: the deployed bot\'s statements run unchanged on its own rows: create, subscribe, claim pending to sending, mark sent or failed, guild settings; none touches the new columns', async () => {
    const created = await botRow()
    await bot(() => q('insert into public.presale_reminder_subscribers (reminder_id, user_id) values ($1, $2) on conflict do nothing', [created.id, '1000000000000000002']))
    const claimed = await legacyClaim()
    const sent = await bot(() => q(`update public.presale_reminders set status = 'sent', sent_at = now(), claimed_at = null where id = $1 and status = 'sending' returning id`, [created.id]))
    const other = await botRow()
    await legacyClaim()
    const failed = await bot(() => q(`update public.presale_reminders set status = 'failed', last_error = 'delivery uncertain', claimed_at = null where id = $1 and status = 'sending' returning id`, [other.id]))
    const settings = await bot(() => q(`insert into public.presale_guild_settings (guild_id, role_id, timezone, configured_by) values ('111111111111111111', '222222222222222222', 'UTC', '333333333333333333')
      on conflict (guild_id) do update set role_id = excluded.role_id, timezone = excluded.timezone, updated_at = now() returning channel_id`))
    const row = await one('select announcement_state, announcement_claimed_at, display_id from public.presale_reminders where id = $1', [created.id])
    return created.announcement_state === null && created.display_id >= 1 && claimed.some((c) => c.id === created.id) && sent.length === 1 && failed.length === 1 &&
      settings[0].channel_id === null && row.announcement_state === null && row.announcement_claimed_at === null && (await claimPresales()).length === 0
  })
  await step('R9: the deployed claim delivers the 15-minute reminder of an app-created row, the application then refuses to change it, and its never-posted announcement is dropped, not posted', async () => {
    const id = await add(BEN, { provider: 'Legacy Delivery', starts: iso(30) })
    const r = await rem(id)
    await db.query(`update public.presale_reminders set remind_at = now() - interval '1 minute' where id = $1`, [r.id])
    const claimed = await legacyClaim()
    await bot(() => q(`update public.presale_reminders set status = 'sent', sent_at = now(), claimed_at = null where id = $1 and status = 'sending'`, [r.id]))
    const edit = await failure(() => add(BEN, { presale: id, provider: 'Legacy Delivery', starts: iso(31) }))
    const work = await claimPresales()
    return claimed.some((c) => c.id === r.id) && /presale_locked/.test(edit?.message) && work.length === 0 && (await stateOf(id)) === 'cancelled'
  })

  // -- R12: the protection of application-managed rows ---------------------------------------------------------------------------
  await step('R12 (4.7): as service_role, no statement changes the code, time, destination, creator or ids of a managed row, deletes it, or creates one that claims to be managed', async () => {
    const id = await add(CAL, { provider: 'Protected', starts: iso(32), code: 'SAFE1' })
    const before = await rem(id)
    const leaked = []
    for (const [column, value] of [['presale_code', `'STOLEN'`], ['presale_code', 'null'], ['description', `'x'`], ['remind_at', 'now()'], ['event_at', 'now()'], ['timezone', `'UTC'`], ['role_id', `'1'`],
      ['channel_id', `'1'`], ['guild_id', `'1'`], ['created_by', `'123456789012345671'`], ['code', `'0badc0de'`], ['display_id', '999'], ['created_at', 'now()'], ['id', 'gen_random_uuid()']]) {
      const e = await failure(() => bot(() => q(`update public.presale_reminders set ${column} = ${value} where id = '${before.id}'`)))
      if (e?.code !== '42501') leaked.push(column)
    }
    const removed = await failure(() => bot(() => q('delete from public.presale_reminders where id = $1', [before.id])))
    const spoofed = await failure(() => bot(() => q(`insert into public.presale_reminders (code, guild_id, channel_id, created_by, description, remind_at, timezone, event_at)
      values ('cafe0001', '${GUILD}', '${CHANNEL}', 'show-tracker', 'spoof', now(), 'UTC', now())`)))
    const spoofState = await failure(() => bot(() => q(`insert into public.presale_reminders (code, guild_id, channel_id, created_by, description, remind_at, timezone, event_at, announcement_state)
      values ('cafe0002', '${GUILD}', '${CHANNEL}', '123456789012345671', 'spoof', now(), 'UTC', now(), 'pending')`)))
    const mine = await botRow()
    const convert = await failure(() => bot(() => q(`update public.presale_reminders set created_by = 'show-tracker' where id = $1`, [mine.id])))
    const after = await rem(id)
    return JSON.stringify(after) === JSON.stringify(before) && leaked.length === 0 && removed?.code === '42501' && spoofed?.code === '42501' && spoofState?.code === '42501' && convert?.code === '42501' || { leaked, removed: removed?.code, spoofed: spoofed?.code, spoofState: spoofState?.code, convert: convert?.code }
  })
  await step('R12 (4.7): the same statements work on a bot-created row, and a managed row still takes status changes, delivery fields and the existing cancel', async () => {
    const mine = await botRow()
    for (const set of [`presale_code = 'NEW'`, `description = 'edited'`, 'remind_at = now()', 'event_at = now()', `timezone = 'UTC'`, `role_id = '1'`, `channel_id = '1'`, `created_by = '123456789012345672'`]) {
      await bot(() => q(`update public.presale_reminders set ${set} where id = $1`, [mine.id]))
    }
    const gone = await bot(() => q('delete from public.presale_reminders where id = $1 returning id', [mine.id]))
    const id = await add(CAL, { provider: 'Still Deliverable', starts: iso(33), code: 'SAFE2' })
    const r = await rem(id)
    await bot(() => q(`update public.presale_reminders set status = 'sending', claimed_at = now(), attempts = attempts + 1 where id = $1`, [r.id]))
    await bot(() => q(`update public.presale_reminders set status = 'pending', claimed_at = null, next_attempt_at = now(), last_error = 'retry', announcement_message_id = null where id = $1`, [r.id]))
    await bot(() => q(`update public.presale_reminders set status = 'cancelled', last_error = 'cancelled in Discord' where id = $1`, [r.id]))
    const state = await member(CAL, () => q('select * from public.list_show_presales($1)', [SHOW])).then((rows) => rows.find((p) => p.id === id).reminder_state)
    const after = await rem(id)
    return gone.length === 1 && after.status === 'cancelled' && after.presale_code === 'SAFE2' && state === 'not_sent'
  })
  await drain()

  // ===================================================================================================================
  // Section 5: upcoming-show announcements
  // ===================================================================================================================
  const jobs = (show) => q('select * from public.show_announcement_jobs where show_id = $1 order by created_at, event_date', [show])
  const newShow = async (days, title = 'Announced Night') => (await one(`insert into public.shows (title, date_time, venue, time_local, city) values ($1, $2, 'Venue', '20:00', 'City') returning id`, [title, iso(days)])).id
  const move = (show, at) => db.query('update public.shows set date_time = $2 where id = $1', [show, at])
  const due = (show) => db.query(`update public.show_announcement_jobs set scheduled_for = now() - interval '1 minute' where show_id = $1 and status = 'pending'`, [show])
  const jobStatus = async (id) => (await one('select status from public.show_announcement_jobs where id = $1', [id])).status
  /** Makes the show's job due and claims it (with anything else due). */
  const take = async (show) => { await due(show); return (await claimJobs()).find((j) => j.show_id === show) }
  /** Noon New York on the date `days` ahead, so a change of a few hours keeps the New York date. */
  const noonNy = async (days) => (await one(`select ((date_trunc('day', (now() + $1 * interval '1 day') at time zone 'America/New_York') + interval '12 hours') at time zone 'America/New_York') t`, [days])).t.toISOString()

  await step('5.1: with no destination configured no job is made for a new show', async () => (await jobs(await newShow(30, 'Before Destination'))).length === 0)
  await db.query(`insert into private.show_announcement_destination (guild_id, channel_id) values ($1, $2)`, [SHOW_GUILD, SHOW_CHANNEL])
  await step('5.2: the owner-run backfill makes the jobs of existing future shows once, only for those still announceable', async () => {
    const before = Number((await one('select count(*) n from public.show_announcement_jobs')).n)
    const made = (await one('select private.backfill_show_announcement_jobs() n')).n
    const again = (await one('select private.backfill_show_announcement_jobs() n')).n
    return made >= 1 && again === 0 && Number((await one('select count(*) n from public.show_announcement_jobs')).n) === before + made
  })
  await step('5: the delivery time is 12:00 New York three calendar days before the show\'s New York date, through both daylight saving changes', async () => {
    const t = async (date) => (await one('select private.show_announcement_time($1::date) t', [date])).t.toISOString()
    const d = async (event) => (await one(`select to_char(private.show_announcement_date($1::timestamptz), 'YYYY-MM-DD') d`, [event])).d
    return (await t('2027-03-14')) === '2027-03-11T17:00:00.000Z' && // noon EST
      (await t('2027-03-19')) === '2027-03-16T16:00:00.000Z' && // noon EDT
      (await t('2027-11-09')) === '2027-11-06T16:00:00.000Z' && // noon EDT, clocks go back on 7 November
      (await t('2027-11-19')) === '2027-11-16T17:00:00.000Z' && // noon EST
      (await d('2027-03-20T03:30:00Z')) === '2027-03-19' && (await d('2027-07-01T03:59:00Z')) === '2027-06-30' && (await d('2027-07-01T04:00:00Z')) === '2027-07-01'
  })
  const S1 = await newShow(30, 'Announced Night')
  await step('5.1/5.2: a show added three or more days ahead gets one pending job with the destination copied and the key show id @ New York date', async () => {
    const [j] = await jobs(S1)
    const s = await one(`select to_char(date_time at time zone 'America/New_York', 'YYYY-MM-DD') txt, private.show_announcement_time((date_time at time zone 'America/New_York')::date) at from public.shows where id = $1`, [S1])
    return (await jobs(S1)).length === 1 && j.status === 'pending' && j.attempts === 0 && j.guild_id === SHOW_GUILD && j.channel_id === SHOW_CHANNEL && j.idempotency_key === `${S1}@${s.txt}` &&
      j.scheduled_for.getTime() === s.at.getTime() && j.next_attempt_at === null && j.message_id === null && !('event_at' in j)
  })
  await step('R3: a show added under three days ahead, or in the past, gets no job', async () => (await jobs(await newShow(2, 'Too Near'))).length === 0 && (await jobs(await newShow(-5, 'Past'))).length === 0)
  await step('R3: a reschedule to under three days away cancels the pending job and makes none', async () => {
    const id = await newShow(55, 'Moves Close')
    await move(id, iso(1))
    const all = await jobs(id)
    return all.length === 1 && all[0].status === 'cancelled' && all[0].last_error === 'rescheduled'
  })
  await step('5.2: a member writing a show as authenticated creates and moves the job without any extra privilege', async () => {
    const id = (await member(BEN, () => one(`insert into public.shows (title, date_time, venue, time_local, city) values ('Member Added', $1, 'V', '20:00', 'C') returning id`, [iso(40)]))).id
    await member(BEN, () => q('update public.shows set date_time = $2 where id = $1', [id, iso(45)]))
    const all = await jobs(id)
    return all.length === 2 && all[0].status === 'cancelled' && all[1].status === 'pending'
  })
  await step('R1: a same-day start-time change creates no second job and no second announcement, before or after the job is sent', async () => {
    const base = await noonNy(33)
    const later = (hours) => new Date(new Date(base).getTime() + hours * 3600000).toISOString()
    const id = (await one(`insert into public.shows (title, date_time, venue, time_local, city) values ('Same Day', $1, 'V', '20:00', 'C') returning id`, [base])).id
    const [first] = await jobs(id)
    await move(id, later(1))
    const afterPending = await jobs(id)
    await take(id)
    await finishJob(first.id, 'sent', '5555555555555555555')
    await move(id, later(2))
    const afterSent = await jobs(id)
    return afterPending.length === 1 && afterPending[0].id === first.id && afterPending[0].status === 'pending' && afterSent.length === 1 && afterSent[0].status === 'sent' && !(await claimJobs()).some((j) => j.show_id === id)
  })
  await step('5.2: changing anything but the date leaves the job alone', async () => {
    const [before] = await jobs(S1)
    await db.query(`update public.shows set title = 'Renamed Night', venue = 'Other Venue' where id = $1`, [S1])
    const after = await jobs(S1)
    return after.length === 1 && after[0].id === before.id && after[0].status === 'pending'
  })
  await step('R2: A to B to A: a cancelled or confirmed-failed job for A does not block a new one; a sent or uncertain A stays deduplicated', async () => {
    const a = await noonNy(50), b = await noonNy(60)
    const run = async (resolve) => {
      const id = (await one(`insert into public.shows (title, date_time, venue, time_local, city) values ('Moves Around', $1, 'V', '20:00', 'C') returning id`, [a])).id
      const [first] = await jobs(id)
      if (resolve) { await take(id); await resolve(first.id) }
      await move(id, b)
      await move(id, a)
      const all = await jobs(id)
      return { pendingA: all.filter((j) => j.idempotency_key === first.idempotency_key && j.status === 'pending').length, all, first }
    }
    const cancelled = await run(null)
    const failed = await run(async (id) => { for (let i = 0; i < 5; i++) { if (i) { await db.query('update public.show_announcement_jobs set next_attempt_at = null where id = $1', [id]); await claimJobs() } await finishJob(id, 'retry') } })
    const sent = await run((id) => finishJob(id, 'sent', '5555555555555555556'))
    const uncertain = await run((id) => finishJob(id, 'uncertain'))
    return cancelled.pendingA === 1 && failed.pendingA === 1 && failed.all.some((j) => j.id === failed.first.id && j.status === 'failed') &&
      sent.pendingA === 0 && sent.all.some((j) => j.id === sent.first.id && j.status === 'sent') && uncertain.pendingA === 0 && uncertain.all.some((j) => j.id === uncertain.first.id && j.status === 'uncertain')
  })
  await step('R11 (5.3): claim_show_announcement_jobs returns the contract\'s columns, takes only due pending jobs once; a job not yet due stays pending', async () => {
    const id = await newShow(31, 'Due Night')
    await due(id)
    const first = await claimJobs()
    const again = await claimJobs()
    const [notDue] = await jobs(S1)
    const mine = first.find((j) => j.show_id === id)
    return mine && Object.keys(mine).join() === 'id,show_id,event_date,scheduled_for,guild_id,channel_id,attempts' && !again.some((j) => j.show_id === id) && notDue.status === 'pending' && !first.some((j) => j.show_id === S1)
  })
  await step('5.3: the stale guard cancels instead of claiming: more than 12 hours after its time, or after the show started', async () => {
    const late = await newShow(34, 'Too Late'), started = await newShow(35, 'Started')
    await db.query(`update public.show_announcement_jobs set scheduled_for = now() - interval '13 hours' where show_id = $1`, [late])
    await db.exec('alter table public.shows disable trigger shows_sync_announcement_job')
    await db.query(`update public.shows set date_time = now() - interval '1 minute' where id = $1`, [started])
    await db.exec('alter table public.shows enable trigger shows_sync_announcement_job')
    await db.query(`update public.show_announcement_jobs set scheduled_for = now() - interval '1 minute', event_date = private.show_announcement_date(now() - interval '1 minute') where show_id = $1`, [started])
    const claimed = await claimJobs()
    const [a] = await jobs(late), [b] = await jobs(started)
    return !claimed.some((j) => [late, started].includes(j.show_id)) && a.status === 'cancelled' && a.last_error === 'stale' && b.status === 'cancelled' && b.last_error === 'stale'
  })

  // A show with a lineup and attendance, a claimed job and the payload.
  const SHOWP = (await one(`insert into public.shows (title, date_time, venue, time_local, city, show_artists) values ('@everyone <@123456789012345678> Payload Night', $1, 'Hall <b>', '20:00', 'City',
    '[{"artist":"Headline Act","position":"Headliner"},{"artist":"@here Support","position":"Support"}]'::jsonb) returning id`, [iso(35)])).id
  const [jobP] = await jobs(SHOWP)
  await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going'), ($1, $3, 'going')`, [SHOWP, BEN, CAL])
  await step('5.4: the payload is empty unless the job is claiming', async () => (await payload(jobP.id)).length === 0)
  await take(SHOWP)
  await step('5.4: for a claiming job the payload gives the current show data, sanitized, with a path from the slug, lineup names and the attendance summary', async () => {
    const [p] = await payload(jobP.id)
    const slug = (await one('select slug from public.shows where id = $1', [SHOWP])).slug
    return p && p.job_id === jobP.id && p.show_id === SHOWP && !/[@<>]/.test(p.title + p.venue + p.lineup_names.join('')) && p.title.includes('Payload Night') && p.city === 'City' &&
      p.show_path === `/shows/${slug}` && p.lineup_names.length === 2 && p.lineup_names[0] === 'Headline Act' && /^\d{4}-\d{2}-\d{2}$/.test(p.show_date) && /^\d{2}:\d{2}$/.test(p.show_time) &&
      p.going_count === 2 && p.shared_names.length === 2 && p.shared_names.includes('Ben Brown') && p.poster_url === null
  })
  await step('R8: an RSVP change and an opt-out after scheduling are honoured at delivery: an opted-out member is in going_count and never in shared_names', async () => {
    await db.query(`update public.rsvps set status = 'not_going' where show_id = $1 and user_id = $2`, [SHOWP, CAL])
    const [left] = await payload(jobP.id)
    await db.query(`update public.rsvps set status = 'going' where show_id = $1 and user_id = $2`, [SHOWP, CAL])
    if (left.going_count !== 1 || left.shared_names.includes('Cal Cole')) return { left }
    if (!hasOptOut) return true // the opt-out half runs once the attendance-name migration is in the chain
    await member(CAL, () => q('select public.set_my_attendance_name_sharing(false)'))
    const [out] = await payload(jobP.id)
    await member(CAL, () => q('select public.set_my_attendance_name_sharing(true)'))
    const [back] = await payload(jobP.id)
    return out.going_count === 2 && out.shared_names.length === 1 && !out.shared_names.includes('Cal Cole') && back.shared_names.includes('Cal Cole')
  })
  await step('R7 (5.2, 5.4): a claim that loses to a date change: the claimed job is left alone by the edit, the delivery-time check finds nothing and the bot cancels it; a deleted show likewise', async () => {
    await move(SHOWP, iso(37))
    const moved = await payload(jobP.id)
    const held = await jobStatus(jobP.id)
    const cancelled = await finishJob(jobP.id, 'cancelled', null, 'date changed')
    const id = await newShow(36, 'Deleted While Claimed')
    const j = await take(id)
    await db.query('delete from public.shows where id = $1', [id])
    return moved.length === 0 && held === 'claiming' && cancelled === 'cancelled' && (await payload(j.id)).length === 0 && (await jobs(SHOWP)).some((x) => x.status === 'pending' && x.id !== jobP.id)
  })
  await step('R7 (5.2): an edit then a claim takes only the new date\'s job; a claim then an edit leaves the claimed job and queues one for the new date', async () => {
    const id = await newShow(38, 'Interleave')
    const [first] = await jobs(id)
    await move(id, iso(46))
    const claimedNew = await take(id)
    const id2 = await newShow(39, 'Interleave Two')
    const claimedFirst = await take(id2)
    await move(id2, iso(47))
    const after = await jobs(id2)
    return (await jobStatus(first.id)) === 'cancelled' && claimedNew.id !== first.id && after.find((j) => j.id === claimedFirst.id).status === 'claiming' && after.filter((j) => j.status === 'pending').length === 1
  })
  await step('R4 (5.3, 5.5): finish applies the retry rules once: backoff that the next claim respects, failed on the fifth confirmed failure; uncertain is never retried; sent needs a message id', async () => {
    const a = await newShow(32, 'Sent One'), b = await newShow(32, 'Retry One'), c = await newShow(32, 'Uncertain One')
    const ja = await take(a), jb = await take(b), jc = await take(c)
    const noId = await failure(() => finishJob(ja.id, 'sent'))
    const sent = await finishJob(ja.id, 'sent', '3333333333333333333')
    const first = await finishJob(jb.id, 'retry', null, 'rate limited')
    const waiting = await one('select attempts, next_attempt_at > now() later, claimed_at from public.show_announcement_jobs where id = $1', [jb.id])
    const early = (await claimJobs()).some((j) => j.id === jb.id)
    const results = []
    for (let i = 0; i < 4; i++) {
      await db.query(`update public.show_announcement_jobs set next_attempt_at = now() - interval '1 second' where id = $1`, [jb.id])
      await claimJobs()
      results.push(await finishJob(jb.id, 'retry'))
    }
    const uncertain = await finishJob(jc.id, 'uncertain', null, 'timeout after the request was sent')
    const again = await claimJobs()
    const rows = await q('select id, status, attempts, message_id from public.show_announcement_jobs where id = any($1)', [[ja.id, jb.id, jc.id]])
    const by = (id) => rows.find((r) => r.id === id)
    return noId?.code === '22023' && sent === 'sent' && first === 'pending' && waiting.attempts === 1 && waiting.later && waiting.claimed_at === null && !early &&
      results.join() === 'pending,pending,pending,failed' && by(jb.id).attempts === 5 && uncertain === 'uncertain' && by(jc.id).message_id === null && !again.some((j) => [ja.id, jb.id, jc.id].includes(j.id))
  })
  await step('R11: the job functions code their errors: 22023 bad outcome, P0002 unknown job, 55000 a job that is not claiming', async () => {
    const [j] = await jobs(S1)
    const bad = await failure(() => finishJob(j.id, 'delivered'))
    const missing = await failure(() => finishJob(MISSING, 'uncertain'))
    const notClaimed = await failure(() => finishJob(j.id, 'uncertain'))
    return bad?.code === '22023' && missing?.code === 'P0002' && notClaimed?.code === '55000' && (await jobStatus(j.id)) === 'pending'
  })
  await step('R6 (2, 5.3): a claimed job at 9 minutes is untouched and at 11 minutes becomes uncertain through the one function, and is never claimed again', async () => {
    const id = await newShow(34, 'Stale Job')
    const j = await take(id)
    await db.query(`update public.show_announcement_jobs set claimed_at = now() - interval '9 minutes' where id = $1`, [j.id])
    const early = await recover()
    const held = await jobStatus(j.id)
    await db.query(`update public.show_announcement_jobs set claimed_at = now() - interval '11 minutes' where id = $1`, [j.id])
    await db.query(`update public.show_announcement_jobs set claimed_at = now() where status = 'claiming' and id <> $1`, [j.id])
    const late = await recover()
    const again = await claimJobs()
    return early.show_jobs === 0 && held === 'claiming' && late.show_jobs === 1 && (await jobStatus(j.id)) === 'uncertain' && !again.some((c) => c.id === j.id)
  })
  await step('5.3: the transition guard rejects every illegal move for every writer; an owner settles an uncertain job to sent or failed and nothing else', async () => {
    const mk = async (status) => {
      const id = await newShow(36, `Guard ${status}`)
      await db.exec('alter table public.show_announcement_jobs disable trigger show_announcement_jobs_guard')
      await db.query('update public.show_announcement_jobs set status = $2 where show_id = $1', [id, status])
      await db.exec('alter table public.show_announcement_jobs enable trigger show_announcement_jobs_guard')
      return (await jobs(id))[0].id
    }
    const accepted = []
    for (const [from, to] of [['sent', 'pending'], ['sent', 'claiming'], ['sent', 'uncertain'], ['cancelled', 'claiming'], ['cancelled', 'pending'], ['failed', 'pending'], ['failed', 'claiming'], ['pending', 'sent'], ['pending', 'failed'], ['pending', 'uncertain'], ['uncertain', 'pending'], ['uncertain', 'claiming'], ['uncertain', 'cancelled']]) {
      const id = await mk(from)
      const e = await failure(() => db.query('update public.show_announcement_jobs set status = $2 where id = $1', [id, to]))
      if (e?.code !== '55000') accepted.push(`${from}>${to}`)
    }
    const u1 = await mk('uncertain'), u2 = await mk('uncertain')
    await db.query(`update public.show_announcement_jobs set status = 'sent', message_id = '6666666666666666666' where id = $1`, [u1])
    await db.query(`update public.show_announcement_jobs set status = 'failed' where id = $1`, [u2])
    return accepted.length === 0 || accepted
  })
  await step('5.1: the live key is unique: a second pending, claiming, sent or uncertain job for a show and date is refused; a cancelled or failed one sits beside it', async () => {
    const id = await newShow(38, 'Unique Key')
    const [j] = await jobs(id)
    const dup = (status) => db.query(`insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id, status) values ($1, $2, now(), $3, '1', '1', $4)`, [id, j.event_date, j.idempotency_key, status])
    const refused = []
    for (const status of ['pending', 'claiming', 'sent', 'uncertain']) refused.push((await failure(() => dup(status)))?.code)
    await dup('cancelled')
    await dup('failed')
    return refused.join() === '23505,23505,23505,23505' && (await jobs(id)).length === 3
  })
  await step('5.2: a deleted show cancels its pending job and keeps a sent or uncertain one as history', async () => {
    const a = await newShow(39, 'Deleted Pending'), b = await newShow(40, 'Deleted Sent'), c = await newShow(41, 'Deleted Uncertain')
    await finishJob((await take(b)).id, 'sent', '7777777777777777777')
    await finishJob((await take(c)).id, 'uncertain')
    await db.query('delete from public.shows where id = any($1)', [[a, b, c]])
    return (await jobs(a))[0].status === 'cancelled' && (await jobs(a))[0].last_error === 'show deleted' && (await jobs(b))[0].status === 'sent' && (await jobs(c))[0].status === 'uncertain'
  })
  await step('5.2: a failure to maintain a job never blocks a show write (it is a warning)', async () => {
    await db.exec(`alter table public.show_announcement_jobs add constraint show_announcement_jobs_test_block check (false) not valid`)
    let id
    try { id = (await one(`insert into public.shows (title, date_time, venue, time_local, city) values ('Blocked Job', $1, 'V', '20:00', 'C') returning id`, [iso(42)])).id }
    finally { await db.exec('alter table public.show_announcement_jobs drop constraint show_announcement_jobs_test_block') }
    return Boolean(id) && (await jobs(id)).length === 0
  })
  await step('5.1: a changed destination moves the pending jobs and leaves a finished one where it went; with no destination row nothing is claimed', async () => {
    const id = await newShow(43, 'Destination Moves'), id2 = await newShow(44, 'Destination Sent')
    await finishJob((await take(id2)).id, 'sent', '8888888888888888888')
    await db.query('update private.show_announcement_destination set channel_id = $1', [SHOW_CHANNEL_2])
    const [moved] = await jobs(id), [kept] = await jobs(id2)
    await db.query('delete from private.show_announcement_destination')
    await due(id)
    const none = await claimJobs()
    await db.query(`insert into private.show_announcement_destination (guild_id, channel_id) values ($1, $2)`, [SHOW_GUILD, SHOW_CHANNEL])
    const back = (await claimJobs()).find((j) => j.show_id === id)
    return moved.channel_id === SHOW_CHANNEL_2 && kept.channel_id === SHOW_CHANNEL && none.length === 0 && back?.channel_id === SHOW_CHANNEL
  })

  // -- R10 and R11: privileges -----------------------------------------------------------------------------------------------------
  await step('R11 (5.5): the six bot functions are SECURITY DEFINER with an empty search_path and executable by service_role alone', async () => {
    const fns = await q(`select p.proname, p.prosecdef, p.proconfig, has_function_privilege('service_role', p.oid, 'execute') svc, has_function_privilege('authenticated', p.oid, 'execute') auth,
        has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('public', p.oid, 'execute') pub
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1)`, [BOT_FUNCTIONS])
    return fns.length === 6 && fns.every((f) => f.prosecdef && f.proconfig.includes('search_path=""') && f.svc && !f.auth && !f.anon && !f.pub)
  })
  await step('5.3: the service role only reads the job table; it cannot insert, update or delete a job, or read the destination', async () => {
    const [j] = await jobs(S1)
    const reads = await bot(() => q('select id from public.show_announcement_jobs limit 1'))
    const leaked = []
    for (const sql of [
      `insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id) values ('${S1}', now(), now(), 'x', '1', '1')`,
      `delete from public.show_announcement_jobs where id = '${j.id}'`, `update public.show_announcement_jobs set status = 'claiming' where id = '${j.id}'`,
      `update public.show_announcement_jobs set message_id = '1' where id = '${j.id}'`, 'select * from private.show_announcement_destination', 'select private.backfill_show_announcement_jobs()',
      'select * from public.show_presales',
    ]) { const e = await failure(() => bot(() => q(sql))); if (!denied(e)) leaked.push(sql) }
    return reads.length === 1 && leaked.length === 0 || leaked
  })
  await step('R10/R11: anon and signed-in members cannot read the jobs, the summary view or the destination, and cannot run any bot function', async () => {
    const [j] = await jobs(S1)
    for (const run of [(fn) => as('anon', null, fn), (fn) => member(BEN, fn)]) {
      for (const sql of ['select * from public.show_announcement_jobs', 'select * from public.show_attendance_public_summary', 'select * from private.show_announcement_destination',
        `select * from public.show_announcement_payload('${j.id}')`, 'select * from public.recover_stale_announcement_claims()', 'select * from public.claim_presale_announcements()',
        `select public.finish_presale_announcement('${j.id}', 'failed')`, 'select * from public.claim_show_announcement_jobs()', `select public.finish_show_announcement_job('${j.id}', 'uncertain')`,
        `update public.show_announcement_jobs set status = 'claiming'`, 'select private.backfill_show_announcement_jobs()', 'select announcement_state from public.presale_reminders',
        `update public.presale_reminders set announcement_state = 'claiming'`, 'select * from public.show_presales']) {
        const e = await failure(() => run(() => q(sql)))
        if (!denied(e)) return `${sql}: ${e?.message}`
      }
    }
    return true
  })
  await step('5.1: the destination row accepts only a single well-formed row', async () => {
    const second = await failure(() => db.query(`insert into private.show_announcement_destination (singleton, guild_id, channel_id) values (false, '1', '2')`))
    const bad = await failure(() => db.query(`update private.show_announcement_destination set channel_id = 'not-an-id'`))
    return Boolean(second) && Boolean(bad)
  })
  if (standIn) await db.exec('drop view public.show_attendance_public_summary')
}
