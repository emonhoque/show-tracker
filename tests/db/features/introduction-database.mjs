import { dbSession } from '../../helpers/database/db-session.mjs'
// MAINT-16 database checks (MIG-044) inside the canonical database suite. All data is synthetic.
//
//   The one-time introduction: claimed once per account, never cleared, readable only by its owner, writable by no API
//   role, and independent of the other member preferences.

const ALEX = 'a1600000-0000-4000-8000-000000000001'
const BEA = 'a1600000-0000-4000-8000-000000000002'
const CAL = 'a1600000-0000-4000-8000-000000000003'
const DAN = 'a1600000-0000-4000-8000-000000000004' // claims an imported historical identity (Bundle 7B, DR-044)
const OUTSIDER = 'a1600000-0000-4000-8000-0000000000ff' // signed in, no profile

export async function introductionDatabaseChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db)
  const claim = (sub) => member(sub, async () => (await one('select public.claim_introduction() c')).c)
  const stored = async (sub) => (await one('select introduction_claimed_at t from public.member_preferences where user_id = $1', [sub]))?.t ?? null

  for (const [i, id] of [ALEX, BEA, CAL].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`m16-${i}@example.test`, `m16-${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, `m16-${i}@example.test`, JSON.stringify({ invite_token: `m16-${i}` })])
  }

  ok('new accounts start never offered: no preference row, nothing backfilled',
    (await one('select count(*)::int c from public.member_preferences where user_id = any($1)', [[ALEX, BEA, CAL]])).c === 0)

  // -- One claim per account -------------------------------------------------------------------------------------------
  ok('the first claim succeeds and records when', await claim(ALEX) === true && (await stored(ALEX)) instanceof Date)
  const first = (await stored(ALEX)).getTime()
  ok('every later claim is refused and leaves the recorded time unchanged',
    await claim(ALEX) === false && await claim(ALEX) === false && (await stored(ALEX)).getTime() === first)
  ok('the owner reads the status through the existing SELECT',
    (await member(ALEX, () => one('select introduction_claimed_at t from public.member_preferences'))).t instanceof Date)

  // An account that already has a preference row (expense visibility saved earlier) is still never offered.
  await member(BEA, () => q('select public.set_my_expense_visibility(true)'))
  ok('an existing preference row starts with no claim', (await one('select introduction_claimed_at t from public.member_preferences where user_id = $1', [BEA])).t === null)
  ok('its first claim succeeds and keeps the other preference',
    await claim(BEA) === true && (await one('select show_expenses_by_default s from public.member_preferences where user_id = $1', [BEA])).s === true)
  await member(BEA, () => q('select public.set_my_expense_visibility(false)'))
  ok('saving another preference afterwards leaves the claim in place', (await stored(BEA)) instanceof Date && await claim(BEA) === false)

  // -- Isolation -------------------------------------------------------------------------------------------------------
  ok('another member cannot see the status', (await member(CAL, () => q('select * from public.member_preferences'))).length === 0)
  ok('one member\'s claim does not consume another\'s', await stored(CAL) === null && await claim(CAL) === true)

  // -- Imported history and identity claims never count as an introduction (DR-044, DR-090) --------------------------------
  // An imported historical identity is not an account, and claiming one at sign-up must leave the member never offered.
  await db.query("insert into legacy_identities(legacy_name) values ('M16 Imported Name')")
  await db.query("insert into invitations(email, token_hash, expires_at) values ('m16-dan@example.test', encode(extensions.digest('m16-dan', 'sha256'), 'hex'), now() + interval '7 days')")
  await db.query(`insert into invitation_legacy_identities(invitation_id, legacy_identity_id)
    select i.id, l.id from invitations i, legacy_identities l where i.email = 'm16-dan@example.test' and l.legacy_name = 'M16 Imported Name'`)
  await db.query("insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'm16-dan@example.test', now(), '{\"provider\":\"email\"}', $2)",
    [DAN, JSON.stringify({ invite_token: 'm16-dan' })])
  const claimed = await member(DAN, () => one('select public.claim_my_legacy_identities() r'))
  ok('the account claims its imported identity', claimed.r?.status === 'ok' && (await one("select user_id u from legacy_identities where legacy_name = 'M16 Imported Name'")).u === DAN, JSON.stringify(claimed.r))
  ok('and is still never offered: no preference row, no claim time',
    (await one('select count(*)::int c from public.member_preferences where user_id = $1', [DAN])).c === 0 && await stored(DAN) === null)
  ok('only an explicit introduction claim sets it, once', await claim(DAN) === true && (await stored(DAN)) instanceof Date && await claim(DAN) === false)

  // -- Nothing can clear or move a claim -------------------------------------------------------------------------------
  const clear = await failure(() => member(ALEX, () => q('update public.member_preferences set introduction_claimed_at = null')))
  ok('a member cannot clear their own claim (no column privilege)', /permission denied/.test(clear?.message ?? ''), clear?.message)
  const forge = await failure(() => member(ALEX, () => q("update public.member_preferences set introduction_claimed_at = '2020-01-01'")))
  ok('nor set it to another time', /permission denied/.test(forge?.message ?? ''), forge?.message)
  const remove = await failure(() => member(ALEX, () => q('delete from public.member_preferences')))
  ok('nor delete the row to start again', /permission denied/.test(remove?.message ?? ''), remove?.message)
  await db.query('update public.member_preferences set introduction_claimed_at = null where user_id = $1', [ALEX])
  await db.query("update public.member_preferences set introduction_claimed_at = '2020-01-01' where user_id = $1", [ALEX])
  ok('even the table owner cannot clear or move a recorded claim (write-once trigger)', (await stored(ALEX)).getTime() === first)
  ok('and the account stays consumed', await claim(ALEX) === false)
  const insertOwn = await failure(() => member(ALEX, () => q("insert into public.member_preferences (user_id, introduction_claimed_at) values ($1, now())", [ALEX])))
  ok('a member cannot insert the column directly', /permission denied/.test(insertOwn?.message ?? ''), insertOwn?.message)

  // -- Refusals --------------------------------------------------------------------------------------------------------
  const anon = await failure(() => as('anon', null, () => q('select public.claim_introduction()')))
  ok('signed-out callers cannot claim', /permission denied/.test(anon?.message ?? ''), anon?.message)
  const anonRead = await failure(() => as('anon', null, () => q('select introduction_claimed_at from public.member_preferences')))
  ok('signed-out callers cannot read any status', /permission denied/.test(anonRead?.message ?? ''), anonRead?.message)
  const outsider = await failure(() => claim(OUTSIDER))
  ok('an account without a profile cannot claim (42501)', outsider?.code === '42501', outsider?.message)
  ok('and nothing was written for it', (await one('select count(*)::int c from public.member_preferences where user_id = $1', [OUTSIDER])).c === 0)
  const server = await failure(() => as('service_role', null, () => q('select public.claim_introduction()')))
  ok('service_role cannot claim (no execute)', /permission denied/.test(server?.message ?? ''), server?.message)

  // -- Catalog ---------------------------------------------------------------------------------------------------------
  const fn = await one(`select p.prosecdef d, p.proconfig c, p.provolatile v,
      has_function_privilege('authenticated', p.oid, 'execute') a, has_function_privilege('anon', p.oid, 'execute') n,
      has_function_privilege('service_role', p.oid, 'execute') s
    from pg_proc p where p.oid = 'public.claim_introduction()'::regprocedure`)
  ok('claim_introduction is SECURITY DEFINER, volatile, with an empty search_path, executable by authenticated only',
    fn.d === true && fn.v === 'v' && JSON.stringify(fn.c) === '["search_path=\\"\\""]' && fn.a && !fn.n && !fn.s, JSON.stringify(fn))
  const guard = await one(`select p.proconfig c, has_function_privilege('authenticated', p.oid, 'execute') a,
      has_function_privilege('service_role', p.oid, 'execute') s, has_function_privilege('anon', p.oid, 'execute') n
    from pg_proc p where p.oid = 'private.keep_introduction_claim()'::regprocedure`)
  ok('the write-once guard has a fixed search_path and no execute grant', JSON.stringify(guard.c) === '["search_path=\\"\\""]' && !guard.a && !guard.s && !guard.n, JSON.stringify(guard))
  ok('no API role holds a write privilege on the column',
    (await one(`select count(*)::int c from information_schema.column_privileges
      where table_name = 'member_preferences' and column_name = 'introduction_claimed_at' and privilege_type <> 'SELECT'
        and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')`)).c === 0)
  ok('service_role still holds nothing on member_preferences',
    (await one(`select count(*)::int c from information_schema.role_table_grants where table_name = 'member_preferences' and grantee = 'service_role'`)).c === 0)
  ok('the trigger runs before update, for each row',
    (await one(`select count(*)::int c from information_schema.triggers where trigger_name = 'member_preferences_keep_introduction_claim'
      and event_manipulation = 'UPDATE' and action_timing = 'BEFORE' and action_orientation = 'ROW'`)).c === 1)
}
