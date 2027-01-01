// Every migration that production does not have yet, applied to a database that holds rows. For each file: a failure at its end leaves no trace,
// the rows that were there stay exactly as they were, and a second run changes nothing. A new migration is covered without a line here, unless
// it changes existing rows on purpose (CHANGES) or a table this database has no row in (the check says which; add one to the seed).
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { ACCESS, seedAccessRoles } from '../helpers/database/access-roles.mjs'
import { ACTIVE_DIR } from '../helpers/database/migration-source.mjs'
import { STUBS } from '../helpers/database/supabase-stubs.mjs'

/** The newest migration production has. Moved forward with a release; while it is behind, more files are checked than needed. */
const RELEASED = '20270124000000_presale_reminders.sql'
/** Files that change rows which exist on purpose, with the tables they may change. */
const CHANGES = {
  // Announcements that were waiting are cancelled: from this file on they go out only when somebody asks.
  '20270125000400_announcements_on_request.sql': ['public.show_announcement_jobs'],
}

const files = readdirSync(ACTIVE_DIR).filter((name) => name.endsWith('.sql')).sort()
const read = (file) => readFileSync(join(ACTIVE_DIR, file), 'utf8').replaceAll('\r\n', '\n')
const id = (n) => `ed000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const spotify = (n) => String(n).padStart(22, '0')

async function seed(db) {
  await seedAccessRoles(db)
  const { admin, member, other } = ACCESS
  await db.exec(`
    insert into public.venues (id, name, city) values ('${id(1)}', 'Hall', 'City');
    insert into public.show_series (id, name, type) values ('${id(2)}', 'Festival', 'festival');
    insert into public.artists (id, artist_name, spotify_id, is_active, image_url) values ('${id(3)}', 'One', '${spotify(3)}', true, 'https://i.scdn.co/image/one'), ('${id(4)}', 'Two', null, false, null);
    insert into public.shows (id, title, date_time, time_local, venue, venue_id, city, series_id, lifecycle_status, lifecycle_changed_at, notes) values
      ('${id(10)}', 'Past', now() - interval '40 days', '20:00', 'Hall', '${id(1)}', 'City', '${id(2)}', null, null, null),
      ('${id(11)}', 'Coming', now() + interval '40 days', '20:00', 'Hall', '${id(1)}', 'City', null, null, null, 'Bring a coat'),
      ('${id(12)}', 'Cancelled', now() + interval '50 days', '20:00', 'Hall', null, 'City', null, 'cancelled', now(), null),
      ('${id(13)}', 'Postponed', now() + interval '60 days', '20:00', 'Hall', null, 'City', null, 'postponed', now(), null);
    insert into public.show_schedule_items (show_id, kind, label, starts_at, ends_at) select id, k, k, date_time, case when k = 'set' then date_time + interval '1 hour' end from public.shows cross join unnest(array['doors', 'set', 'other']) k;
    insert into public.rsvps (show_id, user_id, status) select s.id, u, 'going' from public.shows s cross join unnest(array['${member}', '${other}']::uuid[]) u;
    insert into public.rsvp_guests (show_id, user_id, guests) values ('${id(10)}', '${member}', 2);
    insert into public.companion_arrivals (show_id, user_id) values ('${id(10)}', '${member}');
    insert into public.show_costs (show_id, user_id, category, amount_minor, note) values ('${id(10)}', '${member}', 'ticket', 5000, 'Note');
    insert into public.merch_items (id, user_id, artist_name, name, show_id, notes) values ('${id(20)}', '${member}', 'One', 'Shirt', '${id(10)}', 'Note');
    insert into public.merch_item_images (merch_item_id, image_url) values ('${id(20)}', 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/merch/a.jpg');
    insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id, status) values ('${id(11)}', current_date + 40, now() + interval '1 day', 'one', '100000000000000001', '100000000000000002', 'pending'), ('${id(10)}', current_date - 40, now() - interval '50 days', 'two', '100000000000000001', '100000000000000002', 'sent');
    insert into public.presales (id, show_id, presale_type, starts_at, time_zone, provider, origin, created_by) select gen_random_uuid(), id, 'artist', now() + interval '5 days', 'America/New_York', 'Box office', 'app', '${admin}' from public.shows where id <> '${id(10)}';
    insert into public.presale_deliveries (presale_id, kind, scheduled_for, status, code, display_number) select id, 'announcement', now(), 'sent', null, null from public.presales union all select id, 'reminder', starts_at - interval '1 hour', 'pending', substr(md5(id::text), 1, 8), (row_number() over ())::int from public.presales;
    insert into public.releases (id, artist_id, spotify_id, name, release_type, release_date) values ('${id(30)}', '${id(3)}', '${spotify(30)}', 'Album', 'album', current_date - 3);
    insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id, release_id, status) values ('100000000000000001', '100000000000000002', '${spotify(30)}', '${id(30)}', 'sent');
    insert into public.music_references (kind, spotify_id, name, artists) values ('track', '${spotify(40)}', 'Song', 'One');
    insert into public.member_goals (user_id, kind, target, period_kind) values ('${member}', 'shows', 50, 'lifetime');
    insert into private.artist_picture_checks (artist_id, checked_at) values ('${id(3)}', now() - interval '3 days');
    insert into private.account_deletions (user_id, by_member, due_at) values ('${other}', true, now() + interval '20 days');
    insert into private.account_consolidations (canonical_user_id, secondary_sha256, ownership_basis, counts) values ('${member}', repeat('a', 64), 'signed_in_to_both', '{}');`)
}

/** Every row of every table, by table. `only`: the columns to read, so that a new column does not count as a change of a row. */
async function rows(db, only = null) {
  const columns = only ?? Object.fromEntries((await db.query(`select format('%I.%I', n.nspname, c.relname) as name, array_agg(a.attname::text order by a.attname) as columns
    from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relkind = 'r' and n.nspname in ('public', 'private', 'auth') group by 1`)).rows.map((t) => [t.name, t.columns]))
  const names = Object.keys(columns).sort(), found = {}
  const there = new Set((await db.query(`select format('%I.%I', table_schema, table_name) || '.' || column_name as c from information_schema.columns`)).rows.map((r) => r.c))
  for (const name of names) {
    const kept = columns[name].filter((column) => there.has(`${name}.${column}`))
    found[name] = kept.length < columns[name].length ? { lost: columns[name].filter((column) => !kept.includes(column)) }
      : (await db.query(`select count(*)::int as n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as hash from (select ${kept.map((c) => `"${c}"`).join(', ')} from ${name}) x`)).rows[0]
  }
  return { columns, found }
}
/** The definition of everything in the application's schemas: tables, constraints, indexes, policies, triggers, functions and who may use them. */
const definition = async (db) => (await db.query(`select md5(string_agg(x, '|' order by x)) as hash from (
  select format('%s %s %s %s %s', c.oid::regclass, c.relrowsecurity, c.relacl, a.attname, format_type(a.atttypid, a.atttypmod) || a.attnotnull || coalesce(a.attacl::text, '') || coalesce(pg_get_expr(d.adbin, d.adrelid), '')) as x
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace)
  union all select conrelid::regclass || conname || pg_get_constraintdef(oid) from pg_constraint where connamespace in ('public'::regnamespace, 'private'::regnamespace)
  union all select indexdef from pg_indexes where schemaname in ('public', 'private')
  union all select p::text from pg_policies p
  union all select pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
  union all select pg_get_functiondef(oid) || coalesce(proacl::text, '') || coalesce(obj_description(oid, 'pg_proc'), '') from pg_proc where prokind <> 'a' and pronamespace in ('public'::regnamespace, 'private'::regnamespace)) s`)).rows[0].hash
const differing = (a, b) => Object.keys(a).filter((name) => JSON.stringify(a[name]) !== JSON.stringify(b[name]))
/** The existing tables a file names outside its functions: what it alters, fills or guards. */
function touched(sql) {
  const outside = sql.replace(/--.*/g, '').replace(/\bas\s+\$(\w*)\$[\s\S]*?\$\1\$/gi, '')
  return [...new Set([...outside.matchAll(/\b(?:alter table(?: if exists)?|update|delete from|insert into|on)\s+(?:only\s+)?((?:public|private)\.\w+)(?=[\s(;,])/gi)].map((m) => m[1]))]
}

async function populated() {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
  await db.exec(STUBS)
  for (const file of files.filter((name) => name <= RELEASED)) await db.exec(read(file))
  await seed(db)
  return db
}
const failing = (sql) => { const at = sql.lastIndexOf('\ncommit;'); return `${sql.slice(0, at)}\nselect 1 / 0;${sql.slice(at)}` }
/** One transaction holds the whole file: psql commits whatever stands before or after it on its own. */
const inOneTransaction = (sql) => { const bare = sql.replace(/--.*/g, '').trim(); return /^begin;\n[\s\S]*\ncommit;$/.test(bare) && bare.match(/^(begin|commit|rollback);/gm).length === 2 }

/** Applies one file three ways and says what was wrong with it. */
async function problems(db, file, sql = read(file)) {
  if (!inOneTransaction(sql)) return ['does not run as one transaction']
  const wrong = [], before = await rows(db), was = await definition(db)
  const empty = touched(sql).filter((name) => before.found[name]?.n === 0)
  if (empty.length) wrong.push(`no row to try it on in ${empty.join(', ')}`)
  await assert.rejects(db.exec(failing(sql)), /division by zero/, file)
  await db.exec('rollback')
  if (await definition(db) !== was || differing(before.found, (await rows(db)).found).length) wrong.push('a failure at its end leaves something behind')
  await db.exec(sql)
  const changed = differing(before.found, (await rows(db, before.columns)).found).filter((name) => !(CHANGES[file] ?? []).includes(name))
  if (changed.length) wrong.push(`changes existing rows of ${changed.join(', ')}`)
  const applied = await rows(db), is = await definition(db)
  const refused = await db.exec(sql).then(() => false, () => true)
  if (refused) await db.exec('rollback')
  if (await definition(db) !== is || differing(applied.found, (await rows(db)).found).length) wrong.push(`a second run ${refused ? 'is refused, but leaves something behind' : 'changes something'}`)
  return wrong
}

test('a migration that production does not have yet keeps every existing row, leaves nothing after a failure and can be run twice', async () => {
  const db = await populated(), found = {}
  for (const file of files.filter((name) => name > RELEASED)) { const wrong = await problems(db, file); if (wrong.length) found[file] = wrong }
  assert.deepEqual(found, {})
  await db.close()
})

test('the check is not blind: lost rows, a half-applied file and a table without rows are found', async () => {
  const db = await populated()
  assert.deepEqual(await problems(db, 'a', "begin;\nupdate private.artist_picture_checks set checked_at = 'epoch';\ncommit;\n"), ['changes existing rows of private.artist_picture_checks'])
  assert.deepEqual(await problems(db, 'b', 'begin;\nalter table public.shows add column zz int default 1;\ncommit;\n'), [])
  assert.deepEqual(await problems(db, 'c', 'begin;\nalter table public.shows drop column zz;\ncommit;\n'), ['changes existing rows of public.shows'])
  assert.deepEqual(await problems(db, 'd', 'create table public.zz_half (id int);\nbegin;\nselect 1;\ncommit;\n'), ['does not run as one transaction'])
  assert.deepEqual(await problems(db, 'e', 'begin;\nalter table public.artist_popularity add column zz int;\ncommit;\n'), ['no row to try it on in public.artist_popularity'])
  await db.close()
})
