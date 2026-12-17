import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
import { discordBot, GUILD as BOT_GUILD, ROLE as BOT_ROLE, SHOWS_CHANNEL } from '../../helpers/database/bot-service.mjs'
// FT-0317 (20261217170000_discord_configuration_audit.sql): configuration changes of the one Discord server and its destinations
// are written to the administrative audit log, and the delivery history is paged. Executed against the real migration chain as an
// administrator, a member, anon and the service role. Synthetic data only; the ids below are made up.

const ADA = 'f3170000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f3170000-0000-4000-8000-000000000001'
const PEOPLE = [{ id: ADA, email: 'ft317-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft317-1@example.test', name: 'Ben Brown' }]
const GUILD = '111111111111111111'
const OTHER_GUILD = '222222222222222222'
const CHANNEL = '333333333333333331'
const OTHER_CHANNEL = '333333333333333332'
const ROLE = '444444444444444441'
/** JSON with the keys of every object sorted: jsonb keeps its own key order. */
const canon = (value) => JSON.stringify(value, (key, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v))
const ALLOWED_FIELDS = ['announce_from', 'channel_id', 'guild_id', 'role_id', 'time_zone']

export async function discordConfigurationAuditChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db)
  await seedMembers(db, PEOPLE, [ADA])
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  const mark = async () => (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m
  /** The Discord configuration changes written after a mark, with the event's actor. */
  const since = async (m) => q(`select e.actor_kind, e.actor_id, e.actor_is_admin, c.entity_type, c.entity_id, c.entity_label, c.operation, c.changes
      from private.audit_events e join private.audit_changes c on c.event_id = e.id where e.id > $1 order by e.id, c.id`, [m])
  const recorded = async (fn) => { const m = await mark(); await fn(); return since(m) }
  const admin = (sql, params) => member(ADA, () => q(sql, params))
  const today = (await one(`select to_char((now() at time zone 'America/New_York')::date, 'YYYY-MM-DD') d`)).d
  const code = (e) => e?.code ?? e?.message

  await step('the audit constraint accepts the new record type and the helper has no API grant', async () => {
    const granted = await q(`select r.role from pg_proc p, (values ('anon'), ('authenticated'), ('service_role')) r(role)
      where p.proname = 'audit_discord_configuration' and p.pronamespace = 'private'::regnamespace and has_function_privilege(r.role, p.oid, 'execute')`)
    const publicGrant = await one(`select count(*)::int c from pg_proc p left join lateral aclexplode(p.proacl) a on a.grantee = 0
      where p.proname = 'audit_discord_configuration' and (p.proacl is null or a.grantee is not null)`)
    return (granted.length === 0 && publicGrant.c === 0) || JSON.stringify({ granted, publicGrant })
  })

  await step('setting the server the first time is recorded as created, with the actor, and names only the fields set', async () => {
    const events = await recorded(() => admin('select public.admin_set_discord_server($1)', [GUILD]))
    const [change] = events
    return (events.length === 1 && change.entity_type === 'discord_configuration' && change.operation === 'created' && change.entity_label === 'Discord server' &&
      change.actor_kind === 'member' && change.actor_id === ADA && change.actor_is_admin === true &&
      canon(change.changes) === canon({ guild_id: { to: GUILD }, time_zone: { to: 'America/New_York' } })) || JSON.stringify(events)
  })
  await step('saving the same server again records nothing', async () => {
    const events = await recorded(() => admin('select public.admin_set_discord_server($1, $2)', [GUILD, 'America/New_York']))
    return events.length === 0 || JSON.stringify(events)
  })
  await step('changing the server records the old and the new id, and only that field', async () => {
    const events = await recorded(() => admin('select public.admin_set_discord_server($1)', [OTHER_GUILD]))
    const [change] = events
    return (events.length === 1 && change.operation === 'updated' && canon(change.changes) === canon({ guild_id: { from: GUILD, to: OTHER_GUILD } })) || JSON.stringify(events)
  })
  await step('changing only the time zone records only the time zone', async () => {
    const events = await recorded(() => admin('select public.admin_set_discord_server($1, $2)', [OTHER_GUILD, 'Europe/London']))
    return (events.length === 1 && canon(events[0].changes) === canon({ time_zone: { from: 'America/New_York', to: 'Europe/London' } })) || JSON.stringify(events)
  })
  await step('a refused server change (bad id, bad time zone) writes no audit event and changes nothing', async () => {
    const m = await mark()
    const e1 = await failure(() => admin('select public.admin_set_discord_server($1)', ['not-an-id']))
    const e2 = await failure(() => admin('select public.admin_set_discord_server($1, $2)', [GUILD, 'Mars/Phobos']))
    const after = await one('select guild_id, time_zone from private.discord_server')
    return (code(e1) === '22023' && code(e2) === '22023' && (await since(m)).length === 0 && after.guild_id === OTHER_GUILD && after.time_zone === 'Europe/London') || JSON.stringify({ e1: code(e1), e2: code(e2), after })
  })

  await step('setting a destination the first time is recorded as created, in one change for that kind', async () => {
    const events = await recorded(() => admin(`select public.admin_set_discord_destination('shows', $1, null)`, [CHANNEL]))
    const [change] = events
    return (events.length === 1 && change.operation === 'created' && change.entity_label === 'Discord shows destination' &&
      canon(change.changes) === canon({ channel_id: { to: CHANNEL } })) || JSON.stringify(events)
  })
  await step('adding a mention role records the role only; changing the channel records the old and new channel', async () => {
    const a = await recorded(() => admin(`select public.admin_set_discord_destination('shows', $1, $2)`, [CHANNEL, ROLE]))
    const b = await recorded(() => admin(`select public.admin_set_discord_destination('shows', $1, $2)`, [OTHER_CHANNEL, ROLE]))
    return (a.length === 1 && canon(a[0].changes) === canon({ role_id: { to: ROLE } }) &&
      b.length === 1 && canon(b[0].changes) === canon({ channel_id: { from: CHANNEL, to: OTHER_CHANNEL } })) || JSON.stringify({ a, b })
  })
  await step('clearing a channel and role records what was removed; an unchanged save records nothing', async () => {
    const same = await recorded(() => admin(`select public.admin_set_discord_destination('shows', $1, $2)`, [OTHER_CHANNEL, ROLE]))
    const cleared = await recorded(() => admin(`select public.admin_set_discord_destination('shows', null, null)`))
    return (same.length === 0 && cleared.length === 1 &&
      canon(cleared[0].changes) === canon({ channel_id: { from: OTHER_CHANNEL }, role_id: { from: ROLE } })) || JSON.stringify({ same, cleared })
  })
  await step('each kind has its own record: releases carry the boundary date, birthdays the time zone, presales a role', async () => {
    const releases = await recorded(() => admin(`select public.admin_set_discord_destination('releases', $1, null)`, [CHANNEL]))
    const later = await nyDay(3)
    const moved = await recorded(() => admin(`select public.admin_set_discord_destination('releases', $1, null, $2)`, [CHANNEL, later]))
    const birthdays = await recorded(() => admin(`select public.admin_set_discord_destination('birthdays', $1, null, null, $2)`, [CHANNEL, 'Asia/Tokyo']))
    const presales = await recorded(() => admin(`select public.admin_set_discord_destination('presales', null, $1)`, [ROLE]))
    const ids = new Set([releases[0].entity_id, birthdays[0].entity_id, presales[0].entity_id])
    return (canon(releases[0].changes) === canon({ channel_id: { to: CHANNEL }, announce_from: { to: today } }) &&
      canon(moved[0].changes) === canon({ announce_from: { from: today, to: later } }) &&
      canon(birthdays[0].changes) === canon({ channel_id: { to: CHANNEL }, time_zone: { to: 'Asia/Tokyo' } }) &&
      canon(presales[0].changes) === canon({ role_id: { to: ROLE } }) && ids.size === 3) || JSON.stringify({ releases, moved, birthdays, presales })
  })
  async function nyDay(offset) { return (await one(`select to_char((now() at time zone 'America/New_York')::date + $1::int, 'YYYY-MM-DD') d`, [offset])).d }
  await step('a refused destination change writes no audit event', async () => {
    const m = await mark()
    const errors = []
    for (const [sql, params] of [[`select public.admin_set_discord_destination('weather', $1, null)`, [CHANNEL]], [`select public.admin_set_discord_destination('shows', $1, null)`, ['abc']],
      [`select public.admin_set_discord_destination('birthdays', $1, $2)`, [CHANNEL, ROLE]], [`select public.admin_set_discord_destination('shows', $1, null, current_date)`, [CHANNEL]],
      [`select public.admin_set_discord_destination('releases', $1, null, date '2000-01-01')`, [CHANNEL]]]) errors.push(code(await failure(() => admin(sql, params))))
    return (errors.every((c) => c === '22023') && (await since(m)).length === 0) || JSON.stringify(errors)
  })
  await step('only the fields of the configuration are ever stored: no key outside the allowlist, only ids, dates and zones', async () => {
    const rows = await q(`select changes from private.audit_changes where entity_type = 'discord_configuration'`)
    const keys = new Set(rows.flatMap((r) => Object.keys(r.changes)))
    const values = rows.flatMap((r) => Object.values(r.changes).flatMap((v) => Object.values(v)))
    return (rows.length >= 8 && [...keys].every((k) => ALLOWED_FIELDS.includes(k)) && values.every((v) => typeof v === 'string' && /^([0-9]{15,25}|\d{4}-\d{2}-\d{2}|[A-Za-z_]+\/[A-Za-z_]+)$/.test(v))) || JSON.stringify({ keys: [...keys], values })
  })
  await step('the Audit Log reads the changes for an administrator, filtered by record, and refuses a member', async () => {
    const { r } = await member(ADA, () => one(`select public.admin_audit_log('{"record":"discord_configuration"}'::jsonb) r`))
    const refused = await failure(() => member(BEN, () => q(`select public.admin_audit_log('{"record":"discord_configuration"}'::jsonb)`)))
    return (r.events.length > 0 && r.events.every((e) => e.changes.every((c) => c.entity_type === 'discord_configuration')) && code(refused) === '42501') || JSON.stringify({ n: r.events.length, refused: code(refused) })
  })

  // -- The paged delivery history ---------------------------------------------------------------------------------------
  const post = (n, status, minutes) => q(`insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id, status, claimed_at, attempts, last_error)
    values ($1, $2, $3, $4, now() - make_interval(mins => $5::int), $6, $7)`, [GUILD, CHANNEL, `paged${String(n).padStart(3, '0')}`, status, minutes, status === 'failed' ? 5 : 0, status === 'failed' ? 'rejected' : null])
  for (let n = 1; n <= 7; n += 1) await post(n, n % 3 === 0 ? 'failed' : 'sent', n)
  const deliveries = (args = '') => member(ADA, () => q(`select * from public.admin_discord_deliveries(${args})`))
  await step('deliveries: p_offset pages the ordered history and total is the filtered size on every row', async () => {
    const all = await deliveries('p_limit => 200')
    const first = await deliveries('p_limit => 3, p_offset => 0')
    const second = await deliveries('p_limit => 3, p_offset => 3')
    const last = await deliveries('p_limit => 3, p_offset => 6')
    const past = await deliveries('p_limit => 3, p_offset => 600')
    const negative = await deliveries('p_limit => 3, p_offset => -5')
    const total = Number(all[0].total)
    return (all.length === total && total >= 7 && first.length === 3 && second.length === 3 && first.every((r) => Number(r.total) === total) &&
      JSON.stringify([...first, ...second, ...last].map((r) => r.title)) === JSON.stringify(all.slice(0, 3 + 3 + last.length).map((r) => r.title)) &&
      new Set([...first, ...second].map((r) => r.title)).size === 6 && past.length === 0 && JSON.stringify(negative.map((r) => r.title)) === JSON.stringify(first.map((r) => r.title))) || JSON.stringify({ total, n: all.length })
  })
  await step('deliveries: filters by kind and status, total follows the filter, and a bad filter is refused', async () => {
    const failed = await deliveries(`'releases', 'failed', 50`)
    const sent = await deliveries(`'releases', 'sent', 2, 1`)
    const all = await deliveries('p_limit => 200')
    const bad = await failure(() => deliveries(`'birthdays'`))
    const badStatus = await failure(() => deliveries(`null, 'healthy'`))
    return (failed.length === 2 && failed.every((r) => r.status === 'failed' && Number(r.total) === 2 && r.last_error === 'rejected') &&
      sent.length === 2 && Number(sent[0].total) === all.filter((r) => r.status === 'sent').length && code(bad) === '22023' && code(badStatus) === '22023') || JSON.stringify({ failed: failed.length, sent: sent.length })
  })
  await step('deliveries and configuration refuse a member, anon and the service role', async () => {
    for (const sql of ['select * from public.admin_discord_deliveries()', 'select * from public.admin_discord_deliveries(p_offset => 1)', `select public.admin_set_discord_server('${GUILD}')`,
      `select public.admin_set_discord_destination('shows', '${CHANNEL}', null)`, 'select public.admin_discord_settings()']) {
      for (const [who, run] of [['member', () => member(BEN, () => q(sql))], ['anon', () => as('anon', null, () => q(sql))], ['service_role', () => as('service_role', null, () => q(sql))]]) {
        const e = await failure(run)
        if (code(e) !== '42501') return `${who} ${sql}: ${code(e)}`
      }
    }
    return true
  })
}

// DEC-617 / DEC-618: Event Bot (the `shows` destination) stays off until the owner chooses, while QueueAnon (presales) and Beep Boop
// (releases) work. Nothing here changes the SQL contract of the jobs; it shows what the Discord tab tells an administrator is true.
export async function eventBotOffChecks(db, ok) {
  const { q, one, member } = dbSession(db)
  const ADMIN_ID = 'f3170000-0000-4000-8000-0000000000ae'
  await seedMembers(db, [{ id: ADMIN_ID, email: 'ft317-2@example.test', name: 'Ava Admin' }], [ADMIN_ID])
  const bot = discordBot(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  const admin = (sql, params) => member(ADMIN_ID, () => q(sql, params))
  const today = (await one(`select to_char((now() at time zone 'America/New_York')::date, 'YYYY-MM-DD') d`)).d
  const noonNy = async (days) => (await one(`select (((now() at time zone 'America/New_York')::date + $1::int) + time '12:00') at time zone 'America/New_York' as at`, [days])).at.toISOString()
  const newShow = async (days, title) => (await one(`insert into public.shows (title, date_time, venue, time_local, city) values ($1, $2, 'Hall', '20:00', 'City') returning id`, [title, await noonNy(days)])).id
  const jobs = (show) => q('select * from public.show_announcement_jobs where show_id = $1 order by created_at', [show])
  const jobCount = async () => Number((await one('select count(*) n from public.show_announcement_jobs')).n)
  const PRESALE_CHANNEL = '423456789012345678'
  const RELEASE_CHANNEL = '523456789012345678'
  const SPEAKER = '622222222222222222'

  // The state of the launch: the server, Presales on its own channel and role, Releases; Shows left unset.
  await admin('select public.admin_set_discord_server($1)', [BOT_GUILD])
  await admin(`select public.admin_set_discord_destination('presales', $1, $2)`, [PRESALE_CHANNEL, BOT_ROLE])
  await admin(`select public.admin_set_discord_destination('releases', $1, null)`, [RELEASE_CHANNEL])
  const farBefore = await newShow(30, 'Added While Event Bot Is Off')

  await step('Shows unset: a show that is added gets no announcement job, and Event Bot has nothing to claim', async () => {
    const view = (await admin('select public.admin_discord_settings() v'))[0].v
    return ((await jobs(farBefore)).length === 0 && (await jobCount()) === 0 && (await bot.claimJobs()).length === 0 &&
      view.destinations.shows.channel_id === null && view.destinations.presales.channel_id === PRESALE_CHANNEL && view.destinations.presales.role_id === BOT_ROLE &&
      view.destinations.presales.resolved_channel_id === PRESALE_CHANNEL) || JSON.stringify(view)
  })
  await step('Presales set and Shows unset: QueueAnon claims a presale announcement, and the show queue stays empty', async () => {
    const created = await bot.createPresale(SPEAKER, 'Fan club presale', new Date(Date.now() + 5 * 86400000).toISOString())
    const claimed = await bot.claim(50)
    const settings = await bot.settings()
    return (Boolean(created) && claimed.length >= 1 && claimed.every((c) => c.guild_id === BOT_GUILD || c.guild_id === undefined) && settings.length === 1 &&
      settings[0].presales_channel_id === PRESALE_CHANNEL && settings[0].shows_channel_id === null && (await bot.claimJobs()).length === 0) || JSON.stringify({ created, claimed, settings })
  })
  await step('Releases set and Shows unset: Beep Boop claims a release announced from today', async () => {
    await q(`insert into public.artists (artist_name, spotify_id) values ('Quiet Artist', 'spQuietAAAAAAAAAAAAAAA')`)
    await q(`insert into public.releases (spotify_id, name, release_type, release_date, artists) values ('relQuiet', 'Quiet', 'single', $1, '[{"id":"spQuietAAAAAAAAAAAAAAA","name":"Quiet Artist"}]')`, [today])
    const claimed = await bot.claimReleases(50)
    return (claimed.length === 1 && claimed[0].channel_id === RELEASE_CHANNEL) || JSON.stringify(claimed)
  })

  const near = await newShow(2, 'Inside Three Days')
  const far = await newShow(30, 'Far Night')
  await step('setting Shows queues only shows whose announcement time is still ahead: none inside three days, none from the past', async () => {
    await admin(`select public.admin_set_discord_destination('shows', $1, null)`, [SHOWS_CHANNEL])
    const past = await newShow(-1, 'Yesterday')
    return ((await jobs(far)).length === 1 && (await jobs(farBefore)).length === 1 && (await jobs(near)).length === 0 && (await jobs(past)).length === 0) ||
      JSON.stringify({ far: (await jobs(far)).length, farBefore: (await jobs(farBefore)).length, near: (await jobs(near)).length, past: (await jobs(past)).length })
  })
  await step('setting Shows leaves Presales on its own channel and role', async () => {
    const [s] = await bot.settings()
    return (s.shows_channel_id === SHOWS_CHANNEL && s.presales_channel_id === PRESALE_CHANNEL && s.presales_role_id === BOT_ROLE) || JSON.stringify(s)
  })
  await step('overdue show jobs: more than 12 hours late is cancelled when claimed and never posted; less than 12 hours late is posted', async () => {
    await q(`update public.show_announcement_jobs set scheduled_for = now() - interval '13 hours' where show_id = $1`, [far])
    await q(`update public.show_announcement_jobs set scheduled_for = now() - interval '1 hour' where show_id = $1`, [farBefore])
    const claimed = await bot.claimJobs()
    const lateFar = (await jobs(far))[0]
    return (claimed.some((j) => j.show_id === farBefore) && !claimed.some((j) => j.show_id === far) && lateFar.status === 'cancelled') ||
      JSON.stringify({ claimed: claimed.map((j) => j.show_id), status: lateFar.status })
  })
  await step('clearing Shows stops show claims without cancelling queued jobs; Presales and Releases are unaffected', async () => {
    const queued = await newShow(40, 'Queued Before Clearing')
    const before = (await jobs(queued))[0]
    await admin(`select public.admin_set_discord_destination('shows', null, null)`)
    await q(`update public.show_announcement_jobs set scheduled_for = now() - interval '1 minute' where id = $1`, [before.id])
    const claimed = await bot.claimJobs()
    const after = (await jobs(queued))[0]
    const [s] = await bot.settings()
    return (before.status === 'pending' && claimed.length === 0 && after.status === 'pending' && s.shows_channel_id === null &&
      s.presales_channel_id === PRESALE_CHANNEL && s.releases_channel_id === RELEASE_CHANNEL) || JSON.stringify({ claimed, after: after.status, s })
  })
  await step('Presales with no channel of its own and Shows unset resolves to no channel; setting Shows is what it falls back to', async () => {
    await admin(`select public.admin_set_discord_destination('presales', null, null)`)
    const none = (await admin('select public.admin_discord_settings() v'))[0].v.destinations.presales.resolved_channel_id
    await admin(`select public.admin_set_discord_destination('shows', $1, null)`, [SHOWS_CHANNEL])
    const fallback = (await admin('select public.admin_discord_settings() v'))[0].v.destinations.presales.resolved_channel_id
    return (none === null && fallback === SHOWS_CHANNEL) || JSON.stringify({ none, fallback })
  })
}
