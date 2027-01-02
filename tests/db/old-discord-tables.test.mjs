// The migration that removes the six tables of the old Discord bots (DR-032, DR-390), on a database that holds rows in them. What matters: it
// refuses where something would be lost that is meant to stay, it touches nothing else, and what remains works without the tables: an old name can
// still be claimed with its history, an account can be deleted, artists can be merged. Synthetic data only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { after, before, beforeEach, afterEach } from 'node:test'
import { dbSession } from '../helpers/database/db-session.mjs'
import { ACTIVE_DIR } from '../helpers/database/migration-source.mjs'
import { seedMembers } from '../helpers/database/synthetic-members.mjs'
import { buildV2Target } from '../helpers/database/v2-target.mjs'

const FILE = '20270204000000_old_discord_tables_removed.sql'
const OLD = ['discord_rsvps', 'discord_user_mapping', 'presale_reminders', 'presale_reminder_subscribers', 'presale_guild_settings', 'discord_artist_follows']
const FUNCTIONS = ['sync_discord_rsvp_to_main', 'remove_discord_rsvp_from_main', 'assign_presale_reminder_display_id']
const id = (n) => `d1500000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xa), BEN = id(0xb), FIRST = id(1), SECOND = id(2), ARTIST = id(3), OTHER = id(4)
const sql = readFileSync(join(ACTIVE_DIR, FILE), 'utf8')

let db, q, one, member
/** Each test works in a transaction of its own that is taken back, with the migration inside it. */
const body = sql.replace(/^begin;$/m, '').replace(/^commit;$/m, '')
const apply = () => db.exec(body)
const refused = async (pattern) => {
  await db.exec('savepoint tried')
  await assert.rejects(apply(), pattern)
  await db.exec('rollback to savepoint tried')
  assert.equal((await tables()).length, 6, 'nothing was removed')
}
const tables = () => q(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname = any ($1)`, [OLD])
/** Every row of every other table, as one line for each table. */
async function others() {
  const names = (await q(`select format('%I.%I', n.nspname, c.relname) t from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and n.nspname in ('public', 'private', 'auth')
    and c.relname <> all ($1) order by 1`, [OLD])).map((row) => row.t)
  return Object.fromEntries((await q(names.map((name) => `select '${name}' t, count(*)::int n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from ${name} x`).join(' union all '))).map(({ t, n, h }) => [t, `${n} ${h}`]))
}

before(async () => {
  db = await buildV2Target(ACTIVE_DIR, (name) => name < FILE)
  ;({ q, one, member } = dbSession(db))
  await seedMembers(db, [{ id: ADA, email: 'od-a@example.test', name: 'Ada' }, { id: BEN, email: 'od-b@example.test', name: 'Ben' }], [ADA])
  await db.exec(`
    insert into public.shows (id, title, date_time, time_local, venue) values ('${FIRST}', 'First', now() - interval '400 days', '20:00', 'Hall'), ('${SECOND}', 'Second', now() - interval '300 days', '20:00', 'Hall');
    insert into public.rsvps (show_id, name, status) values ('${FIRST}', 'Old Name', 'going'), ('${SECOND}', 'Old Name', 'maybe'), ('${FIRST}', 'Discord: somebody (sb)', 'going');
    insert into public.show_costs (show_id, legacy_user_name, category, amount_minor) values ('${FIRST}', 'Old Name', 'ticket', 4200);
    insert into public.legacy_identities (legacy_name) values ('Old Name');
    insert into public.artists (id, artist_name, is_active) values ('${ARTIST}', 'Act', false), ('${OTHER}', 'Act (live)', false);
    insert into public.discord_user_mapping (discord_user_id, user_name, discord_username) values ('1', 'Old Name', 'old'), ('2', null, 'somebody');
    insert into public.discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ('${FIRST}', '1', 'g', 'going'), ('${SECOND}', '1', 'g', 'going'), ('${FIRST}', '2', 'g', 'going');
    insert into public.discord_artist_follows (artist_id) values ('${ARTIST}');
    insert into public.presale_guild_settings (guild_id, role_id, timezone, configured_by) values ('g', 'r', 'UTC', 'x');
    insert into public.presale_reminders (id, code, guild_id, channel_id, created_by, description, remind_at, timezone, role_id, status, event_at) values ('${id(5)}', 'abcd1234', 'g', 'c', 'x', 'd', now(), 'UTC', 'r', 'sent', now());
    insert into public.presale_reminder_subscribers (reminder_id, user_id) values ('${id(5)}', 'x');`)
})
after(() => db.close())
beforeEach(() => db.exec('begin'))
afterEach(() => db.exec('rollback'))

test('the tables and their functions go, and no other row, table or function changes', async () => {
  const rows = await others()
  const functions = () => q(`select p.oid::regprocedure::text f, md5(p.prosrc) h, p.proacl::text a from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname <> all ($1) order by 1`, [FUNCTIONS])
  const was = await functions()
  await apply()
  assert.deepEqual(await tables(), [])
  assert.deepEqual(await q('select proname from pg_proc where proname = any ($1)', [FUNCTIONS]), [])
  assert.deepEqual(await others(), rows)
  assert.deepEqual(await functions(), was)
})

test('it refuses while a function or a view still reads one of the tables', async () => {
  await db.exec(`create function public.still_reads() returns bigint language sql as $$ select count(*) from public.presale_reminders $$`)
  await refused(/still used, nothing was removed: still_reads\(\)/)
  await db.exec(`drop function public.still_reads(); create function public.only_says() returns int language sql as $$ select 1 -- once presale_reminders
  $$; create view public.still_shows as select * from public.discord_artist_follows`)
  await refused(/other objects depend on it|depends on table/)
  await db.exec('drop view public.still_shows')
  await apply()
})

test('it refuses while an old answer on Discord of an unclaimed name is missing from its attendance, and only then', async () => {
  await db.exec(`delete from public.rsvps where show_id = '${SECOND}' and name = 'Old Name'`)
  await refused(/unclaimed name are not all in its attendance, nothing was removed: 1 row/)
  await db.exec(`update public.legacy_identities set user_id = '${BEN}', claimed_at = now()`)
  await apply()
})

test('afterwards the old name can be claimed with its whole history', async () => {
  await apply()
  await db.exec(`update auth.users set email_confirmed_at = now() where id = '${BEN}';
    insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) select i.id, l.id from public.invitations i cross join public.legacy_identities l where i.email = 'od-b@example.test'`)
  const { r } = await one('select public.admin_apply_legacy_claims($1) r', [BEN])
  assert.equal(r.identities_newly_claimed, 1)
  assert.deepEqual(await q('select show_id, status, name from public.rsvps where user_id = $1 order by 1', [BEN]), [{ show_id: FIRST, status: 'going', name: 'Old Name' }, { show_id: SECOND, status: 'maybe', name: 'Old Name' }])
  assert.equal((await one('select sum(amount_minor)::int s from public.show_costs where user_id = $1', [BEN])).s, 4200)
})

test('afterwards an account with an old name can be deleted for good, artists merged and deleted, and a show deleted', async () => {
  await apply()
  await db.exec(`update public.legacy_identities set user_id = '${BEN}', claimed_at = now(); update public.rsvps set user_id = '${BEN}' where name = 'Old Name'`)
  await db.query('select private.erase_account($1, true)', [BEN])
  assert.equal((await one(`select (select count(*) from auth.users where id = $1)::int + (select count(*) from public.rsvps where name = 'Old Name')::int + (select count(*) from public.legacy_identities)::int n`, [BEN])).n, 0)
  const plan = await member(ADA, () => one('select public.admin_artist_merge_preview($1, $2) r', [ARTIST, OTHER]))
  assert.equal((await member(ADA, () => one('select public.admin_merge_artists($1, $2, $3) r', [ARTIST, OTHER, plan.r.digest]))).r.status, 'merged')
  await db.query('delete from public.shows where id = $1', [FIRST])
})

test('the file runs as one transaction, and a second run is refused and leaves nothing behind', async () => {
  assert.match(sql.replace(/--.*/g, '').trim(), /^begin;\n[\s\S]*\ncommit;$/)
  await apply()
  const rows = await others()
  await db.exec('savepoint again')
  await assert.rejects(apply(), /does not exist/)
  await db.exec('rollback to savepoint again')
  assert.deepEqual(await others(), rows)
})
