// MIG-056: an email link is not a sign-in. Run on PostgreSQL permissions with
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
  // Test contract: a step passes only when it returns exactly `true`. Anything else (a diagnostic array, object or string, `undefined`, a
  // truthy number) is a failure and is printed. A step therefore reads `return <condition> || <diagnostic>`: the diagnostic can never pass.
  const step = async (title, fn) => {
    try {
      const result = await fn()
      ok(title, result === true, result === true ? undefined : `step did not return true: ${JSON.stringify(result) ?? String(result)}`)
    } catch (e) { ok(title, false, e.stack ?? e.message) }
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
      and has_any_column_privilege('authenticated', c.oid, 'select') order by 1`)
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
  await step('a link-only session cannot write: RSVP, ticket, username, profile and a direct table insert leave the database exactly as it was, and each distinct value is stored only by the password session', async () => {
    const state = async () => ({
      rsvp: (await one('select count(*)::int n from rsvps where show_id = $1 and user_id = $2', [showId, MEMBER])).n,
      ticket: (await one('select count(*)::int n from show_ticket_status where show_id = $1 and user_id = $2', [showId, MEMBER])).n,
      username: (await one('select count(*)::int n from member_usernames where user_id = $1', [MEMBER])).n,
      bio: (await one('select bio from profiles where id = $1', [MEMBER])).bio,
      preferences: (await one('select count(*)::int n from member_preferences where user_id = $1', [MEMBER])).n,
    })
    const attempt = (tag) => async () => ({
      rsvp: await failure(() => q("select public.set_my_rsvp($1, 'going')", [showId])),
      ticket: await failure(() => q("select public.save_my_ticket($1, 'secured', null, null)", [showId])),
      username: await failure(() => q('select public.set_my_username($1)', ['gate' + tag])),
      profile: await failure(() => q('update public.profiles set bio = $1 where id = $2 returning id', ['bio written by the ' + tag + ' session', MEMBER])),
      profileRows: (await q('select 1 from public.profiles where id = $1', [MEMBER])).length,
      // A plain table insert, with no function in between: only the table's own policy can refuse it.
      preferences: await failure(() => q('insert into public.member_preferences(user_id) values ($1)', [MEMBER])),
    })
    const before = await state()
    const viaLink = await sessions(MEMBER).link(attempt('link'))
    const afterLink = await state()
    const linkRefused = viaLink.rsvp !== null && viaLink.ticket !== null && viaLink.username !== null && viaLink.preferences !== null && viaLink.profileRows === 0
    const unchanged = JSON.stringify(before) === JSON.stringify(afterLink) && afterLink.bio !== 'bio written by the link session'
    const viaPassword = await sessions(MEMBER).password(attempt('password'))
    const afterPassword = await state()
    const passwordWrote = viaPassword.rsvp === null && viaPassword.ticket === null && viaPassword.username === null && viaPassword.profile === null && viaPassword.preferences === null &&
      afterPassword.preferences === 1 && afterPassword.rsvp === 1 && afterPassword.ticket === 1 && afterPassword.username === 1 && afterPassword.bio === 'bio written by the password session'
    return (linkRefused && unchanged && passwordWrote) || { before, afterLink, afterPassword, link: Object.fromEntries(Object.entries(viaLink).map(([k, v]) => [k, v?.message ?? v])), password: Object.fromEntries(Object.entries(viaPassword).map(([k, v]) => [k, v?.message ?? v])) }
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
  await step('a member RPC that raises (claim_introduction) refuses a link-only session and stores nothing; the same account by password claims it', async () => {
    const claimed = async () => (await one('select introduction_claimed_at is not null c from member_preferences where user_id = $1', [MEMBER]))?.c ?? false
    const before = await claimed()
    const link = await sessions(MEMBER).link(() => failure(() => q('select public.claim_introduction() r')))
    const afterLink = await claimed()
    const password = await sessions(MEMBER).password(() => one('select public.claim_introduction() r'))
    return (before === false && link !== null && /Only members/.test(link.message) && afterLink === false && password.r === true && (await claimed()) === true) ||
      { before, link: link?.message, afterLink, password: password?.r }
  })
  await step('a member RPC that returns rows (attendance_overrides) returns none to a link-only session where the same account by password receives its own', async () => {
    // A past show the member attended and reviewed, so the function has something to return.
    await db.query("insert into shows(title, date_time, time_local, venue, city) values ('Gate Past Show', now() - interval '30 days', '20:00', 'Gate Hall', 'Testville')")
    const past = (await one("select id from shows where title = 'Gate Past Show'")).id
    await db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [past, MEMBER])
    await db.query('insert into show_attendance_selections(user_id, show_id, reviewed_revision) values ($1, $2, 0)', [MEMBER, past])
    // Two billed acts, one seen: a partial attendance, which is what the function reports.
    await db.query("insert into show_lineup(show_id, slot, billed_name) values ($1, 0, 'Gate Act A'), ($1, 1, 'Gate Act B')", [past])
    const seenAct = (await one("select id from show_lineup where show_id = $1 and slot = 0", [past])).id
    await db.query('insert into show_attendance_entries(user_id, show_id, entry_id) values ($1, $2, $3)', [MEMBER, past, seenAct])
    const read = (s) => s(async () => (await q('select * from public.attendance_overrides(array[$1::uuid])', [past])).length)
    const viaPassword = await read(sessions(MEMBER).password)
    const viaLink = await read(sessions(MEMBER).link)
    return (viaPassword > 0 && viaLink === 0) || { viaPassword, viaLink }
  })
  // V2.3.6: a gate is also one of these helpers. Each asks is_member() or is_admin() itself, checked first, so the list cannot become a way round.
  const HELPERS = ['require_permission', 'may', 'feature_open', 'feature_state', 'correction_kinds', 'require_badge_revoker', 'require_account_admin']
  const GATES = `is_member|is_admin|has_primary_session|is_account_holder|private\\.(${HELPERS.join('|')})\\(`
  await step('the permission and feature helpers other functions rely on check membership or administration themselves, and only reach it through each other', async () => {
    const rows = await q("select p.proname n, p.prosecdef d, p.prosrc s from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname = any ($1)", [HELPERS])
    const direct = rows.filter((x) => /private\.is_(member|admin)\(\)/.test(x.s)).map((x) => x.n).sort()
    const through = rows.filter((x) => !direct.includes(x.n))
    return (rows.length === HELPERS.length && rows.every((x) => x.d) && through.every((x) => /private\.(may|require_permission)\(/.test(x.s)) && direct.includes('may')) || { direct, through: through.map((x) => x.n), rows: rows.map((x) => [x.n, x.d]) }
  })
  // V2.3.7 (MIG-173): the gate of the few functions a member can still call while their account is scheduled to be deleted. is_member() asks it first.
  await step('the gate for a member who is leaving asks for the primary session itself, is reached through is_member(), and no API role can call it', async () => {
    const r = await one(`select p.prosecdef d, p.prosrc s, (select m.prosrc from pg_proc m where m.oid = 'private.is_member()'::regprocedure) m,
      has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute') x
      from pg_proc p where p.oid = 'private.is_account_holder()'::regprocedure`)
    return (r.d && !r.x && /private\.has_primary_session\(\)/.test(r.s) && /private\.is_account_holder\(\) and/.test(r.m)) || r
  })
  await step('every function the API roles can run that decides on auth.uid() alone is SECURITY INVOKER (bound by the policies above); no definer function trusts a bare subject', async () => {
    const rows = await q(`select p.oid::regprocedure::text fn, p.prosecdef definer from pg_proc p
      where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prokind = 'f'
        and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
        and p.prosrc ~ 'auth\\.uid\\(\\)' and p.prosrc !~ '${GATES}'
      order by 1`)
    const definers = rows.filter((r) => r.definer).map((r) => r.fn)
    return definers.length === 0 || definers
  })
  await step('every SECURITY DEFINER function an API role can run checks membership, administration or the primary session itself; the only exceptions are three public readers, the list the hiding policies ask, and two pure key normalisers', async () => {
    // Security Advisor register (AUTH-D06): these four are the intentional, ungated definers. get_registration_mode is the sign-up page's
    // read of a one-word policy; the two keys are pure string functions over their argument that touch no table.
    // invitation_preview (MIG-108) is the invitation page's read of the one invitation whose 256-bit token the reader holds; what it may
    // answer is checked in invitation-preview-database.mjs.
    // account_functions (MIG-173) says which of two account functions are turned on. leaving_member_ids is asked by the policies that hide those members;
    // the private schema is not reachable through the API.
    const intentional = ['public.account_functions', 'private.leaving_member_ids', 'public.get_registration_mode', 'public.invitation_preview', 'private.import_name_key', 'private.venue_key']
    const rows = await q(`select p.pronamespace::regnamespace::text || '.' || p.proname fn from pg_proc p
      where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prokind = 'f' and p.prosecdef
        and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
        and p.prosrc !~ '${GATES}'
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
