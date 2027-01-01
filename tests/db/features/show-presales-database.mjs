import { createHash } from 'node:crypto'
import { dbSession } from '../../helpers/database/db-session.mjs'
import { removeShowsPermanently } from '../../helpers/database/show-removal.mjs'
import { configureDiscord, discordBot } from '../../helpers/database/bot-service.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0314: what members do with presales (BOT-SERVICE-CONTRACT.md version 4, sections 4.1, 4.2 and 4.7, regression 5 of section
// 8), and what follows from a deleted show, a consolidated account and a removed account. PGlite is one session; all data is
// synthetic.

const ADA = 'f3140000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f3140000-0000-4000-8000-000000000001'
const CAL = 'f3140000-0000-4000-8000-000000000002'
const OUTSIDER = 'f3140000-0000-4000-8000-0000000000ff' // an Auth account with no profile
const SHOW = 'f3141000-0000-4000-8000-000000000001'
const OTHER_SHOW = 'f3141000-0000-4000-8000-000000000002'
const MISSING = 'f3141000-0000-4000-8000-0000000000ff'
const MESSAGE = '611111111111111111'
const PEOPLE = [{ id: ADA, email: 'ft314-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft314-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ft314-2@example.test', name: 'Cal Member' }]

export async function showPresaleChecks(db, ok, roles) {
  const { q, one, member, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, PEOPLE, [ADA])
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city) values
    ($1, 'Presale Fixture', now() + interval '60 days', '20:00', 'Hall', 'City'), ($2, 'Other Fixture', now() + interval '70 days', '20:00', 'Hall', 'City')`, [SHOW, OTHER_SHOW])
  const bot = discordBot(db, roles)

  const inDays = (days, minutes = 0) => new Date(Date.now() + days * 86400000 + minutes * 60000).toISOString()
  let provider = 0
  /** Adds (presale null) or corrects a presale as `user`; any field can be overridden. */
  const save = (user, over = {}, presale = null, show = SHOW) => member(user, () => one('select public.save_show_presale($1, $2, $3, $4, $5, $6, $7, $8) id', [
    show, presale, over.type ?? 'fan_club', over.starts ?? inDays(10), over.zone ?? 'America/New_York', over.provider ?? 'Ticketmaster',
    over.link === undefined ? 'https://example.test/presale' : over.link, over.code === undefined ? 'FANCLUB24' : over.code])).then((r) => r.id)
  /** A new presale of its own, so steps do not collide on the duplicate rule. */
  const fresh = async (over = {}, user = BEN) => {
    const fields = { provider: `Provider ${++provider}`, starts: inDays(10), ...over }
    return { id: await save(user, fields), fields }
  }
  const cancel = (user, presale) => member(user, () => q('select public.cancel_show_presale($1)', [presale]))
  const list = (user, show = SHOW) => member(user, () => q('select * from public.list_show_presales($1)', [show]))
  const listed = async (id) => (await list(BEN)).find((row) => row.id === id)
  const delivery = (presale, kind) => one('select * from public.presale_deliveries where presale_id = $1 and kind = $2', [presale, kind])
  const reminder = (presale) => delivery(presale, 'reminder')
  const announcement = (presale) => delivery(presale, 'announcement')
  const count = async (table) => Number((await one(`select count(*) n from ${table}`)).n)
  const code = (e) => e?.code ?? e?.message

  // -- Privileges ----------------------------------------------------------------------------------------------------------
  await step('4.1/§8.10: every new table has row-level security, and no API role holds any privilege on it', async () => {
    const open = await q(`select t, r.rolname from unnest(array['public.presales','public.presale_deliveries','public.presale_subscribers']) t
      cross join pg_roles r where r.rolname in ('anon','authenticated','service_role') and has_table_privilege(r.oid, t, 'select,insert,update,delete')`)
    const rls = await one(`select count(*)::int c from pg_class where relname in ('presales','presale_deliveries','presale_subscribers') and relrowsecurity`)
    return (open.length === 0 && rls.c === 3) || JSON.stringify({ open, rls })
  })
  await step('§8.10: the member functions are granted to authenticated only; no helper is executable by an API role; definer functions pin search_path', async () => {
    const fns = await q(`select p.proname, n.nspname, p.prosecdef, p.proconfig, has_function_privilege('authenticated', p.oid, 'execute') auth,
        has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('public', p.oid, 'execute') pub, has_function_privilege('service_role', p.oid, 'execute') svc
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where p.proname in ('save_show_presale', 'cancel_show_presale', 'list_show_presales', 'discord_text', 'discord_destination', 'require_discord_server', 'record_discord_claim', 'schedule_presale_deliveries',
        'cancel_presale', 'finalize_presale_announcement', 'release_presales_of_deleted_show', 'move_consolidated_presales', 'presale_reminder_by_code', 'presale_takes_subscriptions')`)
    const entry = fns.filter((f) => f.nspname === 'public')
    const helpers = fns.filter((f) => f.nspname === 'private')
    return (entry.length === 3 && entry.every((f) => f.prosecdef && f.auth && !f.anon && !f.pub && !f.svc && f.proconfig.includes('search_path=""')) &&
      helpers.length === 11 && helpers.every((f) => !f.auth && !f.anon && !f.pub && !f.svc && f.proconfig.includes('search_path=""'))) || JSON.stringify(fns)
  })
  await step('§8.10: anonymous callers and the service role cannot run the member functions; an account without a profile and a signed-out caller are refused', async () => {
    for (const role of ['anon', 'service_role']) {
      for (const sql of ['select public.list_show_presales($1)', 'select public.cancel_show_presale($1)']) {
        const e = await failure(() => as(role, null, () => q(sql, [SHOW])))
        if (!e || !/permission denied/.test(e.message)) return `${role} ${sql}: ${e?.message}`
      }
    }
    await db.query("insert into auth.users (id, email) values ($1, 'ft314-outsider@example.test')", [OUTSIDER]).catch(() => {})
    const outsider = await failure(() => save(OUTSIDER))
    const signedOut = await failure(() => as('authenticated', null, () => q('select public.list_show_presales($1)', [SHOW])))
    return (outsider?.code === 'P0002' && signedOut?.code === '28000') || JSON.stringify({ outsider: code(outsider), signedOut: code(signedOut) })
  })

  // -- No configuration: the presale gets its deliveries, and nothing is claimed --------------------------------------------------
  const early = await fresh()
  await step('4.1: a presale gets its deliveries before anything is configured, with no server or channel, and nothing is claimed', async () => {
    const rows = await q('select kind, guild_id, channel_id from public.presale_deliveries where presale_id = $1 order by kind', [early.id])
    return rows.length === 2 && rows.every((r) => r.guild_id === null && r.channel_id === null) && (await bot.claim(50)).length === 0 &&
      (await listed(early.id)).reminder_state === 'scheduled' || JSON.stringify(rows)
  })
  await configureDiscord(db, ADA)

  // -- Add ------------------------------------------------------------------------------------------------------------------
  const start = inDays(12)
  const first = await fresh({ starts: start, provider: 'Ticketmaster' })
  await step('4.2: adding schedules the announcement now and the reminder 15 minutes before the start, both pending, with a button code and a number', async () => {
    const r = await reminder(first.id), a = await announcement(first.id)
    return r.status === 'pending' && a.status === 'pending' && r.attempts === 0 && r.channel_id === null && a.channel_id === null && r.message_id === null &&
      new Date(r.scheduled_for).getTime() === new Date(start).getTime() - 15 * 60000 && new Date(a.scheduled_for).getTime() <= Date.now() &&
      /^[a-f0-9]{8}$/.test(r.code) && r.display_number > (await reminder(early.id)).display_number && a.code === null && a.display_number === null || JSON.stringify({ r, a })
  })
  await step('4.2: the list gives the member functions\' shape and states, and who may change the presale', async () => {
    const mine = await listed(first.id)
    const theirs = (await list(CAL)).find((row) => row.id === first.id)
    const admin = (await list(ADA)).find((row) => row.id === first.id)
    return Object.keys(mine).join() === 'id,show_id,presale_type,starts_at,time_zone,provider,link,shareable_code,cancelled_at,can_manage,reminder_state,reminder_at,announcement_state' &&
      mine.reminder_state === 'scheduled' && mine.announcement_state === 'pending' && mine.can_manage === true && theirs.can_manage === false && admin.can_manage === true
  })
  await step('4.1: one live presale per show, type, provider (without case) and start; another time or type is allowed', async () => {
    const e = await failure(() => save(CAL, { starts: start, provider: 'ticketmaster' }))
    await save(CAL, { starts: inDays(13), provider: 'ticketmaster' })
    await save(CAL, { starts: start, provider: 'ticketmaster', type: 'artist' })
    return e?.code === '23505' || code(e)
  })
  await step('4.2: under 20 minutes\' notice, or in the past, is refused without leaving a record', async () => {
    const before = await count('public.presales')
    const soon = await failure(() => save(BEN, { starts: inDays(0, 10), provider: 'Soon' }))
    const past = await failure(() => save(BEN, { starts: inDays(-1), provider: 'Past' }))
    return /presale_too_soon/.test(soon?.message) && /presale_too_soon/.test(past?.message) && (await count('public.presales')) === before
  })
  await step('4.1: bad input is refused by the database as well; a link and a code are optional', async () => {
    const bad = [
      [{ zone: 'Mars/Phobos' }, '22023'], [{ link: 'http://example.test/x' }, '23514'], [{ link: 'https://user@example.test/x' }, '23514'], [{ code: 'two words' }, '23514'],
      [{ type: 'vip' }, '22023'], [{ provider: '   ' }, '22023'],
    ]
    for (const [over, state] of bad) {
      const e = await failure(() => save(BEN, { ...over, starts: inDays(20) }))
      if (e?.code !== state) return `${JSON.stringify(over)} -> ${code(e)}`
    }
    const missing = await failure(() => save(BEN, {}, null, MISSING))
    const bare = await fresh({ link: null, code: null })
    return (missing?.code === 'P0002' && (await listed(bare.id)).link === null) || code(missing)
  })

  // -- Edit and cancel against every announcement status (4.2, regression 5) --------------------------------------------------
  /** A presale whose announcement was set, as the owner of the database, to a status with or without a message. */
  const announced = async (status, message) => {
    const p = await fresh()
    await db.query(`update public.presale_deliveries set status = $2, message_id = $3, attempts = 3, next_attempt_at = now() + interval '1 hour', channel_id = '700000000000000001'
      where presale_id = $1 and kind = 'announcement'`, [p.id, status, message])
    return p
  }
  const EDIT = [
    ['pending', null, 'pending', 'pending'], ['pending', MESSAGE, 'pending', 'update_pending'], ['sent', MESSAGE, 'pending', 'update_pending'],
    ['failed', MESSAGE, 'pending', 'update_pending'], ['uncertain', MESSAGE, 'pending', 'update_pending'], ['failed', null, 'pending', 'pending'],
    ['uncertain', null, 'uncertain', 'uncertain'], ['cancelled', null, 'cancelled', null],
  ]
  for (const [status, message, after, state] of EDIT) {
    await step(`§8.5: an edit with the announcement ${status}${message ? ' with' : ' without'} a message leaves it ${after}`, async () => {
      const p = await announced(status, message)
      const before = await reminder(p.id)
      const moved = inDays(14)
      await save(BEN, { ...p.fields, starts: moved, code: 'NEWCODE' }, p.id)
      const a = await announcement(p.id), r = await reminder(p.id)
      const requeued = after === 'pending' && status !== 'pending'
      return a.status === after && a.message_id === message && (await listed(p.id)).announcement_state === state &&
        (!requeued || (a.attempts === 0 && a.next_attempt_at === null)) && (message === null || a.channel_id === '700000000000000001') &&
        (!(status === 'failed' && message === null) || a.channel_id === null) &&
        r.id === before.id && r.code === before.code && r.display_number === before.display_number && new Date(r.scheduled_for).getTime() === new Date(moved).getTime() - 15 * 60000 ||
        JSON.stringify({ a, r })
    })
  }
  const CANCEL = [
    ['pending', null, 'cancelled', false, null], ['failed', null, 'cancelled', false, null], ['uncertain', null, 'uncertain', false, 'uncertain'],
    ['pending', MESSAGE, 'pending', false, 'cancel_pending'], ['sent', MESSAGE, 'pending', false, 'cancel_pending'], ['failed', MESSAGE, 'pending', false, 'cancel_pending'],
    ['uncertain', MESSAGE, 'pending', false, 'cancel_pending'], ['claiming', null, 'claiming', true, 'claiming'], ['claiming', MESSAGE, 'claiming', true, 'claiming'],
  ]
  for (const [status, message, after, requeue, state] of CANCEL) {
    await step(`§8.5: cancelling with the announcement ${status}${message ? ' with' : ' without'} a message leaves it ${after} and cancels the pending reminder`, async () => {
      const p = await announced(status, message)
      await cancel(BEN, p.id)
      const a = await announcement(p.id), r = await reminder(p.id), row = await listed(p.id)
      return a.status === after && a.requeue === requeue && r.status === 'cancelled' && row.reminder_state === 'cancelled' && row.announcement_state === state && row.cancelled_at !== null ||
        JSON.stringify({ a, r, row })
    })
  }
  await step('§8.5: an edit is refused (presale_locked) while the announcement is claimed, and changes nothing', async () => {
    const p = await announced('claiming', null)
    const e = await failure(() => save(BEN, { ...p.fields, code: 'CHANGED' }, p.id))
    return /presale_locked/.test(e?.message) && (await listed(p.id)).shareable_code === 'FANCLUB24'
  })
  for (const status of ['claiming', 'sent', 'failed', 'uncertain', 'cancelled']) {
    await step(`§8.5: an edit is refused once the reminder is ${status}`, async () => {
      const p = await fresh()
      await db.query(`update public.presale_deliveries set status = $2 where presale_id = $1 and kind = 'reminder'`, [p.id, status])
      const e = await failure(() => save(BEN, { ...p.fields, starts: inDays(15) }, p.id))
      const shown = { claiming: 'delivering', sent: 'sent', failed: 'failed', uncertain: 'uncertain', cancelled: 'not_sent' }[status]
      return /presale_locked/.test(e?.message) && (await listed(p.id)).reminder_state === shown || JSON.stringify({ e: e?.message, row: await listed(p.id) })
    })
  }
  await step('4.2: a correction that keeps the start keeps the reminder\'s retry state; a moved start clears it', async () => {
    const p = await fresh()
    await db.query(`update public.presale_deliveries set attempts = 2, next_attempt_at = now() + interval '1 hour', last_error = 'x' where presale_id = $1 and kind = 'reminder'`, [p.id])
    await save(BEN, { ...p.fields, code: 'SAME-TIME' }, p.id)
    const kept = await reminder(p.id)
    await save(BEN, { ...p.fields, starts: inDays(16) }, p.id)
    const moved = await reminder(p.id)
    return kept.attempts === 2 && kept.next_attempt_at !== null && moved.attempts === 0 && moved.next_attempt_at === null && moved.last_error === null
  })
  await step('4.2: a move to under 20 minutes away is refused and changes nothing', async () => {
    const p = await fresh()
    const before = await reminder(p.id)
    const e = await failure(() => save(BEN, { ...p.fields, starts: inDays(0, 5) }, p.id))
    return /presale_too_soon/.test(e?.message) && (await reminder(p.id)).scheduled_for.getTime() === before.scheduled_for.getTime()
  })
  await step('4.2: only the creator or an administrator may change or cancel; another show\'s presale or an unknown id is not found', async () => {
    const p = await fresh()
    const edit = await failure(() => save(CAL, p.fields, p.id))
    const stop = await failure(() => cancel(CAL, p.id))
    const wrongShow = await failure(() => save(BEN, p.fields, p.id, OTHER_SHOW))
    const unknown = await failure(() => cancel(BEN, MISSING))
    await save(ADA, { ...p.fields, code: 'BY-ADMIN' }, p.id)
    await cancel(ADA, p.id)
    await cancel(ADA, p.id)
    const late = await failure(() => save(BEN, p.fields, p.id))
    return (edit?.code === '42501' && stop?.code === '42501' && wrongShow?.code === 'P0002' && unknown?.code === 'P0002' && /presale_locked/.test(late?.message)) ||
      JSON.stringify([code(edit), code(stop), code(wrongShow), code(unknown), code(late)])
  })
  await step('4.1: a cancelled presale does not block adding it again', async () => {
    const p = await fresh({ starts: inDays(17) })
    await cancel(BEN, p.id)
    const again = await save(BEN, p.fields)
    return again !== p.id
  })

  // -- The reminder in Show Tracker -----------------------------------------------------------------------------------------
  const CANDIDATES = 'public.notification_presale_candidates(timestamp with time zone, timestamp with time zone)'
  await step('FT-0314: only the notification job may read whom to remind of a presale', async () => {
    const f = await one(`select prosecdef, proconfig, has_function_privilege('authenticated', oid, 'execute') auth, has_function_privilege('anon', oid, 'execute') anon,
      has_function_privilege('service_role', oid, 'execute') svc from pg_proc where oid = '${CANDIDATES}'::regprocedure`)
    return (f.prosecdef && !f.auth && !f.anon && f.svc && f.proconfig.includes('search_path=""')) || JSON.stringify(f)
  })
  await step('FT-0314: a presale about to start reminds who answered Going or Maybe and has no secured ticket, following every later change', async () => {
    const people = ['b1', 'b2', 'b3', 'b4', 'b5'].map((end) => `f3140000-0000-4000-8000-0000000000${end}`)
    const [going, maybe, no, secured, blocked] = people
    await seedMembers(db, people.map((id, i) => ({ id, email: `ft314-r${i}@example.test`, name: `Reminder ${i}` })))
    const show = (await one(`insert into public.shows (title, date_time, time_local, venue) values ('On Sale Soon', now() + interval '50 days', '20:00', 'Hall') returning id`)).id
    await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going'), ($1, $3, 'maybe'), ($1, $4, 'not_going'), ($1, $5, 'going'), ($1, $6, 'going')`, [show, going, maybe, no, secured, blocked])
    await db.query(`insert into public.show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured')`, [show, secured])
    await db.query(`update auth.users set banned_until = now() + interval '1 year' where id = $1`, [blocked])
    const starts = inDays(6)
    const presale = await save(BEN, { provider: 'Reminded', starts }, null, show)
    const due = async (from, to, role = 'service_role') => (await as(role, null, () => q('select * from public.notification_presale_candidates($1, $2)', [from, to]))).filter((r) => r.show_id === show)
    const before = (minutes, start = starts) => new Date(new Date(start).getTime() - minutes * 60000).toISOString()
    const ids = async (...window) => (await due(...window)).map((r) => r.user_id).join()
    const everyone = [going, maybe].join()
    const seen = { rows: await due(before(15), before(0)) }
    const shape = seen.rows.length === 2 && Object.keys(seen.rows[0]).join() === 'presale_id,show_id,title,presale_type,provider,starts_at,time_zone,user_id,answer' && seen.rows[0].presale_id === presale && seen.rows[0].title === 'On Sale Soon'
    seen.early = await ids(before(30), before(1))
    seen.started = await ids(before(0), before(-15))
    seen.tooWide = await ids(before(60 * 49), before(0))
    // A suspended member and one whose deletion is scheduled are not reminded (MIG-173); both are again once that has ended.
    await db.query(`insert into private.account_suspensions (user_id, reason) values ($1, 'Fixture')`, [going])
    seen.suspended = await ids(before(15), before(0))
    await db.query('delete from private.account_suspensions where user_id = $1', [going])
    await db.query(`insert into private.account_deletions (user_id, by_member, due_at) values ($1, true, now() + interval '14 days')`, [maybe])
    seen.leaving = await ids(before(15), before(0))
    await db.query('delete from private.account_deletions where user_id = $1', [maybe])
    seen.kept = await ids(before(15), before(0))
    // The ticket is secured, and the answer changes: judged when the reminder is due.
    await db.query(`insert into public.show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured')`, [show, maybe])
    seen.ticket = await ids(before(15), before(0))
    await db.query(`delete from public.show_ticket_status where show_id = $1 and user_id = $2`, [show, maybe])
    // Moved: due before the new start only.
    const moved = inDays(7)
    await save(BEN, { provider: 'Reminded', starts: moved }, presale, show)
    seen.old = await ids(before(15), before(0))
    seen.moved = await ids(before(15, moved), moved)
    const during = async (change) => { await db.query(`update public.shows set ${change} where id = $1`, [show]); return ids(before(15, moved), moved) }
    seen.postponed = await during("lifecycle_status = 'postponed', lifecycle_changed_at = now()")
    seen.cancelledShow = await during("lifecycle_status = 'cancelled', lifecycle_changed_at = now()")
    // Cancelling the show withdrew the presale for good (MIG-152), so a restored show does not bring it back.
    seen.back = await during('lifecycle_status = null')
    const other = inDays(8)
    const called = await save(BEN, { provider: 'Called off', starts: other }, null, show)
    seen.added = await ids(before(15, other), other)
    await cancel(BEN, called)
    seen.cancelled = await ids(before(15, other), other)
    return (shape && seen.early === '' && seen.started === '' && seen.tooWide === '' && seen.suspended === maybe && seen.leaving === going && seen.kept === everyone && seen.ticket === going && seen.old === '' && seen.moved === everyone &&
      seen.postponed === everyone && seen.cancelledShow === '' && seen.back === '' && seen.added === everyone && seen.cancelled === '') || JSON.stringify(seen)
  })

  // -- A deleted show ------------------------------------------------------------------------------------------------------------
  await step('4.2: deleting a show cancels its presales as a member would, and each keeps the show\'s title', async () => {
    const show = (await one(`insert into public.shows (title, date_time, time_local, venue) values ('Going Away', now() + interval '80 days', '20:00', 'Hall') returning id`)).id
    const posted = await save(BEN, { provider: 'Posted' }, null, show)
    const pending = await save(BEN, { provider: 'Pending' }, null, show)
    const gone = await save(BEN, { provider: 'Already cancelled' }, null, show)
    await cancel(BEN, gone)
    await db.query(`update public.presale_deliveries set status = 'sent', message_id = $2 where presale_id = $1 and kind = 'announcement'`, [posted, MESSAGE])
    await removeShowsPermanently(db, ADA, show)
    const rows = await q('select id, show_id, title, cancelled_at from public.presales where id = any($1)', [[posted, pending, gone]])
    const a = await announcement(posted), b = await announcement(pending)
    return rows.length === 3 && rows.every((row) => row.show_id === null && row.title === 'Going Away' && row.cancelled_at !== null) &&
      a.status === 'pending' && a.message_id === MESSAGE && b.status === 'cancelled' && (await reminder(posted)).status === 'cancelled' && (await reminder(pending)).status === 'cancelled' ||
      JSON.stringify({ rows, a, b })
  })

  // -- Accounts ------------------------------------------------------------------------------------------------------------
  await step('MIG-064: consolidating an account moves the presales it added to the kept account, so they stay manageable', async () => {
    const p = await fresh({}, CAL)
    const sha = createHash('sha256').update(CAL).digest('hex')
    // The consolidation record is what private.consolidate_accounts writes first; its own checks are in the consolidation suite.
    const record = await one(`insert into private.account_consolidations (canonical_user_id, secondary_sha256, performed_by, ownership_basis, counts)
      values ($1, $2, $3, 'signed_in_to_both', '{}') returning id`, [BEN, sha, ADA])
    const row = await one('select created_by from public.presales where id = $1', [p.id])
    const archived = await one(`select count(*)::int c from private.consolidation_archive where consolidation_id = $1 and source = 'presales' and row_data ->> 'id' = $2`, [record.id, p.id])
    await save(BEN, { ...p.fields, code: 'KEPT' }, p.id)
    return (row.created_by === BEN && archived.c === 1) || JSON.stringify({ row, archived })
  })
  await step('4.1: a removed account leaves its presales with no creator, manageable by an administrator', async () => {
    const author = 'f3140000-0000-4000-8000-000000000003'
    await seedMembers(db, [{ id: author, email: 'ft314-3@example.test', name: 'Dee Member' }])
    const p = await fresh({}, author)
    // Remove member deletes the account's data and then the Auth user.
    const { r: preview } = await member(ADA, () => one('select public.admin_member_removal_preview($1) r', [author]))
    await member(ADA, () => q('select public.admin_remove_member($1, $2, $3)', [author, preview.confirm_with, preview.digest]))
    const row = await one('select created_by from public.presales where id = $1', [p.id])
    const view = (await list(ADA)).find((x) => x.id === p.id)
    const other = (await list(BEN)).find((x) => x.id === p.id)
    return (row.created_by === null && view.can_manage === true && other.can_manage === false) || JSON.stringify({ row, view, other })
  })

  await step('4.3: what was added here is what the bot claims, reminders only when due', async () => {
    const claimed = await bot.claim(50)
    return claimed.length > 0 && claimed.every((c) => c.kind === 'announcement' && ['post', 'edit', 'retract'].includes(c.action))
  })

  await step('DR-560: a cancelled show refuses new or edited presales, drops unposted deliveries, and still retracts posted announcements (postponed shows still accept presales)', async () => {
    const cancelledShow = (await one(`insert into public.shows (title, date_time, time_local, venue, lifecycle_status, lifecycle_changed_at) values ('Cancelled Presale Show', now() + interval '90 days', '20:00', 'Hall', 'cancelled', now()) returning id`)).id
    const postponedShow = (await one(`insert into public.shows (title, date_time, time_local, venue, lifecycle_status, lifecycle_changed_at) values ('Postponed Presale Show', now() + interval '95 days', '20:00', 'Hall', 'postponed', now()) returning id`)).id
    const toCancelShow = (await one(`insert into public.shows (title, date_time, time_local, venue) values ('To Cancel Show', now() + interval '98 days', '20:00', 'Hall') returning id`)).id
    const blockedAdd = await failure(() => save(BEN, { provider: 'CancelledBlocked' }, null, cancelledShow))
    const postponedId = await save(BEN, { provider: 'PostponedAllowed' }, null, postponedShow)
    const editTargetId = await save(BEN, { provider: 'WillCancel' }, null, toCancelShow)
    // Editing an existing presale after its show was cancelled is also refused.
    await db.query(`update public.shows set lifecycle_status = 'cancelled', lifecycle_changed_at = now() where id = $1`, [toCancelShow])
    const blockedEdit = await failure(() => save(BEN, { provider: 'AfterCancel' }, editTargetId, toCancelShow))
    await db.query(`insert into public.presales (id, show_id, presale_type, starts_at, time_zone, provider, cancelled_at, created_by) values ('f3149000-0000-4000-8000-000000000001', $1, 'artist', $2, 'America/New_York', 'UnpostedCancelled', null, $3)`, [cancelledShow, inDays(5), BEN])
    await db.query(`select private.schedule_presale_deliveries('f3149000-0000-4000-8000-000000000001', $1)`, [inDays(5)])
    await db.query(`insert into public.presales (id, show_id, presale_type, starts_at, time_zone, provider, cancelled_at, created_by) values ('f3149000-0000-4000-8000-000000000002', $1, 'artist', $2, 'America/New_York', 'PostedCancelled', now(), $3)`, [cancelledShow, inDays(5), BEN])
    const [{ guild_id: guildId }] = await q('select guild_id from private.discord_server')
    await db.query(`insert into public.presale_deliveries (presale_id, kind, status, scheduled_for, guild_id, channel_id, message_id) values ('f3149000-0000-4000-8000-000000000002', 'announcement', 'pending', now(), $1, '611111111111111112', '611111111111111113')`, [guildId])
    const claimed = await bot.claim(50)
    const dropped = await q(`select kind, status, last_error from public.presale_deliveries where presale_id = 'f3149000-0000-4000-8000-000000000001' order by kind`)
    return code(blockedAdd) === '55000' && blockedAdd.message === 'presale_show_cancelled' && code(blockedEdit) === '55000' && blockedEdit.message === 'presale_show_cancelled'
      && claimed.some((c) => c.presale_id === postponedId && c.action === 'post')
      && claimed.some((c) => c.presale_id === 'f3149000-0000-4000-8000-000000000002' && c.action === 'retract')
      && !claimed.some((c) => c.presale_id === 'f3149000-0000-4000-8000-000000000001')
      && dropped.length === 2 && dropped.find((r) => r.kind === 'announcement')?.status === 'cancelled' && dropped.find((r) => r.kind === 'announcement')?.last_error === 'obsolete'
      && dropped.find((r) => r.kind === 'reminder')?.status === 'cancelled' && dropped.find((r) => r.kind === 'reminder')?.last_error === 'stale'
      || JSON.stringify({ blockedAdd: code(blockedAdd), blockedEdit: code(blockedEdit), claimed, dropped })
  })
}
