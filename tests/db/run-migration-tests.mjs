// Local validation of supabase/migrations against PGlite (Postgres 17 in WASM)
// with stubbed Supabase roles and auth schema. Synthetic data only.
// This is a LOCAL SIMULATION: it does not replace verification on the V2 project.
//
// Usage: npm run test:db   (or: node tests/db/run-migration-tests.mjs [migrations-dir])
// Files are applied in filename order; the first file must be the baseline.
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

// --- Supabase stubs --------------------------------------------------------
await db.exec(`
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
`)

const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort()
console.log('Migrations:', files.length)
const apply = async (f) => {
  try { await db.exec(readFileSync(join(dir, f), 'utf8')); ok(`apply ${f}`, true) }
  catch (e) { ok(`apply ${f}`, false, e.message); throw e }
}

// 1. Baseline, then synthetic V1-shaped data (simulates production import)
await apply(files[0])
await db.exec(`
  insert into public.shows (id, title, date_time, venue, time_local) values
    ('${S1}', 'Show One', now() - interval '30 days', 'Venue A', '20:00'),
    ('${S2}', 'Show Two', now() + interval '30 days', 'Venue B', '21:00');
  insert into public.artists (id, artist_name, spotify_id) values ('${A1}', 'Artist', 'sp1');
  insert into public.rsvps (show_id, name, status) values
    ('${S1}', 'Alex', 'going'), ('${S1}', 'alex', 'maybe'),
    ('${S2}', 'Alex', 'going'), ('${S1}', 'Sam', 'going');
  insert into public.show_costs (show_id, user_id, category, amount_minor) values
    ('${S1}', 'Alex', 'ticket', 5000), ('${S1}', 'Sam', 'ticket', 7000);
  insert into public.user_badges (user_id, badge_key) values
    ('Alex', 'first_show'), ('alex', 'first_show'), ('Sam', 'first_show');
  insert into public.merch_items (user_id, artist_name, name) values ('Alex', 'Artist', 'Shirt');
  insert into public.user_artists (user_id, artist_id) values ('Alex', '${A1}'), ('alex', '${A1}');
  insert into public.secret_badge_definitions (key, spotify_id, name, description)
    values ('secret1', 'sp-secret', 'Secret', 'Hidden');
`)
ok('auto_follow trigger fired', (await q('select count(*)::int c from discord_artist_follows'))[0].c === 1)

const registrationMigration = files.find((file) => file.endsWith('_mig016_registration_policy_discord_auth.sql'))
for (const f of files.slice(1).filter((file) => file !== registrationMigration)) await apply(f)

console.log('Schema checks')
ok('18 V1 tables + 5 V2 tables', (await q(`select count(*)::int c from information_schema.tables where table_schema='public'`))[0].c === 23)
ok('dead V1 functions absent', (await q(`select count(*)::int c from pg_proc where proname in ('get_past_shows','get_upcoming_shows','get_show_rsvps','get_user_rsvp')`))[0].c === 0)
ok('RLS enabled on all public tables', (await q(`select count(*)::int c from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity`))[0].c === 0)
ok('legacy identities seeded (Alex, alex, Sam)', (await q('select count(*)::int c from legacy_identities'))[0].c === 3)
ok('legacy values preserved', (await q(`select count(*)::int c from show_costs where legacy_user_name in ('Alex','Sam')`))[0].c === 2)
ok('seed is idempotent', (await q('select private.seed_legacy_identities() n'))[0].n === 0)

console.log('Signup hook')
await db.exec(`
  insert into public.invitations (email, token_hash, expires_at) values
    ('alex@example.com', '${sha('tok-alex')}', now() + interval '7 days'),
    ('bob@example.com',  '${sha('tok-bob')}',  now() + interval '7 days'),
    ('admin@example.com','${sha('tok-admin')}',now() + interval '7 days'),
    ('old@example.com',  '${sha('tok-old')}',  now() + interval '1 second');
`)
const hook = async (user) => (await q('select public.hook_before_user_created($1::jsonb) r', [JSON.stringify({ metadata: {}, user })]))[0].r
const u = (email, provider, meta = {}, anon = false) => ({ email, app_metadata: { provider, providers: [provider] }, user_metadata: meta, is_anonymous: anon })
ok('email + correct token allowed', JSON.stringify(await hook(u('Alex@Example.com', 'email', { invite_token: 'tok-alex' }))) === '{}')
ok('email + wrong token rejected', !!(await hook(u('alex@example.com', 'email', { invite_token: 'nope' }))).error)
ok('email + missing token rejected', !!(await hook(u('alex@example.com', 'email'))).error)
ok('google with invitation allowed', JSON.stringify(await hook(u('bob@example.com', 'google'))) === '{}')
ok('google without invitation rejected', !!(await hook(u('mallory@example.com', 'google'))).error)
ok('other provider rejected', !!(await hook(u('bob@example.com', 'github'))).error)
ok('anonymous rejected', !!(await hook(u('', 'anonymous', {}, true))).error)
await db.exec(`select pg_sleep(1.2)`)
ok('expired invitation rejected', !!(await hook(u('old@example.com', 'google'))).error)
await expectError('duplicate open invitation blocked', `insert into public.invitations (email, token_hash, expires_at) values ('alex@example.com', '${sha('x')}', now() + interval '1 day')`, /invitations_one_open_per_email/)
await expectError('invitation > 30 days rejected', `insert into public.invitations (email, token_hash, expires_at) values ('z@example.com', '${sha('z')}', now() + interval '31 days')`, /invitations_expiry_window/)

console.log('auth.users triggers')
await db.exec(`
  insert into auth.users (id, email, raw_user_meta_data) values
    ('${ALEX}', 'alex@example.com', '{"invite_token":"tok-alex","display_name":"Alex"}'),
    ('${BOB}', 'bob@example.com', '{"full_name":"Bob B"}'),
    ('${ADMIN}', 'admin@example.com', '{}'),
    ('${MAL}', 'mallory@example.com', '{}');
`)
ok('invite token never persisted', (await q(`select count(*)::int c from auth.users where raw_user_meta_data ? 'invite_token'`))[0].c === 0)
ok('invitation consumed (single use)', (await q(`select used_by from invitations where email='alex@example.com'`))[0].used_by === ALEX)
ok('profiles created for invited users only', (await q('select count(*)::int c from profiles'))[0].c === 3)
ok('no profile for uninvited account', (await q(`select count(*)::int c from profiles where id='${MAL}'`))[0].c === 0)
ok('profile display name from metadata', (await q(`select display_name from profiles where id='${BOB}'`))[0].display_name === 'Bob B')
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

// --- RLS as API roles -------------------------------------------------------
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
console.log('RLS / grants: member (Alex)')
await as('authenticated', ALEX, async () => {
  ok('member reads shows', (await q('select count(*)::int c from shows'))[0].c === 2)
  ok('member sees all community RSVPs incl. unclaimed legacy', (await q('select count(*)::int c from rsvps'))[0].c === 5)
  ok('member sees only own expenses', (await q('select count(*)::int c from show_costs'))[0].c === 1)
  ok('member sees only own merch', (await q('select count(*)::int c from merch_items'))[0].c === 1)
  ok('member reads profiles', (await q('select count(*)::int c from profiles'))[0].c === 3)
  ok('member reads badges (community)', (await q('select count(*)::int c from user_badges'))[0].c === 3)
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
console.log('RLS / grants: admin, uninvited account')
await as('authenticated', ADMIN, async () => {
  await db.exec(`delete from shows where title = 'New'`)
  ok('admin can delete show', (await q(`select count(*)::int c from shows where title='New'`))[0].c === 0)
})
await as('authenticated', MAL, async () => {
  ok('uninvited account sees no shows', (await q('select count(*)::int c from shows'))[0].c === 0)
  ok('uninvited account sees no RSVPs', (await q('select count(*)::int c from rsvps'))[0].c === 0)
  await expectError('uninvited account cannot insert show', `insert into shows (title, date_time, venue, time_local) values ('X', now(), 'V', '19:00')`, /row-level security/)
})
await as('service_role', null, async () => {
  ok('service_role reads secret badges', (await q('select count(*)::int c from secret_badge_definitions'))[0].c === 1)
  await q("insert into artists (artist_name, spotify_id) values ('Guard Test Artist', 'guardtest000000000000x')")
  const f = await q("select guild_id, channel_id from discord_artist_follows df join artists a on a.id = df.artist_id where a.spotify_id = 'guardtest000000000000x'")
  ok('artist insert auto-follow has NULL guild/channel (no production IDs)', f.length === 1 && f[0].guild_id === null && f[0].channel_id === null)
})

const beforeRename = await ownedRecords(ALEX)
await as('authenticated', ALEX, async () => {
  const edited = await q(`update profiles set display_name = 'dj Fixture', avatar_url = 'https://example.test/photo.webp'
    where id = '${ALEX}' returning id, display_name, avatar_url`)
  ok('member can save their own name and avatar together',
    edited[0]?.id === ALEX && edited[0]?.display_name === 'dj Fixture' &&
    edited[0]?.avatar_url === 'https://example.test/photo.webp')
})
ok('renaming leaves UUID ownership, legacy mappings, and admin membership intact',
  beforeRename === await ownedRecords(ALEX))

if (files.some((file) => file.endsWith('_mig015_profile_theme_preferences.sql'))) {
  console.log('MIG-015 profile preferences')
  await as('authenticated', ALEX, async () => {
    const defaults = await q(`select theme_id, appearance_mode from profiles where id = '${BOB}'`)
    ok('new profile preferences default to unset theme and system appearance',
      defaults[0]?.theme_id === null && defaults[0]?.appearance_mode === 'system')

    const saved = await q(`update profiles set theme_id = 'afterglow', appearance_mode = 'dark'
      where id = '${ALEX}' returning theme_id, appearance_mode`)
    ok('member can update both preferences on own profile',
      saved[0]?.theme_id === 'afterglow' && saved[0]?.appearance_mode === 'dark')
    const other = await q(`update profiles set appearance_mode = 'light'
      where id = '${BOB}' returning id`)
    ok('member cannot change another profile’s preferences', other.length === 0)
    await expectError('member still cannot write profile ID',
      `update profiles set id = id where id = '${ALEX}'`, /permission denied/)
    await expectError('malformed preference theme ID rejected',
      `update profiles set theme_id = 'not valid' where id = '${ALEX}'`, /profiles_theme_id_format/)
    await expectError('invalid preference appearance rejected',
      `update profiles set appearance_mode = 'auto' where id = '${ALEX}'`, /profiles_appearance_mode_check/)
  })
  await as('authenticated', MAL, async () => {
    ok('non-member cannot read profile preferences',
      (await q('select theme_id from profiles')).length === 0)
    ok('non-member cannot write profile preferences',
      (await q("update profiles set appearance_mode = 'light' returning id")).length === 0)
  })
  await as('anon', null, async () => {
    await expectError('anon cannot read profile preferences',
      'select theme_id from profiles', /permission denied/)
    await expectError('anon cannot write profile preferences',
      "update profiles set appearance_mode = 'light'", /permission denied/)
  })
}

if (registrationMigration) {
  const accountsBefore = await q('select id, email, email_confirmed_at from auth.users order by id')
  const invitesBefore = await q('select * from invitations order by id')
  const ownedBefore = await ownedRecords(ALEX)
  await apply(registrationMigration)
  console.log('MIG-016 registration policy and Discord Auth')
  ok('migration preserves previous accounts and invitations',
    JSON.stringify(accountsBefore) === JSON.stringify(await q('select id, email, email_confirmed_at from auth.users order by id')) &&
    JSON.stringify(invitesBefore) === JSON.stringify(await q('select * from invitations order by id')))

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

  const rollback = new URL(`../../supabase/rollbacks/${registrationMigration}`, import.meta.url)
  const profilesBeforeRollback = await q('select * from public.profiles order by id')
  await db.exec(readFileSync(rollback, 'utf8'))
  ok('rollback keeps existing members, ownership, and archived audit records',
    JSON.stringify(profilesBeforeRollback) === JSON.stringify(await q('select * from public.profiles order by id')) &&
    ownedBefore === await ownedRecords(ALEX) &&
    (await q('select count(*)::int c from private.registration_policy_audit_archive'))[0].c === 4)
  ok('rollback restores MIG-008 invite checks and removes the new Auth triggers',
    !(await callHook(account(legacyEmail, 'email', { invite_token: 'legacy-token' }))).error &&
    Boolean((await callHook(account(legacyEmail, 'discord'))).error) &&
    (await q("select count(*)::int c from pg_trigger where tgname in ('registration_guard_on_insert', 'registration_oauth_email_guard')"))[0].c === 0)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
