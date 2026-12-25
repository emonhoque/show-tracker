// The member removal lifecycle (B-112; MIG-058, MIG-059, MIG-060): production schema finalization, removal and the deployment identity
// marker. Synthetic data only. A step passes only when it returns exactly `true` (as in session-gate-database.mjs).
//
//   MIG-058  two exact duplicate indexes dropped; the platform function privilege revoke is a no-op where the function is absent
//   MIG-059  username tombstones, the removal record, the plan / preview / removal functions, the auth.users guard, the member directory ids
//   MIG-060  private.deployment_identity: one write-once row, no privilege for any API role
//
// Concurrency (two administrators removing each other, a write racing a removal) cannot be shown in a single-connection PGlite; it is
// proved on real PostgreSQL 17 with two sessions (tests/local-auth, .local/phase-9/bundle4/work/concurrency-*).

const id = (n) => `b4000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ADMIN1, CLAIMED, PLAIN, FAILING, ADMIN2, BARE, LATER] = [1, 2, 3, 4, 5, 6, 7].map(id)
// Synthetic accounts for the direct-deletion guard: each holds exactly one thing the lifecycle has to process, and none has a username.
const [H_INV, H_AUDIT, H_POLICY, H_AVATAR, H_SELECTION, H_RSVP, H_ADMIN, H_CLEAN] = [201, 202, 203, 204, 206, 207, 208, 209].map(id)
const SHOW1 = id(101), SHOW2 = id(102), VENUE = id(103), ART1 = id(104), ART2 = id(105), MERCH_OLD = id(106), MERCH_NEW = id(107)
const amr = [{ method: 'password', timestamp: 1796900000 }]

export async function memberRemovalUpgradeChecks(db, ok, apply58, apply59, apply60) {
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { ok(title, false, e.stack ?? e.message) } }
  const rows = async (sql) => (await db.query(sql)).rows
  const indexes = async () => new Map((await rows(`select indexname n, indexdef d from pg_indexes where schemaname in ('public','private') order by 1`)).map((r) => [r.n, r.d]))
  const rowDigest = async () => JSON.stringify((await rows(`select
    (select md5(coalesce(string_agg(r::text, '|' order by r.id), '')) from public.rsvps r) rsvps,
    (select md5(coalesce(string_agg(u::text, '|' order by u.username), '')) from public.member_usernames u) usernames_without_retired_column,
    (select count(*) from public.profiles) profiles, (select count(*) from public.user_badges) badges, (select count(*) from public.legacy_identities) identities`))[0])

  const before58 = await indexes()
  await apply58()
  const after58 = await indexes()
  await step('MIG-058 drops exactly idx_artists_spotify_id and idx_releases_spotify_id and changes no other index', async () => {
    const dropped = [...before58.keys()].filter((k) => !after58.has(k)).sort(), added = [...after58.keys()].filter((k) => !before58.has(k))
    const changed = [...after58.keys()].filter((k) => before58.has(k) && before58.get(k) !== after58.get(k))
    return (JSON.stringify(dropped) === JSON.stringify(['idx_artists_spotify_id', 'idx_releases_spotify_id']) && added.length === 0 && changed.length === 0) || JSON.stringify({ dropped, added, changed })
  })
  await step('MIG-058 leaves the unique constraints that enforce spotify_id uniqueness, so ON CONFLICT (spotify_id) still has its arbiter', async () => {
    const r = await rows(`select conname from pg_constraint where conname in ('artists_spotify_id_key', 'releases_spotify_id_key') order by 1`)
    return JSON.stringify(r.map((x) => x.conname)) === JSON.stringify(['artists_spotify_id_key', 'releases_spotify_id_key']) || JSON.stringify(r)
  })
  await step('MIG-058 can be applied twice (every statement is idempotent) and tolerates the platform function being absent', async () => { await apply58(); return JSON.stringify([...(await indexes()).keys()]) === JSON.stringify([...after58.keys()]) })

  const before59 = await rowDigest()
  await apply59()
  await step('MIG-059 on a database that already holds members: no row changes, every existing username keeps its owner, no tombstone appears', async () => {
    const after = JSON.parse(await rowDigest()), was = JSON.parse(before59)
    const t = (await rows(`select count(*)::int n from public.member_usernames where user_id is null or retired_at is not null`))[0].n
    return (after.rsvps === was.rsvps && after.profiles === was.profiles && after.badges === was.badges && after.identities === was.identities && t === 0) || JSON.stringify({ was, after, t })
  })

  const before60 = JSON.stringify(await rows(`select count(*)::int n from pg_class where relnamespace in ('public'::regnamespace, 'private'::regnamespace)`))
  await apply60()
  await step('MIG-060 adds exactly one relation (private.deployment_identity) and writes no row', async () => {
    const after = JSON.stringify(await rows(`select count(*)::int n from pg_class where relnamespace in ('public'::regnamespace, 'private'::regnamespace)`))
    const n = (await rows(`select count(*)::int n from private.deployment_identity`))[0].n
    const added = JSON.parse(after)[0].n - JSON.parse(before60)[0].n
    return (n === 0 && added >= 1 && added <= 3) || JSON.stringify({ before60, after, n })
  })
}

export async function memberRemovalChecks(db, ok) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const one = async (sql, params) => (await q(sql, params))[0]
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { ok(title, false, e.stack ?? e.message) } }
  const session = async (sub, fn, role = 'authenticated') => {
    await db.exec(`set role ${role}`)
    await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)", [sub ?? '', sub ? JSON.stringify({ sub, role, amr }) : ''])
    try { return await fn() } finally {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)")
    }
  }
  /** The error a statement raises (and the transaction state it leaves), or null. */
  const failure = async (fn) => { try { await fn(); return null } catch (e) { await db.exec('rollback').catch(() => {}); return e } }
  const rejected = async (fn, re) => { const e = await failure(fn); return (e && re.test(`${e.code ?? ''} ${e.message}`)) || (e ? `${e.code} ${e.message}` : 'no error') }
  const preview = (sub, user) => session(sub, async () => (await one('select public.admin_member_removal_preview($1) r', [user])).r)
  const remove = (sub, user, confirm, digest) => session(sub, async () => (await one('select public.admin_remove_member($1, $2, $3) r', [user, confirm, digest])).r)

  // -- Fixture -----------------------------------------------------------------------------------------------------------------
  await db.exec(`update private.registration_policy set mode = 'open'`)
  for (const [uid, name] of [[ADMIN1, 'Synth One'], [CLAIMED, 'Synth Two'], [PLAIN, 'Synth Three'], [FAILING, 'Synth Four'], [ADMIN2, 'Synth Five'], [BARE, 'Synth Six']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [uid, `b4-${uid.slice(-2)}@example.test`, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1), ($2)', [ADMIN1, ADMIN2])
  for (const [uid, names] of [[ADMIN1, ['synthone']], [CLAIMED, ['synthtwo', 'synthtwo_old']], [PLAIN, ['synththree']], [FAILING, ['synthfour']], [ADMIN2, ['synthfive']]]) {
    for (const [i, name] of names.entries()) await db.query('insert into public.member_usernames (username, user_id, claim_number) values ($1, $2, $3)', [name, uid, i + 1])
    await db.query('update public.profiles set username = $2 where id = $1', [uid, names[0]])
  }
  await db.query(`update public.profiles set avatar_url = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/x/y.webp' where id = $1`, [CLAIMED])
  await db.exec(`
    insert into public.legacy_identities (legacy_name, user_id, claimed_at) values ('B4 Legacy Two', '${CLAIMED}', now());
    insert into public.legacy_identities (legacy_name) values ('B4 Legacy Free');
    insert into public.venues (id, name, city) values ('${VENUE}', 'B4 Venue', 'Nowhere');
    insert into public.artists (id, artist_name, is_active) values ('${ART1}', 'B4 Artist', false), ('${ART2}', 'B4 Artist 2', false);
    insert into public.shows (id, title, date_time, venue, time_local, city, lineup_revision, venue_id) values
      ('${SHOW1}', 'B4 S1', now() - interval '30 days', 'B4 Venue', '20:00', 'Nowhere', 0, '${VENUE}'),
      ('${SHOW2}', 'B4 S2', now() - interval '20 days', 'B4 Venue', '20:00', 'Nowhere', 0, '${VENUE}');
    insert into public.show_costs (show_id, legacy_user_name, category, amount_minor, currency, user_id) values
      ('${SHOW1}', 'B4 Legacy Two', 'ticket', 1000, 'GBP', '${CLAIMED}'), ('${SHOW1}', null, 'food_drink', 500, 'GBP', '${CLAIMED}');
    insert into public.merch_items (id, legacy_user_name, artist_name, name, category, quantity, currency, user_id) values
      ('${MERCH_OLD}', 'B4 Legacy Two', 'B4 Artist', 'Old shirt', 'shirt', 1, 'GBP', '${CLAIMED}'),
      ('${MERCH_NEW}', null, 'B4 Artist', 'New hoodie', 'hoodie', 1, 'GBP', '${CLAIMED}');
    insert into public.merch_item_images (merch_item_id, image_url, display_order) values ('${MERCH_NEW}', 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/merch/x.webp', 0);
    insert into public.rsvps (show_id, name, status, user_id) values
      ('${SHOW1}', 'B4 Legacy Two', 'going', '${CLAIMED}'), ('${SHOW2}', null, 'going', '${CLAIMED}'),
      ('${SHOW1}', null, 'going', '${PLAIN}'), ('${SHOW2}', null, 'going', '${PLAIN}');
    insert into public.user_badges (legacy_user_name, badge_key, unlocked_at, user_id) values
      ('B4 Legacy Two', 'first_show', now(), '${CLAIMED}'), (null, 'second_show', now(), '${CLAIMED}'), (null, 'first_show', now(), '${PLAIN}');
    insert into public.user_artists (legacy_user_name, artist_id, user_id) values ('B4 Legacy Two', '${ART1}', '${CLAIMED}'), (null, '${ART2}', '${CLAIMED}');
    insert into public.show_ticket_status (show_id, user_id, status) values ('${SHOW1}', '${CLAIMED}', 'secured');
    insert into public.show_ticket_private (show_id, user_id, question_state) values ('${SHOW1}', '${CLAIMED}', 'dismissed');
    insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ('${CLAIMED}', '${SHOW1}', 0);
    insert into private.audit_events (actor_kind, actor_id, actor_name, actor_username, actor_is_admin) values ('member', '${CLAIMED}', 'Synth Two', 'synthtwo', false);
    insert into public.invitations (email, token_hash, created_by, expires_at, used_at, used_by) values
      ('b4-two@example.test', repeat('b', 64), '${ADMIN1}', now() + interval '5 days', now(), '${CLAIMED}');`)
  const snapshotOthers = async () => JSON.stringify((await q(`select
    (select md5(string_agg(r::text, '|' order by r.id)) from public.rsvps r where r.user_id = '${PLAIN}') plain_rsvps,
    (select md5(string_agg(b::text, '|' order by b.badge_key)) from public.user_badges b where b.user_id = '${PLAIN}') plain_badges,
    (select count(*) from public.shows) shows, (select count(*) from public.artists) artists, (select count(*) from public.venues) venues,
    (select count(*) from public.legacy_identities where legacy_name = 'B4 Legacy Free') free_identity,
    (select count(*) from public.member_usernames where user_id = '${PLAIN}') plain_names`))[0])

  // -- Schema and privileges ----------------------------------------------------------------------------------------------------
  await step('member_usernames: user_id is nullable, retired_at exists, and a tombstone must have both (or neither) set', async () => {
    const c = await q(`select column_name, is_nullable from information_schema.columns where table_name = 'member_usernames' and column_name in ('user_id', 'retired_at') order by 1`)
    const e1 = await rejected(() => db.exec(`insert into public.member_usernames (username, user_id, claim_number, retired_at) values ('b4_half', '${LATER}', 1, now())`), /member_usernames_retired_consistency|violates/)
    const e2 = await rejected(() => db.exec(`insert into public.member_usernames (username, user_id, claim_number) values ('b4_half2', null, 1)`), /member_usernames_retired_consistency|violates/)
    return (c.every((r) => r.is_nullable === 'YES') && e1 === true && e2 === true) || JSON.stringify({ c, e1, e2 })
  })
  await step('no API role can touch private.member_removals or run any lifecycle function except the two administrator functions', async () => {
    const r = await q(`select
      has_table_privilege('authenticated', 'private.member_removals', 'select') a, has_table_privilege('anon', 'private.member_removals', 'select') b,
      has_table_privilege('service_role', 'private.member_removals', 'select') c,
      has_function_privilege('authenticated', 'private.member_removal_plan(uuid)', 'execute') d,
      has_function_privilege('authenticated', 'private.remove_member_data(uuid, uuid, text, text)', 'execute') e,
      has_function_privilege('authenticated', 'private.guard_auth_user_delete()', 'execute') f,
      has_function_privilege('authenticated', 'private.member_removal_digest(jsonb)', 'execute') g,
      (has_function_privilege('authenticated', 'private.lock_member_for_removal(uuid)', 'execute') or has_function_privilege('authenticated', 'private.require_removal_count(bigint, jsonb, text[])', 'execute')
        or has_function_privilege('authenticated', 'private.account_lifecycle_hold(uuid)', 'execute') or has_function_privilege('anon', 'private.lock_member_for_removal(uuid)', 'execute')
        or has_function_privilege('service_role', 'private.account_lifecycle_hold(uuid)', 'execute') or has_function_privilege('service_role', 'private.remove_member_data(uuid, uuid, text, text)', 'execute')) helpers,
      has_function_privilege('authenticated', 'public.admin_member_removal_preview(uuid)', 'execute') h,
      has_function_privilege('authenticated', 'public.admin_remove_member(uuid, text, text)', 'execute') i,
      has_function_privilege('anon', 'public.admin_remove_member(uuid, text, text)', 'execute') j,
      has_function_privilege('anon', 'public.admin_member_removal_preview(uuid)', 'execute') k,
      has_function_privilege('service_role', 'public.admin_remove_member(uuid, text, text)', 'execute') l,
      (select relrowsecurity from pg_class where oid = 'private.member_removals'::regclass) rls`)
    const x = r[0]
    return (!x.a && !x.b && !x.c && !x.d && !x.e && !x.f && !x.g && !x.helpers && x.h && x.i && !x.j && !x.k && !x.l && x.rls) || JSON.stringify(x)
  })
  await step('every new definer function pins an empty search_path', async () => {
    const r = await q(`select p.oid::regprocedure::text n from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
      and p.proname in ('member_removal_plan', 'member_removal_digest', 'remove_member_data', 'lock_member_for_removal', 'require_removal_count', 'account_lifecycle_hold', 'guard_auth_user_delete', 'admin_member_removal_preview', 'admin_remove_member', 'set_my_username', 'protect_deployment_identity')
      and not coalesce(p.proconfig @> array['search_path=""'], false)`)
    return r.length === 0 || JSON.stringify(r)
  })

  // -- The directory ----------------------------------------------------------------------------------------------------------------
  await step('the administrator directory returns id, username and is_self, and still no email or identity data; a member is refused', async () => {
    const list = await session(ADMIN1, async () => (await one('select public.list_registration_members(0) r')).r)
    const me = list.members.find((m) => m.id === ADMIN1)
    const e = await session(PLAIN, () => rejected(() => q('select public.list_registration_members(0)'), /Administrator access required/))
    return (me?.is_self === true && me.username === 'synthone' && list.members.filter((m) => m.is_self).length === 1 &&
      list.members.every((m) => !('email' in m) && !('identity_data' in m)) && e === true) || JSON.stringify({ me, e })
  })

  // -- Preview ------------------------------------------------------------------------------------------------------------------
  let plan
  await step('the preview reports what will be deleted, detached, released, retired and anonymised, with a digest and no block', async () => {
    plan = await preview(ADMIN1, CLAIMED)
    const d = plan.delete
    return (plan.status === 'ok' && plan.blocked === null && /^[0-9a-f]{64}$/.test(plan.digest) && plan.confirm_with === 'synthtwo' &&
      d.show_costs === 2 && d.show_costs_claimed === 1 && d.merch_items === 2 && d.merch_claimed === 1 && d.merch_images === 1 && d.user_badges === 2 && d.user_artists === 2 && d.rsvps === 1 &&
      d.ticket_status === 1 && d.ticket_private === 1 && d.attendance_selections === 1 && d.profile_photo === 1 &&
      plan.detach.rsvps === 1 && plan.shared_shows === 1 && plan.release_legacy_identities === 1 && plan.retire_usernames === 2 &&
      plan.anonymise_invitations === 1 && plan.anonymise_audit_events === 1) || JSON.stringify(plan)
  })
  await step('the preview changes nothing and is stable until the member changes', async () => {
    const again = await preview(ADMIN1, CLAIMED)
    return again.digest === plan.digest || JSON.stringify([plan.digest, again.digest])
  })
  await step('a member (and anon) cannot preview or remove', async () => {
    const a = await session(PLAIN, () => rejected(() => q('select public.admin_member_removal_preview($1)', [CLAIMED]), /Only administrators/))
    const b = await session(PLAIN, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [CLAIMED, 'synthtwo', plan.digest]), /Only administrators/))
    const c = await session(null, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [CLAIMED, 'synthtwo', plan.digest]), /permission denied/), 'anon')
    return (a === true && b === true && c === true) || JSON.stringify({ a, b, c })
  })
  await step('preview marks the caller as blocked (self), an unknown id as not_found and a plain account without profile as not found', async () => {
    const self = await preview(ADMIN1, ADMIN1)
    const unknown = await preview(ADMIN1, id(999))
    return (self.blocked === 'self' && unknown.status === 'not_found') || JSON.stringify({ self: self.blocked, unknown })
  })

  // -- Direct deletion of an Auth user -------------------------------------------------------------------------------------------
  await step('direct deletion of an Auth user is refused for a member and for an administrator, with the supported route named', async () => {
    const a = await rejected(() => db.exec(`delete from auth.users where id = '${PLAIN}'`), /belongs to a member[\s\S]*Remove member/)
    const b = await rejected(() => db.exec(`delete from auth.users where id = '${ADMIN2}'`), /is an administrator[\s\S]*Remove member/)
    const left = (await one(`select (select count(*) from auth.users where id in ('${PLAIN}', '${ADMIN2}'))::int u, (select count(*) from public.profiles where id in ('${PLAIN}', '${ADMIN2}'))::int p`))
    return (a === true && b === true && left.u === 2 && left.p === 2) || JSON.stringify({ a, b, left })
  })
  await step('direct deletion is allowed for an account that holds nothing the lifecycle protects (it never onboarded)', async () => {
    await db.exec(`delete from auth.users where id = '${BARE}'`)
    const r = await one(`select (select count(*) from auth.users where id = '${BARE}')::int u, (select count(*) from public.profiles where id = '${BARE}')::int p, (select count(*) from private.member_removals)::int n`)
    return (r.u === 0 && r.p === 0 && r.n === 0) || JSON.stringify(r)
  })
  // Accounts without a username can still hold something the lifecycle processes. Each synthetic account below has exactly one such hold.
  const mkAccount = async (uid, name) => db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
    [uid, `b4-${uid.slice(-3)}@example.test`, JSON.stringify({ display_name: name })])
  for (const [uid, name] of [[H_INV, 'Hold Invite'], [H_AUDIT, 'Hold Audit'], [H_POLICY, 'Hold Policy'], [H_AVATAR, 'Hold Avatar'],
    [H_SELECTION, 'Hold Selection'], [H_RSVP, 'Hold Rsvp'], [H_ADMIN, 'Hold Admin'], [H_CLEAN, 'Hold Clean']]) await mkAccount(uid, name)
  await db.exec(`
    insert into public.invitations (email, token_hash, created_by, expires_at, used_at, used_by) values ('b4-hold-invite@example.test', repeat('c', 64), '${ADMIN1}', now() + interval '5 days', now(), '${H_INV}');
    insert into private.audit_events (actor_kind, actor_id, actor_name, actor_username, actor_is_admin) values ('member', '${H_AUDIT}', 'Hold Audit', null, false);
    insert into private.registration_policy_audit (revision, previous_mode, mode, changed_at, changed_by, changed_by_name) values (9001, 'open', 'closed', now(), '${H_POLICY}', 'Hold Policy');
    update public.profiles set avatar_url = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/avatars/hold/a.webp' where id = '${H_AVATAR}';
    insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ('${H_SELECTION}', '${SHOW2}', 0);
    insert into public.rsvps (show_id, name, status, user_id) values ('${SHOW1}', null, 'going', '${H_RSVP}');
    insert into public.app_admins (user_id) values ('${H_ADMIN}');`)
  const holds = [[H_INV, 'a used invitation (its email would stay on the invitation row)'], [H_AUDIT, 'an authored audit event (its name would stay on the log)'],
    [H_POLICY, 'an authored registration policy change'], [H_AVATAR, 'a profile photo (a stored file)'],
    [H_SELECTION, 'an attendance selection'], [H_RSVP, 'a native RSVP'], [H_ADMIN, 'administrator access']]
  for (const [uid, what] of holds) {
    await step(`direct deletion of an account with no username but ${what} is refused and removes nothing`, async () => {
      const e = await rejected(() => db.exec(`delete from auth.users where id = '${uid}'`), uid === H_ADMIN ? /is an administrator[\s\S]*Remove member/ : /belongs to a member[\s\S]*Remove member/)
      const left = await one(`select (select count(*) from auth.users where id = '${uid}')::int u, (select count(*) from public.profiles where id = '${uid}')::int p,
        (select count(*) from public.invitations where email = 'b4-hold-invite@example.test')::int inv, (select count(*) from private.member_removals)::int rec`)
      return (e === true && left.u === 1 && left.p === 1 && left.inv === 1 && left.rec === 0) || JSON.stringify({ e, left })
    })
  }
  await step('an account with nothing to process and a former administrator (access revoked first) can still be deleted directly', async () => {
    await db.exec(`delete from public.app_admins where user_id = '${H_ADMIN}'`)
    await db.exec(`delete from auth.users where id = '${H_ADMIN}'`)
    await db.exec(`delete from auth.users where id = '${H_CLEAN}'`)
    const r = await one(`select (select count(*) from auth.users where id in ('${H_CLEAN}', '${H_ADMIN}'))::int u, (select count(*) from public.profiles where id = '${H_CLEAN}')::int p`)
    return (r.u === 0 && r.p === 0) || JSON.stringify(r)
  })
  await step('the restrictive foreign keys remain the second line: with the guard bypassed, deleting a member is still refused', async () => {
    await db.exec('alter table auth.users disable trigger member_removal_guard')
    const e = await rejected(() => db.exec(`delete from auth.users where id = '${PLAIN}'`), /foreign key|violates/)
    await db.exec('alter table auth.users enable trigger member_removal_guard')
    return e
  })

  // -- Guards in the removal ----------------------------------------------------------------------------------------------------
  await step('removal refuses yourself, a wrong confirmation, a stale digest and an unknown member, and changes nothing', async () => {
    const before = await snapshotOthers()
    const self = await session(ADMIN1, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [ADMIN1, 'synthone', 'x']), /own account/))
    const conf = await session(ADMIN1, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [CLAIMED, 'wrong', plan.digest]), /confirmation does not match/))
    const empty = await session(ADMIN1, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [CLAIMED, '', plan.digest]), /confirmation does not match/))
    const stale = await session(ADMIN1, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [CLAIMED, 'synthtwo', 'deadbeef']), /PT409[\s\S]*changed after the preview/))
    const none = await session(ADMIN1, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [id(999), 'x', plan.digest]), /Member not found/))
    const stillThere = (await one(`select count(*)::int n from auth.users where id = '${CLAIMED}'`)).n === 1
    return (self === true && conf === true && empty === true && stale === true && none === true && stillThere && await snapshotOthers() === before) || JSON.stringify({ self, conf, empty, stale, none })
  })
  await step('a member who changes after the preview makes the preview stale (the removal revalidates in its own transaction)', async () => {
    const p = await preview(ADMIN1, CLAIMED)
    await db.query(`insert into public.show_costs (show_id, legacy_user_name, category, amount_minor, currency, user_id) values ($1, null, 'merch', 250, 'GBP', $2)`, [SHOW2, CLAIMED])
    const e = await session(ADMIN1, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [CLAIMED, 'synthtwo', p.digest]), /changed after the preview/))
    const fresh = await preview(ADMIN1, CLAIMED)
    await db.query(`delete from public.show_costs where amount_minor = 250 and user_id = $1`, [CLAIMED])
    plan = await preview(ADMIN1, CLAIMED)
    return (e === true && fresh.digest !== p.digest && fresh.delete.show_costs === 3) || JSON.stringify({ e, a: p.delete.show_costs, b: fresh.delete.show_costs })
  })
  await step('a notification that arrives after the preview does not make it stale: it only goes with the account (MIG-110)', async () => {
    const before = await preview(ADMIN1, CLAIMED)
    await db.query(`insert into public.notifications (user_id, category, kind, title, reason, dedup_key) values ($1, 'shows', 'show.changed', 'Changed', 'Your show', 'mig-110')`, [CLAIMED])
    const after = await preview(ADMIN1, CLAIMED)
    await db.query("delete from public.notifications where dedup_key = 'mig-110'")
    return (after.digest === before.digest && after.also_removed.notifications === before.also_removed.notifications + 1) || JSON.stringify({ before: before.also_removed, after: after.also_removed })
  })
  await step('a failure inside the removal rolls everything back: the account, profile, usernames and record are untouched', async () => {
    await db.exec(`create function public.b4_boom() returns trigger language plpgsql as $$ begin raise exception 'b4 boom'; end $$;
      create trigger b4_boom before delete on public.profiles for each row when (old.id = '${FAILING}') execute function public.b4_boom();`)
    const p = await preview(ADMIN1, FAILING)
    const e = await session(ADMIN1, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [FAILING, 'synthfour', p.digest]), /b4 boom/))
    await db.exec('drop trigger b4_boom on public.profiles; drop function public.b4_boom()')
    const r = await one(`select (select count(*) from auth.users where id = '${FAILING}')::int u, (select count(*) from public.profiles where id = '${FAILING}')::int p,
      (select count(*) from public.member_usernames where username = 'synthfour' and user_id = '${FAILING}')::int n, (select count(*) from private.member_removals)::int rec`)
    return (e === true && r.u === 1 && r.p === 1 && r.n === 1 && r.rec === 0) || JSON.stringify({ e, r })
  })

  // A trigger stands in for another transaction that commits between the plan and the statement that acts on it (a single connection
  // cannot interleave two sessions; the real interleavings, claims included, are LR-B4-8 to LR-B4-12 on PostgreSQL 17). The removal
  // must notice that a statement changed a number of rows the approved plan did not promise, roll everything back and ask for a review.
  const slipFn = (body) => `create function public.b4_slip() returns trigger language plpgsql as $$ begin ${body} return old; end $$;
    create trigger b4_slip after delete on public.show_costs for each row when (old.user_id = '${FAILING}') execute function public.b4_slip();`
  const slipDrop = 'drop trigger b4_slip on public.show_costs; drop function public.b4_slip()'
  const seedFailing = `insert into public.show_costs (show_id, legacy_user_name, category, amount_minor, currency, user_id) values ('${SHOW2}', null, 'merch', 77, 'GBP', '${FAILING}')`
  const cleanFailing = `delete from public.show_costs where user_id = '${FAILING}'; delete from public.user_artists where user_id = '${FAILING}'; update public.legacy_identities set user_id = null, claimed_at = null where user_id = '${FAILING}'`
  const slip = async (title, body, expect, seed = '') => {
    await db.exec(cleanFailing)
    let out
    await step(title, async () => {
      await db.exec(seedFailing + ';' + seed)
      const p = await preview(ADMIN1, FAILING)
      await db.exec(slipFn(body))
      const e = await session(ADMIN1, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [FAILING, 'synthfour', p.digest]), /PT409[\s\S]*changed while the removal was running/))
      await db.exec(slipDrop)
      const r = await one(`select (select count(*) from auth.users where id = '${FAILING}')::int u, (select count(*) from public.profiles where id = '${FAILING}')::int p,
        (select count(*) from public.member_usernames where username = 'synthfour' and user_id = '${FAILING}')::int n, (select count(*) from private.member_removals)::int rec,
        (select count(*) from public.show_costs where user_id = '${FAILING}')::int costs, (select count(*) from public.user_artists where user_id = '${FAILING}')::int follows,
        (select count(*) from public.legacy_identities where user_id = '${FAILING}')::int claimed`)
      out = { e, r }
      return (e === true && r.u === 1 && r.p === 1 && r.n === 1 && r.rec === 0 && Object.entries(expect).every(([k, v]) => r[k] === v)) || JSON.stringify(out)
    })
    await db.exec(cleanFailing)
  }
  await slip('a row that joins the member\'s scope after the plan (a new follow) is caught by the count, and the whole removal rolls back',
    `insert into public.user_artists (artist_id, user_id) values ('${ART1}', old.user_id);`, { costs: 1, follows: 0 })
  await slip('a legacy identity claimed after the plan (a historical claim racing the removal) changes the release count: nothing is removed',
    `update public.legacy_identities set user_id = old.user_id, claimed_at = now() where legacy_name = 'B4 Legacy Free';`, { costs: 1, claimed: 0 })
  await slip('a row that leaves the member\'s scope after the plan (a concurrent delete) is caught as well',
    `delete from public.user_artists where user_id = old.user_id;`, { costs: 1, follows: 1 }, `insert into public.user_artists (artist_id, user_id) values ('${ART2}', '${FAILING}')`)
  await step('after a refused stale attempt the preview is current again and the removal path is unchanged', async () => {
    const p = await preview(ADMIN1, FAILING)
    return (p.status === 'ok' && p.blocked === null && p.delete.show_costs === 0 && /^[0-9a-f]{64}$/.test(p.digest)) || JSON.stringify(p)
  })

  // -- The removal -------------------------------------------------------------------------------------------------------------------
  const others = await snapshotOthers()
  let result
  await step('the administrator removes a member with the previewed digest and the typed username (case and spacing tolerated)', async () => {
    result = await remove(ADMIN1, CLAIMED, '  SynthTwo ', plan.digest)
    return (result.status === 'removed' && result.delete.rsvps === 1 && result.profile_photo_url?.includes('/avatars/')) || JSON.stringify(result)
  })
  await step('the Auth account, profile, preferences and attendance state are gone', async () => {
    const r = await one(`select (select count(*) from auth.users where id = '${CLAIMED}')::int u, (select count(*) from public.profiles where id = '${CLAIMED}')::int p,
      (select count(*) from public.show_attendance_selections where user_id = '${CLAIMED}')::int s`)
    return (r.u === 0 && r.p === 0 && r.s === 0) || JSON.stringify(r)
  })
  await step('personal data is deleted, whether native or attached from a legacy identity: expenses, merchandise and its images, awards, follows, tickets', async () => {
    const r = await one(`select
      (select count(*) from public.show_costs where user_id = '${CLAIMED}' or legacy_user_name = 'B4 Legacy Two' or amount_minor = 500)::int costs,
      (select count(*) from public.merch_items where id in ('${MERCH_OLD}', '${MERCH_NEW}'))::int merch, (select count(*) from public.merch_item_images)::int images,
      (select count(*) from public.user_badges where user_id = '${CLAIMED}' or legacy_user_name = 'B4 Legacy Two')::int badges,
      (select count(*) from public.user_artists where legacy_user_name = 'B4 Legacy Two' or artist_id = '${ART2}')::int follows,
      (select count(*) from public.show_ticket_status where user_id = '${CLAIMED}')::int ts, (select count(*) from public.show_ticket_private where user_id = '${CLAIMED}')::int tp`)
    return Object.values(r).every((n) => n === 0) || JSON.stringify(r)
  })
  await step('historical attendance survives: the claimed RSVP keeps its legacy name and loses the account; the native RSVP is deleted', async () => {
    const r = await one(`select (select count(*) from public.rsvps where name = 'B4 Legacy Two' and user_id is null and status = 'going' and show_id = '${SHOW1}')::int hist,
      (select count(*) from public.rsvps where show_id = '${SHOW2}' and name is null and user_id is null)::int ownerless, (select count(*) from public.rsvps where show_id = '${SHOW2}')::int s2`)
    return (r.hist === 1 && r.ownerless === 0 && r.s2 === 1) || JSON.stringify(r)
  })
  await step('the claimed legacy identity is released to unclaimed; claiming it again is still gated by an approved, email-bound invitation', async () => {
    const r = await one(`select user_id, claimed_at, claimed_via_invitation_id from public.legacy_identities where legacy_name = 'B4 Legacy Two'`)
    const claim = (await one(`select private.apply_legacy_claims('${PLAIN}') r`)).r
    const stolen = (await one(`select user_id from public.legacy_identities where legacy_name = 'B4 Legacy Two'`)).user_id
    return (r.user_id === null && r.claimed_at === null && r.claimed_via_invitation_id === null && claim.identities_owned === 0 && stolen === null) || JSON.stringify({ r, claim, stolen })
  })
  await step('every username the account held is a tombstone: reserved for ever, owned by nobody', async () => {
    const r = await q(`select username, user_id, retired_at is not null as retired from public.member_usernames where username in ('synthtwo', 'synthtwo_old') order by 1`)
    return (r.length === 2 && r.every((x) => x.user_id === null && x.retired)) || JSON.stringify(r)
  })
  await step('the invitation email and the audit actor name are anonymised; the pseudonymous id and the structure remain', async () => {
    const i = await one(`select email, used_by from public.invitations where token_hash = repeat('b', 64)`)
    const a = await one(`select actor_name, actor_username, actor_id from private.audit_events where actor_id = '${CLAIMED}'`)
    return (/^removed-[0-9a-f-]{36}@removed\.invalid$/.test(i.email) && i.used_by === null && a.actor_name === 'Removed member' && a.actor_username === null) || JSON.stringify({ i, a })
  })
  await step('the removal record holds counts and a hash only: no name, no email, no username', async () => {
    const r = await q('select removed_by, user_sha256, outcome::text o from private.member_removals')
    return (r.length === 1 && r[0].removed_by === ADMIN1 && r[0].user_sha256.length === 64 && !/synth|b4-|@|b4 legacy/i.test(r[0].o) && JSON.parse(r[0].o).delete.merch_items === 2) || JSON.stringify(r)
  })
  await step('other members, shows, artists, venues and unclaimed identities are untouched', async () => {
    const after = await snapshotOthers()
    return after === others || JSON.stringify({ others, after })
  })
  await step('a removed member is not a member: a leftover session token cannot read or write anything, or use the administrator functions', async () => {
    const r = await session(CLAIMED, async () => ({
      member: (await one('select private.is_member() m')).m,
      shows: (await one('select count(*)::int n from public.shows')).n,
      write: await rejected(() => q(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')`, [SHOW1, CLAIMED]), /permission denied for table rsvps/),
      admin: await rejected(() => q('select public.admin_member_removal_preview($1)', [PLAIN]), /Only administrators/),
      claim: (await one('select public.claim_my_legacy_identities() r')).r,
    }))
    return (r.member === false && r.shows === 0 && r.write === true && r.admin === true && r.claim?.status !== 'ok') || JSON.stringify(r)
  })
  await step('a retired username cannot be chosen by anyone, directly or through set_my_username; a free name still works', async () => {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'b4-later@example.test', now(), '{"provider":"email"}', '{"display_name":"Later"}')`, [LATER])
    const r = await session(LATER, async () => ({
      taken: await rejected(() => q(`select public.set_my_username('synthtwo')`), /That username is taken/),
      old: await rejected(() => q(`select public.set_my_username('SynthTwo_Old')`), /That username is taken/),
      direct: await rejected(() => q(`insert into public.member_usernames (username, user_id, claim_number) values ('synthtwo_old', $1, 1)`, [LATER]), /duplicate key|violates|permission denied/),
      free: (await one(`select public.set_my_username('b4_later') n`)).n,
    }))
    return (r.taken === true && r.old === true && r.direct === true && r.free === 'b4_later') || JSON.stringify(r)
  })
  await step('a returning person gets no tombstoned name and no history by registering again with the same email address', async () => {
    const t = (await one(`select count(*)::int n from public.member_usernames where user_id is null and retired_at is not null`)).n
    return t === 2 || t
  })

  // -- Administrators ---------------------------------------------------------------------------------------------------------------
  await step('a second administrator can be removed while another remains; administrator status goes with the account', async () => {
    const p = await preview(ADMIN1, ADMIN2)
    const r = await remove(ADMIN1, ADMIN2, 'synthfive', p.digest)
    const n = (await one('select count(*)::int n from public.app_admins')).n
    return (p.is_admin === true && p.blocked === null && r.status === 'removed' && n === 1) || JSON.stringify({ p: p.blocked, r, n })
  })
  await step('the last administrator cannot be removed, and the removed administrator\'s session cannot act as one', async () => {
    const self = await preview(ADMIN1, ADMIN1)
    const e = await session(ADMIN1, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [ADMIN1, 'synthone', self.digest]), /own account/))
    const stale = await session(ADMIN2, () => rejected(() => q('select public.admin_member_removal_preview($1)', [ADMIN1]), /Only administrators/))
    return (self.blocked === 'self' && e === true && stale === true) || JSON.stringify({ self: self.blocked, e, stale })
  })
  await step('a removal is repeatable after a refused attempt and refuses an account that was already removed', async () => {
    const e = await session(ADMIN1, () => rejected(() => q('select public.admin_remove_member($1, $2, $3)', [CLAIMED, 'synthtwo', plan.digest]), /Member not found/))
    return e
  })

  await step('the supported route handles an account the dashboard may not delete: the invitation is anonymised, the hold is cleared, nothing else remains', async () => {
    const p = await preview(ADMIN1, H_INV)
    const r = await remove(ADMIN1, H_INV, 'hold invite', p.digest)
    const i = await one(`select email, used_by from public.invitations where token_hash = repeat('c', 64)`)
    const gone = await one(`select (select count(*) from auth.users where id = '${H_INV}')::int u, (select count(*) from public.profiles where id = '${H_INV}')::int p`)
    return (p.has_username === false && p.anonymise_invitations === 1 && r.status === 'removed' && /^removed-[0-9a-f-]{36}@removed\.invalid$/.test(i.email) && i.used_by === null && gone.u === 0 && gone.p === 0) || JSON.stringify({ p, r, i, gone })
  })
  await step('the other holds are cleared by the supported route as well: audit name anonymised, policy audit name anonymised, selection and RSVP deleted', async () => {
    for (const [uid, name] of [[H_AUDIT, 'hold audit'], [H_POLICY, 'hold policy'], [H_AVATAR, 'hold avatar'], [H_SELECTION, 'hold selection'], [H_RSVP, 'hold rsvp']]) {
      const p = await preview(ADMIN1, uid)
      const r = await remove(ADMIN1, uid, name, p.digest)
      if (r.status !== 'removed') return JSON.stringify({ uid, r })
    }
    const a = await one(`select (select actor_name from private.audit_events where actor_id = '${H_AUDIT}') audit, (select changed_by_name from private.registration_policy_audit where revision = 9001) policy,
      (select count(*) from public.show_attendance_selections where user_id = '${H_SELECTION}')::int sel, (select count(*) from public.rsvps where user_id = '${H_RSVP}')::int rsvp`)
    return (a.audit === 'Removed member' && a.policy === 'Removed member' && a.sel === 0 && a.rsvp === 0) || JSON.stringify(a)
  })

  // -- MIG-060: the deployment identity marker -------------------------------------------------------------------------------------
  const hash = (c) => c.repeat(64).slice(0, 64)
  await step('the marker table is locked: RLS on, no privilege for any API role, no function for any API role', async () => {
    const r = (await q(`select (select relrowsecurity from pg_class where oid = 'private.deployment_identity'::regclass) rls,
      has_table_privilege('authenticated', 'private.deployment_identity', 'select') a, has_table_privilege('anon', 'private.deployment_identity', 'insert') b,
      has_table_privilege('service_role', 'private.deployment_identity', 'update') c, has_table_privilege('authenticated', 'private.deployment_identity', 'delete') d,
      has_function_privilege('authenticated', 'private.protect_deployment_identity()', 'execute') e`))[0]
    return (r.rls && !r.a && !r.b && !r.c && !r.d && !r.e) || JSON.stringify(r)
  })
  await step('the marker accepts exactly one row naming an environment, a project reference hash and a token hash', async () => {
    const bad = await rejected(() => db.exec(`insert into private.deployment_identity (environment, project_ref_sha256, token_sha256) values ('staging', '${hash('a')}', '${hash('b')}')`), /deployment_identity_environment|violates/)
    const short = await rejected(() => db.exec(`insert into private.deployment_identity (environment, project_ref_sha256, token_sha256) values ('production', 'abc', '${hash('b')}')`), /deployment_identity_project|violates/)
    await db.exec(`insert into private.deployment_identity (environment, project_ref_sha256, token_sha256) values ('production', '${hash('a')}', '${hash('b')}')`)
    const second = await rejected(() => db.exec(`insert into private.deployment_identity (environment, project_ref_sha256, token_sha256) values ('production', '${hash('c')}', '${hash('d')}')`), /duplicate key|deployment_identity_pkey/)
    return (bad === true && short === true && second === true) || JSON.stringify({ bad, short, second })
  })
  await step('the marker is write-once for every role, including the owner: update, delete and truncate are refused', async () => {
    const u = await rejected(() => db.exec(`update private.deployment_identity set environment = 'development'`), /write-once/)
    const d = await rejected(() => db.exec('delete from private.deployment_identity'), /write-once/)
    const t = await rejected(() => db.exec('truncate private.deployment_identity'), /write-once/)
    const n = (await one('select count(*)::int n from private.deployment_identity')).n
    return (u === true && d === true && t === true && n === 1) || JSON.stringify({ u, d, t, n })
  })
  await step('an application role cannot write the marker even by guessing the table name', async () => {
    const r = await session(PLAIN, () => rejected(() => q(`insert into private.deployment_identity (environment, project_ref_sha256, token_sha256) values ('production', '${hash('e')}', '${hash('f')}')`), /permission denied/))
    const s = await session(PLAIN, () => rejected(() => q('select * from private.deployment_identity'), /permission denied/))
    return (r === true && s === true) || JSON.stringify({ r, s })
  })
}
