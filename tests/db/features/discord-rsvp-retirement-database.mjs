import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// The retired Discord RSVP synchronization (G-07a, MIG-054) inside the canonical database suite: it can no longer change
// attendance, tickets or expenses, and the Discord tables are no longer writable by the service role, while Show Tracker's own
// RSVP behaviour is unchanged and the music and presale bot tables hold what bot service contract 4 leaves. All data is synthetic.

const ADMIN = 'a5300000-0000-4000-8000-0000000000ad'
const MEMBER = 'a5300000-0000-4000-8000-0000000000b1'
const OTHER = 'a5300000-0000-4000-8000-0000000000b2'
const PEOPLE = [
  { id: ADMIN, email: 'wp02admin@example.test', name: 'Ada Admin' }, { id: MEMBER, email: 'wp02member@example.test', name: 'Mia Member' },
  { id: OTHER, email: 'wp02other@example.test', name: 'Ole Other' },
]

function helpers(db) {
  const { q, one, as, failure } = dbSession(db)
  return {
    q, one, as, failure,
    admin: (fn) => as('authenticated', ADMIN, fn),
    member: (fn) => as('authenticated', MEMBER, fn),
    other: (fn) => as('authenticated', OTHER, fn),
    server: (fn) => as('service_role', null, fn),
  }
}

const code = (e) => e?.code ?? null

const DISCORD_TABLES = ['public.discord_rsvps', 'public.discord_user_mapping']
const PROTECTED = ['rsvps', 'show_ticket_status', 'show_ticket_private', 'show_costs']

async function protectedDigest(db) {
  const out = {}
  for (const t of PROTECTED) out[t] = (await db.query(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h, count(*)::int n from public.${t} x`)).rows[0]
  return JSON.stringify(out)
}

export async function discordRsvpRetirementChecks(db, ok) {
  const { q, one, as, failure, member, server } = helpers(db)
  await seedMembers(db, PEOPLE, [ADMIN])

  // -- The effective privileges, not just one REVOKE ------------------------------------------------------------------------
  const owners = await q(`select c.oid::regclass::text t, pg_get_userbyid(c.relowner) owner from pg_class c where c.oid = any (array['public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass])`)
  const matrix = []
  for (const table of DISCORD_TABLES) {
    for (const role of ['anon', 'authenticated', 'service_role', 'public']) {
      const r = (await q(`select has_table_privilege($1, $2, 'insert') i, has_table_privilege($1, $2, 'update') u, has_table_privilege($1, $2, 'delete') d,
          has_table_privilege($1, $2, 'truncate') t, has_table_privilege($1, $2, 'references') f, has_table_privilege($1, $2, 'select') s,
          has_any_column_privilege($1, $2, 'insert') ci, has_any_column_privilege($1, $2, 'update') cu`, [role, table]))[0]
      matrix.push({ table, role, ...r })
    }
  }
  ok('no API role, PUBLIC included, can insert, update, delete or truncate either Discord table (table and column privileges)',
    matrix.every((m) => !m.i && !m.u && !m.d && !m.t && !m.ci && !m.cu), JSON.stringify(matrix.filter((m) => m.i || m.u || m.d || m.t || m.ci || m.cu)))
  ok('the service role can still read both Discord tables (history stays inspectable); anon and members cannot',
    matrix.filter((m) => m.role === 'service_role').every((m) => m.s) && matrix.filter((m) => m.role === 'anon' || m.role === 'authenticated' || m.role === 'public').every((m) => !m.s))
  const grants = await q(`select c.oid::regclass::text t, pg_get_userbyid(a.grantee) grantee, a.privilege_type p
    from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    where c.oid = any (array['public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass]) and a.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
      and a.grantee <> c.relowner`)
  ok('the catalog lists no write grant on the Discord tables to anyone but the owner', grants.length === 0, JSON.stringify(grants))
  const inherited = await q(`select r.rolname, pg_has_role(r.rolname, c.relowner, 'member') m, pg_has_role(r.rolname, c.relowner, 'usage') u
    from pg_roles r cross join pg_class c where r.rolname in ('anon', 'authenticated', 'service_role') and c.oid = 'public.discord_rsvps'::regclass`)
  ok('no API role inherits the table owner\'s rights through role membership', inherited.every((r) => !r.u && !(r.m && r.rolname !== owners[0].owner)), JSON.stringify(inherited))
  ok('the owner (the administrative import mechanism) keeps full rights on both tables',
    (await q(`select has_table_privilege(pg_get_userbyid(c.relowner), c.oid, 'insert') i, has_table_privilege(pg_get_userbyid(c.relowner), c.oid, 'update') u,
      has_table_privilege(pg_get_userbyid(c.relowner), c.oid, 'delete') d from pg_class c where c.oid = any (array['public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass])`)).every((r) => r.i && r.u && r.d))

  // -- The write path itself: bindings and function bodies -------------------------------------------------------------------------
  const triggers = await q(`select c.relname, t.tgname, t.tgenabled, p.proname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where not t.tgisinternal and c.oid = any (array['public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass]) order by t.tgname`)
  ok('the only triggers on the Discord tables are the two retired bindings, still enabled (history and bindings kept, nothing dropped)',
    JSON.stringify(triggers.map((t) => [t.relname, t.tgname, t.tgenabled, t.proname])) === JSON.stringify([
      ['discord_rsvps', 'sync_discord_rsvp_delete', 'O', 'remove_discord_rsvp_from_main'],
      ['discord_rsvps', 'sync_discord_rsvp_insert_update', 'O', 'sync_discord_rsvp_to_main']]))
  const bodies = await q(`select proname, prosrc from pg_proc where proname in ('sync_discord_rsvp_to_main', 'remove_discord_rsvp_from_main') order by proname`)
  const code_ = (src) => src.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n')
  ok('both retired trigger functions contain no statement other than a return (no table is named in their code)',
    bodies.length === 2 && bodies.every((b) => !/\b(insert|update|delete|select|from|into|rsvps)\b/i.test(code_(b.prosrc))), JSON.stringify(bodies))
  ok('both retired trigger functions are unreachable by every API role and have an empty search_path',
    (await q(`select p.proname, array_to_string(p.proconfig, ',') c, bool_or(has_function_privilege(r, p.oid, 'execute')) x from pg_proc p cross join unnest(array['anon','authenticated','service_role','public']) r
      where p.proname in ('sync_discord_rsvp_to_main', 'remove_discord_rsvp_from_main') group by p.proname, p.proconfig`)).every((r) => r.x === false && r.c === 'search_path=""'))
  const writers = await q(`select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prokind in ('f', 'p')
      and p.prosrc ~* '(insert\\s+into|update|delete\\s+from|truncate(\\s+table)?|merge\\s+into)\\s+(only\\s+)?(public\\.)?discord_(rsvps|user_mapping)\\y'`)
  // V2.3.7: deleting an account also deletes the old rows that name the person; nothing else may touch them.
  const ERASE = 'private.erase_account(uuid,boolean)'
  ok('no function in public or private writes either Discord table, except the deletion of an account', writers.length === 1 && writers[0].f === ERASE, JSON.stringify(writers))
  const sources = await q(`select p.oid::regprocedure::text f, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.prokind in ('f', 'p')`)
  const touchers = sources.filter((s) => /discord_(rsvps|user_mapping)/i.test(code_(s.prosrc))).map((s) => s.f)
  ok('no function code at all (reader or writer, comments aside) references the Discord RSVP tables any more, except the deletion of an account, which only deletes', touchers.length === 1 && touchers[0] === ERASE && !/(insert\s+into|update)\s+(public\.)?discord_/i.test(sources.find((s) => s.f === ERASE).prosrc), JSON.stringify(touchers))
  const dependents = await q(`select distinct c.oid::regclass::text v from pg_depend d join pg_rewrite r on r.oid = d.objid join pg_class c on c.oid = r.ev_class
    where d.refobjid = any (array['public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass]) and c.oid not in ('public.discord_rsvps'::regclass, 'public.discord_user_mapping'::regclass)`)
  ok('no view or rule depends on the Discord RSVP tables', dependents.length === 0, JSON.stringify(dependents))

  // -- Writes by the table owner (the import mechanism) cannot change attendance, tickets or expenses -------------------------------------
  const upcoming = (await one(`insert into shows (title, date_time, venue, time_local) values ('G07 Upcoming', now() + interval '30 days', 'V', '20:00') returning id`)).id
  const past = (await one(`insert into shows (title, date_time, venue, time_local) values ('G07 Past', now() - interval '30 days', 'V', '20:00') returning id`)).id
  for (const [show, name] of [[upcoming, 'Legacy Sam'], [past, 'Legacy Sam']]) await db.query(`insert into rsvps (show_id, name, status) values ($1, $2, 'going')`, [show, name])
  await db.query(`insert into rsvps (show_id, user_id, status) values ($1, $2, 'going'), ($3, $2, 'going')`, [upcoming, MEMBER, past])
  await db.query(`insert into show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured'), ($3, $2, 'secured')`, [upcoming, MEMBER, past])
  await db.query(`insert into show_ticket_private (show_id, user_id, question_state, provider_override) values ($1, $2, 'answered', 'axs')`, [upcoming, MEMBER])
  await db.query(`insert into show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 4500), ($3, $2, 'ticket', 3000)`, [upcoming, MEMBER, past])
  await db.query(`insert into rsvps (show_id, name, status) values ($1, 'Discord: histo (hd9)', 'maybe')`, [upcoming]) // a historical row the old trigger created
  const before = await protectedDigest(db)
  const step = async (label, sql, params) => { await db.query(sql, params); ok(`owner ${label}: attendance, tickets and expenses are unchanged`, await protectedDigest(db) === before) }
  await db.query(`insert into discord_user_mapping (discord_user_id, user_name, discord_username) values ('d-named', 'Legacy Sam', 'sam'), ('d-member', 'Mia Member', 'mia'), ('d-anon', null, 'histo')`)
  for (const [label, show] of [['on an upcoming show', upcoming], ['on a past show', past]]) {
    await step(`insert ${label} for a mapped name`, `insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'd-named', 'g', 'not_going')`, [show])
    await step(`insert ${label} for a member's display name`, `insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'd-member', 'g', 'not_going')`, [show])
    await step(`insert ${label} for an unnamed mapping`, `insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'd-anon', 'g', 'going')`, [show])
    await step(`update ${label}`, `update discord_rsvps set status = 'maybe', updated_at = now() where show_id = $1`, [show])
    await step(`upsert ${label}`, `insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'd-named', 'g', 'going') on conflict (show_id, discord_user_id, discord_guild_id) do update set status = 'not_going'`, [show])
    await step(`delete ${label}`, `delete from discord_rsvps where show_id = $1`, [show])
  }
  ok('the historical Discord-created rsvps row and the legacy named row are still there', (await one(`select count(*)::int c from rsvps where name in ('Discord: histo (hd9)', 'Legacy Sam')`)).c === 3)
  await step('mapping update and delete', `update discord_user_mapping set user_name = 'Renamed Sam' where discord_user_id = 'd-named'`, [])
  await step('mapping delete', `delete from discord_user_mapping where discord_user_id = 'd-named'`, [])

  // -- Everything that is not the owner is refused, loudly -------------------------------------------------------------------------------
  await db.query(`insert into discord_user_mapping (discord_user_id, user_name, discord_username) values ('d-keep', 'Legacy Sam', 'sam')`)
  await db.query(`insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'd-keep', 'g', 'going')`, [upcoming])
  const history = async () => JSON.stringify([await q('select * from discord_rsvps order by 1, 2, 3'), await q('select * from discord_user_mapping order by 1')])
  const historyBefore = await history()
  const writeAttempts = [
    ['insert a Discord RSVP', `insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ('${past}', 'd-keep', 'g', 'going')`],
    ['update a Discord RSVP', `update discord_rsvps set status = 'not_going'`],
    ['delete a Discord RSVP', `delete from discord_rsvps`],
    ['truncate the Discord RSVPs', `truncate public.discord_rsvps`],
    ['insert a mapping', `insert into discord_user_mapping (discord_user_id, user_name, discord_username) values ('d-new', 'Mia Member', 'mia2')`],
    ['update a mapping', `update discord_user_mapping set user_name = 'Mia Member'`],
    ['delete a mapping', `delete from discord_user_mapping`],
  ]
  for (const [who, run] of [['the service role', server], ['a signed-in member', member], ['anon', (fn) => as('anon', null, fn)]]) {
    const results = []
    for (const [label, sql] of writeAttempts) results.push([label, code(await run(() => failure(() => db.query(sql))))])
    ok(`${who} cannot write either Discord table (every statement is refused)`, results.every(([, c]) => c === '42501'), JSON.stringify(results))
  }
  ok('the refused writes changed no historical Discord row, no attendance, no ticket and no expense', await history() === historyBefore && await protectedDigest(db) === before)
  ok('the service role still reads the Discord history', await server(async () => (await one('select count(*)::int c from discord_rsvps')).c) === 1)

  // -- Music and presale bot tables: what bot service contract 4 leaves the service role ----------------------------------------------------
  const bot = ['discord_artist_follows', 'discord_release_posts', 'discord_annual_posts', 'presale_guild_settings', 'presale_reminders', 'presale_reminder_subscribers']
  const botPrivileges = await q(`select t, concat_ws(',', case when has_table_privilege('service_role', 'public.' || t, 'select') then 's' end,
      case when has_table_privilege('service_role', 'public.' || t, 'insert') then 'i' end, case when has_table_privilege('service_role', 'public.' || t, 'update') then 'u' end,
      case when has_table_privilege('service_role', 'public.' || t, 'delete') then 'd' end) p from unnest($1::text[]) t`, [bot])
  ok('the service role keeps the birthday history, reads the release history and holds nothing on follows or the old reminder tables',
    JSON.stringify(Object.fromEntries(botPrivileges.map((r) => [r.t, r.p]))) === JSON.stringify({ discord_artist_follows: '', discord_release_posts: 's', discord_annual_posts: 's,i,u,d',
      presale_guild_settings: '', presale_reminders: '', presale_reminder_subscribers: '' }), JSON.stringify(botPrivileges))
  ok('the service role keeps its privileges on artists and releases (release refresh)',
    (await q(`select has_table_privilege('service_role', 'public.artists', 'select') s, has_table_privilege('service_role', 'public.artists', 'insert') i, has_table_privilege('service_role', 'public.artists', 'update') u,
      has_table_privilege('service_role', 'public.releases', 'select') rs`)).every((r) => r.s && r.i && r.u && r.rs))
  ok('the service role can still write the birthday history', await server(async () => {
    await db.query(`insert into discord_annual_posts (event_key, event_year, guild_id, channel_id) values ('birthday', 2026, 'g', 'c')`)
    return true
  }))

  // -- Show Tracker's own RSVP functionality is unchanged ----------------------------------------------------------------------------------------
  const fresh = (await one(`insert into shows (title, date_time, venue, time_local) values ('G07 Regression', now() + interval '40 days', 'V', '20:00') returning id`)).id
  const rsvp = (show, status) => q('select * from public.set_my_rsvp($1, $2)', [show, status])
  const mine = async (show) => JSON.stringify(await q('select status from rsvps where show_id = $1 and user_id = auth.uid()', [show]))
  const ticket = async (show) => JSON.stringify(await q('select status from show_ticket_status where show_id = $1 and user_id = auth.uid()', [show]))
  await member(async () => {
    await db.query(`insert into show_ticket_status (show_id, user_id, status) values ($1, auth.uid(), 'secured')`, [fresh])
    const first = await rsvp(fresh, 'going')
    ok('Going is stored for the signed-in member and keeps their ticket status', first.length === 1 && first[0].user_id === MEMBER && first[0].status === 'going' && await ticket(fresh) === '[{"status":"secured"}]')
    await rsvp(fresh, 'maybe')
    ok('Maybe updates the same RSVP in place', await mine(fresh) === '[{"status":"maybe"}]')
    await rsvp(fresh, 'not_going')
    ok('Not Going resets the ticket status and keeps the expenses', await mine(fresh) === '[{"status":"not_going"}]' && await ticket(fresh) === '[]' &&
      (await one(`select count(*)::int c from show_costs where user_id = auth.uid() and show_id = $1`, [upcoming])).c === 1)
    await db.query('delete from rsvps where show_id = $1 and user_id = auth.uid()', [fresh])
    ok('clearing an RSVP works', await mine(fresh) === '[]')
    ok('the historical rows were not touched by the member\'s own RSVP changes', (await one(`select count(*)::int c from rsvps where show_id = $1 and name = 'Discord: histo (hd9)'`, [upcoming])).c === 1)
  })
  await as('authenticated', OTHER, () => db.query(`update rsvps set status = 'not_going' where user_id = $1`, [MEMBER]).catch(() => null))
  ok("a member cannot change another member's RSVP (policy unchanged)",
    (await one(`select count(*)::int c from rsvps where user_id = $1 and status = 'not_going' and show_id = $2`, [MEMBER, upcoming])).c === 0)
}

/**
 * G-07a on a database that already holds Discord history and the rows the old trigger wrote: the hosted state. `apply`
 * runs the migration. The defect is shown to exist before it, and the migration changes no existing row.
 */
export async function discordRsvpRetirementUpgradeChecks(db, ok, apply) {
  const { q, one, as, failure } = dbSession(db)
  await seedMembers(db, PEOPLE, [ADMIN])
  const show = (await one(`insert into shows (title, date_time, venue, time_local) values ('G07 Upgrade', now() + interval '20 days', 'V', '20:00') returning id`)).id
  await db.query(`insert into rsvps (show_id, name, status) values ($1, 'Upgrade Sam', 'going')`, [show])
  await db.query(`insert into rsvps (show_id, user_id, status) values ($1, $2, 'going')`, [show, MEMBER])
  await db.query(`insert into show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured')`, [show, MEMBER])
  await db.query(`insert into show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 5000)`, [show, MEMBER])
  await db.query(`insert into discord_user_mapping (discord_user_id, user_name, discord_username) values ('u-sam', 'Upgrade Sam', 'sam'), ('u-histo', null, 'histo')`)
  await db.query(`insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'u-sam', 'g', 'going'), ($1, 'u-histo', 'g', 'maybe')`, [show])
  const digestAll = async () => JSON.stringify({ protected: await protectedDigest(db),
    discord: [await q('select * from discord_rsvps order by 1, 2, 3'), await q('select * from discord_user_mapping order by 1')] })
  const historical = (await one(`select count(*)::int c from rsvps where show_id = $1 and name like 'Discord: histo%'`, [show])).c
  ok('before MIG-054 the old trigger had written a historical Discord row to rsvps (the hosted state this migration must preserve)', historical === 1)
  await db.query(`update discord_rsvps set status = 'not_going' where discord_user_id = 'u-sam'`)
  ok('before MIG-054 a Discord write does change a named attendance row (the defect the migration closes)',
    (await one(`select status from rsvps where show_id = $1 and name = 'Upgrade Sam'`, [show])).status === 'not_going')
  const before = await digestAll()
  await apply()
  ok('applying MIG-054 changes no Discord row, no attendance row, no ticket status and no expense', await digestAll() === before)
  await db.query(`update discord_rsvps set status = 'going' where discord_user_id = 'u-sam'`)
  await db.query(`delete from discord_rsvps where discord_user_id = 'u-histo'`)
  await db.query(`insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ($1, 'u-histo', 'g', 'going')`, [show])
  ok('after MIG-054 the same owner writes leave attendance, tickets and expenses unchanged',
    JSON.parse(await digestAll()).protected === JSON.parse(before).protected)
  ok('after MIG-054 the service role is refused on the preserved history',
    code(await as('service_role', null, () => failure(() => db.query(`update discord_rsvps set status = 'going'`)))) === '42501' &&
    (await as('service_role', null, () => one('select count(*)::int c from discord_rsvps'))).c === 2)
}
