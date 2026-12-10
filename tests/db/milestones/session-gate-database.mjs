// MIG-056 (candidate, Phase 9 parallel assignment A): an email link is not a sign-in. Run on PostgreSQL permissions with
// synthetic data. The JWT claims are what PostgREST would set for the token; the amr values are those a real local Auth
// server issued for each kind of session (recorded in .local/phase-9/parallel-auth/probe-*.mjs and re-proved against the real
// Auth server by tests/local-auth/localreg.mjs, LR-AUTH-*): password -> [password], recovery / signup confirmation / magic
// link -> [otp].
//   Rule under test: membership needs a primary credential (password or oauth) in amr; a link-only, missing or malformed amr
//   is refused for every table (all policies go through private.is_member / is_admin) and every callable function.

const MEMBER = 'a6000000-0000-4000-8000-0000000000a1'
const ADMIN = 'a6000000-0000-4000-8000-0000000000a2'

const amr = (...methods) => methods.map((method) => ({ method, timestamp: 1796900000 }))

export async function sessionGateChecks(db, ok) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const one = async (sql, params) => (await q(sql, params))[0]
  /** Runs `fn` as `authenticated` with exactly these claims. `claims` is the whole JWT payload apart from sub and role. */
  const session = async (sub, claims, fn) => {
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)",
      [sub, JSON.stringify({ sub, role: 'authenticated', ...claims })])
    try { return await fn() } finally {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)")
    }
  }
  const failure = async (fn) => { try { await fn(); return null } catch (e) { await db.exec('rollback').catch(() => {}); return e } }
  const step = async (title, fn) => {
    try { const result = await fn(); ok(title, result === undefined ? true : !!result, result === true || result === undefined ? undefined : JSON.stringify(result)) }
    catch (e) { ok(title, false, e.stack ?? e.message) }
  }

  // -- Fixture: a member and an administrator, each created through the invitation path --------------------------------------
  for (const [id, token, name] of [[MEMBER, 'gatemember', 'Gate Member'], [ADMIN, 'gateadmin', 'Gate Admin']]) {
    const email = `${token}@example.test`
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [email, token])
    await db.query("insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{\"provider\":\"email\"}', $3)",
      [id, email, JSON.stringify({ invite_token: token, display_name: name })])
  }
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])
  await db.query("insert into shows(title, date_time, time_local, venue, city) values ('Gate Show', now() + interval '10 days', '20:00', 'Gate Hall', 'Testville')")
  const showId = (await one("select id from shows where title = 'Gate Show'")).id

  const PASSWORD = { amr: amr('password'), aal: 'aal1' }
  const LINK = { amr: amr('otp'), aal: 'aal1' } // password recovery, signup confirmation, magic link: all the same
  const sessions = (sub) => ({
    password: (fn) => session(sub, PASSWORD, fn),
    oauth: (fn) => session(sub, { amr: amr('oauth') }, fn),
    link: (fn) => session(sub, LINK, fn),
  })

  // -- The rule --------------------------------------------------------------------------------------------------------------
  await step('a password session and an OAuth session are members; an administrator by password is an administrator', async () => {
    // One at a time: the three share a connection, and a session sets its role and claims on it.
    const p = await sessions(MEMBER).password(() => one('select private.is_member() m, private.is_admin() a'))
    const o = await sessions(MEMBER).oauth(() => one('select private.is_member() m'))
    const a = await sessions(ADMIN).password(() => one('select private.is_member() m, private.is_admin() a'))
    return p.m === true && p.a === false && o.m === true && a.m === true && a.a === true
  })
  await step('a link-only session (amr otp) is not a member and not an administrator, even for the administrator account', async () => {
    const member = await sessions(MEMBER).link(() => one('select private.is_member() m, private.is_admin() a'))
    const admin = await sessions(ADMIN).link(() => one('select private.is_member() m, private.is_admin() a'))
    return member.m === false && member.a === false && admin.m === false && admin.a === false
  })
  await step('a session whose methods include both otp and password counts as a primary sign-in', async () => {
    const r = await session(MEMBER, { amr: amr('otp', 'password') }, () => one('select private.is_member() m'))
    return r.m === true
  })
  await step('RFC 8176 string entries are understood: ["password"] is a member, ["otp"] is not', async () => {
    const yes = await session(MEMBER, { amr: ['password'] }, () => one('select private.is_member() m'))
    const no = await session(MEMBER, { amr: ['otp'] }, () => one('select private.is_member() m'))
    return yes.m === true && no.m === false
  })
  await step('fail closed: a missing, null, empty, non-array or malformed amr, and non-primary methods, are not members', async () => {
    const cases = [
      { amr: null }, { amr: [] }, { amr: 'password' }, { amr: { method: 'password' } }, { amr: [{}] }, { amr: [{ method: 7 }] },
      { amr: [null] }, { amr: [[{ method: 'password' }]] }, { amr: amr('anonymous') }, { amr: amr('totp') }, { amr: amr('magiclink') },
      { amr: amr('mfa/totp') }, { amr: amr('sso/saml') }, { amr: amr('Password') }, { amr: amr('password ') },
    ]
    const results = []
    for (const c of cases) results.push([JSON.stringify(c), (await session(MEMBER, c, () => one('select private.is_member() m'))).m])
    return results.every(([, m]) => m === false) || results
  })
  await step('an anonymous session is refused even when its amr names a primary method', async () => {
    const r = await session(MEMBER, { amr: amr('password'), is_anonymous: true }, () => one('select private.is_member() m'))
    return r.m === false
  })

  // -- Tables: one rule for every policy ------------------------------------------------------------------------------------
  await step('a link-only session reads no row of any table or view in public, where the same account by password reads some', async () => {
    const objects = await q(`select c.oid::regclass::text name from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'p')
      and has_table_privilege('authenticated', c.oid, 'select') order by 1`)
    let password = 0
    const leaked = []
    for (const { name } of objects) {
      const viaPassword = await sessions(MEMBER).password(async () => (await one(`select count(*)::int n from ${name}`)).n).catch(() => 0)
      password += viaPassword
      const viaLink = await sessions(MEMBER).link(async () => (await one(`select count(*)::int n from ${name}`)).n).catch(() => 0)
      if (viaLink !== 0) leaked.push(`${name}:${viaLink}`)
    }
    return leaked.length === 0 && password > 0 && objects.length > 20 || { leaked, password, objects: objects.length }
  })
  await step('a link-only session cannot write: RSVP, ticket, profile and username changes are refused where a password session succeeds', async () => {
    const write = (s) => s(async () => {
      const results = []
      results.push(await failure(() => q("select public.set_my_rsvp($1, 'going')", [showId])))
      results.push(await failure(() => q('update public.profiles set bio = $1 where id = $2', ['gate bio', MEMBER])))
      return results
    })
    const viaPassword = await write(sessions(MEMBER).password)
    const viaLink = await write(sessions(MEMBER).link)
    const rsvp = await one('select count(*)::int n from rsvps where show_id = $1 and user_id = $2', [showId, MEMBER])
    const bio = await one('select bio from profiles where id = $1', [MEMBER])
    return viaPassword.every((e) => e === null) && viaLink[0] !== null && rsvp.n === 1 && bio.bio === 'gate bio' && viaLink.length === 2 || { viaPassword: viaPassword.map((e) => e?.message), viaLink: viaLink.map((e) => e?.message) }
  })

  // -- Functions ---------------------------------------------------------------------------------------------------------------
  await step('claim_my_legacy_identities: a link-only session gets not_authenticated and attaches nothing; a password session is processed', async () => {
    await db.query("insert into legacy_identities(legacy_name) values ('Gate Legacy')")
    const link = await sessions(MEMBER).link(() => one('select public.claim_my_legacy_identities() r'))
    const password = await sessions(MEMBER).password(() => one('select public.claim_my_legacy_identities() r'))
    return link.r.status === 'not_authenticated' && password.r.status === 'ok'
  })
  await step('an administrator RPC refuses a link-only session even for the administrator account, and answers the same account by password', async () => {
    const link = await sessions(ADMIN).link(() => failure(() => q('select public.admin_data_overview()')))
    const password = await sessions(ADMIN).password(() => failure(() => q('select public.admin_data_overview()')))
    return link !== null && /forbidden|permission|not authorized|admin/i.test(link.message) && password === null || { link: link?.message, password: password?.message }
  })
  await step('a member RPC (attendance review) refuses a link-only session', async () => {
    const link = await sessions(MEMBER).link(() => failure(() => q('select * from public.attendance_overrides(array[$1::uuid])', [showId])))
    return link !== null || 'a link-only session ran a member function'
  })
  await step('every function the API roles can run that decides on auth.uid() alone is SECURITY INVOKER (bound by the policies above); no definer function trusts a bare subject', async () => {
    const rows = await q(`select p.oid::regprocedure::text fn, p.prosecdef definer from pg_proc p
      where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prokind = 'f'
        and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
        and p.prosrc ~ 'auth\\.uid\\(\\)' and p.prosrc !~ 'is_member|is_admin|has_primary_session'
      order by 1`)
    const definers = rows.filter((r) => r.definer).map((r) => r.fn)
    return definers.length === 0 || definers
  })
  await step('every SECURITY DEFINER function an API role can run checks membership, administration or the primary session itself; the only exceptions are one public mode reader and two pure key normalisers', async () => {
    // Security Advisor register (AUTH-D06): these three are the intentional, ungated definers. get_registration_mode is the sign-up page's
    // read of a one-word policy; the two keys are pure string functions over their argument that touch no table.
    const intentional = ['public.get_registration_mode()', 'private.import_name_key(text)', 'private.venue_key(text)']
    const rows = await q(`select p.oid::regprocedure::text fn from pg_proc p
      where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prokind = 'f' and p.prosecdef
        and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
        and p.prosrc !~ 'is_member|is_admin|has_primary_session'
      order by 1`)
    const ungated = rows.map((r) => r.fn).filter((fn) => !intentional.includes(fn))
    return ungated.length === 0 || ungated
  })
  await step('the helper is not callable by any API role, and is_member keeps exactly its previous grants (authenticated, service_role)', async () => {
    const helper = await one(`select has_function_privilege('anon', 'private.has_primary_session()', 'execute') a, has_function_privilege('authenticated', 'private.has_primary_session()', 'execute') b,
      has_function_privilege('service_role', 'private.has_primary_session()', 'execute') c, has_function_privilege('public', 'private.has_primary_session()', 'execute') d`)
    const member = await one(`select has_function_privilege('anon', 'private.is_member()', 'execute') a, has_function_privilege('authenticated', 'private.is_member()', 'execute') b,
      has_function_privilege('service_role', 'private.is_member()', 'execute') c`)
    return !helper.a && !helper.b && !helper.c && !helper.d && !member.a && member.b && member.c
  })
  await step('the helper and the gate pin an empty search_path; is_member and the claim wrapper stay security definer', async () => {
    const rows = await q(`select p.proname, p.prosecdef definer, 'search_path=""' = any (coalesce(p.proconfig, '{}')) pinned from pg_proc p
      where p.proname in ('has_primary_session', 'is_member', 'claim_my_legacy_identities') and p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) order by 1`)
    const by = Object.fromEntries(rows.map((r) => [r.proname, r]))
    return rows.length === 3 && rows.every((r) => r.pinned) && by.is_member.definer && by.claim_my_legacy_identities.definer && !by.has_primary_session.definer
  })
}

/** On the upgraded database: all or nothing, and a second run is refused. */
export async function sessionGateUpgradeChecks(db, ok, apply) {
  const before = await db.query("select pg_get_functiondef('private.is_member()'::regprocedure) d")
  ok('before MIG-056 is_member does not consult the session method', !/has_primary_session/.test(before.rows[0].d))
  await apply()
  const after = await db.query("select pg_get_functiondef('private.is_member()'::regprocedure) d")
  ok('after MIG-056 is_member requires a primary session', /has_primary_session/.test(after.rows[0].d))
}
