import { dbSession } from '../../helpers/database/db-session.mjs'
// MIG-066 (SEC-042, DR-381): the plaintext invitation token is never kept in an Auth identity record, neither as one is written nor in
// the rows that already hold it. Synthetic data only. That Auth's own sign-up copies the token into the identity is established by
// `npm run test:auth` (LR-119); PGlite stands in for Auth by writing identity rows directly.

const id = (n) => `66000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const TOKEN = 'synthetic-invitation-token-not-a-secret'

const person = (db, user, name) => db.query(
  `insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
  [user, `${name}@example.test`, JSON.stringify({ display_name: name })])
const identity = (db, user, name, data) => db.query(
  `insert into auth.identities (provider, provider_id, user_id, identity_data) values ('email', $1, $2, $3)`,
  [name, user, JSON.stringify({ sub: user, email: `${name}@example.test`, ...data })])
const dataOf = async (db, user) => (await db.query('select identity_data from auth.identities where user_id = $1', [user])).rows[0].identity_data

/** Rows that already hold the token (written before the migration), then the migration, then what it leaves. */
export async function identityInvitationTokenUpgradeChecks(db, ok, applyMigration) {
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [n, name] of [[1, 'held'], [2, 'plain']]) await person(db, id(n), `upgrade-${name}`)
  await identity(db, id(1), 'upgrade-held', { invite_token: TOKEN, email_verified: false })
  await identity(db, id(2), 'upgrade-plain', { email_verified: true })
  const before = await dataOf(db, id(2))
  const users = (await db.query('select count(*)::int c from auth.users')).rows[0].c
  const held = (await db.query(`select count(*)::int c from auth.identities where identity_data ? 'invite_token'`)).rows[0].c
  ok('MIG-066 upgrade: before the migration an identity record holds the token', held === 1, `held ${held}`)
  await applyMigration()
  ok('MIG-066 upgrade: the token is gone from the existing identity record and its other data is kept',
    JSON.stringify(await dataOf(db, id(1))) === JSON.stringify({ sub: id(1), email: 'upgrade-held@example.test', email_verified: false }), JSON.stringify(await dataOf(db, id(1))))
  ok('MIG-066 upgrade: an identity record without the token is byte for byte unchanged, and no account row is added or lost',
    JSON.stringify(await dataOf(db, id(2))) === JSON.stringify(before) && (await db.query('select count(*)::int c from auth.users')).rows[0].c === users)
}

/** The trigger on a database that has the migration. */
export async function identityInvitationTokenChecks(db, ok) {
  const { q, one } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { ok(title, false, e.stack ?? e.message) } }
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [n, name] of [[1, 'inserted'], [2, 'updated'], [3, 'plain']]) await person(db, id(n), `fresh-${name}`)

  await step('MIG-066: an identity record written with the invitation token is stored without it, and keeps its other data', async () => {
    await identity(db, id(1), 'fresh-inserted', { invite_token: TOKEN, email_verified: false, phone_verified: false })
    const d = await dataOf(db, id(1))
    return (!('invite_token' in d) && d.email_verified === false && d.phone_verified === false && d.sub === id(1)) || JSON.stringify(d)
  })
  await step('MIG-066: an update that writes the token into an existing identity record stores it without the token', async () => {
    await identity(db, id(2), 'fresh-updated', { email_verified: false })
    await db.query(`update auth.identities set identity_data = identity_data || jsonb_build_object('invite_token', $2::text, 'email_verified', true) where user_id = $1`, [id(2), TOKEN])
    const d = await dataOf(db, id(2))
    return (!('invite_token' in d) && d.email_verified === true) || JSON.stringify(d)
  })
  await step('MIG-066: the token appears nowhere in the identity table, in any key or nested value', async () => {
    const r = await one('select count(*)::int c from auth.identities where identity_data::text like $1', [`%${TOKEN}%`])
    return r.c === 0 || r.c
  })
  await step('MIG-066: an identity record that never held the token is stored exactly as written', async () => {
    const written = { sub: id(3), email: 'fresh-plain@example.test', email_verified: true, custom: { nested: ['a', 1] } }
    await db.query(`insert into auth.identities (provider, provider_id, user_id, identity_data) values ('email', 'fresh-plain', $1, $2)`, [id(3), JSON.stringify(written)])
    return JSON.stringify(await dataOf(db, id(3))) === JSON.stringify((await one('select $1::jsonb d', [JSON.stringify(written)])).d)
  })
  await step('MIG-066: the account row still records no plaintext token either', async () => {
    return (await one(`select count(*)::int c from auth.users where raw_user_meta_data ? 'invite_token'`)).c === 0
  })
  await step('MIG-066: the trigger function is executable by no API role and not by PUBLIC', async () => {
    const r = await one(`select has_function_privilege('anon', f, 'execute') a, has_function_privilege('authenticated', f, 'execute') b,
      has_function_privilege('service_role', f, 'execute') c, has_function_privilege('public', f, 'execute') d
      from (select 'private.strip_identity_invite_token()'::regprocedure f) x`)
    return (!r.a && !r.b && !r.c && !r.d) || JSON.stringify(r)
  })
  await step('MIG-066: the trigger is the only added object on the identity table and fires on insert and on an update of identity_data', async () => {
    const r = await q(`select t.tgname, (t.tgtype & 4) <> 0 as on_insert, (t.tgtype & 16) <> 0 as on_update from pg_trigger t
      where t.tgrelid = 'auth.identities'::regclass and not t.tgisinternal and t.tgname = 'strip_invite_token_on_identity'`)
    return (r.length === 1 && r[0].on_insert && r[0].on_update) || JSON.stringify(r)
  })
}
