import { readFileSync } from 'node:fs'
import { dbSession } from '../../helpers/database/db-session.mjs'
import { removeShowsPermanently } from '../../helpers/database/show-removal.mjs'
import { configureDiscord, discordBot, GUILD, OTHER_GUILD, ROLE, SHOWS_CHANNEL, requestAnnouncement } from '../../helpers/database/bot-service.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// docs/operations/BOT-SERVICE-CONTRACT.md (version 4) section 8, executed against the real migration chain as the bot service and
// the application run it: as service_role through the named-argument calls of the Data API, as authenticated and as anon. The
// numbers in the step titles are the contract's verification items; item 5 is in show-presales-database.mjs. PGlite is one
// session: two connections racing a claim (for update skip locked, the advisory locks) cannot be shown here, so the races are run
// in both orders one after the other. The real roles are also checked by `npm run test:auth`. Synthetic data only.

const ADA = 'f3060000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f3060000-0000-4000-8000-000000000001'
const CAL = 'f3060000-0000-4000-8000-000000000002'
const MISSING = 'f3060000-0000-4000-8000-0000000000ff'
const PRESALE_CHANNEL = '423456789012345678'
const RELEASE_CHANNEL = '523456789012345678'
const USER = '611111111111111111'
const CREATOR = '622222222222222222'
const PEOPLE = [{ id: ADA, email: 'ft306-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft306-1@example.test', name: 'Ben Brown' }, { id: CAL, email: 'ft306-2@example.test', name: 'Cal Cole' }]
const DAY = 86400000
const TABLES = ['public.presales', 'public.presale_deliveries', 'public.presale_subscribers', 'public.show_announcement_jobs', 'public.discord_release_posts',
  'public.presale_reminders', 'public.presale_reminder_subscribers', 'public.presale_guild_settings', 'public.discord_artist_follows',
  'private.discord_server', 'private.discord_destinations', 'private.discord_activity']
const BOT_FUNCTIONS = ['claim_presale_deliveries', 'finish_presale_delivery', 'bot_list_presales', 'bot_subscribe_presale', 'bot_unsubscribe_presale',
  'bot_list_presale_subscribers', 'bot_cancel_presale_reminder', 'bot_create_presale', 'bot_set_presale_code', 'claim_requested_show_announcements', 'show_announcement_payload', 'finish_show_announcement_job',
  'claim_release_announcements', 'finish_release_announcement', 'recover_stale_announcement_claims', 'bot_get_discord_settings', 'bot_set_presale_settings']
const ADMIN_FUNCTIONS = ['admin_discord_settings', 'admin_set_discord_server', 'admin_set_discord_destination', 'admin_discord_deliveries']

function harness(db, ok, roles) {
  const session = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  return { ...session, step, bot: discordBot(db, roles) }
}

/** `roles`: the roles the bot's calls run as (BOT_ROLES); service_role if left out. */
export async function botContractChecks(db, ok, roles) {
  const { q, one, member, as, failure, step, bot } = harness(db, ok, roles)
  await seedMembers(db, PEOPLE, [ADA])
  const iso = (days, minutes = 0) => new Date(Date.now() + days * DAY + minutes * 60000).toISOString()
  const code = (e) => e?.code ?? e?.message
  const count = async (sql, params) => Number((await one(`select count(*) n from ${sql}`, params)).n)
  const today = (await one(`select to_char((now() at time zone 'America/New_York')::date, 'YYYY-MM-DD') d`)).d
  const nyDay = async (offset) => (await one(`select to_char($1::date + $2::int, 'YYYY-MM-DD') d`, [today, offset])).d
  const noonNy = async (days) => (await one(`select (((now() at time zone 'America/New_York')::date + $1::int) + time '12:00') at time zone 'America/New_York' as at`, [days])).at.toISOString()

  const newShow = async (days, title = 'Show') => (await one(`insert into public.shows (title, date_time, venue, time_local, city) values ($1, $2, 'Hall', '20:00', 'City') returning id`, [title, await noonNy(days)])).id
  const ask = (show, againOf) => requestAnnouncement(db, ADA, show, againOf)
  const announced_ = async (days, title) => { const id = await newShow(days, title); await ask(id); return id }
  const move = async (show, at) => q('update public.shows set date_time = $2 where id = $1', [show, at])
  const jobs = (show) => q('select * from public.show_announcement_jobs where show_id = $1 order by created_at, scheduled_for', [show])
  const jobStatus = async (id) => (await one('select status from public.show_announcement_jobs where id = $1', [id])).status
  const due = (show) => q(`update public.show_announcement_jobs set scheduled_for = now() - interval '1 minute' where show_id = $1 and status = 'pending'`, [show])
  const takeJob = async (show) => { await due(show); return (await bot.claimJobs()).find((j) => j.show_id === show) }

  const SHOW = (await one(`insert into public.shows (title, date_time, venue, time_local, city) values ('Contract <Night> @everyone', now() + interval '90 days', 'Hall', '20:00', 'City') returning id`)).id
  let n = 0
  const save = (user, fields, presale = null, show = SHOW) => member(user, () => one('select public.save_show_presale($1, $2, $3, $4, $5, $6, $7, $8) id',
    [show, presale, 'fan_club', fields.starts, 'America/New_York', fields.provider, 'https://example.test/sale', 'SHARED'])).then((r) => r.id)
  const delivery = (presale, kind) => one('select * from public.presale_deliveries where presale_id = $1 and kind = $2', [presale, kind])
  const reminder = (presale) => delivery(presale, 'reminder')
  const announcement = (presale) => delivery(presale, 'announcement')
  /** Everything else is parked, so a claim returns only what the step makes due. Twice: closing a reminder queues its posted announcement. */
  const park = async () => {
    for (let i = 0; i < 2; i++) await db.exec(`update public.presale_deliveries set status = 'cancelled', requeue = false where status in ('pending', 'claiming')`)
  }
  const presale = async (starts = iso(20), show = SHOW) => {
    const fields = { starts, provider: `Provider ${++n}` }
    return { id: await save(BEN, fields, null, show), fields }
  }
  /** A presale whose announcement the bot has posted. */
  const posted = async (show = SHOW) => {
    await park()
    const p = await presale(iso(20), show)
    const [c] = await bot.claim()
    await bot.finish(c.delivery_id, 'sent', '700000000000000001')
    return p
  }
  const dueReminder = (id) => q(`update public.presale_deliveries set scheduled_for = now() - interval '1 minute', next_attempt_at = null where presale_id = $1 and kind = 'reminder'`, [id])

  // ===================================================================================================================
  // 10, 11, 17 and 18 before any configuration
  // ===================================================================================================================
  await step('§8.10: anon and authenticated hold no privilege on any bot table and cannot execute any bot function; anon none of the administrator functions', async () => {
    const tables = await q(`select t, r.rolname from unnest($1::text[]) t cross join pg_roles r where r.rolname in ('anon', 'authenticated') and has_table_privilege(r.oid, t, 'select,insert,update,delete')`, [TABLES])
    const fns = await q(`select p.proname, r.rolname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace cross join pg_roles r
      where ns.nspname = 'public' and ((p.proname = any($1) and r.rolname in ('anon', 'authenticated')) or (p.proname = any($2) and r.rolname in ('anon', 'service_role')))
        and has_function_privilege(r.oid, p.oid, 'execute')`, [BOT_FUNCTIONS, ADMIN_FUNCTIONS])
    const helpers = await q(`select p.proname, r.rolname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace cross join pg_roles r
      where ns.nspname = 'private' and p.proname like any (array['%discord%', '%presale%', '%announcement%', '%release_credits%', 'require_time_zone', '%show_destination%'])
        and r.rolname in ('anon', 'authenticated', 'service_role') and has_function_privilege(r.oid, p.oid, 'execute')`)
    const denied = await failure(() => member(BEN, () => q('select * from public.claim_presale_deliveries()')))
    return (tables.length === 0 && fns.length === 0 && helpers.length === 0 && denied?.code === '42501') || JSON.stringify({ tables, fns, helpers })
  })
  await step('§8.11: every bot function exists once, is SECURITY DEFINER with an empty search_path, and is executable by service_role', async () => {
    const fns = await q(`select p.proname, p.prosecdef, p.proconfig, has_function_privilege('service_role', p.oid, 'execute') svc, has_function_privilege('public', p.oid, 'execute') pub
      from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'public' and p.proname = any($1)`, [BOT_FUNCTIONS])
    const current = (await bot.service(() => one('select current_user u'))).u
    return (current === 'service_role' && fns.length === BOT_FUNCTIONS.length && fns.every((f) => f.prosecdef && f.svc && !f.pub && f.proconfig.includes('search_path=""'))) || JSON.stringify(fns)
  })
  await step('§8.12: service_role cannot write presales, deliveries, subscribers, jobs, release history, the configuration or the old tables', async () => {
    const open = await q(`select t from unnest($1::text[]) t where has_table_privilege('service_role', t, 'insert,update,delete')`, [TABLES])
    const old = await q(`select t from unnest(array['public.presale_reminders', 'public.presale_reminder_subscribers', 'public.presale_guild_settings', 'public.discord_artist_follows']) t where has_table_privilege('service_role', t, 'select')`)
    const read = (await one(`select has_table_privilege('service_role', 'public.discord_release_posts', 'select') r, has_table_privilege('service_role', 'public.show_announcement_jobs', 'select') j,
      has_table_privilege('service_role', 'public.discord_annual_posts', 'insert') b`))
    const e = await failure(() => bot.service(() => q(`insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id) values ('1', '2', 'x')`)))
    return (open.length === 0 && old.length === 0 && read.r && read.j && read.b && e?.code === '42501') || JSON.stringify({ open, old, read, e: code(e) })
  })

  await presale()
  const unannounced = await newShow(40, 'Before Configuration')
  await step('§8.17: without a server nothing is claimed, no show job is made, and every bot function given a server refuses it', async () => {
    await q(`insert into public.artists (artist_name, spotify_id) values ('Early Artist', 'spEarlyAAAAAAAAAAAAAAA')`)
    await q(`insert into public.releases (spotify_id, name, release_type, release_date, artists) values ('relEarly', 'Early', 'single', $1, '[{"id":"spEarlyAAAAAAAAAAAAAAA","name":"Early Artist"}]')`, [today])
    const claims = [await bot.claim(50), await bot.claimJobs(), await bot.claimReleases(50)]
    const refused = []
    for (const call of [() => bot.list(), () => bot.subscribe('abcdef01', USER), () => bot.unsubscribe('abcdef01', USER), () => bot.subscribers('abcdef01'),
      () => bot.cancelReminder(1, USER, true), () => bot.setSettings(USER, true, { channel: PRESALE_CHANNEL }),
      () => bot.createPresale(CREATOR, 'No server yet', iso(5)), () => bot.setCode(1, CREATOR, true, 'X1')]) refused.push((await failure(call))?.code)
    return (claims.every((c) => c.length === 0) && (await jobs(unannounced)).length === 0 && refused.every((c) => c === '42501') && (await bot.settings()).length === 0 &&
      (await count(`public.presale_deliveries where status = 'pending'`)) === 2) || JSON.stringify({ claims, refused })
  })
  await step('3A: each claim records when that bot last asked for work', async () => {
    const rows = await q('select kind from private.discord_activity where last_claim_at > now() - interval \'1 minute\' order by kind')
    return rows.map((r) => r.kind).join() === 'presales,releases,shows'
  })

  await step('§8.18: the administrator functions refuse a member, anon and the service role, and change nothing', async () => {
    const calls = ['select public.admin_discord_settings()', `select public.admin_set_discord_server('${GUILD}')`,
      `select public.admin_set_discord_destination('shows', '${SHOWS_CHANNEL}', null)`, 'select * from public.admin_discord_deliveries()']
    for (const sql of calls) {
      for (const [who, run] of [['member', () => member(BEN, () => q(sql))], ['anon', () => as('anon', null, () => q(sql))], ['service_role', () => bot.service(() => q(sql))]]) {
        const e = await failure(run)
        if (e?.code !== '42501') return `${who} ${sql}: ${code(e)}`
      }
    }
    return (await count('private.discord_server')) === 0 && (await count('private.discord_destinations')) === 0
  })
  await step('3A: the server and destinations are validated; announce_from belongs to releases and is not set in the past', async () => {
    const bad = []
    for (const [sql, params] of [
      ['select public.admin_set_discord_server($1)', ['not-an-id']], ['select public.admin_set_discord_server($1, $2)', [GUILD, 'Mars/Phobos']],
      [`select public.admin_set_discord_destination('weather', $1, null)`, [SHOWS_CHANNEL]], [`select public.admin_set_discord_destination('shows', $1, null)`, ['abc']],
      [`select public.admin_set_discord_destination('shows', $1, null, current_date)`, [SHOWS_CHANNEL]],
      [`select public.admin_set_discord_destination('releases', $1, null, date '2000-01-01')`, [SHOWS_CHANNEL]],
      [`select public.admin_set_discord_destination('birthdays', $1, '823456789012345678')`, [SHOWS_CHANNEL]],
      [`select public.admin_set_discord_destination('birthdays', $1, null, null, 'Mars/Phobos')`, [SHOWS_CHANNEL]],
      [`select public.admin_set_discord_destination('shows', $1, null, null, 'UTC')`, [SHOWS_CHANNEL]],
    ]) bad.push((await failure(() => member(ADA, () => q(sql, params))))?.code)
    return bad.every((c) => c === '22023') || JSON.stringify(bad)
  })

  const far = await newShow(30, 'Far Night')
  await configureDiscord(db, ADA, { releases: RELEASE_CHANNEL })
  await step('§8.18: setting shows announces nothing, neither old shows nor new ones', async () => {
    await member(ADA, () => q(`select public.admin_set_discord_destination('shows', $1, null)`, [SHOWS_CHANNEL]))
    await newShow(45, 'Added After Configuration')
    return (await count('public.show_announcement_jobs')) === 0 || 'a job was created'
  })
  await step('§8.18: presales with no channel of its own uses the shows channel; the settings the bot reads are the rows the administrator set', async () => {
    const [s] = await bot.settings()
    return (s.guild_id === GUILD && s.time_zone === 'America/New_York' && s.shows_channel_id === SHOWS_CHANNEL && s.presales_channel_id === SHOWS_CHANNEL &&
      s.presales_role_id === ROLE && s.releases_channel_id === RELEASE_CHANNEL && s.shows_role_id === null) || JSON.stringify(s)
  })
  await step('§8.18: the bot\'s configuration function changes only presale settings, only with the manage flag, in the rows the application reads', async () => {
    const noFlag = await failure(() => bot.setSettings(USER, false, { channel: PRESALE_CHANNEL }))
    const noActor = await failure(() => bot.setSettings('', true, { channel: PRESALE_CHANNEL }))
    const other = await failure(() => bot.setSettings(USER, true, { guild: OTHER_GUILD, channel: PRESALE_CHANNEL }))
    await bot.setSettings(USER, true, { channel: PRESALE_CHANNEL, zone: 'America/Chicago' })
    const { r: view } = await member(ADA, () => one('select public.admin_discord_settings() r'))
    await bot.setSettings(USER, true, { role: '823456789012345678' })
    const [s] = await bot.settings()
    return (noFlag?.code === '42501' && noActor?.code === '22023' && other?.code === '42501' && view.destinations.presales.channel_id === PRESALE_CHANNEL &&
      view.server.time_zone === 'America/Chicago' && view.server.guild_id === GUILD && s.presales_channel_id === PRESALE_CHANNEL && s.presales_role_id === '823456789012345678' &&
      s.shows_channel_id === SHOWS_CHANNEL && s.releases_channel_id === RELEASE_CHANNEL && view.bots.shows.last_claim_at !== null) || JSON.stringify({ view, s })
  })

  await step('3A: birthdays have their own channel and time zone; unset there is no channel, and no zone means the server\'s', async () => {
    const [unset] = await bot.settings()
    const set = (channel, zone) => member(ADA, () => q(`select public.admin_set_discord_destination('birthdays', $1, null, null, $2)`, [channel, zone]))
    await set('623456789012345678', 'Europe/London')
    const [own] = await bot.settings()
    const { r: view } = await member(ADA, () => one('select public.admin_discord_settings() r'))
    await set('623456789012345678', null)
    const [inherited] = await bot.settings()
    return (unset.birthdays_channel_id === null && own.birthdays_channel_id === '623456789012345678' && own.birthdays_time_zone === 'Europe/London' &&
      inherited.birthdays_time_zone === inherited.time_zone && view.destinations.birthdays.time_zone === 'Europe/London' &&
      Object.keys(view.destinations).length === 4 && Object.keys(view.bots).length === 3) || JSON.stringify({ unset, own, inherited, view })
  })

  // ===================================================================================================================
  // 1 to 3: show jobs
  // ===================================================================================================================
  await step('§8.1: a sent announcement stays one, whatever is edited afterwards', async () => {
    const id = await announced_(33, 'Edited After')
    const [first] = await jobs(id)
    await takeJob(id)
    await bot.finishJob(first.id, 'sent', '555555555555555555')
    await move(id, await noonNy(34))
    await q('update public.shows set title = $2 where id = $1', [id, 'Edited After, Renamed'])
    const after = await jobs(id)
    return (after.length === 1 && after[0].status === 'sent') || JSON.stringify(after)
  })
  await step('§8.2: a waiting request is withdrawn when the date changes, never moved, and the old date coming back brings nothing', async () => {
    const id = await announced_(50, 'Moves Around')
    await move(id, await noonNy(60))
    await move(id, await noonNy(50))
    const after = await jobs(id)
    return (after.length === 1 && after[0].status === 'cancelled') || JSON.stringify(after)
  })
  await step('§8.2: one waiting request for each show; announcing again names what was seen, and works once', async () => {
    const id = await newShow(52, 'Twice On Purpose')
    const first = await ask(id), twice = await ask(id)
    await takeJob(id)
    await bot.finishJob(first.job.id, 'sent', '555555555555555557')
    const plain = await ask(id), again = await ask(id, first.job.id), slower = await ask(id, first.job.id)
    await takeJob(id)
    await bot.finishJob(again.job.id, 'uncertain')
    const unsure = await ask(id), anyway = await ask(id, again.job.id)
    const results = [first, twice, plain, again, slower, unsure, anyway].map((r) => r.result).join()
    return (results === 'requested,waiting,announced,requested,waiting,uncertain,requested' && (await jobs(id)).length === 3) || results
  })
  await step('§8.3: only a full administrator can ask, only for an upcoming show, and not while the bot is silent; a request two hours old is not handed out', async () => {
    const id = await newShow(55, 'Asked For'), past = await newShow(-2, 'Over')
    const refused = []
    for (const run of [() => member(BEN, () => q('select public.request_show_announcement($1)', [id])), () => member(BEN, () => q('select public.show_announcement_state($1)', [id])),
      () => as('anon', null, () => q('select public.request_show_announcement($1)', [id])), () => bot.service(() => q('select public.request_show_announcement($1)', [id]))]) refused.push(code(await failure(run)))
    const over = code(await failure(() => ask(past)))
    await q(`update private.discord_activity set last_claim_at = now() - interval '61 minutes' where kind = 'shows'`)
    const silent = code(await failure(() => member(ADA, () => q('select public.request_show_announcement($1)', [id]))))
    const none = (await jobs(id)).length
    const asked = await ask(id)
    await q(`update public.show_announcement_jobs set requested_at = now() - interval '121 minutes', created_at = now() - interval '121 minutes', scheduled_for = now() - interval '121 minutes' where id = $1`, [asked.job.id])
    const claimed = (await bot.claimJobs()).filter((j) => j.id === asked.job.id)
    return (refused.join() === '42501,42501,42501,42501' && over === '55000' && silent === '55000' && none === 0 && claimed.length === 0 &&
      (await jobStatus(asked.job.id)) === 'cancelled') || JSON.stringify({ refused, over, silent, none, claimed })
  })
  await step('§8.3: no function in the database makes an announcement by itself', async () =>
    (await count(`pg_proc where prosrc like '%make_show_announcement_job%' or proname in ('make_show_announcement_job', 'show_announcement_time', 'claim_show_announcement_jobs')`)) === 0)
  await step('5: a waiting request follows a change of the shows channel', async () => {
    await ask(far)
    await member(ADA, () => q(`select public.admin_set_discord_destination('shows', $1, null)`, ['223456789012345679']))
    const moved = (await jobs(far))[0].channel_id
    await member(ADA, () => q(`select public.admin_set_discord_destination('shows', $1, null)`, [SHOWS_CHANNEL]))
    return (moved === '223456789012345679' && (await jobs(far))[0].channel_id === SHOWS_CHANNEL && (await jobs(far)).length === 1) || moved
  })

  // ===================================================================================================================
  // 4: confirmed failure and uncertainty, every ledger
  // ===================================================================================================================
  const fiveRetries = async (claim, finish, reset) => {
    const statuses = []
    let waits = []
    for (let i = 0; i < 5; i++) {
      const c = await claim()
      if (!c) return { statuses, stopped: i }
      statuses.push(await finish(c))
      waits.push(await reset(c))
    }
    return { statuses: statuses.join(), waits: waits.slice(0, 4).join() }
  }
  const minutes = async (table, id) => Number((await one(`select round(extract(epoch from (next_attempt_at - now()))) s from ${table} where id = $1`, [id])).s)
  await step('§8.4: a presale post and a reminder retry on their own backoff and end failed on the fifth confirmed failure', async () => {
    await park()
    const p = await presale()
    const post = await fiveRetries(async () => (await bot.claim())[0], (c) => bot.finish(c.delivery_id, 'retry', null, 'rate limited'), async (c) => {
      const wait = await minutes('public.presale_deliveries', c.delivery_id)
      await q('update public.presale_deliveries set next_attempt_at = null where id = $1', [c.delivery_id])
      return wait
    })
    const unposted = await presale()
    await q(`update public.presale_deliveries set status = 'cancelled' where presale_id = $1 and kind = 'announcement'`, [unposted.id])
    await dueReminder(unposted.id)
    const remind = await fiveRetries(async () => (await bot.claim())[0], (c) => bot.finish(c.delivery_id, 'retry'), async (c) => {
      const wait = await minutes('public.presale_deliveries', c.delivery_id)
      await q('update public.presale_deliveries set next_attempt_at = null where id = $1', [c.delivery_id])
      return wait
    })
    return (post.statuses === 'pending,pending,pending,pending,failed' && post.waits === '60,300,900,3600' &&
      remind.statuses === 'pending,pending,pending,pending,failed' && remind.waits === '30,60,120,240' && (await announcement(p.id)).status === 'failed') || JSON.stringify({ post, remind })
  })
  await step('§8.4: a show job and a release retry after 1, 5, 15 and 60 minutes and end failed on the fifth', async () => {
    const id = await announced_(32, 'Retry One')
    await due(id)
    const show = await fiveRetries(async () => (await bot.claimJobs()).find((j) => j.show_id === id), (j) => bot.finishJob(j.id, 'retry'), async (j) => {
      const wait = await minutes('public.show_announcement_jobs', j.id)
      await q('update public.show_announcement_jobs set next_attempt_at = null where id = $1', [j.id])
      return wait
    })
    await q(`update public.releases set release_date = $1 where spotify_id = 'relEarly'`, [await nyDay(-30)])
    await q(`insert into public.releases (spotify_id, name, release_type, release_date, artists) values ('relRetry', 'Retry', 'single', $1, '[{"id":"spEarlyAAAAAAAAAAAAAAA"}]')`, [today])
    const release = await fiveRetries(async () => (await bot.claimReleases())[0], (r) => bot.finishRelease(r.id, 'retry'), async (r) => {
      const wait = await minutes('public.discord_release_posts', r.id)
      await q('update public.discord_release_posts set next_attempt_at = null where id = $1', [r.id])
      return wait
    })
    return (show.statuses === 'pending,pending,pending,pending,failed' && show.waits === '60,300,900,3600' &&
      release.statuses === show.statuses && release.waits === show.waits) || JSON.stringify({ show, release })
  })
  await step('§8.4: an uncertain post, reminder, show job or release is never claimed again, and an edit of the presale does not requeue it', async () => {
    await park()
    const p = await presale()
    const [post] = await bot.claim()
    await bot.finish(post.delivery_id, 'uncertain')
    await dueReminder(p.id)
    const [rem] = await bot.claim()
    await bot.finish(rem.delivery_id, 'uncertain')
    const show = await announced_(31, 'Uncertain One')
    const job = await takeJob(show)
    await bot.finishJob(job.id, 'uncertain')
    await q(`insert into public.releases (spotify_id, name, release_type, release_date, artists) values ('relUnsure', 'Unsure', 'single', $1, '[{"id":"spEarlyAAAAAAAAAAAAAAA"}]')`, [today])
    const [release] = await bot.claimReleases()
    await bot.finishRelease(release.id, 'uncertain')
    const again = [await bot.claim(50), (await bot.claimJobs()).filter((j) => j.id === job.id), await bot.claimReleases(50)]
    const edit = await failure(() => save(BEN, p.fields, p.id))
    return (again.every((c) => c.length === 0) && /presale_locked/.test(edit?.message) && (await announcement(p.id)).status === 'uncertain') || JSON.stringify(again)
  })

  // ===================================================================================================================
  // 6: one stale threshold, one function
  // ===================================================================================================================
  await step('§8.6: nothing is recovered at 9 minutes; at 11 a post or reminder is uncertain and an edit or retraction is pending, on every ledger', async () => {
    await bot.recover()
    const edited = await posted()
    await save(BEN, { ...edited.fields, starts: iso(21) }, edited.id)
    const [edit] = await bot.claim()
    const retracted = await presale()
    await q(`update public.presale_deliveries set status = 'sent', message_id = '700000000000000002' where presale_id = $1 and kind = 'announcement'`, [retracted.id])
    await member(BEN, () => q('select public.cancel_show_presale($1)', [retracted.id]))
    const [retract] = await bot.claim()
    const fresh = await presale()
    const [post] = await bot.claim()
    await dueReminder(fresh.id)
    const [rem] = await bot.claim()
    // Show jobs that earlier steps left claimed would count here too.
    await q(`update public.show_announcement_jobs set status = 'cancelled' where status in ('pending', 'claiming')`)
    const show = await announced_(29, 'Stale Night')
    const job = await takeJob(show)
    await q(`insert into public.releases (spotify_id, name, release_type, release_date, artists) values ('relStale', 'Stale', 'single', $1, '[{"id":"spEarlyAAAAAAAAAAAAAAA"}]')`, [today])
    const [release] = await bot.claimReleases()
    const age = async (mins) => {
      await q(`update public.presale_deliveries set claimed_at = now() - make_interval(mins => $1) where status = 'claiming'`, [mins])
      await q(`update public.show_announcement_jobs set claimed_at = now() - make_interval(mins => $1) where status = 'claiming'`, [mins])
      await q(`update public.discord_release_posts set claimed_at = now() - make_interval(mins => $1) where status = 'claiming'`, [mins])
    }
    await age(9)
    const early = await bot.recover()
    await age(11)
    const late = await bot.recover()
    const rows = Object.fromEntries((await q('select id, status, attempts from public.presale_deliveries where id = any($1)', [[edit.delivery_id, retract.delivery_id, post.delivery_id, rem.delivery_id]])).map((r) => [r.id, r]))
    return (edit.action === 'edit' && retract.action === 'retract' && post.action === 'post' && rem.action === 'remind' &&
      early.presale_announcements === 0 && early.show_jobs === 0 && early.release_announcements === 0 &&
      late.presale_announcements === 4 && late.show_jobs === 1 && late.release_announcements === 1 &&
      rows[edit.delivery_id].status === 'pending' && rows[edit.delivery_id].attempts === 1 && rows[retract.delivery_id].status === 'pending' &&
      rows[post.delivery_id].status === 'uncertain' && rows[rem.delivery_id].status === 'uncertain' && (await jobStatus(job.id)) === 'uncertain' &&
      (await one('select status from public.discord_release_posts where id = $1', [release.id])).status === 'uncertain') || JSON.stringify({ early, late, rows })
  })
  await step('§8.6: a stale edit on its fifth attempt ends failed', async () => {
    const p = await posted()
    await save(BEN, { ...p.fields, starts: iso(21) }, p.id)
    await q(`update public.presale_deliveries set attempts = 4 where presale_id = $1 and kind = 'announcement'`, [p.id])
    const [c] = await bot.claim()
    await q(`update public.presale_deliveries set claimed_at = now() - interval '11 minutes' where id = $1`, [c.delivery_id])
    await bot.recover()
    return (await announcement(p.id)).status === 'failed'
  })

  // ===================================================================================================================
  // 7: edit and claim serialize; late and obsolete work is cancelled
  // ===================================================================================================================
  await step('§8.7: a claim then an edit is refused; an edit then a claim delivers the latest data, once, with the contract\'s columns', async () => {
    await park()
    const p = await presale()
    await save(BEN, { ...p.fields, provider: 'Latest <b> @here' }, p.id)
    const first = await bot.claim()
    const second = await bot.claim()
    const edit = await failure(() => save(BEN, p.fields, p.id))
    const c = first[0]
    const columns = 'delivery_id,presale_id,kind,action,guild_id,channel_id,role_id,message_id,announcement_message_id,code,display_number,title,presale_type,provider,link,shareable_code,starts_at,time_zone,venue,city,show_path,origin,image_url,lineup_names,subscriptions_open,subscriber_ids'
    return (first.length === 1 && second.length === 0 && /presale_locked/.test(edit?.message) && Object.keys(c).join() === columns && c.action === 'post' && c.provider === 'Latest b here' &&
      c.title === 'Contract Night everyone' && c.guild_id === GUILD && c.channel_id === PRESALE_CHANNEL && c.role_id === '823456789012345678' && c.venue === 'Hall' && c.city === 'City' &&
      c.show_path.startsWith('/shows/') && c.origin === 'app' && c.subscriptions_open === true && c.subscriber_ids.length === 0 && c.code === (await reminder(p.id)).code) || JSON.stringify(c)
  })
  await step('§8.7: reminders are claimed before announcements, with their subscribers', async () => {
    await park()
    const a = await presale(), b = await presale()
    await dueReminder(b.id)
    const code_ = (await reminder(b.id)).code
    await bot.subscribe(code_, USER)
    const [first] = await bot.claim()
    const rest = await bot.claim(10)
    return (first.kind === 'reminder' && first.action === 'remind' && first.presale_id === b.id && first.subscriber_ids.join() === USER &&
      rest.length === 2 && rest.every((r) => r.kind === 'announcement') && rest.some((r) => r.presale_id === a.id)) || JSON.stringify({ first, rest })
  })
  await step('§8.7: a reminder more than 10 minutes late or at the start is cancelled as stale; an announcement nothing can subscribe to is cancelled', async () => {
    await park()
    const late = await presale(), started = await presale(), live = await presale()
    await q(`update public.presale_deliveries set scheduled_for = now() - interval '11 minutes' where presale_id = $1 and kind = 'reminder'`, [late.id])
    await q(`update public.presales set starts_at = now() - interval '1 second' where id = $1`, [started.id])
    await q(`update public.presale_deliveries set scheduled_for = now() - interval '9 minutes' where presale_id = $1 and kind = 'reminder'`, [live.id])
    const claimed = await bot.claim(50)
    const states = async (p) => `${(await reminder(p.id)).status}/${(await reminder(p.id)).last_error}/${(await announcement(p.id)).status}`
    return (claimed.map((c) => `${c.presale_id === live.id}:${c.kind}`).join() === 'true:reminder,true:announcement' &&
      (await states(late)) === 'cancelled/stale/cancelled' && (await states(started)) === 'cancelled/stale/cancelled') || JSON.stringify({ claimed, late: await states(late), started: await states(started) })
  })

  // ===================================================================================================================
  // 13: cancel permission, and the subscription functions
  // ===================================================================================================================
  await step('§8.13: cancel without the permission changes nothing; another server is refused and an unknown number is P0002; a missing actor is 22023', async () => {
    await park()
    const p = await presale()
    const r = await reminder(p.id)
    const results = [
      (await failure(() => bot.cancelReminder(r.display_number, USER, false)))?.code, (await failure(() => bot.cancelReminder(r.display_number, USER, null)))?.code,
      (await failure(() => bot.cancelReminder(r.display_number, USER, true, OTHER_GUILD)))?.code, (await failure(() => bot.cancelReminder(999999, USER, true)))?.code,
      (await failure(() => bot.cancelReminder(r.display_number, '', true)))?.code,
    ]
    const unchanged = (await reminder(p.id)).status === 'pending' && (await announcement(p.id)).status === 'pending'
    const done = await bot.cancelReminder(r.display_number, USER, true)
    const again = await bot.cancelReminder(r.display_number, USER, true)
    const row = await one('select cancelled_at from public.presales where id = $1', [p.id])
    return (results.join() === '42501,42501,42501,P0002,22023' && unchanged && done === 'cancelled' && again === 'not_pending' && row.cancelled_at === null &&
      (await announcement(p.id)).status === 'cancelled') || JSON.stringify({ results, done, again })
  })
  await step('4.5: subscribe, unsubscribe, list and subscriber view; a closed presale answers closed, an unknown code P0002', async () => {
    await park()
    const p = await presale()
    const r = await reminder(p.id)
    const results = [await bot.subscribe(r.code.toUpperCase(), USER), await bot.subscribe(r.code, USER)]
    const listed = (await bot.list(GUILD, 50)).find((x) => x.display_number === r.display_number)
    const who = await bot.subscribers(r.code)
    results.push(await bot.unsubscribe(r.code, USER), await bot.unsubscribe(r.code, USER))
    const unknown = [(await failure(() => bot.subscribe('00000000', USER)))?.code, (await failure(() => bot.unsubscribe('00000000', USER)))?.code, (await failure(() => bot.subscribers('00000000')))?.code]
    const badUser = (await failure(() => bot.subscribe(r.code, 'someone')))?.code
    await q(`update public.presale_deliveries set status = 'sent' where id = $1`, [r.id])
    results.push(await bot.subscribe(r.code, USER), await bot.unsubscribe(r.code, USER))
    return (results.join() === 'subscribed,already,unsubscribed,not_subscribed,closed,closed' && unknown.join() === 'P0002,P0002,P0002' && badUser === '22023' &&
      who.length === 1 && who[0].discord_user_id === USER && listed.subscriber_count === 1 &&
      Object.keys(listed).join() === 'display_number,code,title,presale_type,provider,link,shareable_code,starts_at,time_zone,remind_at,subscriber_count') || JSON.stringify({ results, unknown, listed })
  })

  // ===================================================================================================================
  // 14: every way of closing a reminder queues the posted announcement once, with subscriptions closed
  // ===================================================================================================================
  const closers = {
    'finishing it sent': async (p) => { await dueReminder(p.id); const [c] = await bot.claim(); await bot.finish(c.delivery_id, 'sent') },
    'finishing it uncertain': async (p) => { await dueReminder(p.id); const [c] = await bot.claim(); await bot.finish(c.delivery_id, 'uncertain') },
    'finishing it cancelled': async (p) => { await dueReminder(p.id); const [c] = await bot.claim(); await bot.finish(c.delivery_id, 'cancelled') },
    'its fifth failure': async (p) => { await dueReminder(p.id); await q(`update public.presale_deliveries set attempts = 4 where presale_id = $1 and kind = 'reminder'`, [p.id]); const [c] = await bot.claim(); await bot.finish(c.delivery_id, 'retry') },
    'a stale claim': async (p) => { await dueReminder(p.id); const [c] = await bot.claim(); await q(`update public.presale_deliveries set claimed_at = now() - interval '11 minutes' where id = $1`, [c.delivery_id]); await bot.recover() },
    'lateness': async (p) => { await q(`update public.presale_deliveries set scheduled_for = now() - interval '11 minutes' where presale_id = $1 and kind = 'reminder'`, [p.id]) },
    'the Discord cancel command': async (p) => { await bot.cancelReminder((await reminder(p.id)).display_number, USER, true) },
  }
  for (const [name, close] of Object.entries(closers)) {
    await step(`§8.14: closing a reminder by ${name} queues one edit of the posted announcement, with subscriptions closed, and no second message`, async () => {
      const p = await posted()
      await close(p)
      const claimed = await bot.claim(50)
      const [c] = claimed
      if (claimed.length !== 1 || c.action !== 'edit' || c.subscriptions_open !== false || c.message_id !== '700000000000000001') return JSON.stringify(claimed)
      const done = await bot.finish(c.delivery_id, 'sent')
      return done === 'sent' && (await bot.claim(50)).length === 0
    })
  }
  await step('§8.14: cancelling the presale, or deleting its show, queues one retraction with subscriptions closed', async () => {
    const results = []
    for (const close of [
      async (p) => member(BEN, () => q('select public.cancel_show_presale($1)', [p.id])),
      async (p, show) => removeShowsPermanently(db, ADA, show),
    ]) {
      const show = await newShow(70, 'Closing Night')
      const p = await posted(show)
      await close(p, show)
      const claimed = await bot.claim(50)
      results.push(claimed.map((c) => `${c.action}:${c.subscriptions_open}`).join())
      const done = await bot.finish(claimed[0].delivery_id, 'sent')
      results.push(done, (await bot.claim(50)).length)
    }
    return results.join() === 'retract:false,cancelled,0,retract:false,cancelled,0' || results.join()
  })
  await step('§8.14: a reminder that closes while the announcement is claimed queues it once more when the claim finishes sent', async () => {
    await park()
    const p = await presale()
    const [post] = await bot.claim()
    await dueReminder(p.id)
    const [rem] = await bot.claim()
    await bot.finish(rem.delivery_id, 'sent')
    const finished = await bot.finish(post.delivery_id, 'sent', '700000000000000003')
    const [edit] = await bot.claim()
    const done = await bot.finish(edit.delivery_id, 'sent')
    return (post.action === 'post' && post.subscriptions_open === true && finished === 'pending' && edit.action === 'edit' && edit.subscriptions_open === false &&
      edit.message_id === '700000000000000003' && done === 'sent' && (await bot.claim(50)).length === 0) || JSON.stringify({ finished, edit, done })
  })
  await step('§8.14: a show deleted while its post is claimed retracts the message once it exists; if nothing was posted it ends cancelled', async () => {
    const results = []
    for (const outcome of ['sent', 'retry']) {
      await park()
      const show = await newShow(71, 'Deleted Mid Post')
      await presale(iso(20), show)
      const [post] = await bot.claim()
      await removeShowsPermanently(db, ADA, show)
      results.push(await bot.finish(post.delivery_id, outcome, outcome === 'sent' ? '700000000000000004' : null))
      const next = await bot.claim(50)
      results.push(next.map((c) => c.action).join() || 'nothing')
    }
    return results.join() === 'pending,retract,cancelled,nothing' || results.join()
  })
  await step('5.5: finish codes its errors: 22023 unknown outcome, bad id or a post without one; P0002 unknown row; 55000 not claimed', async () => {
    await park()
    await presale()
    const [c] = await bot.claim()
    const results = []
    for (const call of [() => bot.finish(c.delivery_id, 'announced'), () => bot.finish(c.delivery_id, 'sent', 'x'), () => bot.finish(c.delivery_id, 'sent'), () => bot.finish(MISSING, 'sent')]) results.push((await failure(call))?.code)
    await bot.finish(c.delivery_id, 'sent', '700000000000000005')
    results.push((await failure(() => bot.finish(c.delivery_id, 'retry')))?.code)
    return results.join() === '22023,22023,22023,P0002,55000' || results.join()
  })

  // ===================================================================================================================
  // 17: another server's rows
  // ===================================================================================================================
  await step('§8.17: a row of another server is never claimed, edited, retracted or finalized, and it stays for a corrected server id', async () => {
    await park()
    const p = await posted()
    await q(`update public.presale_deliveries set guild_id = $2 where presale_id = $1`, [p.id, OTHER_GUILD])
    const r = await reminder(p.id)
    const refused = [(await failure(() => bot.subscribe(r.code, USER)))?.code, (await failure(() => bot.cancelReminder(r.display_number, USER, true)))?.code]
    await dueReminder(p.id)
    const whileDue = await bot.claim(50)
    await member(BEN, () => q('select public.cancel_show_presale($1)', [p.id]))
    const afterCancel = await bot.claim(50)
    const queued = (await announcement(p.id)).status
    await member(ADA, () => q('select public.admin_set_discord_server($1)', [OTHER_GUILD]))
    const corrected = await bot.claim(50)
    await member(ADA, () => q('select public.admin_set_discord_server($1)', [GUILD]))
    return (refused.join() === 'P0002,P0002' && whileDue.length === 0 && afterCancel.length === 0 && queued === 'pending' && corrected.length === 1 && corrected[0].action === 'retract') ||
      JSON.stringify({ refused, whileDue, afterCancel, queued, corrected })
  })
  await step('§8.17: the functions given a server refuse another one', async () => {
    const results = []
    for (const call of [() => bot.list(OTHER_GUILD), () => bot.subscribe('abcdef01', USER, OTHER_GUILD), () => bot.unsubscribe('abcdef01', USER, OTHER_GUILD),
      () => bot.subscribers('abcdef01', OTHER_GUILD), () => bot.cancelReminder(1, USER, true, OTHER_GUILD), () => bot.setSettings(USER, true, { guild: OTHER_GUILD }),
      () => bot.createPresale(CREATOR, 'Elsewhere', iso(5), { guild: OTHER_GUILD }), () => bot.setCode(1, CREATOR, true, 'X1', OTHER_GUILD)]) results.push((await failure(call))?.code)
    return results.every((c) => c === '42501') || results.join()
  })

  // ===================================================================================================================
  // 19: presales created by a Discord command
  // ===================================================================================================================
  await step('§8.19: a Discord presale creates no show and uses the same record, ledger and destination; the standard format gets no show fields', async () => {
    await park()
    const shows = await count('public.shows')
    const made = await bot.createPresale(CREATOR, '  @everyone <#1> Tickets\nFriday  ', iso(3), { code: ' FRIENDS ' })
    const row = await one(`select p.* from public.presales p join public.presale_deliveries d on d.presale_id = p.id and d.kind = 'reminder' where d.code = $1`, [made.code])
    const [post] = await bot.claim()
    const listed = (await bot.list(GUILD, 50)).find((x) => x.display_number === made.display_number)
    await bot.finish(post.delivery_id, 'sent', '700000000000000007')
    return (Object.keys(made).join() === 'display_number,code,starts_at,time_zone,remind_at' && /^[a-f0-9]{8}$/.test(made.code) && made.time_zone === 'America/Chicago' &&
      made.starts_at.getTime() - made.remind_at.getTime() === 15 * 60000 && (await count('public.shows')) === shows && row.origin === 'discord' && row.show_id === null &&
      row.title === 'everyone #1 Tickets Friday' && row.discord_created_by === CREATOR && row.created_by === null && row.shareable_code === 'FRIENDS' &&
      row.presale_type === null && row.provider === null && row.link === null && post.presale_id === row.id && post.action === 'post' && post.origin === 'discord' &&
      post.channel_id === PRESALE_CHANNEL && post.title === row.title && post.venue === null && post.city === null && post.show_path === null && post.image_url === null &&
      post.lineup_names.length === 0 && listed.title === row.title) || JSON.stringify({ made, row, post })
  })
  await step('§8.19: a show presale\'s claim carries the poster and the billed names of its show', async () => {
    await park()
    const show = await newShow(80, 'Poster Night')
    await q(`update public.shows set poster_url = 'https://example.test/poster.jpg', show_artists = '[{"artist":"@here Headliner","position":"Headliner"},{"artist":"Support","position":"Support"}]' where id = $1`, [show])
    await presale(iso(20), show)
    const [c] = await bot.claim()
    return (c.origin === 'app' && c.image_url === 'https://example.test/poster.jpg' && c.lineup_names.join() === 'here Headliner,Support') || JSON.stringify(c)
  })
  await step('§8.19: create refuses an empty description, a bad zone and a start not more than 15 minutes ahead, and writes nothing', async () => {
    const rows = await count('public.presales')
    const results = []
    for (const call of [() => bot.createPresale(CREATOR, '<@> ', iso(1)), () => bot.createPresale(CREATOR, 'Zone', iso(1), { zone: 'Mars/Phobos' }),
      () => bot.createPresale(CREATOR, 'Soon', iso(0, 15)), () => bot.createPresale(CREATOR, 'Past', iso(-1)), () => bot.createPresale('', 'No actor', iso(1))]) results.push((await failure(call))?.code)
    const allowed = await bot.createPresale(CREATOR, 'Just enough', iso(0, 16), { zone: 'Europe/London' })
    return (results.join() === '22023,22023,22023,22023,22023' && (await count('public.presales')) === rows + 1 && allowed.time_zone === 'Europe/London') || results.join()
  })
  await step('§8.19: set-code edits the posted announcement and posts nothing new; only the creator or the permission may; not after the reminder', async () => {
    await park()
    const made = await bot.createPresale(CREATOR, 'Code change', iso(4))
    const [post] = await bot.claim()
    await bot.finish(post.delivery_id, 'sent', '700000000000000008')
    const stranger = await failure(() => bot.setCode(made.display_number, USER, false, 'NEW'))
    const unknown = await failure(() => bot.setCode(999999, CREATOR, true, 'NEW'))
    const untouched = (await bot.claim(50)).length
    const own = await bot.setCode(made.display_number, CREATOR, false, 'NEW')
    const [edit, ...more] = await bot.claim(50)
    await bot.finish(edit.delivery_id, 'sent')
    const same = await bot.setCode(made.display_number, CREATOR, false, 'NEW')
    const unchanged = (await bot.claim(50)).length
    const manager = await bot.setCode(made.display_number, USER, true, '')
    const [removed] = await bot.claim(50)
    await bot.finish(removed.delivery_id, 'sent')
    await bot.cancelReminder(made.display_number, CREATOR, false)
    const after = await bot.setCode(made.display_number, CREATOR, true, 'LATE')
    return (stranger?.code === '42501' && unknown?.code === 'P0002' && untouched === 0 && own === 'updated' && more.length === 0 && edit.action === 'edit' &&
      edit.message_id === '700000000000000008' && edit.shareable_code === 'NEW' && same === 'updated' && unchanged === 0 && manager === 'updated' &&
      removed.action === 'edit' && removed.shareable_code === null && after === 'not_pending') || JSON.stringify({ edit, own, same, manager, after })
  })
  await step('§8.19: set-code leaves an unposted announcement pending and an uncertain post alone, and queues one claimed right now', async () => {
    await park()
    const unposted = await bot.createPresale(CREATOR, 'Unposted', iso(4))
    await bot.setCode(unposted.display_number, CREATOR, false, 'ONE')
    const [post] = await bot.claim()
    await bot.setCode(unposted.display_number, CREATOR, false, 'TWO')
    const finished = await bot.finish(post.delivery_id, 'sent', '700000000000000009')
    const [edit] = await bot.claim()
    await bot.finish(edit.delivery_id, 'sent')
    const lost = await bot.createPresale(CREATOR, 'Lost', iso(4))
    const [first] = await bot.claim()
    await bot.finish(first.delivery_id, 'uncertain')
    await bot.setCode(lost.display_number, CREATOR, false, 'THREE')
    return (post.action === 'post' && post.shareable_code === 'ONE' && finished === 'pending' && edit.action === 'edit' && edit.shareable_code === 'TWO' &&
      (await bot.claim(50)).length === 0) || JSON.stringify({ post, finished, edit })
  })
  await step('§8.19: set-code is refused for a show presale (55000), even with the permission', async () => {
    await park()
    const p = await presale()
    const r = await reminder(p.id)
    const e = await failure(() => bot.setCode(r.display_number, USER, true, 'NOPE'))
    const stranger = await failure(() => bot.setCode(r.display_number, USER, false, 'NOPE'))
    return e?.code === '55000' && stranger?.code === '42501' && (await one('select shareable_code from public.presales where id = $1', [p.id])).shareable_code === 'SHARED'
  })

  // ===================================================================================================================
  // 8: attendance at delivery
  // ===================================================================================================================
  await step('§8.8: an RSVP change and an opt-out after scheduling are honoured at delivery; opted-out members are counted, never named', async () => {
    const show = (await one(`insert into public.shows (title, date_time, venue, time_local, city, show_artists) values ('@everyone Payload Night', $1, 'Hall <b>', '20:00', 'City',
      '[{"artist":"Headline Act","position":"Headliner"},{"artist":"@here Support","position":"Support"}]'::jsonb) returning id`, [await noonNy(28)])).id
    await q(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going'), ($1, $3, 'going')`, [show, BEN, CAL])
    await ask(show)
    const job = await takeJob(show)
    const [both] = await bot.payload(job.id)
    await q(`update public.rsvps set status = 'not_going' where show_id = $1 and user_id = $2`, [show, CAL])
    const [left] = await bot.payload(job.id)
    await q(`update public.rsvps set status = 'going' where show_id = $1 and user_id = $2`, [show, CAL])
    await member(CAL, () => q('select public.set_my_attendance_name_sharing(false)'))
    const [out] = await bot.payload(job.id)
    await q(`update public.rsvps set status = 'not_going' where show_id = $1`, [show])
    const [nobody] = await bot.payload(job.id)
    await member(CAL, () => q('select public.set_my_attendance_name_sharing(true)'))
    return (both.going_count === 2 && both.shared_names.length === 2 && left.going_count === 1 && !left.shared_names.includes('Cal Cole') &&
      out.going_count === 2 && out.shared_names.join() === 'Ben Brown' && nobody.going_count === 0 && nobody.shared_names.length === 0 &&
      !/[@<>]/.test(both.title + both.venue + both.lineup_names.join()) && both.lineup_names.length === 2) || JSON.stringify({ both, left, out, nobody })
  })
  await step('5: a job claimed before a date change or a deletion has no payload', async () => {
    const show = await announced_(27, 'Moves While Claimed')
    const job = await takeJob(show)
    await move(show, await noonNy(37))
    const moved = await bot.payload(job.id)
    const done = await bot.finishJob(job.id, 'cancelled')
    return moved.length === 0 && done === 'cancelled' && (await jobs(show)).filter((j) => j.status === 'pending').length === 0
  })

  // ===================================================================================================================
  // 15 and 16: releases and follows
  // ===================================================================================================================
  await step('§8.15: tracked announces and untracked does not; nothing before the boundary, in history, older than two days or in the future', async () => {
    await q(`update public.discord_release_posts set status = 'sent' where status in ('pending', 'claiming')`)
    await q(`insert into public.artists (artist_name, spotify_id) values ('Tracked', 'spTrackedAAAAAAAAAAAAA'), ('Feature', 'spFeatureAAAAAAAAAAAAA')`)
    await q(`insert into public.artists (artist_name, spotify_id, is_active) values ('Untracked', 'spUntrackedAAAAAAAAAAA', false)`)
    await q(`update public.releases set release_date = $1`, [await nyDay(-30)])
    const add = async (id, day, artist, extra = '[]') => q(`insert into public.releases (spotify_id, name, release_type, release_date, artist_id, artists, spotify_url, image_url)
      values ($1, $2, 'single', $3, (select id from public.artists where spotify_id = $4), $5, 'https://open.spotify.com/album/x', 'http://insecure.example.test/x')`, [id, `@everyone ${id}`, await nyDay(day), artist, extra])
    await add('relOwn', 0, 'spTrackedAAAAAAAAAAAAA', '[{"id":"spTrackedAAAAAAAAAAAAA","name":"<Tracked>"}]')
    await add('relFeature', -1, null, '[{"id":"other"},{"id":"spFeatureAAAAAAAAAAAAA","name":"Feature"}]')
    await add('relUntracked', 0, 'spUntrackedAAAAAAAAAAA')
    await add('relOld', -3, 'spTrackedAAAAAAAAAAAAA')
    await add('relFuture', 1, 'spTrackedAAAAAAAAAAAAA')
    await add('relHistory', 0, 'spTrackedAAAAAAAAAAAAA')
    await q(`insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id) values ($1, '999999999999999999', 'relHistory')`, [OTHER_GUILD])
    await q(`update private.discord_destinations set announce_from = $1 where kind = 'releases'`, [await nyDay(0)])
    const boundary = await bot.claimReleases(50)
    await q(`update public.discord_release_posts set status = 'sent' where status = 'claiming'`)
    await q(`update private.discord_destinations set announce_from = $1 where kind = 'releases'`, [await nyDay(-2)])
    const widened = await bot.claimReleases(50)
    const again = await bot.claimReleases(50)
    const columns = 'id,guild_id,channel_id,attempts,release_spotify_id,name,release_type,release_date,spotify_url,apple_music_url,image_url,total_tracks,artists'
    const [own] = boundary
    return (boundary.map((r) => r.release_spotify_id).join() === 'relOwn' && widened.map((r) => r.release_spotify_id).join() === 'relFeature' && again.length === 0 &&
      Object.keys(own).join() === columns && own.name === 'everyone relOwn' && own.artists[0].name === 'Tracked' && own.image_url === null && own.spotify_url.startsWith('https://') &&
      own.guild_id === GUILD && own.channel_id === RELEASE_CHANNEL) || JSON.stringify({ boundary, widened, again })
  })
  await step('§8.15: one row per release, also after the destination moves; a retry that lost its tracked artist is cancelled', async () => {
    await q(`insert into public.releases (spotify_id, name, release_type, release_date, artists) values ('relMoves', 'Moves', 'ep', $1, '[{"id":"spTrackedAAAAAAAAAAAAA"}]')`, [today])
    const [first] = await bot.claimReleases()
    await bot.finishRelease(first.id, 'retry')
    await q(`update public.discord_release_posts set next_attempt_at = null where id = $1`, [first.id])
    await member(ADA, () => q(`select public.admin_set_discord_destination('releases', $1, null)`, ['523456789012345679']))
    const [retry] = await bot.claimReleases()
    await bot.finishRelease(retry.id, 'retry')
    await q(`update public.artists set is_active = false where spotify_id = 'spTrackedAAAAAAAAAAAAA'`)
    await q(`update public.discord_release_posts set next_attempt_at = null where id = $1`, [first.id])
    const gone = await bot.claimReleases(50)
    const rows = await q(`select status, channel_id from public.discord_release_posts where release_spotify_id = 'relMoves'`)
    const errors = [(await failure(() => bot.finishRelease(first.id, 'sent', '700000000000000006')))?.code, (await failure(() => bot.finishRelease(MISSING, 'retry')))?.code, (await failure(() => bot.finishRelease(first.id, 'sent')))?.code]
    await q(`update public.artists set is_active = true where spotify_id = 'spTrackedAAAAAAAAAAAAA'`)
    return (retry.id === first.id && retry.channel_id === '523456789012345679' && retry.attempts === 1 && gone.length === 0 && rows.length === 1 && rows[0].status === 'cancelled' &&
      errors.join() === '55000,P0002,22023' && (await bot.claimReleases(50)).length === 0) || JSON.stringify({ retry, gone, rows, errors })
  })
  await step('§8.16: tracking an artist writes no follow row, and an administrator can delete an eligible artist that has an old one', async () => {
    const before = await count('public.discord_artist_follows')
    const id = (await one(`insert into public.artists (artist_name, spotify_id) values ('New Tracked', 'spNewTrackedAAAAAAAAAA') returning id`)).id
    await bot.service(() => q('update public.artists set is_active = true where id = $1', [id]))
    const after = await count('public.discord_artist_follows')
    await q(`update public.artists set is_active = false where id = $1`, [id])
    await q(`insert into public.discord_artist_follows (artist_id) values ($1)`, [id])
    await member(ADA, () => q('select public.delete_unused_artist($1)', [id]))
    const gone = await count('public.artists where id = $1', [id])
    const triggers = await count(`pg_trigger where tgname = 'trigger_auto_follow_artist'`) + await count(`pg_proc where proname = 'auto_follow_new_artist'`)
    return (after === before && gone === 0 && triggers === 0) || JSON.stringify({ before, after, gone, triggers })
  })
  await step('3A: the administrator reads the three ledgers in one shape, filtered by kind and status, with queue counts', async () => {
    const all = await member(ADA, () => q('select * from public.admin_discord_deliveries(p_limit => 200)'))
    const releases = await member(ADA, () => q(`select * from public.admin_discord_deliveries('releases', 'sent')`))
    const bad = await failure(() => member(ADA, () => q(`select * from public.admin_discord_deliveries('birthdays')`)))
    const { r: view } = await member(ADA, () => one('select public.admin_discord_settings() r'))
    return (new Set(all.map((r) => r.kind)).size === 3 && Object.keys(all[0]).join() === 'kind,title,status,scheduled_for,next_attempt_at,sent_at,attempts,last_error,channel_id,message_id,total' &&
      releases.length > 0 && releases.every((r) => r.kind === 'releases' && r.status === 'sent') && bad?.code === '22023' &&
      view.bots.releases.sent === Number((await one(`select count(*) n from public.discord_release_posts where status = 'sent'`)).n) && view.bots.presales.last_claim_at !== null) || JSON.stringify(view)
  })
}

// Items 9 and 12: the database as it is before V2.1 (every migration below 20261217140000), filled as the old bots left it;
// `migrate` applies the rest.
export async function botMigrationChecks(db, ok, migrate) {
  const { q, one, member, failure, step, bot } = harness(db, ok)
  await seedMembers(db, PEOPLE, [ADA])
  const count = async (sql, params) => Number((await one(`select count(*) n from ${sql}`, params)).n)
  const today = (await one(`select to_char((now() at time zone 'America/New_York')::date, 'YYYY-MM-DD') d`)).d

  await q(`insert into public.presale_guild_settings (guild_id, role_id, timezone, configured_by) values ($1, '923456789012345678', 'America/Denver', 'owner'), ($2, '923456789012345679', 'UTC', 'owner')`, [GUILD, OTHER_GUILD])
  const old = async (name, { status = 'pending', remind = '5 days', guild = GUILD, message = null } = {}) => (await one(`insert into public.presale_reminders
      (code, guild_id, channel_id, created_by, description, remind_at, timezone, role_id, status, announcement_message_id, event_at, presale_code)
    values (substr(md5($1), 1, 8), $2, '800000000000000001', '900000000000000001', $1, now() + $3::interval, 'America/New_York', '923456789012345678', $4, $5,
      now() + $3::interval + interval '15 minutes', 'OLD CODE') returning *`, [name, guild, remind, status, message]))
  const announced = await old('Upcoming announced', { message: '810000000000000001' })
  const quiet = await old('Upcoming quiet')
  const elsewhere = await old('Upcoming elsewhere', { guild: OTHER_GUILD, message: '810000000000000002' })
  const dropped = [await old('Past due', { remind: '-1 hour' }), await old('Sent', { status: 'sent', remind: '-2 days' }), await old('Cancelled', { status: 'cancelled' }),
    await old('Failed', { status: 'failed' }), await old('Sending', { status: 'sending' })]
  for (const r of [announced, quiet, ...dropped]) await q('insert into public.presale_reminder_subscribers (reminder_id, user_id) values ($1, $2)', [r.id, USER])
  const artist = (await one(`insert into public.artists (artist_name, spotify_id) values ('Followed', 'spFollowedAAAAAAAAAAAA') returning id`)).id
  await q(`update public.discord_artist_follows set guild_id = $1, channel_id = '820000000000000001' where artist_id = $2`, [GUILD, artist])
  await q(`insert into public.releases (spotify_id, name, release_type, release_date, artist_id) values ('relKnown', 'Known', 'single', $1, $2)`, [today, artist])
  await q(`insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id) values ($1, '820000000000000001', 'relKnown')`, [GUILD])
  await q(`insert into public.discord_annual_posts (event_key, event_year, guild_id, channel_id) values ('birthday', 2026, $1, '820000000000000001')`, [GUILD])
  const show = (await one(`insert into public.shows (title, date_time, venue, time_local) values ('Old Show', now() + interval '40 days', 'V', '20:00') returning id`)).id
  await q(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')`, [show, BEN])

  const KEPT = `select jsonb_build_object(
    'releases', (select jsonb_agg(to_jsonb(r) order by r.spotify_id) from public.releases r),
    'artists', (select jsonb_agg(to_jsonb(a) - 'soundcloud_url' - 'apple_music_absent' - 'soundcloud_absent' - 'spotify_absent' order by a.id) from public.artists a),
    'annual', (select jsonb_agg(to_jsonb(x) order by x.id) from public.discord_annual_posts x),
    'history', (select jsonb_agg(jsonb_build_array(p.id, p.guild_id, p.channel_id, p.release_spotify_id, p.release_id, p.posted_at) order by p.id) from public.discord_release_posts p),
    'follows', (select jsonb_agg(to_jsonb(f) order by f.id) from public.discord_artist_follows f),
    'rsvps', (select jsonb_agg(to_jsonb(v) order by v.id) from public.rsvps v),
    'reminders', (select jsonb_agg(to_jsonb(m) order by m.id) from public.presale_reminders m))::text v`
  const before = (await one(KEPT)).v
  await migrate()

  await step('§8.9: each upcoming pending reminder arrives with its subscribers, code, display number, channel and message id', async () => {
    const rows = await q(`select p.id, p.title, p.origin, p.show_id, p.shareable_code, p.discord_created_by, p.starts_at, r.status rs, r.code, r.display_number, r.guild_id, r.channel_id,
        r.scheduled_for, a.status ast, a.message_id from public.presales p join public.presale_deliveries r on r.presale_id = p.id and r.kind = 'reminder'
        join public.presale_deliveries a on a.presale_id = p.id and a.kind = 'announcement' order by r.display_number, r.guild_id`)
    const by = Object.fromEntries(rows.map((r) => [r.title, r]))
    const same = (o, r) => r.id === o.id && r.origin === 'discord' && r.show_id === null && r.shareable_code === 'OLD CODE' && r.discord_created_by === '900000000000000001' &&
      r.rs === 'pending' && r.code === o.code && r.display_number === o.display_id && r.guild_id === o.guild_id && r.channel_id === o.channel_id &&
      r.scheduled_for.getTime() === o.remind_at.getTime() && r.starts_at.getTime() === o.event_at.getTime()
    return (rows.length === 3 && same(announced, by['Upcoming announced']) && same(quiet, by['Upcoming quiet']) && same(elsewhere, by['Upcoming elsewhere']) &&
      by['Upcoming announced'].ast === 'sent' && by['Upcoming announced'].message_id === '810000000000000001' && by['Upcoming quiet'].ast === 'cancelled' &&
      (await count('public.presale_subscribers')) === 2 && (await count('public.presale_subscribers where presale_id = any($1)', [[announced.id, quiet.id]])) === 2) || JSON.stringify(rows)
  })
  await step('§8.9: no past-due, sent, cancelled, failed or sending reminder is imported; history, birthdays, artists, releases, follows, rsvps and the old rows are unchanged', async () =>
    (await count('public.presales where id = any($1)', [dropped.map((r) => r.id)])) === 0 && (await one(KEPT)).v === before &&
    (await count(`public.discord_release_posts where status <> 'sent' or claimed_at is not null`)) === 0)
  await step('§8.9: the configuration and the show ledger start empty; nothing of the old per-server settings is imported', async () => {
    const empty = (await count('private.discord_server')) + (await count('private.discord_destinations')) + (await count('public.show_announcement_jobs'))
    await member(ADA, () => q('select public.admin_set_discord_server($1)', [GUILD]))
    const server = await one('select time_zone from private.discord_server')
    return (empty === 0 && server.time_zone === 'America/New_York' && (await count('private.discord_destinations')) === 0) || JSON.stringify({ empty, server })
  })
  await configureDiscord(db, ADA, { presales: PRESALE_CHANNEL, releases: RELEASE_CHANNEL })
  await step('§8.9: nothing past due is claimed, no old announcement is replayed, and a release in history is not announced again', async () =>
    (await bot.claim(50)).length === 0 && (await bot.claimReleases(50)).length === 0)
  await step('4.7: a code that was not imported raises P0002 on subscribe and unsubscribe', async () => {
    const e = [(await failure(() => bot.subscribe(dropped[1].code, USER)))?.code, (await failure(() => bot.unsubscribe(dropped[1].code, USER)))?.code]
    return e.join() === 'P0002,P0002' || e.join()
  })
  await step('4.5: the creator of a copied reminder may cancel it without the manage flag; nobody else may', async () => {
    const other = await failure(() => bot.cancelReminder(quiet.display_id, USER, false))
    const done = await bot.cancelReminder(quiet.display_id, '900000000000000001', false)
    return other?.code === '42501' && done === 'cancelled'
  })
  await step('4.7: a copied reminder is delivered and then finalizes the old message; another server\'s copied row is never claimed', async () => {
    await q(`update public.presale_deliveries set scheduled_for = now() - interval '1 minute' where presale_id = any($1) and kind = 'reminder'`, [[announced.id, elsewhere.id]])
    const [rem] = await bot.claim(50)
    await bot.finish(rem.delivery_id, 'sent')
    const [edit] = await bot.claim(50)
    await bot.finish(edit.delivery_id, 'sent')
    return (rem.presale_id === announced.id && rem.channel_id === '800000000000000001' && rem.subscriber_ids.join() === USER && edit.action === 'edit' &&
      edit.message_id === '810000000000000001' && edit.subscriptions_open === false && (await bot.claim(50)).length === 0 &&
      (await one(`select status from public.presale_deliveries where presale_id = $1 and kind = 'reminder'`, [elsewhere.id])).status === 'pending') || JSON.stringify({ rem, edit })
  })

  // The new service handles a release, then the owner returns to the old bots.
  await q(`insert into public.releases (spotify_id, name, release_type, release_date, artist_id) values ('relNew', 'New', 'single', $1, $2)`, [today, artist])
  const [handled] = await bot.claimReleases()
  await bot.finishRelease(handled.id, 'sent', '830000000000000001')
  await db.exec(readFileSync(new URL('../../../supabase/recovery/bot-contract-stage1-recovery.sql', import.meta.url), 'utf8'))
  await step('§8.12: after recovery the old presale bot is offered no old reminder', async () =>
    (await count(`public.presale_reminders where status <> 'cancelled'`)) === 0 && (await count('public.presale_reminders')) === 8)
  await step('§8.12: after recovery every followed channel has a history row for the release the new service handled', async () =>
    (await count(`public.discord_release_posts where release_spotify_id = 'relNew' and channel_id = '820000000000000001'`)) === 1 &&
    (await count(`public.discord_release_posts where release_spotify_id = 'relKnown'`)) === 1)
  await step('§8.12: recovery restores the old privileges and the auto-follow trigger', async () => {
    const tables = ['presale_reminders', 'presale_reminder_subscribers', 'presale_guild_settings', 'discord_artist_follows', 'discord_release_posts']
    const rows = await q(`select t from unnest($1::text[]) t where has_table_privilege('service_role', 'public.' || t, 'select') and has_table_privilege('service_role', 'public.' || t, 'insert')
      and has_table_privilege('service_role', 'public.' || t, 'update') and has_table_privilege('service_role', 'public.' || t, 'delete')`, [tables])
    const id = (await bot.service(() => one(`insert into public.artists (artist_name, spotify_id) values ('After Recovery', 'spAfterAAAAAAAAAAAAAAA') returning id`))).id
    return rows.length === tables.length && (await count('public.discord_artist_follows where artist_id = $1', [id])) === 1
  })
}
