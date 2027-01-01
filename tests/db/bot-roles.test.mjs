// The database roles of the two Discord bots (20270203000000): what each can reach is measured and compared with a full list, the bots' work is done
// as these roles, and everything else is refused. In-process database with Supabase's broad default privileges; synthetic data only.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { ACCESS, seedAccessRoles } from '../helpers/database/access-roles.mjs'
import { BOT_ROLES } from '../helpers/database/bot-service.mjs'
import { dbSession } from '../helpers/database/db-session.mjs'
import { EXPOSURE_SQL } from '../helpers/database/exposure.mjs'
import { installDir } from '../helpers/database/migration-source.mjs'
import { STUBS } from '../helpers/database/supabase-stubs.mjs'
import { botContractChecks } from './features/bot-contract-database.mjs'
import { releaseLinkChecks } from './features/release-links-database.mjs'
import { showPresaleChecks } from './features/show-presales-database.mjs'

const MIGRATION = '20270203000000_bot_service_roles.sql'
const extensions = { pgcrypto, uuid_ossp, unaccent }
const dir = installDir()
const files = readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()
const read = (file) => readFileSync(join(dir, file), 'utf8')
const { music: MUSIC, presale: PRESALE } = BOT_ROLES

const BOTH = ['bot_get_discord_settings()', 'recover_stale_announcement_claims()']
const FUNCTIONS = {
  [MUSIC]: [...BOTH, 'claim_release_announcements(integer)', 'finish_release_announcement(uuid,text,text,text,text)', 'release_links_waiting()',
    'claim_release_link_updates(integer)', 'finish_release_link_update(uuid,text,text,text)', 'bot_mark_spotify_releases_read(text[])'],
  [PRESALE]: [...BOTH, 'bot_set_presale_settings(text,text,boolean,text,text,text)', 'bot_create_presale(text,text,text,timestamp with time zone,text,text)',
    'bot_set_presale_code(text,integer,text,boolean,text)', 'bot_list_presales(text,integer)', 'bot_subscribe_presale(text,text,text)',
    'bot_unsubscribe_presale(text,text,text)', 'bot_list_presale_subscribers(text,text)', 'bot_cancel_presale_reminder(text,integer,text,boolean)',
    'claim_presale_deliveries(integer)', 'finish_presale_delivery(uuid,text,text,text)', 'claim_requested_show_announcements(integer)',
    'show_announcement_payload(uuid)', 'finish_show_announcement_job(uuid,text,text,text)'],
}
const FACTS = ['name', 'release_type', 'release_date', 'spotify_url', 'image_url', 'total_tracks', 'external_urls', 'artists']
/** Columns of bot_music: table, then what may be read, added and changed. */
const COLUMNS = {
  artists: { select: ['id', 'artist_name', 'spotify_id', 'spotify_url', 'image_url', 'is_active', 'last_checked'], insert: [], update: ['last_checked'] },
  releases: { select: null, insert: ['artist_id', 'spotify_id', ...FACTS], update: FACTS },
  discord_annual_posts: { select: null, insert: ['id', 'event_key', 'event_year', 'guild_id', 'channel_id'], update: [] },
}

let source
/** A copy of one installation with the roles; roles travel with the files of the database. */
const copy = () => PGlite.create({ loadDataDir: source, extensions })
let db, s

before(async () => {
  const built = new PGlite({ extensions })
  await built.exec(`${STUBS}; create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator;`)
  await built.exec(['tables', 'sequences', 'functions'].map((kind) => `alter default privileges in schema public grant all on ${kind} to anon, authenticated, service_role;`).join('\n'))
  for (const file of files) await built.exec(read(file))
  source = await built.dumpDataDir('none')
  await built.close()
  db = await copy()
  s = dbSession(db, { headers: true })
  await seedAccessRoles(db)
  await db.exec(`
    insert into public.artists (id, artist_name, spotify_id, is_active, created_by, last_checked) values
      ('b0000000-0000-4000-8000-000000000001', 'Tracked', 'spTrackedAAAAAAAAAAAAA', true, 'Somebody', now() - interval '1 day'),
      ('b0000000-0000-4000-8000-000000000002', 'Not tracked', 'spUntrackedAAAAAAAAAAA', false, 'Somebody', null);
    insert into public.releases (artist_id, spotify_id, name, release_type, release_date) values
      ('b0000000-0000-4000-8000-000000000001', 'relKnown', 'Known', 'single', current_date - 20);`)
})
after(() => db?.close())

test('the roles are plain: no sign-in, no inheritance, no way past row level security, and only the Data API may change to them', async () => {
  const roles = await s.q(`select rolname, rolcanlogin or rolinherit or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication as more,
      (select count(*)::int from pg_auth_members m where m.member = r.oid) as in_roles,
      (select string_agg(pg_get_userbyid(m.member), ',') from pg_auth_members m where m.roleid = r.oid and not m.admin_option) as used_by
    from pg_roles r where rolname in ($1, $2) order by rolname`, [MUSIC, PRESALE])
  assert.deepEqual(roles, [MUSIC, PRESALE].map((rolname) => ({ rolname, more: false, in_roles: 0, used_by: 'authenticator' })))
})

test('what the roles can reach in the application schemas is exactly the list, on a database with broad default privileges', async () => {
  const sql = EXPOSURE_SQL.replace("values ('anon'), ('authenticated'), ('service_role')", `values ('${MUSIC}'), ('${PRESALE}')`)
  assert.notEqual(sql, EXPOSURE_SQL)
  const held = (await s.q(sql)).map((row) => row.x)
  const expected = Object.entries(FUNCTIONS).flatMap(([role, list]) => list.map((fn) => `${role}|function|${fn}|execute`))
  for (const [table, can] of Object.entries(COLUMNS)) {
    for (const privilege of ['select', 'insert', 'update']) if (!can[privilege] || can[privilege].length) expected.push(`${MUSIC}|column|public.${table}|${privilege}`)
    if (!can.select) expected.push(`${MUSIC}|table|public.${table}|select`)
  }
  expected.push(`${MUSIC}|table|public.discord_annual_posts|delete`)
  assert.deepEqual([...held].sort(), expected.sort())
  for (const [table, can] of Object.entries(COLUMNS)) for (const privilege of ['select', 'insert', 'update']) {
    const columns = (await s.q(`select attname from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped and has_column_privilege($2, attrelid, attnum, $3)`,
      [`public.${table}`, MUSIC, privilege])).map((row) => row.attname).sort()
    const all = (await s.q('select attname from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped', [`public.${table}`])).map((row) => row.attname).sort()
    assert.deepEqual(columns, can[privilege] ? [...can[privilege]].sort() : all, `${privilege} on ${table}`)
  }
})

test('the music bot does its work on the three tables', async () => {
  await s.as(MUSIC, null, async () => {
    assert.equal((await s.q('select id, artist_name, spotify_id, spotify_url, image_url, is_active, last_checked from public.artists order by id')).length, 2)
    const marked = await db.query(`update public.artists set last_checked = now() where id = any($1) and (last_checked is null or last_checked < now())`,
      [['b0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002']])
    assert.equal(marked.affectedRows, 2)
    const add = (id) => s.q(`insert into public.releases (artist_id, spotify_id, name, release_type, release_date, spotify_url, image_url, total_tracks, external_urls, artists)
      values ('b0000000-0000-4000-8000-000000000001', $1, 'New', 'single', current_date, null, null, 1, '{}', '[]') on conflict (spotify_id) do nothing returning spotify_id`, [id])
    assert.equal((await add('relNew')).length, 1)
    assert.equal((await add('relKnown')).length, 0)
    assert.equal((await db.query(`update public.releases set name = 'Known, corrected', release_date = current_date - 21 where spotify_id = 'relKnown' and name = 'Known'`)).affectedRows, 1)
    const post = '{b0000000-0000-4000-8000-0000000000aa}'
    await s.q(`insert into public.discord_annual_posts (id, event_key, event_year, guild_id, channel_id) select unnest($1::uuid[]), 'check', 2027, '1', '2'`, [post])
    assert.equal((await s.q(`select id from public.discord_annual_posts where event_key = 'check' and event_year = 2027 and guild_id = '1'`)).length, 1)
    assert.equal((await db.query('delete from public.discord_annual_posts where id = any($1)', [post])).affectedRows, 1)
  })
})

test('everything else is refused to both, tried one by one', async () => {
  const relations = (await s.q(`select format('%I.%I', n.nspname, c.relname) as name, c.relkind in ('r', 'p') as writable from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private', 'auth') and c.relkind in ('r', 'p', 'v', 'm')`))
  assert.ok(relations.length > 100)
  const tried = []
  const refused = async (role, sql) => {
    tried.push(sql)
    const error = await s.failure(() => s.as(role, null, () => s.q(sql), { 'x-audit-actor': ACCESS.admin }))
    assert.equal(error?.code, '42501', `${role}: ${sql}: ${error?.code ?? 'allowed'} ${error?.message ?? ''}`)
  }
  for (const role of [MUSIC, PRESALE]) {
    for (const { name, writable } of relations) {
      const mine = role === MUSIC && Object.keys(COLUMNS).some((table) => name === `public.${table}`)
      if (!mine) await refused(role, `select 1 from ${name} limit 1`)
      if (!writable) continue
      if (!(mine && name === 'public.discord_annual_posts')) await refused(role, `delete from ${name} where false`)
      await refused(role, `truncate ${name}`)
    }
  }
  for (const sql of [
    'select created_by from public.artists', 'select * from public.artists', `update public.artists set is_active = true`, `update public.artists set artist_name = 'x'`,
    `insert into public.artists (artist_name) values ('x')`, `update public.releases set artist_id = null`, `update public.releases set apple_music_url = null`,
    `insert into public.releases (spotify_id, name, release_date, apple_music_id) values ('x', 'x', current_date, '1')`, `update public.discord_annual_posts set event_year = 1`,
  ]) await refused(MUSIC, sql)
  // Every function of the server, the members and the other bot. Called without the right arguments a function is refused before it could run.
  const routines = await s.q(`select p.oid::regprocedure::text as signature, n.nspname || '.' || quote_ident(p.proname) || '(' ||
      coalesce((select string_agg('null::' || format_type(t, null), ', ' order by o) from unnest(p.proargtypes) with ordinality a(t, o)), '') || ')' as call
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`)
  assert.ok(routines.length > 300)
  for (const role of [MUSIC, PRESALE]) for (const { signature, call } of routines) if (!FUNCTIONS[role].includes(signature)) await refused(role, `select ${call}`)
  assert.ok(tried.length > 1000)
})

test('a change made by a bot is the system\'s in the history, and a bot cannot put a member\'s name to it', async () => {
  for (const role of [MUSIC, PRESALE]) {
    await db.exec('begin')
    try {
      // No audited column is open to a bot, so one is opened for this transaction only.
      await db.exec(`grant select (id), update (artist_name) on public.artists to ${role}; create policy zz on public.artists to ${role} using (true); set local role ${role}`)
      await s.q(`select set_config('request.headers', $1, true)`, [JSON.stringify({ 'x-audit-actor': ACCESS.admin })])
      await s.q(`update public.artists set artist_name = 'Renamed' where id = 'b0000000-0000-4000-8000-000000000001'`)
      await db.exec('reset role')
      const [event] = await s.q('select actor_kind, actor_id, actor_name, actor_is_admin from private.audit_events order by id desc limit 1')
      assert.deepEqual(event, { actor_kind: 'system', actor_id: null, actor_name: null, actor_is_admin: false })
    } finally { await db.exec('rollback') }
  }
})

test('the migration takes a plain role that is there already, and refuses one with more rights', async () => {
  const older = new PGlite({ extensions })
  await older.exec(STUBS)
  for (const file of files.filter((name) => name < MIGRATION)) await older.exec(read(file))
  await older.exec('create role bot_music nologin noinherit')
  for (const [give, take] of [['alter role bot_music bypassrls', 'alter role bot_music nobypassrls'], ['alter role bot_music login', 'alter role bot_music nologin'],
    ['grant service_role to bot_music', 'revoke service_role from bot_music']]) {
    await older.exec(give)
    await assert.rejects(older.exec(read(MIGRATION)), { code: '42710' }, give)
    await older.exec(`rollback; ${take}`)
    assert.equal((await older.query(`select 1 from pg_roles where rolname = 'bot_presale'`)).rows.length, 0, 'a refusal leaves nothing behind')
  }
  await older.exec(read(MIGRATION))
  await older.close()
})

for (const [name, checks] of [['bot service contract', botContractChecks], ['presales', showPresaleChecks], ['Apple Music links of release messages', releaseLinkChecks]]) {
  test(`${name}: the full checks pass with every call of a bot made as its own role`, async () => {
    const own = await copy()
    const failed = []
    let passed = 0
    await checks(own, (title, fine, detail) => { if (fine) passed++; else failed.push(`${title}: ${detail ?? ''}`) }, BOT_ROLES)
    await own.close()
    assert.deepEqual(failed, [])
    assert.ok(passed > 5)
  })
}
