import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// The retired Discord RSVP synchronization (G-07a, MIG-054). Its tables are gone (tests/db/old-discord-tables.test.mjs); what is checked here is that
// Show Tracker's own RSVP behaviour is unchanged, that old rows it once wrote stay, and what bot service contract 4 leaves the service role. Below:
// the migration that ended it, on a database of its time. All data is synthetic.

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
    member: (fn) => as('authenticated', MEMBER, fn),
    server: (fn) => as('service_role', null, fn),
  }
}

const code = (e) => e?.code ?? null

const PROTECTED = ['rsvps', 'show_ticket_status', 'show_ticket_private', 'show_costs']

async function protectedDigest(db) {
  const out = {}
  for (const t of PROTECTED) out[t] = (await db.query(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h, count(*)::int n from public.${t} x`)).rows[0]
  return JSON.stringify(out)
}

export async function discordRsvpRetirementChecks(db, ok) {
  const { q, one, as, member, server } = helpers(db)
  await seedMembers(db, PEOPLE, [ADMIN])

  // -- What is left for the bots ---------------------------------------------------------------------------------------------------------------
  const privileges = await q(`select t, concat_ws(',', case when has_table_privilege('service_role', 'public.' || t, 'select') then 's' end,
      case when has_table_privilege('service_role', 'public.' || t, 'insert') then 'i' end, case when has_table_privilege('service_role', 'public.' || t, 'update') then 'u' end,
      case when has_table_privilege('service_role', 'public.' || t, 'delete') then 'd' end) p from unnest($1::text[]) t`, [['discord_release_posts', 'discord_annual_posts']])
  ok('the service role keeps the birthday history and reads the release history',
    JSON.stringify(Object.fromEntries(privileges.map((r) => [r.t, r.p]))) === JSON.stringify({ discord_release_posts: 's', discord_annual_posts: 's,i,u,d' }), JSON.stringify(privileges))
  ok('the service role keeps its privileges on artists and releases (release refresh)',
    (await q(`select has_table_privilege('service_role', 'public.artists', 'select') s, has_table_privilege('service_role', 'public.artists', 'insert') i, has_table_privilege('service_role', 'public.artists', 'update') u,
      has_table_privilege('service_role', 'public.releases', 'select') rs`)).every((r) => r.s && r.i && r.u && r.rs))
  ok('the service role can still write the birthday history', await server(async () => {
    await db.query(`insert into discord_annual_posts (event_key, event_year, guild_id, channel_id) values ('birthday', 2026, 'g', 'c')`)
    return true
  }))

  // -- Attendance that came from Discord long ago is attendance like any other -------------------------------------------------------------------
  const upcoming = (await one(`insert into shows (title, date_time, venue, time_local) values ('G07 Upcoming', now() + interval '30 days', 'V', '20:00') returning id`)).id
  await db.query(`insert into rsvps (show_id, user_id, status) values ($1, $2, 'going')`, [upcoming, MEMBER])
  await db.query(`insert into show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 4500)`, [upcoming, MEMBER])
  await db.query(`insert into rsvps (show_id, name, status) values ($1, 'Discord: histo (hd9)', 'maybe')`, [upcoming]) // a historical row the old trigger created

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
