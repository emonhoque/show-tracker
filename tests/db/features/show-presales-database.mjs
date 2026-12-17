import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0314: presales entered in Show Tracker and the reminders they keep in the presale bot's table (MIG show_presales). The
// bot itself is not in this repository, so what is checked is the table contract it reads: one row per presale in
// public.presale_reminders, pending until the bot claims it, never changed after it has, never duplicated by a correction.
// PGlite is one session: two sessions racing the bot's claim are covered by the conditional update on the 'pending' status, and
// the grants and real roles by `npm run test:auth`. All data is synthetic.

const ADA = 'f3140000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f3140000-0000-4000-8000-000000000001'
const CAL = 'f3140000-0000-4000-8000-000000000002'
const OUTSIDER = 'f3140000-0000-4000-8000-0000000000ff' // an Auth account with no profile
const SHOW = 'f3141000-0000-4000-8000-000000000001'
const OTHER_SHOW = 'f3141000-0000-4000-8000-000000000002'
const MISSING = 'f3141000-0000-4000-8000-0000000000ff'
const GUILD = '123456789012345678'
const CHANNEL = '223456789012345678'
const PEOPLE = [{ id: ADA, email: 'ft314-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft314-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ft314-2@example.test', name: 'Cal Member' }]

export async function showPresaleChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, PEOPLE, [ADA])
  await db.query(`insert into shows(id, title, date_time, time_local, venue, city) values
    ($1, 'Presale Fixture', now() + interval '60 days', '20:00', 'Hall', 'City'), ($2, 'Other Fixture', now() + interval '70 days', '20:00', 'Hall', 'City')`, [SHOW, OTHER_SHOW])

  const inDays = (days, minutes = 0) => new Date(Date.now() + days * 86400000 + minutes * 60000).toISOString()
  /** Adds (presale null) or corrects a presale as `user`; any field can be overridden. */
  const save = (user, over = {}, presale = null, show = SHOW) => member(user, () => one('select public.save_show_presale($1, $2, $3, $4, $5, $6, $7, $8) id', [
    show, presale, over.type ?? 'fan_club', over.starts ?? inDays(10), over.zone ?? 'America/New_York', over.provider ?? 'Ticketmaster',
    over.link === undefined ? 'https://example.test/presale' : over.link, over.code === undefined ? 'FANCLUB24' : over.code])).then((r) => r.id)
  const cancel = (user, presale) => member(user, () => q('select public.cancel_show_presale($1)', [presale]))
  const list = (user, show = SHOW) => member(user, () => q('select * from public.list_show_presales($1)', [show]))
  const reminder = (presale) => one('select r.* from public.presale_reminders r join public.show_presales p on p.id = $1 and p.reminder_id = r.id', [presale])
  const reminders = async () => Number((await one('select count(*) n from public.presale_reminders')).n)
  const code = (e) => e?.code ?? e?.message

  // -- Privileges: nothing reaches the tables directly ---------------------------------------------------------------------
  await step('FT-0314: a signed-in member cannot read or write the presale table, the bot reminder table or the job queue directly', async () => {
    const attempts = [
      'select * from public.show_presales', `insert into public.show_presales (show_id, presale_type, starts_at, time_zone, provider) values ('${SHOW}', 'artist', now(), 'UTC', 'X')`,
      'select * from public.presale_reminders', 'select * from public.show_announcement_jobs',
    ]
    for (const sql of attempts) {
      const e = await failure(() => member(BEN, () => q(sql)))
      if (!e || !/permission denied/.test(e.message)) return `${sql}: ${e?.message}`
    }
    return true
  })
  await step('FT-0314: anonymous callers and the service role cannot run the presale functions', async () => {
    const calls = ['select public.list_show_presales($1)', 'select public.cancel_show_presale($1)']
    for (const role of ['anon', 'service_role']) {
      for (const sql of calls) {
        const e = await failure(() => as(role, null, () => q(sql, [SHOW])))
        if (!e || !/permission denied/.test(e.message)) return `${role} ${sql}: ${e?.message}`
      }
    }
    return true
  })
  await step('FT-0314: the three entry points are the only ones granted, SECURITY DEFINER with an empty search_path', async () => {
    const fns = await q(`select p.proname, p.prosecdef, p.proconfig, has_function_privilege('authenticated', p.oid, 'execute') auth, has_function_privilege('anon', p.oid, 'execute') anon,
        has_function_privilege('public', p.oid, 'execute') pub, has_function_privilege('service_role', p.oid, 'execute') svc
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname in ('save_show_presale', 'cancel_show_presale', 'list_show_presales', 'presale_discord_text', 'presale_type_label', 'presale_reminder_description', 'cancel_presale_reminder_on_delete')`)
    const entry = fns.filter((f) => ['save_show_presale', 'cancel_show_presale', 'list_show_presales'].includes(f.proname))
    return entry.length === 3 && entry.every((f) => f.prosecdef && f.auth && !f.anon && !f.pub && !f.svc && f.proconfig.includes('search_path=""')) &&
      fns.filter((f) => !entry.includes(f)).every((f) => !f.auth && !f.anon && !f.pub && !f.svc && f.proconfig.includes('search_path=""'))
  })

  // -- No destination yet: the presale is kept, nothing is scheduled ------------------------------------------------------------
  const early = await save(BEN, { provider: 'Early Provider' })
  await step('FT-0314: with no guild channel configured a presale is saved and no reminder row is created', async () =>
    (await reminders()) === 0 && (await list(BEN)).length === 1 && (await list(BEN))[0].reminder_state === 'none' && (await list(BEN))[0].id === early)

  // -- The owner configures the destination; the guild's own settings supply the role ----------------------------------------------
  await db.query(`insert into public.presale_guild_settings (guild_id, role_id, configured_by) values ($1, '323456789012345678', '423456789012345678')`, [GUILD])
  const noChannel = await save(BEN, { provider: 'No Channel', starts: inDays(15) })
  await step('FT-0314: a guild row without a channel schedules nothing', async () => (await reminders()) === 0 && (await reminder(noChannel)) === undefined)
  await db.query(`update public.presale_guild_settings set channel_id = $2 where guild_id = $1`, [GUILD, CHANNEL])
  await db.query(`insert into public.presale_guild_settings (guild_id, role_id, configured_by, channel_id) values ('999999999999999999', '323456789012345679', '423456789012345678', '299999999999999999')`)
  const ambiguous = await save(BEN, { provider: 'Two Channels', starts: inDays(16) })
  await step('FT-0314: more than one guild with a channel is ambiguous, so the presale is kept and nothing is scheduled', async () => (await reminders()) === 0 && (await reminder(ambiguous)) === undefined)
  await db.query(`delete from public.presale_guild_settings where guild_id = '999999999999999999'`)
  await cancel(BEN, noChannel)
  await cancel(BEN, ambiguous)
  // A reminder created from Discord is not touched by anything below.
  await db.query(`insert into public.presale_reminders (code, guild_id, channel_id, created_by, description, remind_at, timezone, event_at)
    values ('abcdef01', $1, $2, '523456789012345678', 'Created in Discord', now() + interval '30 days', 'America/New_York', now() + interval '30 days 15 minutes')`, [GUILD, CHANNEL])

  const start = inDays(10)
  const first = await save(BEN, { starts: start })
  const row = await reminder(first)
  await step('FT-0314: a new presale creates one pending reminder 15 minutes before the start, in the bot\'s own shape', async () =>
    row && row.status === 'pending' && row.attempts === 0 && row.next_attempt_at === null && row.claimed_at === null && row.sent_at === null &&
    row.guild_id === GUILD && row.channel_id === CHANNEL && row.role_id === '323456789012345678' && row.created_by === 'show-tracker' &&
    new Date(row.event_at).toISOString() === start && new Date(row.remind_at).getTime() === new Date(start).getTime() - 15 * 60000 &&
    row.timezone === 'America/New_York' && row.presale_code === 'FANCLUB24' && /^[a-f0-9]{8}$/.test(row.code) && row.display_id >= 1 &&
    row.announcement_message_id === null && row.announcement_state === 'pending' && row.announcement_claimed_at === null && row.description === 'Presale Fixture - Fan club presale (Ticketmaster) https://example.test/presale')
  await step('FT-0314: the Discord-created reminder is left exactly as it was', async () =>
    (await one(`select description, status, attempts, remind_at > now() + interval '29 days' later from public.presale_reminders where code = 'abcdef01'`)).description === 'Created in Discord' && (await reminders()) === 2)

  await step('FT-0314: the same presale cannot be added twice (provider compared without case); a different time or type can', async () => {
    const e = await failure(() => save(CAL, { starts: start, provider: 'ticketmaster' }))
    const later = await save(CAL, { starts: inDays(11) })
    const other = await save(CAL, { starts: start, type: 'artist' })
    return e?.code === '23505' && (await reminders()) === 4 && later !== first && other !== first
  })
  // Remove the extra entries again so the numbers below stay simple.
  await cancel(CAL, (await q('select id from public.show_presales where created_by = $1 order by created_at', [CAL]))[0].id)
  await cancel(CAL, (await q('select id from public.show_presales where created_by = $1 order by created_at', [CAL]))[1].id)

  await step('FT-0314: a presale that starts in under 20 minutes, or is in the past, is refused without leaving a record', async () => {
    const before = Number((await one('select count(*) n from public.show_presales')).n)
    const tooSoon = await failure(() => save(BEN, { starts: inDays(0, 10), provider: 'Soon' }))
    const past = await failure(() => save(BEN, { starts: inDays(-1), provider: 'Past' }))
    return /presale_too_soon/.test(tooSoon?.message) && /presale_too_soon/.test(past?.message) && Number((await one('select count(*) n from public.show_presales')).n) === before
  })
  await step('FT-0314: bad input is refused by the database as well (time zone, link scheme, code with spaces, unknown type, empty provider, missing show)', async () => {
    const bad = [
      [{ zone: 'Mars/Phobos' }, '22023'], [{ link: 'http://example.test/x' }, '23514'], [{ link: 'https://user@example.test/x' }, '23514'], [{ code: 'two words' }, '23514'],
      [{ type: 'vip' }, '22023'], [{ provider: '   ' }, '22023'],
    ]
    for (const [over, state] of bad) {
      const e = await failure(() => save(BEN, { ...over, starts: inDays(20) }))
      if (e?.code !== state) return `${JSON.stringify(over)} -> ${code(e)}`
    }
    const missing = await failure(() => save(BEN, {}, null, MISSING))
    return missing?.code === 'P0002'
  })
  await step('FT-0314: a presale may be saved without a link or a code', async () => {
    const id = await save(BEN, { link: null, code: null, provider: 'Bare', starts: inDays(21) })
    const r = await reminder(id)
    await cancel(BEN, id)
    return r.presale_code === null && r.description === 'Presale Fixture - Fan club presale (Bare)'
  })
  await step('FT-0314: Discord mention and channel syntax is removed from the reminder text, and a link that does not fit is left out', async () => {
    await db.query(`update public.shows set title = '@everyone <@123456789012345678> <#223456789012345678> ' || repeat('W', 150) where id = $1`, [OTHER_SHOW])
    const id = await save(BEN, { provider: '@here', link: 'https://example.test/' + 'a'.repeat(120), starts: inDays(22) }, null, OTHER_SHOW)
    const r = await reminder(id)
    await cancel(BEN, id)
    return !/[@<>]/.test(r.description) && r.description.length <= 200 && !r.description.includes('https://') && r.description.includes('everyone')
  })

  // -- Correcting a presale ----------------------------------------------------------------------------------------------------------
  await db.query('insert into public.presale_reminder_subscribers (reminder_id, user_id) values ($1, $2), ($1, $3)', [row.id, '623456789012345678', '723456789012345678'])
  await db.query('update public.presale_reminders set attempts = 2, next_attempt_at = now() + interval \'1 minute\', last_error = \'temporary\' where id = $1', [row.id])
  await step('FT-0314: a correction that keeps the schedule keeps the same reminder, its subscribers and its retry state', async () => {
    const id = await save(BEN, { starts: start, provider: 'Ticketmaster', code: 'NEWCODE', link: null }, first)
    const r = await reminder(first)
    return id === first && r.id === row.id && r.code === row.code && r.display_id === row.display_id && r.presale_code === 'NEWCODE' && r.attempts === 2 && r.last_error === 'temporary' && r.next_attempt_at !== null &&
      Number((await one('select count(*) n from public.presale_reminder_subscribers where reminder_id = $1', [row.id])).n) === 2
  })
  const moved = inDays(12, 30)
  await step('FT-0314: a schedule change moves the one reminder (never a second), keeps its subscribers and clears the retry state', async () => {
    const before = await reminders()
    await save(BEN, { starts: moved, zone: 'Europe/London', code: 'NEWCODE', link: null }, first)
    const r = await reminder(first)
    const p = await one('select starts_at, time_zone from public.show_presales where id = $1', [first])
    return (await reminders()) === before && r.id === row.id && new Date(r.event_at).toISOString() === moved && new Date(r.remind_at).getTime() === new Date(moved).getTime() - 15 * 60000 &&
      r.timezone === 'Europe/London' && r.attempts === 0 && r.next_attempt_at === null && r.last_error === null && r.status === 'pending' &&
      new Date(p.starts_at).toISOString() === moved && p.time_zone === 'Europe/London' &&
      Number((await one('select count(*) n from public.presale_reminder_subscribers where reminder_id = $1', [row.id])).n) === 2
  })
  await step('FT-0314: a schedule change to under 20 minutes away is refused and changes nothing', async () => {
    const e = await failure(() => save(BEN, { starts: inDays(0, 5), code: 'NEWCODE', link: null, zone: 'Europe/London' }, first))
    const r = await reminder(first)
    return /presale_too_soon/.test(e?.message) && new Date(r.event_at).toISOString() === moved
  })
  await step('FT-0314: only the creator or an administrator may correct or cancel; a presale of another show or an unknown id is not found', async () => {
    const other = await failure(() => save(CAL, { starts: moved, zone: 'Europe/London' }, first))
    const cancelOther = await failure(() => cancel(CAL, first))
    const wrongShow = await failure(() => save(BEN, { starts: moved }, first, OTHER_SHOW))
    const unknown = await failure(() => cancel(BEN, MISSING))
    const asAdmin = await save(ADA, { starts: moved, zone: 'Europe/London', code: 'NEWCODE', link: null, provider: 'Ticketmaster Admin' }, first)
    return other?.code === '42501' && cancelOther?.code === '42501' && wrongShow?.code === 'P0002' && unknown?.code === 'P0002' && asAdmin === first
  })
  await step('FT-0314: the list tells the creator and an administrator they can manage, and another member that they cannot', async () => {
    const mine = (await list(BEN)).find((p) => p.id === first), theirs = (await list(CAL)).find((p) => p.id === first), admin = (await list(ADA)).find((p) => p.id === first)
    return (mine.can_manage && !theirs.can_manage && admin.can_manage && mine.reminder_state === 'scheduled' && mine.shareable_code === 'NEWCODE' && theirs.shareable_code === 'NEWCODE') || JSON.stringify([mine, theirs, admin])
  })
  await step('FT-0314: a presale saved before a channel was configured gets its reminder when it is next corrected', async () => {
    const before = await reminders()
    await save(BEN, { provider: 'Early Provider', starts: inDays(10), code: 'LATE1' }, early)
    const r = await reminder(early)
    return (await reminders()) === before + 1 && r.status === 'pending' && r.presale_code === 'LATE1' && (await one('select count(*) n from public.show_presales where reminder_id is not null')).n >= 2
  })

  // -- What the bot has done to the reminder ------------------------------------------------------------------------------------
  await db.query(`update public.presale_reminders set status = 'sending', claimed_at = now() where id = $1`, [row.id])
  await step('FT-0314: a reminder the bot has claimed cannot be corrected or cancelled, and is not changed', async () => {
    const edit = await failure(() => save(BEN, { starts: inDays(14), provider: 'Ticketmaster Admin', zone: 'Europe/London', code: 'NEWCODE', link: null }, first))
    const stop = await failure(() => cancel(BEN, first))
    const r = await reminder(first)
    return /presale_locked/.test(edit?.message) && /presale_locked/.test(stop?.message) && r.status === 'sending' && new Date(r.event_at).toISOString() === moved
  })
  await db.query(`update public.presale_reminders set status = 'sent', sent_at = now() where id = $1`, [row.id])
  await step('FT-0314: after delivery the presale is read-only except that it can be marked cancelled; the sent reminder stays sent', async () => {
    const edit = await failure(() => save(BEN, { starts: inDays(14) }, first))
    const listed = (await list(BEN)).find((p) => p.id === first)
    await cancel(BEN, first)
    const r = await reminder(first)
    return /presale_locked/.test(edit?.message) && listed.reminder_state === 'sent' && r.status === 'sent' && (await list(BEN)).find((p) => p.id === first).reminder_state === 'cancelled'
  })
  await step('FT-0314: states the bot can leave behind are shown as delivering, failed and not sent', async () => {
    const id = await save(CAL, { provider: 'States', starts: inDays(30) })
    const r = await reminder(id)
    const states = []
    for (const status of ['sending', 'failed', 'cancelled']) {
      await db.query('update public.presale_reminders set status = $2 where id = $1', [r.id, status])
      states.push((await list(CAL)).find((p) => p.id === id).reminder_state)
    }
    await db.query(`update public.presale_reminders set status = 'pending' where id = $1`, [r.id])
    await cancel(CAL, id)
    return states.join() === 'delivering,failed,not_sent'
  })

  // -- Cancelling ----------------------------------------------------------------------------------------------------------------------
  await step('FT-0314: cancelling a pending presale cancels its reminder the way the bot does, and the same presale can be added again', async () => {
    const id = await save(CAL, { provider: 'Cancel Me', starts: inDays(40) })
    const r = await reminder(id)
    await cancel(CAL, id)
    const after = await one('select status, announcement_state, claimed_at, last_error from public.presale_reminders where id = $1', [r.id])
    await cancel(CAL, id) // idempotent
    const again = await save(CAL, { provider: 'Cancel Me', starts: inDays(40) })
    const edit = await failure(() => save(CAL, { provider: 'Cancel Me', starts: inDays(41) }, id))
    return after.status === 'cancelled' && after.announcement_state === 'cancelled' && after.claimed_at === null && after.last_error === 'Cancelled in Show Tracker' && again !== id && /presale_locked/.test(edit?.message)
  })
  await step('FT-0314: deleting a show cancels its pending reminders and leaves a delivered one alone', async () => {
    const gone = '3140ab00-0000-4000-8000-000000000001'
    await db.query(`insert into shows(id, title, date_time, time_local, venue, city) values ($1, 'Doomed', now() + interval '80 days', '20:00', 'Hall', 'City')`, [gone])
    const pending = await save(BEN, { provider: 'Doomed A', starts: inDays(50) }, null, gone)
    const delivered = await save(BEN, { provider: 'Doomed B', starts: inDays(51) }, null, gone)
    const [a, b] = [await reminder(pending), await reminder(delivered)]
    await db.query(`update public.presale_reminders set status = 'sent', sent_at = now() where id = $1`, [b.id])
    await db.query('delete from public.shows where id = $1', [gone])
    const [ra, rb] = [await one('select status, announcement_state, last_error from public.presale_reminders where id = $1', [a.id]), await one('select status from public.presale_reminders where id = $1', [b.id])]
    return ra.status === 'cancelled' && ra.announcement_state === 'cancelled' && ra.last_error === 'Removed from Show Tracker' && rb.status === 'sent' && (await q('select 1 from public.show_presales where show_id = $1', [gone])).length === 0
  })
  await step('FT-0314: if the bot\'s reminder row is deleted the presale stays and shows no reminder', async () => {
    const id = await save(CAL, { provider: 'Orphan', starts: inDays(60) })
    const r = await reminder(id)
    await db.query('delete from public.presale_reminders where id = $1', [r.id])
    const state = (await list(CAL)).find((p) => p.id === id).reminder_state
    await cancel(CAL, id)
    return state === 'none'
  })

  // -- Membership ----------------------------------------------------------------------------------------------------------------------
  await step('FT-0314: an Auth account without a profile and a signed-out caller are refused', async () => {
    await db.exec(`set session_replication_role = replica; insert into auth.users (id, email) values ('${OUTSIDER}', 'outsider-ft314@example.test'); set session_replication_role = origin`)
    const out = await failure(() => save(OUTSIDER, { provider: 'Outsider', starts: inDays(10) }))
    const read = await failure(() => list(OUTSIDER))
    const stop = await failure(() => cancel(OUTSIDER, first))
    const none = await failure(() => as('authenticated', null, () => q('select * from public.list_show_presales($1)', [SHOW])))
    return out?.code === 'P0002' && read?.code === 'P0002' && stop?.code === 'P0002' && none?.code === '28000'
  })
}
