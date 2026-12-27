import { registerHooks } from 'node:module'
import '../../helpers/app/load-app-typescript.mjs'
import { stubResolution } from '../../helpers/app/tsx-loader.mjs'
import { pgliteApi } from '../../helpers/database/pglite-api.mjs'
import { dbSession } from '../../helpers/database/db-session.mjs'
// Historical reconciliation (MIG-055, DEC-358), run through the real evaluator, writer and notification function
// on PostgreSQL permissions. All data is synthetic. HTTP/SQL translation is the same small simulation the other
// application-on-database checks use; grants, RLS, constraints, locks and every function are real PGlite SQL.
//   The story: Pat (an account) and Quinn (another account) go to shows together with Pat's earlier identity "Pat Legacy"
//   and three other legacy people. Before Pat's identity is linked, Pat and Quinn each hold The Crew because Pat was counted
//   twice. After the claim the reconciliation brings both up to date: those awards are archived, awards earned only from
//   carried-over shows are recorded silently, live awards are untouched, and nothing is announced that is history.

registerHooks({ resolve(s, c, next) {
  return stubResolution({
    'server-only': '',
    '@/lib/supabase/admin': 'export const createSupabaseAdminClient = ({ auditActorId } = {}) => (auditActorId && globalThis.permissionAdminFor?.(auditActorId)) || ({ from: (...args) => globalThis.permissionAdmin.from(...args), rpc: (...args) => globalThis.permissionAdmin.rpc(...args) })',
  }, s) ?? next(s === 'next/server' ? 'next/server.js' : s, c)
} })

const PAT = 'b2000000-0000-4000-8000-0000000000a1'
const QUINN = 'b2000000-0000-4000-8000-0000000000a2'
const NOW = new Date('2026-12-01T12:00:00Z')
const show = (n) => `b2100000-0000-4000-8000-${String(n).padStart(12, '0')}`

export async function historicalReconciliationChecks(db, ok) {
  const { q, one, as, failure } = dbSession(db)
  const step = async (title, fn) => {
    try {
      const result = await fn(); ok(title, result === undefined ? true : !!result, result === true || result === undefined ? undefined : JSON.stringify(result))
    }
    catch (e) { ok(title, false, e.stack ?? e.message) }
  }

  // -- Fixture -----------------------------------------------------------------------------------------------------------
  const email = (id) => (id === PAT ? 'pat-bundle2@example.test' : 'quinn-bundle2@example.test')
  for (const [id, token, name] of [[PAT, 'b2pat', 'Pat Account'], [QUINN, 'b2quinn', 'Quinn Account']]) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [email(id), token])
    await db.query("insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{\"provider\":\"email\"}', $3)",
      [id, email(id), JSON.stringify({ invite_token: token, display_name: name })])
  }
  const venueName = (n) => `Bundle2 Hall ${n}`
  const addShow = async (n, date) => db.query('insert into shows(id, title, date_time, time_local, venue, city) values ($1, $2, $3, $4, $5, $6)',
    [show(n), `Bundle2 Show ${n}`, `${date}T01:00:00Z`, '21:00', venueName(n), 'Testville'])
  const going = (n, user) => db.query("insert into rsvps(show_id, user_id, status) values ($1, $2, 'going')", [show(n), user])
  const goingName = (n, name) => db.query("insert into rsvps(show_id, name, status) values ($1, $2, 'going')", [show(n), name])
  for (const name of ['Pat Legacy', 'Legacy X1', 'Legacy X2', 'Legacy X3']) await db.query('insert into legacy_identities(legacy_name) values ($1)', [name])
  // 1-2: Pat and Quinn, native. 11-16: Pat, Quinn, the earlier identity and three other legacy people. 21-25: only the earlier
  // identity (carried over when claimed). 31: Pat, Quinn and four people who are only a head count.
  for (const n of [1, 2]) { await addShow(n, `2026-01-0${n + 4}`); await going(n, PAT); await going(n, QUINN) }
  for (const n of [11, 12, 13, 14, 15, 16]) {
    await addShow(n, `2026-02-${String(n - 9).padStart(2, '0')}`); await going(n, PAT); await going(n, QUINN)
    for (const name of ['Pat Legacy', 'Legacy X1', 'Legacy X2', 'Legacy X3']) await goingName(n, name)
  }
  for (const n of [21, 22, 23, 24, 25]) { await addShow(n, `2026-03-${String(n - 19).padStart(2, '0')}`); await goingName(n, 'Pat Legacy') }
  await addShow(31, '2026-04-10'); await going(31, PAT); await going(31, QUINN)
  for (const name of ['Guest A', 'Guest B', 'Guest C', 'Guest D']) await goingName(31, name)

  // -- The application, on the database ------------------------------------------------------------------------------------
  const api = pgliteApi(db, { cap: 2 })
  const service = api.client('service_role', null)
  const faults = { reads: new Set(), rpcs: new Set() }
  const dead = new Proxy(function dead() {}, {
    get: (_t, key) => (key === 'then' ? (resolve) => resolve({ data: null, error: { code: 'XX000', message: 'injected fault' }, count: null }) : dead),
    apply: () => dead,
  })
  globalThis.permissionAdmin = {
    from: (table) => (faults.reads.has(table) ? dead : service.from(table)),
    rpc: (name, args) => (faults.rpcs.has(name) ? dead : service.rpc(name, args)),
  }
  // The shared wrapper of '@/lib/badges' (tests/db/features/badge-permissions.mjs) tracks evaluations in this set.
  globalThis.permissionEvaluations = new Set()
  const { evaluateAndUnlockBadges } = await import('../../../lib/badges.ts')
  const { reconcileHistoricalAchievements, pendingIdentities } = await import('../../../lib/achievements/reconcile.ts')
  const quiet = async (fn) => { const log = console.error; console.error = () => {}; try { return await fn() } finally { console.error = log } }
  const rows = (user) => q(`select badge_key, scope_year, unlocked_at, metadata from user_badges where user_id = $1 order by badge_key, scope_year nulls first`, [user])
  const held = async (user) => new Set((await rows(user)).map((r) => r.scope_year ? `${r.badge_key}:${r.scope_year}` : r.badge_key))
  const archive = () => q('select user_id, badge_key, scope_year, snapshot, snapshot_sha256, reason, identity_ids from private.badge_archive order by user_id, badge_key')
  const marker = (user) => q('select legacy_identity_id from private.legacy_reconciliations where user_id = $1', [user])
  const notifications = (user) => as('authenticated', user, async () => (await one('select public.claim_badge_notifications() r')).r)
  const settle = () => api.idle()

  // -- Before any link: counted twice --------------------------------------------------------------------------------------
  await step('before the link, an ordinary evaluation counts Pat twice and awards The Crew to Pat and to Quinn, announced as live', async () => {
    await evaluateAndUnlockBadges(PAT, undefined, NOW, 'badges'); await settle()
    await evaluateAndUnlockBadges(QUINN, undefined, NOW, 'badges'); await settle()
    const pat = await held(PAT), quinn = await held(QUINN)
    const crew = (await rows(PAT)).find((r) => r.badge_key === 'the_crew')
    return pat.has('the_crew') && quinn.has('the_crew') && pat.has('squad_goals:2026') && pat.has('shows_5') && !pat.has('shows_10') && crew.metadata.origin === 'badges'
  })
  const delivered = await notifications(PAT)
  await step('those live awards are delivered once', () => delivered.items.some((i) => i.badge_key === 'the_crew') && delivered.items.length > 0)
  await notifications(QUINN)
  const beforeRows = await rows(PAT)
  const quinnBefore = await rows(QUINN)

  // -- Verified link: approval then claim ---------------------------------------------------------------------------------
  const identity = (await one("select id from legacy_identities where legacy_name = 'Pat Legacy'")).id
  await step('the invitation is linked to the account that used it', async () =>
    (await one('select used_by from invitations where email = $1', [email(PAT)])).used_by === PAT)
  await db.query('insert into invitation_legacy_identities(invitation_id, legacy_identity_id) select i.id, $1 from invitations i where i.email = $2', [identity, email(PAT)])
  await step('before the claim, nothing is pending (the identity is approved, not claimed)', async () => (await pendingIdentities(PAT)).length === 0)
  await step('an approved mapping alone already counts the identity as Pat for every later evaluation (BV-1, requirement 2)', async () => {
    await evaluateAndUnlockBadges(QUINN, undefined, NOW, 'badges'); await settle()
    // No archive without the reconciliation: both awards are still held (requirement 6 is applied only by a reconciliation).
    return (await held(QUINN)).has('the_crew') && (await archive()).length === 0
  })
  const claim = await service.rpc('admin_apply_legacy_claims', { p_user: PAT })
  await step('the claim attaches the carried-over shows and leaves duplicates at shows Pat already attended', async () =>
    claim.data.identities_newly_claimed === 1 && claim.data.attached.rsvps === 5 && claim.data.unattached_duplicates === 6)

  await step('the claimed identity is pending for Pat only, and Pat has no marker yet', async () => {
    const pending = await pendingIdentities(PAT)
    return pending.length === 1 && pending[0] === identity && (await pendingIdentities(QUINN)).length === 0 && (await marker(PAT)).length === 0
  })

  // -- A failed reconciliation changes nothing and never blocks ---------------------------------------------------------------
  await step('a failed read archives nothing, awards nothing, marks nothing and does not throw', async () => {
    faults.reads.add('legacy_identities')
    const result = await quiet(() => reconcileHistoricalAchievements(PAT, NOW))
    faults.reads.clear()
    await settle()
    return result.status === 'incomplete' && result.failures === 1 && (await archive()).length === 0 && (await marker(PAT)).length === 0 &&
      JSON.stringify(await rows(PAT)) === JSON.stringify(beforeRows)
  })
  await step('a failed award write after the archive leaves the marker unset, and the archive is not repeated or lost', async () => {
    faults.rpcs.add('award_badges')
    const result = await quiet(() => reconcileHistoricalAchievements(PAT, NOW))
    faults.rpcs.clear()
    await settle()
    const archived = await archive()
    return result.status === 'incomplete' && (await marker(PAT)).length === 0 && archived.length === 1 && archived[0].user_id === PAT && archived[0].badge_key === 'the_crew' &&
      !(await held(PAT)).has('the_crew') && !(await held(PAT)).has('shows_10')
  })
  await step('meanwhile ordinary evaluation still works and classifies by the records alone (DEC-362): ten shows need native and carried-over shows together, so it is live', async () => {
    const earned = await evaluateAndUnlockBadges(PAT, undefined, NOW, 'rsvp'); await settle()
    const shows10 = (await rows(PAT)).find((r) => r.badge_key === 'shows_10')
    return earned.includes('shows_10') && shows10.metadata.origin === 'rsvp' && !(await held(PAT)).has('the_crew')
  })
  await step('and Quinn, not yet reconciled, still holds The Crew (nothing is taken before its evidence is complete)', async () => (await held(QUINN)).has('the_crew'))

  // -- The reconciliation ------------------------------------------------------------------------------------------------------
  const result = await reconcileHistoricalAchievements(PAT, NOW); await settle()
  await step('the retry completes: one identity, one affected co-attendee, marker written', async () =>
    result.status === 'completed' && result.identities === 1 && result.coAttendees === 1 && result.failures === 0 && (await marker(PAT)).length === 1 && (await pendingIdentities(PAT)).length === 0)
  await step('The Crew, earned only by counting Pat twice, is archived for Pat and for Quinn with a checksummed snapshot and the verified identity', async () => {
    const archived = await archive()
    const sha = (await one("select encode(extensions.digest($1::text, 'sha256'), 'hex') h", [JSON.stringify(archived[0].snapshot)])).h
    const keys = archived.map((r) => `${r.user_id}:${r.badge_key}:${r.reason}`).sort()
    return archived.length === 2 && keys.join() === [`${PAT}:the_crew:double_count`, `${QUINN}:the_crew:double_count`].sort().join() &&
      archived.every((r) => r.identity_ids.length === 1 && r.identity_ids[0] === identity && /^[0-9a-f]{64}$/.test(r.snapshot_sha256) && r.snapshot.badge_key === 'the_crew') &&
      typeof sha === 'string' && !(await held(PAT)).has('the_crew') && !(await held(QUINN)).has('the_crew')
  })
  await step('Squad Up is earned from head counts alone, so it stays for both (the archive is not a general deletion)', async () =>
    (await held(PAT)).has('squad_goals:2026') && (await held(QUINN)).has('squad_goals:2026'))
  await step('Dynamic Duo, earned with another member, stays for both', async () => (await held(PAT)).has('dynamic_duo') && (await held(QUINN)).has('dynamic_duo'))
  await step('awards that existed before, other than the archived one, keep their recorded time and origin', async () => {
    const after = new Map((await rows(PAT)).map((r) => [r.badge_key + r.scope_year, r]))
    const unchanged = beforeRows.filter((r) => r.badge_key !== 'the_crew').every((r) => {
      const now = after.get(r.badge_key + r.scope_year)
      return now && String(now.unlocked_at) === String(r.unlocked_at) && now.metadata.origin === r.metadata.origin
    })
    const quinnAfter = new Map((await rows(QUINN)).map((r) => [r.badge_key + r.scope_year, r]))
    return unchanged && quinnBefore.filter((r) => r.badge_key !== 'the_crew').every((r) => quinnAfter.has(r.badge_key + r.scope_year) && String(quinnAfter.get(r.badge_key + r.scope_year).unlocked_at) === String(r.unlocked_at))
  })
  await step('the award that native and carried-over shows complete together is live (DEC-362) and dated by the tenth show, not by the day it was found', async () => {
    const shows10 = (await rows(PAT)).find((r) => r.badge_key === 'shows_10')
    const tenth = (await one(`select (date_time at time zone 'America/New_York')::date::text d from (
      select s.date_time from shows s join rsvps r on r.show_id = s.id where r.user_id = $1 and r.status = 'going' order by s.date_time, s.id limit 10) t order by date_time desc limit 1`, [PAT])).d
    return shows10.metadata.origin === 'rsvp' && shows10.metadata.achievedOn === tenth && shows10.metadata.v === 1
  })
  await step('and the award Pat earned from native records stays live and announced', async () =>
    (await rows(PAT)).find((r) => r.badge_key === 'shows_5').metadata.origin === 'badges')
  await step('shows_10 (completed with V2 records) is delivered once, the archived award is never announced, and nothing recorded as history is delivered', async () => {
    const patNote = await notifications(PAT), quinnNote = await notifications(QUINN)
    const keys = [...patNote.items, ...quinnNote.items].map((i) => i.badge_key)
    const silent = new Set((await rows(PAT)).filter((r) => r.metadata.origin === 'backfill').map((r) => r.badge_key))
    return keys.filter((k) => k === 'shows_10').length === 1 && !keys.includes('the_crew') && !keys.some((k) => silent.has(k)) && (await notifications(PAT)).items.length === 0
  })

  // -- Idempotency, repetition, concurrency ----------------------------------------------------------------------------------
  await step('running again does nothing and changes no row (idempotent, first-sign-in safe)', async () => {
    const snapshot = JSON.stringify([await rows(PAT), await rows(QUINN), await archive()])
    const again = await reconcileHistoricalAchievements(PAT, NOW); await settle()
    const ordinary = await evaluateAndUnlockBadges(PAT, undefined, NOW, 'badges'); await settle()
    return again.status === 'nothing' && ordinary.length === 0 && JSON.stringify([await rows(PAT), await rows(QUINN), await archive()]) === snapshot
  })
  await step('a concurrent reconciliation, evaluation of the claimant and evaluation of the co-attendee write no duplicate and no error', async () => {
    const snapshot = JSON.stringify([await rows(PAT), await rows(QUINN), await archive()])
    const results = await Promise.all([reconcileHistoricalAchievements(PAT, NOW), evaluateAndUnlockBadges(PAT, undefined, NOW, 'badges'), evaluateAndUnlockBadges(QUINN, undefined, NOW, 'badges'), reconcileHistoricalAchievements(PAT, NOW)])
    await settle()
    return results[1].length === 0 && results[2].length === 0 && JSON.stringify([await rows(PAT), await rows(QUINN), await archive()]) === snapshot
  })
  await step('a second claim for an already claimed identity creates nothing to reconcile', async () => {
    await service.rpc('admin_apply_legacy_claims', { p_user: PAT })
    return (await pendingIdentities(PAT)).length === 0
  })

  // -- The function boundary --------------------------------------------------------------------------------------------------
  const rpc = async (name, args) => (await service.rpc(name, args))
  const epoch = async () => (await one('select epoch::text e from private.badge_input_epoch where singleton')).e
  await step('the archive function refuses a key that does not depend on counting people', async () => {
    const r = await rpc('archive_double_counted_badges', { p_user: PAT, p_badge_epoch: await epoch(), p_identity_ids: [identity], p_items: [{ badge_key: 'shows_5', scope_year: null }] })
    return r.error?.code === '22023' && (await held(PAT)).has('shows_5')
  })
  await step('the archive function refuses an identity that has no verified link to an account', async () => {
    const stranger = (await one("select id from legacy_identities where legacy_name = 'Legacy X1'")).id
    const r = await rpc('archive_double_counted_badges', { p_user: QUINN, p_badge_epoch: await epoch(), p_identity_ids: [stranger], p_items: [{ badge_key: 'squad_goals', scope_year: 2026 }] })
    return r.error?.code === '22023' && (await held(QUINN)).has('squad_goals:2026')
  })
  await step('the archive function refuses an empty identity list, a null element, a non-member and an oversized or malformed list', async () => {
    const bad = [
      await rpc('archive_double_counted_badges', { p_user: QUINN, p_badge_epoch: await epoch(), p_identity_ids: [], p_items: [{ badge_key: 'the_crew', scope_year: null }] }),
      await rpc('archive_double_counted_badges', { p_user: QUINN, p_badge_epoch: await epoch(), p_identity_ids: [null], p_items: [{ badge_key: 'the_crew', scope_year: null }] }),
      await rpc('archive_double_counted_badges', { p_user: 'b2000000-0000-4000-8000-0000000000ff', p_badge_epoch: await epoch(), p_identity_ids: [identity], p_items: [] }),
      await rpc('archive_double_counted_badges', { p_user: QUINN, p_badge_epoch: await epoch(), p_identity_ids: [identity], p_items: [{ badge_key: 'the_crew', scope_year: 'x' }] }),
      await rpc('archive_double_counted_badges', { p_user: QUINN, p_badge_epoch: await epoch(), p_identity_ids: [identity], p_items: Array.from({ length: 101 }, () => ({ badge_key: 'the_crew', scope_year: null })) }),
    ]
    return bad.every((r) => r.error?.code === '42501' || r.error?.code === '22023')
  })
  await step('a live achievement earned natively is still announced when encountered in the same reconciliation as a silent historical award', async () => {
    const SAM = 'b2000000-0000-4000-8000-0000000000a3'
    await db.query("insert into invitations(email, token_hash, expires_at) values ('sam-bundle2@example.test', encode(extensions.digest('b2sam', 'sha256'), 'hex'), now() + interval '7 days')")
    await db.query("insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'sam-bundle2@example.test', now(), '{\"provider\":\"email\"}', '{\"invite_token\":\"b2sam\",\"display_name\":\"Sam Account\"}')", [SAM])
    await db.query("insert into legacy_identities(legacy_name) values ('Sam Legacy')")
    const samIdentity = (await one("select id from legacy_identities where legacy_name = 'Sam Legacy'")).id
    await db.query("insert into invitation_legacy_identities(invitation_id, legacy_identity_id) select i.id, $1 from invitations i where i.email = 'sam-bundle2@example.test'", [samIdentity])
    await addShow(41, '2026-05-01'); await going(41, SAM)
    for (const n of [42, 43, 44, 45, 46]) { await addShow(n, `2026-05-0${n - 40}`); await goingName(n, 'Sam Legacy') }
    await service.rpc('admin_apply_legacy_claims', { p_user: SAM })
    const samResult = await reconcileHistoricalAchievements(SAM, NOW); await settle()
    const samBadges = await rows(SAM)
    const firstShow = samBadges.find((r) => r.badge_key === 'first_show')
    const shows5 = samBadges.find((r) => r.badge_key === 'shows_5')
    const samNotes = await notifications(SAM)
    const notifiedKeys = samNotes.items.map((i) => i.badge_key)
    return samResult.status === 'completed' && firstShow?.metadata?.origin === 'badges' && shows5?.metadata?.origin === 'backfill' &&
      notifiedKeys.includes('first_show') && !notifiedKeys.includes('shows_5')
  })
  await step('a stale epoch writes nothing and returns null', async () => {
    const r = await rpc('archive_double_counted_badges', { p_user: QUINN, p_badge_epoch: '0', p_identity_ids: [identity], p_items: [{ badge_key: 'squad_goals', scope_year: 2026 }] })
    return r.error === null && r.data === null && (await held(QUINN)).has('squad_goals:2026')
  })
  await step('the marker function ignores identities the member does not own', async () => {
    const other = (await one("select id from legacy_identities where legacy_name = 'Legacy X2'")).id
    const r = await rpc('mark_legacy_reconciled', { p_user: QUINN, p_identity_ids: [other, identity] })
    return r.error === null && r.data === 0 && (await marker(QUINN)).length === 0
  })
  await step('the archive is append-only: no update, delete or truncate by any role', async () => {
    const attempts = [
      await failure(() => db.query("update private.badge_archive set reason = 'double_count'")),
      await failure(() => db.query('delete from private.badge_archive')),
      await failure(() => db.query('truncate private.badge_archive')),
    ]
    return attempts.every((e) => e && e.code === '42501') && (await archive()).length === 2
  })
  await step('the archive accepts only the five counting-dependent keys', async () => {
    const e = await failure(() => db.query(`insert into private.badge_archive(user_id, badge_key, snapshot, snapshot_sha256, reason, identity_ids)
      values ($1, 'shows_5', '{}', $2, 'double_count', array[$3]::uuid[])`, [PAT, 'a'.repeat(64), identity]))
    return e && /counting_key/.test(e.message)
  })
  await step('privacy and grants: only the service role can run the three functions, and no API role can read either new table', async () => {
    const fns = ['public.pending_legacy_reconciliation(uuid)', 'public.mark_legacy_reconciled(uuid, uuid[])', 'public.archive_double_counted_badges(uuid, text, uuid[], jsonb)']
    const exec = (await q(`select r, f, has_function_privilege(r, f, 'execute') p from unnest(array['anon','authenticated','public']) r, unnest($1::text[]) f`, [fns]))
    const serviceOk = (await q(`select bool_and(has_function_privilege('service_role', f, 'execute')) p from unnest($1::text[]) f`, [fns]))[0].p
    const helper = (await q(`select bool_or(has_function_privilege(r, 'private.counting_dependent_badge(text)', 'execute')) p from unnest(array['anon','authenticated','service_role','public']) r`))[0].p
    const tables = (await q(`select bool_or(has_table_privilege(r, t, 'select')) p from unnest(array['anon','authenticated','service_role','public']) r, unnest(array['private.legacy_reconciliations','private.badge_archive']) t`))[0].p
    const asMember = await as('authenticated', PAT, () => failure(() => db.query('select * from private.badge_archive')))
    const rls = (await q("select relrowsecurity from pg_class where oid in ('private.legacy_reconciliations'::regclass, 'private.badge_archive'::regclass)")).every((r) => r.relrowsecurity)
    return exec.every((r) => r.p === false) && serviceOk && helper === false && tables === false && asMember && rls
  })
  await step('every new function pins an empty search_path and the definer functions are security definer', async () => {
    const r = await q(`select proname, prosecdef, proconfig from pg_proc where proname in ('pending_legacy_reconciliation', 'mark_legacy_reconciled', 'archive_double_counted_badges', 'counting_dependent_badge', 'protect_badge_archive') order by proname`)
    return r.length === 5 && r.every((f) => JSON.stringify(f.proconfig) === '["search_path=\\"\\""]') &&
      r.filter((f) => f.prosecdef).map((f) => f.proname).join() === 'archive_double_counted_badges,mark_legacy_reconciled,pending_legacy_reconciliation'
  })
  await step('deleting a member keeps the archive row with the account cleared, and nothing else may change it', async () => {
    const before = (await archive()).find((r) => r.user_id === QUINN)
    const cleared = await failure(() => db.query('update private.badge_archive set user_id = null where user_id = $1', [QUINN]))
    const after = await q('select count(*)::int n, bool_and(user_id is null) cleared from private.badge_archive where user_id is null')
    return before && cleared === null && after[0].n === 1 && after[0].cleared
  })
  await settle()
  // PostgreSQL inside PGlite arms internal timers while shows are written; closing the database before they have fired
  // aborts Node on Windows (a libuv assertion, observed with every shorter wait). Let them fire before the suite closes it.
  await new Promise((resolve) => setTimeout(resolve, 2000))
}

/** MIG-055 on a database that already holds members, awards and carried-over identities: it changes none of them. */
export async function historicalReconciliationUpgradeChecks(db, ok, apply) {
  const { q } = dbSession(db)
  const digest = async () => JSON.stringify((await q(`select
    (select md5(coalesce(string_agg(b::text, '|' order by b.user_id, b.badge_key, b.scope_year), '')) from public.user_badges b) badges,
    (select md5(coalesce(string_agg(l::text, '|' order by l.id), '')) from public.legacy_identities l) identities,
    (select md5(coalesce(string_agg(r::text, '|' order by r.id), '')) from public.rsvps r) rsvps,
    (select count(*) from private.audit_changes) audit`))[0])
  const before = await digest()
  try { await apply(); ok('apply MIG-055 to the upgraded database (members, awards and identities included)', true) }
  catch (e) { ok('apply MIG-055 to the upgraded database (members, awards and identities included)', false, e.message); throw e }
  ok('MIG-055 changes no award, identity or RSVP row and records no audit change', await digest() === before)
  ok('MIG-055 starts with no marker and an empty archive', (await q('select (select count(*) from private.legacy_reconciliations)::int m, (select count(*) from private.badge_archive)::int a'))
    .every((r) => r.m === 0 && r.a === 0))
}
