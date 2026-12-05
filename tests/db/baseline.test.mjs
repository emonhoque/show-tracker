// Canonical database test. Builds the V2 database from supabase/migrations (the single baseline, then any roll-forward files in order) in PGlite
// (Postgres 17 in WASM) with stubbed Supabase roles and auth schema, then exercises the access model, the
// registration policy and the auth triggers as the real API roles. Synthetic data only.
// A LOCAL SIMULATION: real GoTrue and PostgREST behaviour is covered by `npm run test:auth`, and neither
// replaces verification on a hosted project.
//
// Usage: npm test   (or: node tests/db/baseline.test.mjs [migrations-dir])
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const dir = process.argv[2] ?? new URL('../../supabase/migrations/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const db = new PGlite({ extensions: { pgcrypto, uuid_ossp } })
let pass = 0, fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  PASS', name) } else { fail++; console.log('  FAIL', name, detail) }
}
const q = async (sql, params) => (await db.query(sql, params)).rows
const expectError = async (name, sql, re) => {
  try { await db.exec(sql); ok(name, false, '(no error)') }
  catch (e) { ok(name, re ? re.test(e.message) : true, e.message) }
}

const ALEX = '00000000-0000-0000-0000-00000000000a'
const BOB = '00000000-0000-0000-0000-00000000000b'
const MAL = '00000000-0000-0000-0000-00000000000c'
const ADMIN = '00000000-0000-0000-0000-0000000000ad'
const S1 = '10000000-0000-0000-0000-000000000001'
const S2 = '10000000-0000-0000-0000-000000000002'
const A1 = '20000000-0000-0000-0000-000000000001'
const sha = (t) => createHash('sha256').update(t).digest('hex')
const STORE = 'dorosdstv5ifoevu'
const blob = (path) => `https://${STORE}.public.blob.vercel-storage.com/${path}`

// --- Supabase stubs --------------------------------------------------------
const STUBS = `
  create role anon nologin; create role authenticated nologin;
  create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
  create schema extensions; create schema auth;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, last_sign_in_at timestamptz,
    raw_app_meta_data jsonb default '{}'::jsonb,
    raw_user_meta_data jsonb default '{}'::jsonb, is_anonymous boolean default false);
  create table auth.identities (
    provider text not null, provider_id text not null,
    user_id uuid not null references auth.users (id), identity_data jsonb not null,
    primary key (provider, provider_id)
  );
  grant select, insert, update on auth.users, auth.identities to supabase_auth_admin;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema auth, extensions, public to anon, authenticated, service_role, supabase_auth_admin;
  grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
`
await db.exec(STUBS)

// --- 1. Canonical initialization ---------------------------------------------
console.log('Canonical initialization')
const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort()
ok('the V2 baseline is the first migration, followed only by timestamped roll-forward files',
  /^20261205000000_v2_baseline\.sql$/.test(files[0]) && files.slice(1).every(f => /^\d{14}_[a-z0-9_]+\.sql$/.test(f) && f > files[0]), files.join())
for (const file of files) {
  try { await db.exec(readFileSync(join(dir, file), 'utf8')); ok(`apply ${file} to ${file === files[0] ? 'an empty' : 'the'} database`, true) }
  catch (e) { ok(`apply ${file} to ${file === files[0] ? 'an empty' : 'the'} database`, false, e.message); throw e }
}

// Rows as a V1 import leaves them: identity is a display-name string, user_id is still NULL.
await db.exec(`
  insert into public.shows (id, title, date_time, venue, time_local) values
    ('${S1}', 'Show One', now() - interval '30 days', 'Venue A', '20:00'),
    ('${S2}', 'Show Two', now() + interval '30 days', 'Venue B', '21:00');
  insert into public.artists (id, artist_name, spotify_id) values ('${A1}', 'Artist', 'sp1');
  insert into public.rsvps (show_id, name, status) values
    ('${S1}', 'Alex', 'going'), ('${S1}', 'alex', 'maybe'),
    ('${S2}', 'Alex', 'going'), ('${S1}', 'Sam', 'going');
  insert into public.show_costs (show_id, legacy_user_name, category, amount_minor) values
    ('${S1}', 'Alex', 'ticket', 5000), ('${S1}', 'Sam', 'ticket', 7000);
  insert into public.user_badges (legacy_user_name, badge_key) values
    ('Alex', 'first_show'), ('alex', 'first_show'), ('Sam', 'first_show');
  insert into public.merch_items (legacy_user_name, artist_name, name) values ('Alex', 'Artist', 'Shirt');
  insert into public.user_artists (legacy_user_name, artist_id) values ('Alex', '${A1}'), ('alex', '${A1}');
  insert into public.secret_badge_definitions (key, spotify_id, name, description)
    values ('secret1', 'sp-secret', 'Secret', 'Hidden');
`)
ok('auto_follow trigger fired', (await q('select count(*)::int c from discord_artist_follows'))[0].c === 1)

console.log('Schema and security invariants')
ok('18 application tables + 5 V2 identity tables + 2 ticket tables (Phase 4A) in public', (await q(`select count(*)::int c from information_schema.tables where table_schema='public'`))[0].c === 25)
ok('dead V1 functions absent', (await q(`select count(*)::int c from pg_proc where proname in ('get_past_shows','get_upcoming_shows','get_show_rsvps','get_user_rsvp')`))[0].c === 0)
ok('RLS enabled on every public and private table', (await q(`select count(*)::int c from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','private') and c.relkind='r' and not c.relrowsecurity`))[0].c === 0)
ok('anon holds no table privilege anywhere in public or private', (await q(`select count(*)::int c from information_schema.role_table_grants where grantee='anon' and table_schema in ('public','private')`))[0].c === 0)
ok('no API role holds TRUNCATE, REFERENCES or TRIGGER', (await q(`select count(*)::int c from information_schema.role_table_grants where grantee in ('anon','authenticated','public') and privilege_type in ('TRUNCATE','REFERENCES','TRIGGER') and table_schema in ('public','private')`))[0].c === 0)
ok('every SECURITY DEFINER function pins an empty search_path', (await q(`select count(*)::int c from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prosecdef and not coalesce(p.proconfig @> array['search_path=""'], false)`))[0].c === 0)
ok('no private function is executable by anon or PUBLIC', (await q(`select count(*)::int c from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('public', p.oid, 'execute'))`))[0].c === 0)
ok('the Before User Created hook is executable only by supabase_auth_admin', (await q(`select has_function_privilege('supabase_auth_admin','public.hook_before_user_created(jsonb)','execute') a,
  has_function_privilege('authenticated','public.hook_before_user_created(jsonb)','execute') b,
  has_function_privilege('anon','public.hook_before_user_created(jsonb)','execute') c,
  has_function_privilege('service_role','public.hook_before_user_created(jsonb)','execute') d`))[0].a === true &&
  (await q(`select has_function_privilege('authenticated','public.hook_before_user_created(jsonb)','execute') b`))[0].b === false)
ok('registration policy starts invite-only at revision 0 with no audit rows', JSON.stringify(await q('select mode, revision from private.registration_policy')) === '[{"mode":"invite_only","revision":0}]' &&
  (await q('select count(*)::int c from private.registration_policy_audit'))[0].c === 0)
ok('only the profile constraint for avatars, and it is the trusted-host check', JSON.stringify(await q(`select conname, convalidated from pg_constraint where conrelid='public.profiles'::regclass and conname like 'profiles_avatar_url%'`)) === '[{"conname":"profiles_avatar_url_trusted","convalidated":true}]')

console.log('Legacy identity register')
ok('legacy identities are registered by the explicit seed (Alex, alex, Sam)', (await q('select private.seed_legacy_identities() n'))[0].n === 3 && (await q('select count(*)::int c from legacy_identities'))[0].c === 3)
ok('seed is idempotent', (await q('select private.seed_legacy_identities() n'))[0].n === 0)
ok('legacy values preserved', (await q(`select count(*)::int c from show_costs where legacy_user_name in ('Alex','Sam')`))[0].c === 2)
await expectError('a row with neither a legacy name nor an owner is refused', `insert into show_costs (show_id, category, amount_minor) values ('${S1}', 'ticket', 100)`, /show_costs_identity_present/)

console.log('Invitation constraints')
await db.exec(`
  insert into public.invitations (email, token_hash, expires_at) values
    ('alex@example.com', '${sha('tok-alex')}', now() + interval '7 days'),
    ('bob@example.com',  '${sha('tok-bob')}',  now() + interval '7 days'),
    ('admin@example.com','${sha('tok-admin')}',now() + interval '7 days');
`)
await expectError('duplicate open invitation blocked', `insert into public.invitations (email, token_hash, expires_at) values ('alex@example.com', '${sha('x')}', now() + interval '1 day')`, /invitations_one_open_per_email/)
await expectError('invitation > 30 days rejected', `insert into public.invitations (email, token_hash, expires_at) values ('z@example.com', '${sha('z')}', now() + interval '31 days')`, /invitations_expiry_window/)

console.log('auth.users triggers')
await db.exec(`
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
    ('${ALEX}', 'alex@example.com', '{"provider":"email"}', '{"invite_token":"tok-alex","display_name":"Alex"}'),
    ('${BOB}', 'bob@example.com', '{"provider":"google"}', '{"full_name":"Bob B","email_verified":true}'),
    ('${ADMIN}', 'admin@example.com', '{"provider":"google"}', '{"email_verified":true}');
  -- An account that exists in auth without a profile (for example, created while the registration triggers were
  -- bypassed). It must have no access to any application data.
  set session_replication_role = replica;
  insert into auth.users (id, email) values ('${MAL}', 'mallory@example.com');
  set session_replication_role = origin;
`)
ok('invite token never persisted', (await q(`select count(*)::int c from auth.users where raw_user_meta_data ? 'invite_token'`))[0].c === 0)
ok('invitation consumed (single use)', (await q(`select used_by from invitations where email='alex@example.com'`))[0].used_by === ALEX)
ok('profiles created for invited users only', (await q('select count(*)::int c from profiles'))[0].c === 3)
ok('no profile for the profile-less account', (await q(`select count(*)::int c from profiles where id='${MAL}'`))[0].c === 0)
ok('profile display name from metadata', (await q(`select display_name from profiles where id='${BOB}'`))[0].display_name === 'Bob B')
ok('profile starts with no theme and system appearance', JSON.stringify(await q(`select theme_id, appearance_mode, avatar_url from profiles where id='${BOB}'`)) === '[{"theme_id":null,"appearance_mode":"system","avatar_url":null}]')
await db.exec(`insert into app_admins (user_id) values ('${ADMIN}')`)

console.log('Legacy claims')
await db.exec(`
  insert into invitation_legacy_identities (invitation_id, legacy_identity_id)
  select i.id, li.id from invitations i, legacy_identities li
  where i.email = 'alex@example.com' and li.legacy_name in ('Alex', 'alex');
  insert into invitation_legacy_identities (invitation_id, legacy_identity_id)
  select i.id, li.id from invitations i, legacy_identities li
  where i.email = 'bob@example.com' and li.legacy_name = 'Sam';
`)
ok('unverified email cannot claim', (await q(`select private.apply_legacy_claims('${ALEX}') r`))[0].r.status === 'email_not_verified')
await db.exec(`update auth.users set email_confirmed_at = now()`)
const r1 = (await q(`select private.apply_legacy_claims('${ALEX}') r`))[0].r
ok('claim attaches records', r1.identities_newly_claimed === 2 && r1.attached.rsvps === 2 && r1.attached.show_costs === 1 && r1.attached.user_badges === 1 && r1.attached.merch_items === 1 && r1.attached.user_artists === 1, JSON.stringify(r1))
ok('duplicates left unattached, not deleted', r1.unattached_duplicates === 3, JSON.stringify(r1))
const r2 = (await q(`select private.apply_legacy_claims('${ALEX}') r`))[0].r
ok('claim retry is idempotent', r2.identities_newly_claimed === 0 && r2.attached.rsvps === 0, JSON.stringify(r2))
ok('legacy names kept on claimed rows', (await q(`select count(*)::int c from rsvps where user_id='${ALEX}' and name is not null`))[0].c === 2)
await q(`select private.apply_legacy_claims('${BOB}')`)
// Admin mistakenly maps Sam to Alex too -> must not be reassigned
await db.exec(`insert into invitation_legacy_identities (invitation_id, legacy_identity_id)
  select i.id, li.id from invitations i, legacy_identities li where i.email='alex@example.com' and li.legacy_name='Sam'`)
const r3 = (await q(`select private.apply_legacy_claims('${ALEX}') r`))[0].r
ok('identity claimed by another account is not reassigned', r3.conflicting_identities.includes('Sam') && (await q(`select user_id from legacy_identities where legacy_name='Sam'`))[0].user_id === BOB, JSON.stringify(r3))
ok('uninvited account claims nothing', (await q(`select private.apply_legacy_claims('${MAL}') r`))[0].r.identities_owned === 0)

console.log('Discord sync compatibility')
await db.exec(`
  insert into discord_user_mapping (discord_user_id, user_name, discord_username) values ('d1', 'Sam', 'samd');
  insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ('${S2}', 'd1', 'g', 'maybe');
  update discord_rsvps set status = 'going' where discord_user_id = 'd1';
`)
ok('Discord RSVP upserts by (show_id, name)', (await q(`select status from rsvps where show_id='${S2}' and name='Sam'`))[0]?.status === 'going')

const ownedRecords = async (userId) => {
  const snapshot = {}
  for (const table of ['rsvps', 'show_costs', 'merch_items', 'user_badges', 'legacy_identities', 'app_admins']) {
    snapshot[table] = await q(`select * from public.${table} where user_id = '${userId}' order by 1`)
  }
  return JSON.stringify(snapshot)
}

// --- 2. RLS as API roles -------------------------------------------------------
const as = async (role, sub, fn) => {
  await db.exec(`set role ${role}`)
  await db.exec(`select set_config('request.jwt.claim.sub', '${sub ?? ''}', false), set_config('request.jwt.claims', '${sub ? JSON.stringify({ sub, role }) : '{}'}', false)`)
  try { return await fn() } finally { await db.exec('reset role') }
}
console.log('RLS / grants: anon')
await as('anon', null, async () => {
  await expectError('anon cannot read shows', 'select * from public.shows', /permission denied/)
  await expectError('anon cannot read profiles', 'select * from public.profiles', /permission denied/)
  await expectError('anon cannot call claim', 'select public.claim_my_legacy_identities()', /permission denied/)
  await expectError('anon cannot call hook', `select public.hook_before_user_created('{}'::jsonb)`, /permission denied/)
})
// B-22: a member's earned secret badge, with the metadata the evaluator stores for it.
await db.exec(`insert into public.user_badges (user_id, badge_key, metadata) values
  ('${BOB}', 'secret_fixture', '{"artist_name":"Fixture Artist","spotify_id":"sp-secret"}'::jsonb)`)
// B-43: another member's expense, which Alex must never be able to see, edit or delete.
await db.exec(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ('${S2}', '${BOB}', 'ticket', 777)`)
console.log('RLS / grants: member (Alex)')
await as('authenticated', ALEX, async () => {
  ok('member reads shows', (await q('select count(*)::int c from shows'))[0].c === 2)
  ok('member sees all community RSVPs incl. unclaimed legacy', (await q('select count(*)::int c from rsvps'))[0].c === 5)
  ok('member sees only own expenses', (await q('select count(*)::int c from show_costs'))[0].c === 1)
  ok('member sees only own merch', (await q('select count(*)::int c from merch_items'))[0].c === 1)
  ok('member reads profiles', (await q('select count(*)::int c from profiles'))[0].c === 3)
  ok('member reads only their own badge rows (B-22)', JSON.stringify(await q('select user_id, badge_key from user_badges')) === `[{"user_id":"${ALEX}","badge_key":"first_show"}]`)
  ok("member cannot read another member's secret badge key or metadata (B-22)", (await q(`select count(*)::int c from user_badges where user_id = '${BOB}' or badge_key like 'secret%' or metadata is not null`))[0].c === 0)
  ok('member cannot read unclaimed legacy badge rows (B-22)', (await q('select count(*)::int c from user_badges where user_id is null'))[0].c === 0)
  await expectError('member cannot write badges', `insert into user_badges (user_id, badge_key) values ('${ALEX}', 'shows_5')`, /permission denied/)
  await expectError('secret badge definitions hidden', 'select * from public.secret_badge_definitions', /permission denied/)
  await expectError('invitations hidden', 'select * from public.invitations', /permission denied/)
  await expectError('legacy identities hidden', 'select * from public.legacy_identities', /permission denied/)
  await expectError('discord tables hidden', 'select * from public.discord_rsvps', /permission denied/)
  await expectError('cannot RSVP as another user', `insert into rsvps (show_id, user_id, status) values ('${S2}', '${BOB}', 'going')`, /row-level security/)
  await expectError('one RSVP per show per user', `insert into rsvps (show_id, user_id, status) values ('${S2}', '${ALEX}', 'maybe')`, /rsvps_show_id_user_id_key/)
  await expectError('cannot write legacy name column', `insert into rsvps (show_id, name, user_id, status) values ('${S2}', 'Bob', '${ALEX}', 'going')`, /permission denied/)
  await expectError('cannot reassign RSVP owner', `update rsvps set user_id = '${BOB}' where user_id = '${ALEX}'`, /permission denied/)
  await db.exec(`update rsvps set status = 'maybe' where show_id = '${S2}'`)
  ok('can update only own RSVP', (await q(`select count(*)::int c from rsvps where show_id='${S2}' and status='maybe'`))[0].c === 1)
  await db.exec(`insert into show_costs (show_id, user_id, category, amount_minor) values ('${S2}', '${ALEX}', 'travel', 1200)`)
  await expectError('cannot add expense for another user', `insert into show_costs (show_id, user_id, category, amount_minor) values ('${S2}', '${BOB}', 'travel', 1)`, /row-level security/)
  // B-43: expenses depend on ownership and membership only, never on an RSVP or attendance.
  await db.exec(`insert into shows (title, date_time, venue, time_local) values ('Expense only', now() - interval '1 day', 'V', '19:00')`)
  const expenseOnly = (await q(`select id from shows where title = 'Expense only'`))[0].id
  await db.exec(`insert into show_costs (show_id, user_id, category, amount_minor) values ('${expenseOnly}', '${ALEX}', 'ticket', 4500)`)
  ok('member can record an expense for a show with no RSVP', (await q(`select count(*)::int c from show_costs where show_id = '${expenseOnly}'`))[0].c === 1)
  await db.exec(`update show_costs set amount_minor = 5000 where show_id = '${expenseOnly}'`)
  ok('member can edit that expense', (await q(`select amount_minor from show_costs where show_id = '${expenseOnly}'`))[0].amount_minor === 5000)
  await db.exec(`insert into rsvps (show_id, user_id, status) values ('${expenseOnly}', '${ALEX}', 'going')`)
  await db.exec(`delete from rsvps where show_id = '${expenseOnly}' and user_id = '${ALEX}'`)
  ok('removing the RSVP (attendance) leaves the expense readable', (await q(`select count(*)::int c from show_costs where show_id = '${expenseOnly}'`))[0].c === 1)
  await db.exec(`delete from show_costs where show_id = '${expenseOnly}'`)
  ok('member can delete that expense with no RSVP', (await q(`select count(*)::int c from show_costs where show_id = '${expenseOnly}'`))[0].c === 0)
  ok("another member's expense is invisible to edit or delete", (await q(`update show_costs set amount_minor = 1 where user_id = '${BOB}' returning id`)).length === 0
    && (await q(`delete from show_costs where user_id = '${BOB}' returning id`)).length === 0)
  await db.exec(`insert into shows (title, date_time, venue, time_local) values ('New', now(), 'V', '19:00')`)
  ok('member can create show', (await q(`select count(*)::int c from shows where title='New'`))[0].c === 1)
  await db.exec(`delete from shows where title = 'New'`)
  ok('non-admin delete affects 0 rows', (await q(`select count(*)::int c from shows where title='New'`))[0].c === 1)
  await db.exec(`update profiles set display_name = 'Alex V2' where id = '${BOB}'`)
  ok('cannot edit another profile', (await q(`select display_name from profiles where id='${BOB}'`))[0].display_name === 'Bob B')
  ok('claim RPC callable by member', (await q('select public.claim_my_legacy_identities() r'))[0].r.status === 'ok')
  await expectError('admin RPC denied to member', `select public.admin_apply_legacy_claims('${ALEX}')`, /permission denied/)
  await expectError('cannot follow artist as another user', `insert into user_artists (user_id, artist_id) values ('${BOB}', '${A1}')`, /row-level security/)
})
console.log('RLS / grants: admin, profile-less account, service role')
await as('authenticated', ADMIN, async () => {
  await db.exec(`delete from shows where title = 'New'`)
  ok('admin can delete show', (await q(`select count(*)::int c from shows where title='New'`))[0].c === 0)
})
await as('authenticated', BOB, async () => {
  ok('each member reads only their own badge rows, secret metadata included (B-22)',
    JSON.stringify(await q('select user_id, badge_key from user_badges order by badge_key')) === `[{"user_id":"${BOB}","badge_key":"first_show"},{"user_id":"${BOB}","badge_key":"secret_fixture"}]`)
})
await as('authenticated', MAL, async () => {
  ok('profile-less account sees no badges (B-22)', (await q('select count(*)::int c from user_badges'))[0].c === 0)
  ok('profile-less account sees no shows', (await q('select count(*)::int c from shows'))[0].c === 0)
  ok('profile-less account sees no RSVPs', (await q('select count(*)::int c from rsvps'))[0].c === 0)
  await expectError('profile-less account cannot insert show', `insert into shows (title, date_time, venue, time_local) values ('X', now(), 'V', '19:00')`, /row-level security/)
})
await as('service_role', null, async () => {
  ok("another member's expenses were not changed by a member (B-43)", (await q(`select sum(amount_minor)::int s, count(*)::int c from show_costs where user_id = '${BOB}'`))[0].s === 7777)
  ok('service_role still reads every badge row (B-22)', (await q('select count(*)::int c from user_badges'))[0].c === 4)
  ok('service_role reads secret badges', (await q('select count(*)::int c from secret_badge_definitions'))[0].c === 1)
  await q("insert into artists (artist_name, spotify_id) values ('Guard Test Artist', 'guardtest000000000000x')")
  const f = await q("select guild_id, channel_id from discord_artist_follows df join artists a on a.id = df.artist_id where a.spotify_id = 'guardtest000000000000x'")
  ok('artist insert auto-follow has NULL guild/channel (no production IDs)', f.length === 1 && f[0].guild_id === null && f[0].channel_id === null)
})

console.log('Profile editing and preferences')
const beforeRename = await ownedRecords(ALEX)
await as('authenticated', ALEX, async () => {
  const edited = await q(`update profiles set display_name = 'dj Fixture', avatar_url = '${blob('avatars/h/1.webp')}'
    where id = '${ALEX}' returning id, display_name, avatar_url`)
  ok('member can save their own name and avatar together',
    edited[0]?.id === ALEX && edited[0]?.display_name === 'dj Fixture' && edited[0]?.avatar_url === blob('avatars/h/1.webp'))
})
ok('renaming leaves UUID ownership, legacy mappings, and admin membership intact', beforeRename === await ownedRecords(ALEX))
await as('authenticated', ALEX, async () => {
  const saved = await q(`update profiles set theme_id = 'afterglow', appearance_mode = 'dark'
    where id = '${ALEX}' returning theme_id, appearance_mode`)
  ok('member can update both preferences on own profile', saved[0]?.theme_id === 'afterglow' && saved[0]?.appearance_mode === 'dark')
  ok('member cannot change another profile’s preferences', (await q(`update profiles set appearance_mode = 'light' where id = '${BOB}' returning id`)).length === 0)
  await expectError('member still cannot write profile ID', `update profiles set id = id where id = '${ALEX}'`, /permission denied/)
  await expectError('malformed preference theme ID rejected', `update profiles set theme_id = 'not valid' where id = '${ALEX}'`, /profiles_theme_id_format/)
  await expectError('invalid preference appearance rejected', `update profiles set appearance_mode = 'auto' where id = '${ALEX}'`, /profiles_appearance_mode_check/)
})
await as('authenticated', MAL, async () => {
  ok('non-member cannot read profile preferences', (await q('select theme_id from profiles')).length === 0)
  ok('non-member cannot write profile preferences', (await q("update profiles set appearance_mode = 'light' returning id")).length === 0)
})
await as('anon', null, async () => {
  await expectError('anon cannot read profile preferences', 'select theme_id from profiles', /permission denied/)
  await expectError('anon cannot write profile preferences', "update profiles set appearance_mode = 'light'", /permission denied/)
})

// --- 3. Registration policy ----------------------------------------------------
console.log('Registration policy and Discord Auth')
const ownedBefore = await ownedRecords(ALEX)
const hook = async (user) => (await q('select public.hook_before_user_created($1::jsonb) r', [JSON.stringify({ metadata: {}, user })]))[0].r
const u = (email, provider, meta = {}, anon = false) => ({ email, app_metadata: { provider, providers: [provider] }, user_metadata: meta, is_anonymous: anon })
const providers = ['email', 'google', 'discord']
const adminMode = (mode, revision) => as('authenticated', ADMIN, async () =>
  (await q('select public.set_registration_mode($1, $2) r', [mode, revision]))[0].r)
const account = (email, provider, metadata = {}, anonymous = false) => u(email, provider,
  { ...(provider === 'email' ? {} : { email_verified: true }), ...metadata }, anonymous)
const callHook = (user) => as('supabase_auth_admin', null, () => hook(user))
const insertUser = async (user) => (await q(`
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, is_anonymous)
  values (gen_random_uuid(), $1, $2::jsonb, $3::jsonb, $4) returning id
`, [user.email, JSON.stringify(user.app_metadata), JSON.stringify(user.user_metadata), user.is_anonymous]))[0].id
const reject = async (name, user, message) => {
  const response = await callHook(user)
  ok(`${name}: hook rejects`, response.error?.http_code === 403 && message.test(response.error.message), response)
  try {
    await as('supabase_auth_admin', null, () => insertUser(user))
    ok(`${name}: insert rejects`, false, 'Unexpected account creation')
  } catch (error) {
    ok(`${name}: insert rejects`, message.test(error.message), error.message)
  }
}
const createInvite = async (email, token, state) => {
  await q(`insert into invitations (email, token_hash, created_at, expires_at, revoked_at)
    values ($1, $2, now() - interval '2 days', now() + $3::interval,
      case when $4 then now() else null end)`,
  [email, sha(token), state === 'expired' ? '-1 day' : '7 days', state === 'revoked'])
}

await as('anon', null, async () => {
  ok('anonymous UI can read only the initial mode', (await q('select public.get_registration_mode() mode'))[0].mode === 'invite_only')
  await expectError('anon cannot read settings attribution', 'select public.get_registration_settings()', /permission denied/)
  await expectError('anon cannot update registration', "select public.set_registration_mode('open', 0)", /permission denied/)
  await expectError('anon cannot list members', 'select public.list_registration_members(0)', /permission denied/)
})
await as('authenticated', ALEX, async () => {
  await expectError('member cannot call policy setter', "select public.set_registration_mode('open', 0)", /Administrator access required/)
  await expectError('member cannot read settings attribution', 'select public.get_registration_settings()', /Administrator access required/)
  await expectError('member cannot list members', 'select public.list_registration_members(0)', /Administrator access required/)
  await expectError('member cannot update policy table directly', "update private.registration_policy set mode = 'open'", /permission denied/)
})
await as('authenticated', ADMIN, async () => {
  await expectError('admin must use audited setter', "update private.registration_policy set mode = 'open'", /permission denied/)
  await expectError('admin cannot save an invalid mode', "select public.set_registration_mode('invalid', 0)", /Invalid registration mode/)
})

for (const provider of providers) {
  const email = `invite-${provider}@example.test`
  const inviteToken = `test-token-${provider}`
  const meta = provider === 'email' ? { invite_token: inviteToken } : {}
  await createInvite(email, inviteToken)
  await reject(`${provider} uninvited`, account(`uninvited-${provider}@example.test`, provider, meta), /valid invitation/)
  for (const state of ['expired', 'revoked']) {
    const deniedEmail = `${state}-${provider}@example.test`
    const deniedToken = `${state}-token-${provider}`
    await createInvite(deniedEmail, deniedToken, state)
    await reject(`${provider} ${state}`, account(deniedEmail, provider, { invite_token: deniedToken }), /valid invitation/)
  }
  if (provider === 'email') {
    await reject('invalid token on invited email', account(email, provider, { invite_token: 'invalid' }), /valid invitation/)
    await reject('missing token on invited email', account(email, provider), /valid invitation/)
  }
  const signup = account(email.toUpperCase(), provider, meta)
  ok(`${provider} invited: hook allows`, !(await callHook(signup)).error)
  const id = await as('supabase_auth_admin', null, () => insertUser(signup))
  const state = (await q(`
    select i.used_by, p.id as profile, u.raw_user_meta_data ? 'invite_token' as has_token
    from invitations i join profiles p on p.id = i.used_by join auth.users u on u.id = p.id where i.email = $1
  `, [email]))[0]
  ok(`${provider} invited: profile created and invitation consumed once`,
    state?.used_by === id && state?.profile === id && !state?.has_token)
  await reject(`${provider} consumed invitation`, signup, /valid invitation/)
}

const open = await adminMode('open', 0)
ok('open mode returns new revision and administrator attribution', open.mode === 'open' &&
  open.revision === 1 && open.changed_by_name === (await q('select display_name from profiles where id = $1', [ADMIN]))[0].display_name)
ok('no-op save does not add a policy revision', (await adminMode('open', 1)).revision === 1)
await as('authenticated', ADMIN, () =>
  expectError('stale administrator cannot overwrite newer mode', "select public.set_registration_mode('closed', 0)", /settings changed/))
await reject('anonymous account during open registration', account('anon@example.test', 'email', {}, true), /method is unavailable/)
await reject('unsupported provider during open registration', account('other@example.test', 'github'), /method is unavailable/)
for (const provider of ['google', 'discord']) {
  const email = `verified-${provider}@example.test`
  await reject(`${provider} unverified email`, account(email, provider, { email_verified: false }), /verified email/)
  await reject(`${provider} missing verification claim`, u(email, provider), /verified email/)
  await reject(`${provider} string verification claim`, account(email, provider, { email_verified: 'true' }), /verified email/)
  await reject(`${provider} missing email`, account(null, provider), /verified email/)
  await reject(`${provider} malformed email`, account('broken@', provider), /verified email/)
}

const legacyEmail = 'legacy-open@example.test'
await createInvite(legacyEmail, 'legacy-token')
await q("insert into legacy_identities (legacy_name) values ('Unclaimed Fixture')")
await q(`insert into invitation_legacy_identities (invitation_id, legacy_identity_id)
  select i.id, l.id from invitations i, legacy_identities l where i.email = $1 and l.legacy_name = 'Unclaimed Fixture'`, [legacyEmail])
for (const provider of providers) {
  const signup = account(`open-${provider}@example.test`, provider, { admin: true })
  ok(`${provider} uninvited in open mode: hook allows`, !(await callHook(signup)).error)
  const id = await as('supabase_auth_admin', null, () => insertUser(signup))
  ok(`${provider} open mode: ordinary profile provisioned`, (await q(`select exists(select 1 from profiles where id = $1)
    and not exists(select 1 from app_admins where user_id = $1) as ordinary`, [id]))[0].ordinary)
}
const legacyId = await insertUser(account(legacyEmail, 'email', { invite_token: 'legacy-token', display_name: 'Unclaimed Fixture' }))
await q('update auth.users set email_confirmed_at = now() where id = $1', [legacyId])
await as('authenticated', legacyId, () => q('select public.claim_my_legacy_identities()'))
const legacyAfterOpen = (await q(`select i.used_by, l.user_id from invitations i, legacy_identities l
  where i.email = $1 and l.legacy_name = 'Unclaimed Fixture'`, [legacyEmail]))[0]
ok('open registration preserves mapped invitations and cannot take legacy ownership',
  legacyAfterOpen.used_by === null && legacyAfterOpen.user_id === null)

// Simulate Auth's verified automatic linking and returning-user updates to
// auth.identities. Supabase Auth owns account matching and the provider exchange.
async function returningMembers(mode) {
  await as('supabase_auth_admin', null, async () => {
    for (const provider of ['google', 'discord']) {
      await q(`insert into auth.identities (provider, provider_id, user_id, identity_data)
        values ($1, 'fixture-provider-subject', $2, '{"email":"alex@example.com","email_verified":true}')
        on conflict (provider, provider_id) do update set identity_data = excluded.identity_data`, [provider, ALEX])
      await expectError(`${provider} existing identity rejects an unverified email in ${mode}`,
        `update auth.identities set identity_data = '{"email":"alex@example.com","email_verified":false}' where provider = '${provider}'`, /verified email/)
    }
    await q('update auth.users set last_sign_in_at = now() where id = $1', [ALEX])
  })
  ok(`returning member retains one profile and existing UUID-owned records in ${mode}`,
    ownedBefore === await ownedRecords(ALEX) &&
    (await q(`select count(*)::int c from profiles where id = $1`, [ALEX]))[0].c === 1)
}
await returningMembers('open')

const started = account('started-open@example.test', 'discord')
ok('OAuth flow starts while open', !(await callHook(started)).error)
await adminMode('closed', 1)
await reject('in-flight signup after the policy closes', started, /currently closed/)
for (const provider of providers) {
  await reject(`${provider} denied when closed even with an outstanding invite`,
    account(legacyEmail, provider, { invite_token: 'legacy-token' }), /currently closed/)
}
await returningMembers('closed')
await adminMode('invite_only', 2)
await returningMembers('invite_only')
ok('switching back preserves the outstanding invitation', !(await callHook(account(legacyEmail, 'email', { invite_token: 'legacy-token' }))).error)
const audit = await q('select previous_mode, mode, changed_by from private.registration_policy_audit order by revision')
ok('audit records every transition with the authenticated actor', audit.length === 3 && audit.every((row) => row.changed_by === ADMIN) &&
  audit.map((row) => row.previous_mode + '>' + row.mode).join(',') === 'invite_only>open,open>closed,closed>invite_only')

await as('authenticated', ADMIN, async () => {
  const list = (await q('select public.list_registration_members(0) r'))[0].r
  const linked = list.members.find((entry) => entry.display_name === 'dj Fixture')
  ok('admin member list returns verified account stats and linked methods',
    linked?.email_verified && !linked.is_admin && typeof linked.last_sign_in_at === 'string' &&
    linked.providers.join(',') === 'discord,google' && list.members.some((entry) => entry.is_admin))
  ok('member list excludes auth-only users and sensitive auth fields',
    list.members.length === (await q('select count(*)::int c from profiles'))[0].c &&
    list.members.every((entry) => !('email' in entry) && !('id' in entry) && !('identity_data' in entry)))
})

await db.exec('alter table private.registration_policy drop constraint registration_policy_mode_check')
for (const state of ['invalid', 'missing']) {
  await db.exec(state === 'invalid' ? "update private.registration_policy set mode = 'invalid'" : 'delete from private.registration_policy')
  await reject(`${state} policy`, account('fail-closed@example.test', 'email'), /temporarily unavailable/)
}
await db.exec(`
  insert into private.registration_policy (mode, revision) values ('invite_only', 3);
  alter table private.registration_policy add constraint registration_policy_mode_check
    check (mode in ('invite_only', 'open', 'closed'));
`)

await adminMode('open', 3)
await db.exec(`
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
  select gen_random_uuid(), 'page-' || n || '@example.test', '{"provider":"email"}',
    jsonb_build_object('display_name', 'Page fixture ' || n) from generate_series(1, 26) n;
`)
await as('authenticated', ADMIN, async () => {
  const first = (await q('select public.list_registration_members(0) r'))[0].r
  const second = (await q('select public.list_registration_members(25) r'))[0].r
  const firstNames = new Set(first.members.map((entry) => entry.display_name))
  ok('directory paginates with stable ordering and a next-page indicator',
    first.members.length === 25 && first.has_more && second.members.length > 0 &&
    !second.has_more && second.members.every((entry) => !firstNames.has(entry.display_name)))
})

console.log('Stale revision is reported as PT409')
await as('authenticated', ADMIN, async () => {
  const settings = (await q('select public.get_registration_settings() r'))[0].r
  let code = null, message = ''
  try { await q('select public.set_registration_mode($1, $2)', ['closed', settings.revision + 7]) } catch (e) { code = e.code; message = e.message }
  ok('a stale revision raises PT409 (HTTP 409 through PostgREST), not a retryable 40001', code === 'PT409' && /settings changed/.test(message), `${code} ${message}`)
})
await as('authenticated', ALEX, async () => {
  let code = null
  try { await q("select public.set_registration_mode('closed', 0)") } catch (e) { code = e.code }
  ok('a non-administrator is refused with 42501 before any revision check', code === '42501', String(code))
})
ok('the setter is security definer with an empty search_path, executable by members and not by anon',
  JSON.stringify(await q(`select prosecdef, proconfig from pg_proc where oid = 'private.set_registration_mode'::regproc`)) === JSON.stringify([{ prosecdef: true, proconfig: ['search_path=""'] }]) &&
  (await q(`select has_function_privilege('authenticated', 'public.set_registration_mode(text,integer)', 'execute') b`))[0].b === true &&
  (await q(`select has_function_privilege('anon', 'public.set_registration_mode(text,integer)', 'execute') a`))[0].a === false)

// --- 4. Trusted avatar hosts ---------------------------------------------------
console.log('Trusted avatar hosts (profiles_avatar_url_trusted)')
await db.exec(`update public.profiles set avatar_url = null`)
const setAvatar = (id, value) => db.query('update public.profiles set avatar_url = $1 where id = $2', [value, id])
const host = (id) => `https://${id}.public.blob.vercel-storage.com/`
const accepted = {
  'the shared Blob store (avatar path)': blob('avatars/hash/id.webp'),
  'the shared Blob store (poster path)': blob('posters/1700000000000-abc.png'),
  'the shared store, upper-case host': host(STORE).toUpperCase().replace('HTTPS', 'https') + 'avatars/x.webp',
  'Google photo': 'https://lh3.googleusercontent.com/a/ACg8ocXyZ=s96-c',
  'Google photo host lh1': 'https://lh1.googleusercontent.com/-abc/photo.jpg',
  'Google photo host lh6': 'https://lh6.googleusercontent.com/-abc/photo.jpg',
  'Google photo, upper-case host': 'https://LH3.GoogleUserContent.com/a/ACg8ocXyZ=s96-c',
  'a Blob URL with a query string': blob('avatars/hash/id.webp?v=2'),
  'null': null,
}
for (const [label, value] of Object.entries(accepted)) {
  await as('authenticated', BOB, async () => {
    ok(`accepts ${label}`, (await setAvatar(BOB, value)).affectedRows === 1)
  })
}
const refused = {
  'an arbitrary external image': 'https://tracker.example.test/pixel.png',
  'another Blob store (anyone can create one)': host('someoneelsestore') + 'a.webp',
  'a lookalike suffix on the store host': host(STORE).slice(0, -1) + '.evil.test/a.webp',
  'the store host as a path on another host': 'https://evil.test/' + STORE + '.public.blob.vercel-storage.com/a.webp',
  'a prefix of the store id': host('dorosdstv5ifoev') + 'a.webp',
  'a suffix added to the store id': host(STORE + 'x') + 'a.webp',
  'credentials in front of the store host': `https://user:pw@${STORE}.public.blob.vercel-storage.com/a.webp`,
  'a userinfo trick with the store host as the user': `https://${STORE}.public.blob.vercel-storage.com@evil.test/a.webp`,
  'a port on the store host': `https://${STORE}.public.blob.vercel-storage.com:8443/a.webp`,
  'http instead of https': host(STORE).replace('https', 'http') + 'a.webp',
  'a protocol-relative URL': host(STORE).slice(6) + 'a.webp',
  'the store host with no path': host(STORE).slice(0, -1),
  'a Discord CDN photo (never copied to a profile)': 'https://cdn.discordapp.com/avatars/1/abc.png',
  'a bare googleusercontent.com host': 'https://googleusercontent.com/a.png',
  'a googleusercontent host that is not a photo host (lh7)': 'https://lh7.googleusercontent.com/a.png',
  'a googleusercontent host that is not a photo host (lh0)': 'https://lh0.googleusercontent.com/a.png',
  'a googleusercontent host with no digit': 'https://lh.googleusercontent.com/a.png',
  'a two-digit lh host': 'https://lh33.googleusercontent.com/a.png',
  'a www googleusercontent host': 'https://www.googleusercontent.com/a.png',
  'a document-export googleusercontent host': 'https://doc-0k-docs.googleusercontent.com/docs/a',
  'a nested subdomain of a photo host': 'https://evil.lh3.googleusercontent.com/a.png',
  'a port on a Google photo host': 'https://lh3.googleusercontent.com:8443/a.png',
  'credentials on a Google photo host': 'https://user:pw@lh3.googleusercontent.com/a.png',
  'an upper-case scheme (shared store)': host(STORE).replace('https', 'HTTPS') + 'a.webp',
  'an upper-case scheme (Google)': 'HTTPS://lh3.googleusercontent.com/a.png',
  'a mixed-case scheme': 'Https://lh3.googleusercontent.com/a.png',
  'a googleusercontent lookalike': 'https://googleusercontent.com.evil.test/a.png',
  'a googleusercontent host as a path': 'https://evil.test/lh3.googleusercontent.com/a.png',
  'whitespace in the URL': blob('a b.webp'),
  'a newline after a valid URL': blob('a.webp\n'),
  'a data URL': 'data:image/png;base64,AAAA',
  'a javascript URL': 'javascript:alert(1)',
  'a URL over 2048 characters': blob('a'.repeat(2100)),
}
await as('authenticated', BOB, async () => { await setAvatar(BOB, null) })
for (const [label, value] of Object.entries(refused)) {
  await as('authenticated', BOB, async () => {
    let code = null
    try { await setAvatar(BOB, value) } catch (e) { code = /profiles_avatar_url_trusted/.test(e.message) ? 'check' : e.message }
    ok(`rejects ${label}`, code === 'check', String(code))
  })
}
ok('a rejected update changed nothing', (await q(`select avatar_url from public.profiles where id = '${BOB}'`))[0].avatar_url === null)
await as('service_role', null, async () => {
  await expectError('the CHECK applies to the service role too',
    `update public.profiles set avatar_url = 'https://tracker.example.test/pixel.png' where id = '${BOB}'`, /profiles_avatar_url_trusted/)
})
await as('authenticated', BOB, async () => {
  await expectError('an insert of an arbitrary avatar is refused (no insert grant or policy)',
    `insert into public.profiles (id, display_name, avatar_url) values ('00000000-0000-0000-0000-0000000000b1', 'x', 'https://tracker.example.test/p.png')`, /permission denied|row-level security|violates/)
})

console.log('A provider photo is never copied to a profile at sign-up')
const DISCORD = '00000000-0000-0000-0000-0000000000d1'
const discordPhoto = 'https://cdn.discordapp.com/avatars/123456789/abcdef.png'
await adminMode('open', (await q('select revision from private.registration_policy'))[0].revision)
await as('supabase_auth_admin', null, async () => {
  await db.query(`insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'discord.member@example.com',
    '{"provider":"discord","providers":["discord"]}'::jsonb, $2::jsonb)`,
  [DISCORD, JSON.stringify({ email_verified: true, full_name: 'Discord Member', name: 'discordmember', avatar_url: discordPhoto, picture: discordPhoto })])
})
const discordProfile = (await q(`select display_name, avatar_url from public.profiles where id = '${DISCORD}'`))[0]
ok('a Discord sign-up carrying a Discord photo creates the profile without an avatar', discordProfile?.display_name === 'Discord Member' && discordProfile?.avatar_url === null)
await as('authenticated', DISCORD, async () => {
  await expectError('a Discord photo URL cannot be written directly either', `update public.profiles set avatar_url = '${discordPhoto}' where id = '${DISCORD}'`, /profiles_avatar_url_trusted/)
})

// --- 5. Ticket management (Phase 4A: MIG-021, MIG-022) -----------------------------
console.log('Ticket management (Phase 4A)')
const T1 = '10000000-0000-0000-0000-0000000000f1' // upcoming show used by the ticket checks
const T2 = '10000000-0000-0000-0000-0000000000f2' // a show that is deleted and one that carries a provider
await db.exec(`insert into public.shows (id, title, date_time, venue, time_local) values
  ('${T1}', 'Ticket Show', now() + interval '40 days', 'Venue T', '20:00'),
  ('${T2}', 'Doomed Show', now() + interval '41 days', 'Venue U', '20:00')`)
const fails = async (name, sql, params, re) => {
  try { await db.query(sql, params); ok(name, false, '(no error)') }
  catch (e) { ok(name, re ? re.test(e.message) || re.test(e.code ?? '') : true, e.message) }
}
const save = (show, status, provider = null, access = null) =>
  q('select public.save_my_ticket($1, $2, $3, $4)', [show, status, provider, access])
const tcount = async (table, where = 'true') => (await q(`select count(*)::int c from public.${table} where ${where}`))[0].c

// -- Show provider (MIG-021)
ok('existing shows have no provider and keep their ticket URL column untouched',
  (await q('select count(*)::int c from public.shows where ticket_provider is not null'))[0].c === 0)
for (const [label, value, good] of [['null', null, true], ['a registry-shaped key', 'ticketmaster', true], ['a key with a digit and underscore', 'see_tickets2', true],
  ['upper case', 'Ticketmaster', false], ['a hyphen', 'ticket-master', false], ['an empty string', '', false], ['a leading digit', '1axs', false], ['over 32 characters', 'a'.repeat(33), false], ['a space', 'ticket master', false]]) {
  await as('authenticated', ALEX, async () => {
    let refused = null
    try { await db.query('update public.shows set ticket_provider = $1 where id = $2', [value, T1]) } catch (e) { refused = /shows_ticket_provider_format/.test(e.message) }
    ok(`provider key shape: ${label} is ${good ? 'accepted' : 'refused'}`, good ? refused === null : refused === true, String(refused))
  })
}
await as('authenticated', ALEX, async () => {
  await db.query('update public.shows set ticket_provider = $1 where id = $2', ['ticketmaster', T1])
  ok('a member can set the provider with no purchase URL, and read it back', (await q('select ticket_provider, ticket_url from public.shows where id = $1', [T1]))[0].ticket_provider === 'ticketmaster')
  await db.query('update public.shows set ticket_provider = null where id = $1', [T1])
  ok('a member can clear the provider', (await q('select ticket_provider from public.shows where id = $1', [T1]))[0].ticket_provider === null)
  await db.query('update public.shows set ticket_url = $1 where id = $2', ['https://example.test/tickets', T1])
  ok('a purchase URL works with no provider', (await q('select ticket_provider, ticket_url from public.shows where id = $1', [T1]))[0].ticket_url === 'https://example.test/tickets')
  await db.query('update public.shows set ticket_url = null where id = $1', [T1])
})
await as('authenticated', ALEX, async () => {
  ok('the provider is part of a member insert (Add Show) and the show appears with it', (await db.query(`insert into public.shows (title, date_time, venue, time_local, ticket_provider) values ('With provider', now() + interval '5 days', 'V', '20:00', 'dice') returning ticket_provider`)).rows[0].ticket_provider === 'dice')
})
await db.exec(`delete from public.shows where title = 'With provider'`)
await as('anon', null, async () => { await expectError('anon cannot write the provider', `update public.shows set ticket_provider = 'axs'`, /permission denied/) })

// -- Privileges and catalog (MIG-022)
ok('both ticket tables have RLS on', (await q(`select count(*)::int c from pg_class where oid in ('public.show_ticket_status'::regclass, 'public.show_ticket_private'::regclass) and relrowsecurity`))[0].c === 2)
const grants = async (table) => JSON.stringify(await q(`select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = $1 and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role') order by 1, 2`, [table]))
ok('status: members select and delete at table level; nobody else holds anything', await grants('show_ticket_status') === JSON.stringify([{ grantee: 'authenticated', privilege_type: 'DELETE' }, { grantee: 'authenticated', privilege_type: 'SELECT' }]))
ok('private: members select at table level and nothing else (no delete, so a member cannot reopen the question)', await grants('show_ticket_private') === JSON.stringify([{ grantee: 'authenticated', privilege_type: 'SELECT' }]))
ok('column grants are the minimum: status insert (4) and update (2); private insert (5) and update (3)',
  JSON.stringify(await q(`select table_name, privilege_type, count(*)::int n from information_schema.column_privileges where table_schema = 'public' and table_name in ('show_ticket_status','show_ticket_private') and grantee = 'authenticated' and privilege_type in ('INSERT','UPDATE') group by 1, 2 order by 1, 2`)) ===
  JSON.stringify([{ table_name: 'show_ticket_private', privilege_type: 'INSERT', n: 5 }, { table_name: 'show_ticket_private', privilege_type: 'UPDATE', n: 3 },
    { table_name: 'show_ticket_status', privilege_type: 'INSERT', n: 4 }, { table_name: 'show_ticket_status', privilege_type: 'UPDATE', n: 2 }]))
ok('save_my_ticket is SECURITY INVOKER with an empty search_path, executable by members only',
  JSON.stringify(await q(`select prosecdef, proconfig from pg_proc where oid = 'public.save_my_ticket(uuid,text,text,text)'::regprocedure`)) === JSON.stringify([{ prosecdef: false, proconfig: ['search_path=""'] }]) &&
  (await q(`select has_function_privilege('authenticated','public.save_my_ticket(uuid,text,text,text)','execute') m, has_function_privilege('anon','public.save_my_ticket(uuid,text,text,text)','execute') a,
    has_function_privilege('service_role','public.save_my_ticket(uuid,text,text,text)','execute') s, has_function_privilege('public','public.save_my_ticket(uuid,text,text,text)','execute') p`))
    .every((r) => r.m === true && r.a === false && r.s === false && r.p === false))
ok('neither ticket table references rsvps or show_costs (independence by construction)',
  (await q(`select count(*)::int c from pg_constraint where contype = 'f' and conrelid in ('public.show_ticket_status'::regclass, 'public.show_ticket_private'::regclass) and confrelid in ('public.rsvps'::regclass, 'public.show_costs'::regclass)`))[0].c === 0)
ok('the shared table holds only the approved columns', JSON.stringify(await q(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'show_ticket_status' order by ordinal_position`)) ===
  JSON.stringify([{ column_name: 'show_id' }, { column_name: 'user_id' }, { column_name: 'status' }, { column_name: 'updated_at' }]))
ok('no view exposes ticket tables', (await q(`select count(*)::int c from pg_views where schemaname = 'public' and definition ilike '%show_ticket%'`))[0].c === 0)
ok('the legacy claim function never touches ticket tables', !(await q(`select pg_get_functiondef('private.apply_legacy_claims(uuid)'::regprocedure) d`))[0].d.includes('show_ticket'))

// -- Anonymous, non-member and service-role denial
await as('anon', null, async () => {
  await expectError('anon cannot read ticket status', 'select * from public.show_ticket_status', /permission denied/)
  await expectError('anon cannot read private ticket details', 'select * from public.show_ticket_private', /permission denied/)
  await expectError('anon cannot call save_my_ticket', `select public.save_my_ticket('${T1}', 'secured', null, null)`, /permission denied/)
})
await as('service_role', null, async () => {
  await expectError('the service role holds no ticket privilege (no bypass for ordinary operations)', 'select * from public.show_ticket_status', /permission denied/)
  await expectError('the service role cannot read private details either', 'select * from public.show_ticket_private', /permission denied/)
})
await as('authenticated', MAL, async () => {
  ok('a non-member (account without a profile) reads no ticket status', (await tcount('show_ticket_status')) === 0)
  await fails('a non-member cannot save a ticket (row-level security)', 'select public.save_my_ticket($1, $2, null, null)', [T1, 'secured'], /row-level security|42501/)
})

// -- Owner writes; atomic save; private details
await as('authenticated', ALEX, async () => {
  await save(T1, 'secured', 'axs')
  ok('Alex saves Secured with a private provider: one shared row and one private row (question answered)',
    JSON.stringify(await q('select status from public.show_ticket_status where user_id = auth.uid()')) === '[{"status":"secured"}]' &&
    JSON.stringify(await q('select question_state, provider_override, access_method from public.show_ticket_private where user_id = auth.uid()')) === '[{"question_state":"answered","provider_override":"axs","access_method":null}]')
  await save(T1, 'secured', 'axs')
  ok('saving again creates no duplicate row', (await tcount('show_ticket_status')) === 1 && (await tcount('show_ticket_private')) === 1)
  await fails('a duplicate status row is refused by the key', `insert into public.show_ticket_status (show_id, user_id, status) values ($1, auth.uid(), 'not_yet')`, [T1], /duplicate key|23505/)
  await fails('an invalid status is refused', `insert into public.show_ticket_status (show_id, user_id, status) values ($1, auth.uid(), 'bought')`, [T2], /show_ticket_status_status_check|check constraint/)
  await fails('an invalid access method is refused', 'select public.save_my_ticket($1, $2, null, $3)', [T2, 'secured', 'carrier_pigeon'], /show_ticket_private_access_check|check constraint/)
  await fails('a provider and an access method together are refused', 'select public.save_my_ticket($1, $2, $3, $4)', [T2, 'secured', 'axs', 'email'], /show_ticket_private_one_source|check constraint/)
  await fails('a malformed provider key is refused', 'select public.save_my_ticket($1, $2, $3, null)', [T2, 'secured', 'Not A Key'], /show_ticket_private_provider_format|check constraint/)
})
ok('partial failure is safe: a refused save leaves neither a status nor a private row behind (one transaction)',
  (await tcount('show_ticket_private', `show_id = '${T2}'`)) === 0 && (await tcount('show_ticket_status', `show_id = '${T2}'`)) === 0)
await as('authenticated', ALEX, async () => {
  await fails('a save for a show that does not exist is refused and writes nothing', 'select public.save_my_ticket($1, $2, null, null)', ['10000000-0000-0000-0000-0000000000ee', 'secured'], /foreign key|23503/)
  await fails('a status row cannot be written for another member (ownership comes from the session)', `insert into public.show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured')`, [T2, BOB], /row-level security|42501/)
  await fails('a private row cannot be written for another member', `insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, $2, 'dismissed')`, [T2, BOB], /row-level security|42501/)
})
ok('nothing was written for the refused attempts', (await tcount('show_ticket_status', `show_id = '${T2}'`)) === 0 && (await tcount('show_ticket_private', `show_id = '${T2}'`)) === 0)

// -- Community status is readable; private details and other members' rows are not writable or readable
await as('authenticated', BOB, async () => {
  const seen = await q(`select user_id, status from public.show_ticket_status where show_id = $1`, [T1])
  ok('Bob reads Alex\'s status through the shared relation', seen.length === 1 && seen[0].user_id === ALEX && seen[0].status === 'secured')
  ok('Bob reads none of Alex\'s private details (provider override, access method, question state)', (await tcount('show_ticket_private')) === 0 &&
    (await tcount('show_ticket_private', `user_id = '${ALEX}'`)) === 0)
  ok('Bob cannot see a private column by naming it', (await q(`select provider_override from public.show_ticket_private where provider_override is not null`)).length === 0)
})
await as('authenticated', BOB, async () => {
  ok('Bob cannot update Alex\'s status (0 rows)', (await db.query(`update public.show_ticket_status set status = 'not_yet' where user_id = $1`, [ALEX])).affectedRows === 0)
  ok('Bob cannot delete Alex\'s status (0 rows)', (await db.query(`delete from public.show_ticket_status where user_id = $1`, [ALEX])).affectedRows === 0)
  ok('Bob cannot update Alex\'s private details (0 rows)', (await db.query(`update public.show_ticket_private set provider_override = null where user_id = $1`, [ALEX])).affectedRows === 0)
  await save(T1, 'not_yet', null, 'email')
  ok('Bob saves his own record; Alex\'s record is unchanged', (await tcount('show_ticket_status', `user_id = '${BOB}' and status = 'not_yet'`)) === 1)
})
await as('authenticated', ALEX, async () => {
  ok('Alex\'s own record is intact and Bob\'s private details are invisible to Alex', JSON.stringify(await q('select status from public.show_ticket_status where user_id = $1', [ALEX])) === '[{"status":"secured"}]' &&
    (await tcount('show_ticket_private', `user_id = '${BOB}'`)) === 0 && (await tcount('show_ticket_private')) === 1)
})
await as('authenticated', ADMIN, async () => {
  ok('an administrator has no automatic access to personal ticket details', (await tcount('show_ticket_private')) === 0)
  ok('an administrator cannot change another member\'s status', (await db.query(`update public.show_ticket_status set status = 'not_yet' where user_id = $1`, [ALEX])).affectedRows === 0)
})
ok('the stored values are exactly what each member saved', JSON.stringify(await q(`select user_id = '${ALEX}' as alex, status from public.show_ticket_status where show_id = '${T1}' order by 1 desc`)) === '[{"alex":true,"status":"secured"},{"alex":false,"status":"not_yet"}]')

// -- Clearing, dismissal and the persistent question state
await as('authenticated', ALEX, async () => {
  await save(T1, null)
  ok('clearing the status deletes only the shared row; the private row, and the answered question, stay',
    (await tcount('show_ticket_status', `user_id = '${ALEX}'`)) === 0 && JSON.stringify(await q('select question_state, provider_override from public.show_ticket_private')) === '[{"question_state":"answered","provider_override":null}]')
  await save(T1, 'not_yet', null, 'physical')
  ok('Alex can switch from a provider to a non-provider access method', JSON.stringify(await q('select provider_override, access_method from public.show_ticket_private')) === '[{"provider_override":null,"access_method":"physical"}]')
  await save(T1, 'secured')
  ok('returning to the inherited provider clears both private choices', JSON.stringify(await q('select provider_override, access_method from public.show_ticket_private')) === '[{"provider_override":null,"access_method":null}]')
  await fails('the owner cannot delete the private row, so the question cannot be reopened', 'delete from public.show_ticket_private', [], /permission denied/)
})
await as('authenticated', BOB, async () => { await db.query('select public.save_my_ticket($1, null, null, null)', [T1]) })
const dismissed = '10000000-0000-0000-0000-0000000000f3'
await db.exec(`insert into public.shows (id, title, date_time, venue, time_local) values ('${dismissed}', 'Dismiss Show', now() + interval '42 days', 'V', '20:00')`)
await as('authenticated', ALEX, async () => {
  await db.query(`insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, auth.uid(), 'dismissed') on conflict (show_id, user_id) do nothing`, [dismissed])
  ok('dismissing records the state and creates no ticket status', (await tcount('show_ticket_status', `show_id = '${dismissed}'`)) === 0 && (await tcount('show_ticket_private', `show_id = '${dismissed}' and question_state = 'dismissed'`)) === 1)
  await db.query(`insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, auth.uid(), 'dismissed') on conflict (show_id, user_id) do nothing`, [dismissed])
  ok('dismissing twice is harmless', (await tcount('show_ticket_private', `show_id = '${dismissed}'`)) === 1)
  await save(dismissed, 'secured')
  ok('a later manual save never changes a dismissed question to answered, and the status is stored',
    (await tcount('show_ticket_private', `show_id = '${dismissed}' and question_state = 'dismissed'`)) === 1 && (await tcount('show_ticket_status', `show_id = '${dismissed}' and status = 'secured'`)) === 1)
  await fails('a member cannot rewrite the question state', `update public.show_ticket_private set question_state = 'answered' where show_id = $1`, [dismissed], /permission denied/)
  await fails('a member cannot rewrite ownership', `update public.show_ticket_private set user_id = $1 where show_id = $2`, [BOB, dismissed], /permission denied/)
})

// -- Independence from RSVPs, expenses and attendance
await db.exec(`insert into public.rsvps (show_id, user_id, status) values ('${T1}', '${ALEX}', 'going')`)
const ticketSnapshot = async () => JSON.stringify([await q(`select * from public.show_ticket_status where show_id = '${T1}' order by user_id`), await q(`select * from public.show_ticket_private where show_id = '${T1}' order by user_id`)])
const before = await as('authenticated', ALEX, ticketSnapshot)
await as('authenticated', ALEX, async () => {
  await db.query(`update public.rsvps set status = 'maybe' where show_id = $1 and user_id = auth.uid()`, [T1])
  await db.query(`delete from public.rsvps where show_id = $1 and user_id = auth.uid()`, [T1])
  ok('changing and then removing an RSVP leaves status, details and question state exactly as they were', await ticketSnapshot() === before)
  await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, auth.uid(), 'going')`, [T1])
  ok('restoring the RSVP brings back the same ticket record, with the question still resolved', await ticketSnapshot() === before)
  const costs = await tcount('show_costs')
  await db.query(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, auth.uid(), 'ticket', 7000)`, [T1])
  await save(T1, null)
  ok('changing ticket status never creates, changes or deletes an expense', (await tcount('show_costs')) === costs + 1)
  await db.query(`delete from public.show_costs where show_id = $1 and user_id = auth.uid()`, [T1])
  await save(T1, 'secured')
  ok('deleting an expense never touches ticket status (a secured ticket may have no expense)', (await tcount('show_ticket_status', `user_id = '${ALEX}' and show_id = '${T1}'`)) === 1 && (await tcount('show_costs', `show_id = '${T1}'`)) === 0)
  ok('ticket status does not alter attendance or the RSVP', (await tcount('rsvps', `show_id = '${T1}' and user_id = '${ALEX}' and status = 'going'`)) === 1)
})
ok('B-22 stays in force: another member still reads none of Alex\'s earned badges', await as('authenticated', BOB, async () => (await tcount('user_badges', `user_id = '${ALEX}'`)) === 0))

// -- Show and account deletion; show duplication shape
await as('authenticated', ALEX, async () => { await save(T2, 'secured') })
await as('authenticated', BOB, async () => { await save(T2, 'not_yet', 'dice') })
await as('authenticated', ALEX, async () => {
  ok('a member cannot delete a show', (await db.query(`delete from public.shows where id = $1`, [T2])).affectedRows === 0)
})
await as('authenticated', ADMIN, async () => { await db.query('delete from public.shows where id = $1', [T2]) })
ok('deleting a show removes every member\'s status and private rows for that show only',
  (await tcount('show_ticket_status', `show_id = '${T2}'`)) === 0 && (await tcount('show_ticket_private', `show_id = '${T2}'`)) === 0 && (await tcount('show_ticket_status', `show_id = '${T1}'`)) === 1)
ok('account removal is deliberate: both ticket tables restrict deleting an auth user, as rsvps and show_costs do, and cascade only from the show',
  JSON.stringify(await q(`select conrelid::regclass::text t, confrelid::regclass::text r, confdeltype d from pg_constraint where contype = 'f' and conrelid in ('public.show_ticket_status'::regclass, 'public.show_ticket_private'::regclass) order by 1, 2`)) ===
  JSON.stringify([{ t: 'show_ticket_private', r: 'auth.users', d: 'r' }, { t: 'show_ticket_private', r: 'shows', d: 'c' }, { t: 'show_ticket_status', r: 'auth.users', d: 'r' }, { t: 'show_ticket_status', r: 'shows', d: 'c' }]))
await db.exec(`insert into public.shows (id, title, date_time, venue, time_local, ticket_provider) select gen_random_uuid(), title || ' copy', date_time, venue, time_local, ticket_provider from public.shows where id = '${T1}'`)
ok('a duplicated show starts with no ticket rows of any member', (await tcount('show_ticket_status', `show_id in (select id from public.shows where title = 'Ticket Show copy')`)) === 0 &&
  (await tcount('show_ticket_private', `show_id in (select id from public.shows where title = 'Ticket Show copy')`)) === 0)

// -- Upgrade path: the two migrations applied to a database that already holds data (compatibility, recovery)
const db2 = new PGlite({ extensions: { pgcrypto, uuid_ossp } })
await db2.exec(STUBS)
for (const file of files.filter((f) => f <= '20261205120000_user_badges_own_rows.sql')) await db2.exec(readFileSync(join(dir, file), 'utf8'))
await db2.exec(`insert into public.shows (id, title, date_time, venue, time_local, ticket_url) values ('${S1}', 'Legacy', now() - interval '3 days', 'V', '20:00', 'https://example.test/t');
  insert into public.rsvps (show_id, name, status) values ('${S1}', 'Legacy Name', 'going')`)
const digest = async () => sha(JSON.stringify([(await db2.query('select * from public.shows order by id')).rows, (await db2.query('select * from public.rsvps order by id')).rows]).replace(/,?"ticket_provider":null/g, ''))
const legacyBefore = await digest()
for (const file of files.filter((f) => f > '20261205120000_user_badges_own_rows.sql')) {
  try { await db2.exec(readFileSync(join(dir, file), 'utf8')); ok(`apply ${file} to a migrated database that already holds data`, true) } catch (e) { ok(`apply ${file} to a migrated database that already holds data`, false, e.message) }
}
ok('existing shows, ticket URLs and RSVPs are unchanged and every show starts with no provider', await digest() === legacyBefore &&
  (await db2.query('select count(*)::int c from public.shows where ticket_provider is null')).rows[0].c === 1)
ok('no ticket row exists after the upgrade: nothing is inferred from RSVPs or expenses',
  (await db2.query('select (select count(*) from public.show_ticket_status) + (select count(*) from public.show_ticket_private) n')).rows[0].n === 0)
await db2.exec(`begin;
  drop function public.save_my_ticket(uuid, text, text, text); drop table public.show_ticket_private; drop table public.show_ticket_status;
  revoke insert (ticket_provider), update (ticket_provider) on public.shows from authenticated;
  alter table public.shows drop column ticket_provider;
  rollback;`)
ok('the documented recovery statements run cleanly (tested inside a rolled-back transaction)', true)
await db2.close()

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
