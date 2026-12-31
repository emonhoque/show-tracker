import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// Global secret badge revocation (MIG-048) and reactivation (MIG-049) inside the canonical database suite. All data is synthetic,
// and no secret name used here is a real definition. PGlite is one session: the epoch lock is checked by its effect on
// sequential calls, and the grants and real roles by `npm run test:auth`.

const ADA = 'a1900000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'a1900000-0000-4000-8000-000000000001'
const CAL = 'a1900000-0000-4000-8000-000000000002'
const MISSING_BADGE = 'b1900000-0000-4000-8000-0000000000ff'
const PEOPLE = [{ id: ADA, email: 'm19-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'm19-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'm19-2@example.test', name: 'Cal Member' }]

function tools(db) {
  const { q, one, as, member, failure } = dbSession(db, { headers: true })
  const server = (fn, actor) => as('service_role', null, fn, actor ? { 'x-audit-actor': actor } : undefined)

  return { q, one, as, member, server, failure }
}

/** The rules on the table hold for everybody, its owner too. No API role writes it since MIG-176, so what they refuse is tried as the owner. */
const owner = (fn) => fn()

export async function secretBadgeRevocationChecks(db, ok) {
  const { q, one, member, server, failure } = tools(db)
  await seedMembers(db, PEOPLE, [ADA])

  // -- MIG-048: global secret badge revocation -----------------------------------------------------------------------
  const define = (key, spotify, scope = 'lifetime') => owner(() => one(
    "insert into secret_badge_definitions (key, spotify_id, name, description, scope) values ($1, $2, 'Fixture Revocable', 'Synthetic.', $3) returning *",
    [key, spotify, scope]))
  const target = await define('secret_revocable_fx', 'spRevocableAAAAAAAAAAA', 'year')
  const keep = await define('secret_kept_fx', 'spKeptAAAAAAAAAAAAAAAA')
  await db.query(`insert into user_badges(user_id, badge_key, scope_year, unlocked_at) values
    ($1, 'secret_revocable_fx', 2024, '2024-05-01Z'), ($1, 'secret_revocable_fx', 2025, '2025-05-01Z'),
    ($2, 'secret_revocable_fx', 2025, '2025-06-01Z'), ($1, 'secret_merch_revocable_fx', null, '2025-07-01Z'),
    ($1, 'secret_kept_fx', null, '2025-01-01Z'), ($1, 'shows_5', null, '2025-01-01Z'), ($2, 'shows_5', null, '2025-01-01Z')`, [BEN, CAL])
  await db.query("insert into user_badges(legacy_user_name, badge_key, scope_year) values ('Unclaimed Fixture', 'secret_revocable_fx', 2023)")
  const sourceBefore = JSON.stringify(await q('select * from show_costs order by id')) + JSON.stringify(await q('select * from shows order by id')) +
    JSON.stringify(await q('select id, display_name from profiles order by id'))
  const revoke = (actor, expectedAwards, expectedMembers, reason = 'Created by mistake', id = target.id) =>
    member(actor, () => one('select public.revoke_secret_badge($1, $2, $3, $4) r', [id, reason, expectedAwards, expectedMembers]).then((r) => r.r))

  ok('MIG-048: the fixture holds 5 awards of the badge and its twin across 3 holders (one unclaimed) and 2 yearly editions',
    (await one("select count(*)::int n from user_badges where badge_key in ('secret_revocable_fx', 'secret_merch_revocable_fx')")).n === 5)
  const notAdmin = await failure(() => revoke(BEN, 5, 3))
  const noActor = await failure(() => revoke(null, 5, 3))
  const memberCall = await failure(() => member(BEN, () => q('select public.revoke_secret_badge($1, $2, 5, 3)', [target.id, 'Created by mistake'])))
  ok('MIG-048: only an administrator can revoke (member actor, no actor, a session without the permission refused; MIG-157 asks the session itself)',
    notAdmin?.code === '42501' && noActor?.code === '42501' && memberCall?.code === '42501', [notAdmin, noActor, memberCall].map((e) => e?.message).join(' | '))
  ok('MIG-048: a reason is required', (await failure(() => revoke(ADA, 5, 3, '  ')))?.code === '22023')
  const changed = await failure(() => revoke(ADA, 4, 3))
  ok('MIG-048: a stale confirmation (the award count changed) is refused with PT409 and the current counts, and nothing changes',
    changed?.code === 'PT409' && changed.message === 'revocation_changed' && JSON.parse(changed.detail).awards === 5 &&
    (await one("select count(*)::int n from user_badges where badge_key like '%revocable_fx'")).n === 5 &&
    (await one('select revoked_at from secret_badge_definitions where id = $1', [target.id])).revoked_at === null, changed?.message)

  const mark = (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m
  const result = await revoke(ADA, 5, 3)
  const definition = await one('select * from secret_badge_definitions where id = $1', [target.id])
  ok('MIG-048: revocation removes every award of the badge and its twin, for every holder and yearly edition',
    result.awards === 5 && result.members === 3 && result.already_revoked === false &&
    (await one("select count(*)::int n from user_badges where badge_key in ('secret_revocable_fx', 'secret_merch_revocable_fx')")).n === 0, JSON.stringify(result))
  ok('MIG-048: the definition is kept, archived and revoked, with its reason and its artist lock',
    definition.archived_at !== null && definition.revoked_at !== null && definition.revoked_reason === 'Created by mistake' &&
    definition.first_awarded_at !== null && definition.key === 'secret_revocable_fx')
  ok('MIG-048: unrelated awards (another secret badge, built-in badges) and source records are untouched',
    (await one("select count(*)::int n from user_badges where badge_key in ('secret_kept_fx', 'shows_5')")).n === 3 &&
    JSON.stringify(await q('select * from show_costs order by id')) + JSON.stringify(await q('select * from shows order by id')) +
    JSON.stringify(await q('select id, display_name from profiles order by id')) === sourceBefore)
  const audit = await q(`select e.actor_id, e.actor_is_admin, c.entity_type, c.entity_id, c.operation, c.changes
    from private.audit_events e join private.audit_changes c on c.event_id = e.id where e.id > $1`, [mark])
  ok('MIG-048: one audited secret badge update names the administrator, the archive, the revocation, its reason and the counts only',
    audit.length === 1 && audit[0].actor_id === ADA && audit[0].actor_is_admin === true && audit[0].entity_id === target.id &&
    audit[0].operation === 'updated' && audit[0].changes.revoked_awards.to === 5 && audit[0].changes.revoked_members.to === 3 &&
    audit[0].changes.revoked_reason.to === 'Created by mistake' && 'revoked_at' in audit[0].changes && 'archived_at' in audit[0].changes &&
    !JSON.stringify(audit[0].changes).includes(BEN), JSON.stringify(audit))

  const repeat = await revoke(ADA, 0, 0)
  ok('MIG-048: a repeated request changes nothing and reports that the badge was already revoked',
    repeat.already_revoked === true && repeat.awards === 0 &&
    (await one('select count(*)::int n from private.audit_events where id > $1', [mark])).n === 1)

  // Re-awarding: the writer drops it (archived), a direct insert or a key change is refused (every other writer), and an
  // ordinary Restore cannot clear the archive.
  const epoch = await server(async () => (await one('select public.read_badge_input_epoch() e')).e)
  const awarded = await server(async () => (await one('select public.award_badges($1, $2, $3) r',
    [BEN, epoch, JSON.stringify([{ badge_key: 'secret_revocable_fx', scope_year: 2026 }, { badge_key: 'secret_merch_revocable_fx' }])])).r)
  ok('MIG-048: the award writer (evaluation, backfill, first sign-in) writes nothing for a revoked badge or its twin',
    awarded === true && (await one("select count(*)::int n from user_badges where badge_key like '%revocable_fx'")).n === 0)
  const direct = await failure(() => q("insert into user_badges(user_id, badge_key, scope_year) values ($1, 'secret_revocable_fx', 2026)", [CAL]))
  const twin = await failure(() => q("insert into user_badges(legacy_user_name, badge_key) values ('Late Import', 'secret_merch_revocable_fx')"))
  const rekey = await failure(() => q("update user_badges set badge_key = 'secret_revocable_fx', scope_year = 2025 where user_id = $1 and badge_key = 'secret_kept_fx'", [BEN]))
  ok('MIG-048: any other writer (direct insert, imported legacy row, key change) is refused for a revoked key or its twin',
    [direct, twin, rekey].every((e) => e?.code === '23514' && e.message === 'secret_badge_revoked'), [direct, twin, rekey].map((e) => e?.message).join(' | '))
  const restore = await failure(() => owner(() => q('update secret_badge_definitions set archived_at = null where id = $1', [target.id]), ADA))
  const unrevoke = await failure(() => owner(() => q('update secret_badge_definitions set revoked_at = null, revoked_reason = null where id = $1', [target.id]), ADA))
  ok('MIG-048: an ordinary Restore, or clearing the revocation, is refused', [restore, unrevoke].every((e) => e?.code === '23514'), [restore, unrevoke].map((e) => e?.message).join(' | '))
  const deleted = await failure(() => owner(() => q('delete from secret_badge_definitions where id = $1', [target.id]), ADA))
  ok('MIG-048: a revoked badge (ever awarded) still cannot be deleted, so its key stays reserved', deleted?.message === 'secret_badge_awarded')
  await owner(() => q("update secret_badge_definitions set name = 'Renamed Revoked', description = 'Still synthetic.' where id = $1", [target.id]), ADA)
  ok('MIG-048: name and description of a revoked badge stay editable', (await one('select name, revoked_at from secret_badge_definitions where id = $1', [target.id])).name === 'Renamed Revoked')
  const direct2 = await failure(() => owner(() => q("update secret_badge_definitions set revoked_at = now(), revoked_reason = 'shortcut', archived_at = now() where id = $1", [keep.id]), ADA))
  ok('MIG-048: a badge cannot be marked revoked directly while awards remain', direct2?.message === 'secret_badge_awards_remain', direct2?.message)

  // Ordinary archive and restore are unchanged.
  await owner(() => q('update secret_badge_definitions set archived_at = now() where id = $1', [keep.id]), ADA)
  await owner(() => q('update secret_badge_definitions set archived_at = null where id = $1', [keep.id]), ADA)
  ok('MIG-048: archiving and restoring an ordinary badge still works and keeps its awards',
    (await one('select archived_at from secret_badge_definitions where id = $1', [keep.id])).archived_at === null &&
    (await one("select count(*)::int n from user_badges where badge_key = 'secret_kept_fx'")).n === 1)
  const missing = await failure(() => revoke(ADA, 0, 0, 'Created by mistake', MISSING_BADGE))
  ok('MIG-048: an unknown badge is reported as not found', missing?.code === 'P0002')
  const revokeAcl = await one("select proacl::text acl, prosecdef, proconfig::text config from pg_proc where proname = 'revoke_secret_badge'")
  ok('MIG-048: SECURITY DEFINER with a fixed search_path, never executable by a visitor or by everybody',
    revokeAcl.prosecdef === true && /search_path=\\?"\\?"/.test(revokeAcl.config) && /authenticated=X/.test(revokeAcl.acl) && !/service_role=X/.test(revokeAcl.acl) &&
    !/anon=X/.test(revokeAcl.acl) && !/(^|,|\{)=X/.test(revokeAcl.acl), `${revokeAcl.acl} ${revokeAcl.config}`)

  // -- MIG-049: explicit reactivation of a revoked secret badge -------------------------------------------------------
  // `target` is revoked here (MIG-048 checks above); BEN and CAL held its awards before.
  const reactivate = (actor, reason = 'Revoked for the wrong artist', id = target.id) =>
    member(actor, () => one('select public.reactivate_secret_badge($1, $2) r', [id, reason]).then((r) => r.r))
  const holders = () => one("select count(*)::int awards, count(distinct user_id)::int members from user_badges where badge_key in ('secret_revocable_fx', 'secret_merch_revocable_fx')")
  const evaluate = async (user, proposal) => {
    const e = await server(async () => (await one('select public.read_badge_input_epoch() e')).e)
    return server(async () => (await one('select public.award_badges($1, $2, $3) r', [user, e, JSON.stringify(proposal)])).r)
  }

  const reNotAdmin = await failure(() => reactivate(BEN))
  const reNoActor = await failure(() => reactivate(null))
  const reMember = await failure(() => member(BEN, () => q('select public.reactivate_secret_badge($1, $2)', [target.id, 'Revoked for the wrong artist'])))
  ok('MIG-049: only an administrator can reactivate (member actor, no actor, a session without the permission refused; MIG-157 asks the session itself)',
    reNotAdmin?.code === '42501' && reNoActor?.code === '42501' && reMember?.code === '42501', [reNotAdmin, reNoActor, reMember].map((e) => e?.message).join(' | '))
  ok('MIG-049: a reason is required', (await failure(() => reactivate(ADA, ' x ')))?.code === '22023')
  ok('MIG-049: an unknown badge is reported as not found', (await failure(() => reactivate(ADA, 'Revoked for the wrong artist', MISSING_BADGE)))?.code === 'P0002')
  const stillRevoked = await one('select revoked_at, archived_at from secret_badge_definitions where id = $1', [target.id])
  ok('MIG-049: refused and cancelled attempts leave the badge revoked and archived', stillRevoked.revoked_at !== null && stillRevoked.archived_at !== null)

  // Protections hold while revoked: only the function (its own mark, this definition) may clear the revocation.
  const clearDirect = await failure(() => owner(() => q('update secret_badge_definitions set revoked_at = null, revoked_reason = null, archived_at = null where id = $1', [target.id]), ADA))
  // One transaction: the mark names another definition, so the update is still refused.
  const clearWrongMark = await failure(() => owner(async () => {
    try {
      await db.exec(`begin;
        select set_config('show_tracker.badge_reactivation', '${keep.id}', true);
        update secret_badge_definitions set revoked_at = null, revoked_reason = null, archived_at = null where id = '${target.id}';
        commit;`)
    } catch (e) { await db.exec('rollback'); throw e }
  }, ADA))
  const partial = await failure(() => owner(() => q("update secret_badge_definitions set revoked_at = now() + interval '1 second' where id = $1", [target.id]), ADA))
  ok('MIG-049: a direct update (or one marked for another definition) cannot clear or change a revocation',
    [clearDirect, clearWrongMark].every((e) => e?.code === '23514' && e.message === 'secret_badge_revoked') && partial?.code === '23514',
    [clearDirect, clearWrongMark, partial].map((e) => e?.message).join(' | '))

  const markReactivation = (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m
  const reactivated = await reactivate(ADA)
  const afterwards = await one('select * from secret_badge_definitions where id = $1', [target.id])
  ok('MIG-049: reactivation clears the revocation and the archive and keeps the same definition, key, artist lock and edits',
    reactivated.reactivated === true && afterwards.revoked_at === null && afterwards.revoked_reason === null && afterwards.archived_at === null &&
    afterwards.key === 'secret_revocable_fx' && afterwards.spotify_id === 'spRevocableAAAAAAAAAAA' && afterwards.first_awarded_at !== null &&
    afterwards.name === 'Renamed Revoked' && (await one("select count(*)::int n from secret_badge_definitions where spotify_id = 'spRevocableAAAAAAAAAAA'")).n === 1)
  ok('MIG-049: no award row is restored, so nobody holds the badge until evaluation awards it', (await holders()).awards === 0)
  const events = await q(`select e.id, e.actor_id, e.actor_is_admin, c.operation, c.changes
    from private.audit_events e join private.audit_changes c on c.event_id = e.id where e.id > $1`, [markReactivation])
  ok('MIG-049: one separate audited event names the administrator, the reactivation reason and the cleared revocation (with its original reason)',
    events.length === 1 && events[0].actor_id === ADA && events[0].actor_is_admin === true && events[0].operation === 'updated' &&
    events[0].changes.reactivation_reason.to === 'Revoked for the wrong artist' && events[0].changes.revoked_reason.from === 'Created by mistake' &&
    events[0].changes.revoked_reason.to === undefined && events[0].changes.revoked_at.to === undefined && 'from' in events[0].changes.revoked_at &&
    !('revoked_awards' in events[0].changes), JSON.stringify(events))
  const revocationEvent = await one(`select e.id, c.changes from private.audit_events e join private.audit_changes c on c.event_id = e.id
    where c.entity_id = $1 and c.changes ? 'revoked_awards' and e.id <= $2`, [target.id, markReactivation])
  ok('MIG-049: the revocation audit event is preserved unchanged and is a different event from the reactivation',
    revocationEvent && revocationEvent.id !== events[0].id && revocationEvent.changes.revoked_awards.to === 5 && revocationEvent.changes.revoked_reason.to === 'Created by mistake')

  const repeatReactivation = await reactivate(ADA)
  ok('MIG-049: a repeated reactivation changes nothing and records no further event',
    repeatReactivation.reactivated === false && (await one('select count(*)::int n from private.audit_events where id > $1', [markReactivation])).n === 1)

  // Evaluation awards it again under the ordinary writer, once per member and edition; an ineligible member gets nothing.
  const proposal = [{ badge_key: 'secret_revocable_fx', scope_year: 2026 }, { badge_key: 'secret_merch_revocable_fx' }]
  const again = await evaluate(BEN, proposal)
  const awardedOnce = await holders()
  await evaluate(BEN, proposal)
  await evaluate(BEN, proposal)
  const awardedStill = await holders()
  ok('MIG-049: the award writer awards the reactivated badge and its twin to a qualifying member, and repeated evaluation adds no duplicate',
    again === true && awardedOnce.awards === 2 && awardedOnce.members === 1 && awardedStill.awards === 2, JSON.stringify([awardedOnce, awardedStill]))
  ok('MIG-049: a member the evaluation did not propose it for does not receive it',
    (await one("select count(*)::int n from user_badges where user_id = $1 and badge_key like '%revocable_fx'", [CAL])).n === 0)
  const sneak = await failure(() => q("insert into user_badges(user_id, badge_key, scope_year) values ($1, 'secret_revocable_fx', 2026)", [BEN]))
  ok('MIG-049: the one-award-per-edition guard still holds for a reactivated badge', sneak?.code === '23505', sneak?.message)

  // The lifecycle continues: archive, restore, then revoke again (awards removed, awards refused) and reactivate again.
  await owner(() => q('update secret_badge_definitions set archived_at = now() where id = $1', [target.id]), ADA)
  await owner(() => q('update secret_badge_definitions set archived_at = null where id = $1', [target.id]), ADA)
  ok('MIG-049: ordinary archive and restore work on a reactivated badge and keep its awards', (await holders()).awards === 2)
  const second = await revoke(ADA, 2, 1, 'Wrong again')
  ok('MIG-049: a reactivated badge can be revoked again, removing its awards', second.awards === 2 && second.members === 1 && (await holders()).awards === 0)
  ok('MIG-049: while revoked again the award writer writes nothing and a direct insert is refused',
    (await evaluate(CAL, proposal)) === true && (await holders()).awards === 0 &&
    (await failure(() => q("insert into user_badges(user_id, badge_key, scope_year) values ($1, 'secret_revocable_fx', 2026)", [CAL])))?.message === 'secret_badge_revoked')
  const third = await reactivate(ADA, 'Confirmed correct')
  await evaluate(CAL, proposal)
  ok('MIG-049: it can be reactivated again, and a different member then earns it', third.reactivated === true && (await holders()).members === 1)

  // Neither an ordinary archive nor an unrevoked badge is affected by the function.
  const unrevokedNoop = await reactivate(ADA, 'Not revoked at all', keep.id)
  ok('MIG-049: reactivating a badge that is not revoked changes nothing', unrevokedNoop.reactivated === false &&
    (await one('select archived_at, revoked_at from secret_badge_definitions where id = $1', [keep.id])).revoked_at === null)
  const reactivateAcl = await one("select proacl::text acl, prosecdef, proconfig::text config from pg_proc where proname = 'reactivate_secret_badge'")
  ok('MIG-049: SECURITY DEFINER with a fixed search_path, never executable by a visitor or by everybody',
    reactivateAcl.prosecdef === true && /search_path=\\?"\\?"/.test(reactivateAcl.config) && /authenticated=X/.test(reactivateAcl.acl) && !/service_role=X/.test(reactivateAcl.acl) &&
    !/anon=X/.test(reactivateAcl.acl) && !/(^|,|\{)=X/.test(reactivateAcl.acl), `${reactivateAcl.acl} ${reactivateAcl.config}`)
}

/**
 * MIG-049 on a database that already holds a badge revoked under MIG-048 (the hosted state): `db` has every migration
 * through MIG-048, `applyCorrection` applies MIG-049. The badge revoked before is reactivated afterwards, with no repair.
 */
export async function secretBadgeRevocationUpgradeChecks(db, ok, applyCorrection) {
  const { q, one, server, failure } = tools(db)
  await seedMembers(db, PEOPLE, [ADA])
  const definition = await owner(() => one(
    "insert into secret_badge_definitions (key, spotify_id, name, description, scope) values ('secret_legacy_revoked_fx', 'spLegacyRevokedAAAAAAAA', 'Legacy Revoked', 'Synthetic.', 'lifetime') returning *"))
  await db.query("insert into user_badges(user_id, badge_key, unlocked_at) values ($1, 'secret_legacy_revoked_fx', '2025-05-01Z'), ($2, 'secret_merch_legacy_revoked_fx', '2025-05-01Z')", [BEN, CAL])
  const revoked = await server(() => one('select public.revoke_secret_badge($1, $2, 2, 2) r', [definition.id, 'Revoked under MIG-048']).then((r) => r.r), ADA)
  const before = await failure(() => server(() => q('select public.reactivate_secret_badge($1, $2)', [definition.id, 'Too early']), ADA))
  ok('MIG-049 upgrade: before it is applied there is no reactivation, and the badge is revoked', revoked.awards === 2 && before?.code === '42883', before?.message)
  await applyCorrection()
  const afterApply = await one('select revoked_at, revoked_reason, archived_at from secret_badge_definitions where id = $1', [definition.id])
  ok('MIG-049 upgrade: applying it leaves the badge revoked, with its reason', afterApply.revoked_at !== null && afterApply.revoked_reason === 'Revoked under MIG-048' && afterApply.archived_at !== null)
  const ordinary = await failure(() => owner(() => q('update secret_badge_definitions set archived_at = null where id = $1', [definition.id]), ADA))
  ok('MIG-049 upgrade: Restore is still refused for it', ordinary?.code === '23514' && ordinary.message === 'secret_badge_revoked')
  const result = await server(() => one('select public.reactivate_secret_badge($1, $2) r', [definition.id, 'Revoked in error']).then((r) => r.r), ADA)
  const reactivated = await one('select revoked_at, revoked_reason, archived_at from secret_badge_definitions where id = $1', [definition.id])
  ok('MIG-049 upgrade: a badge revoked under MIG-048 is reactivated with no remediation', result.reactivated === true &&
    reactivated.revoked_at === null && reactivated.revoked_reason === null && reactivated.archived_at === null)
  const awards = await one("select count(*)::int n from user_badges where badge_key like '%legacy_revoked_fx'")
  ok('MIG-049 upgrade: reactivating restores no deleted award', awards.n === 0)
}
