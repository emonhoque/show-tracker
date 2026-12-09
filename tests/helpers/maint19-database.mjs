// MAINT-19 database checks inside the canonical database suite: the batch expense save (MIG-047) and global secret badge
// revocation (MIG-048). All data is synthetic, and no secret name used here is a real definition. PGlite is one session:
// the advisory and epoch locks are checked by their effect on sequential calls, and the grants and real roles by
// `npm run test:auth`.

const ADA = 'a1900000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'a1900000-0000-4000-8000-000000000001'
const CAL = 'a1900000-0000-4000-8000-000000000002'
const SHOW = 'b1900000-0000-4000-8000-000000000001'
const OTHER_SHOW = 'b1900000-0000-4000-8000-000000000002'
const MISSING_SHOW = 'b1900000-0000-4000-8000-0000000000ff'

function tools(db) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const one = async (sql, params) => (await q(sql, params))[0]
  const as = async (role, sub, fn, headers) => {
    await db.exec(`set role ${role}`)
    await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false), set_config('request.headers', $3, false)",
      [sub ?? '', sub ? JSON.stringify({ sub, role }) : '{}', headers ? JSON.stringify(headers) : ''])
    try { return await fn() } finally {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false), set_config('request.headers', '', false)")
    }
  }
  const member = (sub, fn) => as('authenticated', sub, fn)
  const server = (fn, actor) => as('service_role', null, fn, actor ? { 'x-audit-actor': actor } : undefined)
  const failure = async (fn) => { try { await fn(); return null } catch (e) { await db.exec('rollback').catch(() => {}); return e } }

  return { q, one, as, member, server, failure }
}

async function seedPeople(db) {
  for (const [i, id] of [ADA, BEN, CAL].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`m19-${i}@example.test`, `m19-${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, `m19-${i}@example.test`, JSON.stringify({ invite_token: `m19-${i}`, display_name: ['Ada Admin', 'Ben Member', 'Cal Member'][i] })])
  }
  await db.query('insert into app_admins(user_id) values ($1)', [ADA])
}

export async function maint19DatabaseChecks(db, ok) {
  const { q, one, as, member, server, failure } = tools(db)
  await seedPeople(db)
  await db.query(`insert into shows(id, title, date_time, time_local, venue, city) values
    ($1, 'Batch Fixture', '2026-03-01T01:00:00Z', '20:00', 'Hall', 'City'), ($2, 'Other Fixture', '2026-04-01T01:00:00Z', '20:00', 'Hall', 'City')`, [SHOW, OTHER_SHOW])

  // -- MIG-047: batch expense save -----------------------------------------------------------------------------------
  const save = (user, expected, changes, show = SHOW) => member(user, () => q('select * from public.save_show_costs($1, $2, $3)',
    [show, JSON.stringify(expected), JSON.stringify(changes)]))
  const listed = (user, show = SHOW) => q('select id, category, amount_minor, note, created_at, updated_at from show_costs where user_id = $1 and show_id = $2 order by created_at, id', [user, show])
  const expect = (rows) => rows.map((r) => ({ id: r.id, updated_at: r.updated_at.toISOString() }))

  const first = await save(BEN, [], { inserts: [
    { category: 'ticket', amount_minor: 5000, note: ' floor ' },
    { category: 'parking', amount_minor: 2000, note: null },
    { category: 'food_drink', amount_minor: 1250, note: '' },
  ] })
  ok('MIG-047: several new expenses are saved in one call, in the order entered, owned by the caller in USD',
    first.map((r) => r.category).join() === 'ticket,parking,food_drink' && first.every((r) => r.user_id === BEN && r.currency === 'USD') &&
    first[0].note === 'floor' && first[2].note === null &&
    (await one('select count(distinct created_at)::int n from show_costs where user_id = $1', [BEN])).n === 3, JSON.stringify(first))

  const before = await listed(BEN)
  const mixed = await save(BEN, expect(before), {
    inserts: [{ category: 'merch', amount_minor: 3500, note: 'tee' }],
    updates: [{ id: before[0].id, category: 'ticket', amount_minor: 5500, note: 'floor' }, { id: before[1].id, category: 'parking', amount_minor: 2000, note: null }],
    deletes: [before[2].id],
  })
  const after = await listed(BEN)
  ok('MIG-047: one call adds, edits and removes together; unchanged rows keep their id and updated_at',
    after.length === 3 && after[0].id === before[0].id && after[0].amount_minor === 5500 &&
    after[1].id === before[1].id && after[1].updated_at.getTime() === before[1].updated_at.getTime() &&
    !after.some((r) => r.id === before[2].id) && after[2].category === 'merch' && mixed.length === 3, JSON.stringify(after))
  ok('MIG-047: the total is the sum of the saved rows', after.reduce((sum, r) => sum + r.amount_minor, 0) === 11000)

  const snapshot = JSON.stringify(await listed(BEN))
  const invalid = await failure(() => save(BEN, expect(after), {
    inserts: [{ category: 'ticket', amount_minor: 100 }, { category: 'ticket', amount_minor: -5 }],
    deletes: [after[0].id],
  }))
  ok('MIG-047: one invalid item refuses the whole save and nothing is written', invalid?.code === '22023' && JSON.stringify(await listed(BEN)) === snapshot, invalid?.message)
  const badCategory = await failure(() => save(BEN, expect(after), { inserts: [{ category: 'yacht', amount_minor: 100 }] }))
  const fraction = await failure(() => save(BEN, expect(after), { inserts: [{ category: 'other', amount_minor: 10.5 }] }))
  const textAmount = await failure(() => save(BEN, expect(after), { inserts: [{ category: 'other', amount_minor: '100' }] }))
  ok('MIG-047: unknown categories, fractional cents and non-number amounts are refused',
    [badCategory, fraction, textAmount].every((e) => e?.code === '22023') && JSON.stringify(await listed(BEN)) === snapshot,
    [badCategory, fraction, textAmount].map((e) => e?.message).join(' | '))

  const stale = await failure(() => save(BEN, expect(before), { inserts: [{ category: 'other', amount_minor: 100 }] }))
  ok('MIG-047: a stale list (rows changed since loading) is refused with PT409 and nothing is written',
    stale?.code === 'PT409' && stale.message === 'expenses_changed' && JSON.stringify(await listed(BEN)) === snapshot, stale?.message)
  const missingRow = await failure(() => save(BEN, expect(after).slice(1), {}))
  ok('MIG-047: an editor that did not load every current row is stale too', missingRow?.code === 'PT409')
  const twice = await failure(() => save(BEN, expect(after), { updates: [{ id: after[0].id, category: 'ticket', amount_minor: 1, note: null }], deletes: [after[0].id] }))
  ok('MIG-047: an expense cannot be both edited and removed in one save', twice?.code === '22023')

  // Ownership: Cal's own list is empty; naming Ben's expense is refused, and Ben's rows are untouched.
  const foreign = await failure(() => save(CAL, expect(after), { deletes: [after[0].id] }))
  const foreignNamed = await failure(() => save(CAL, [], { updates: [{ id: after[0].id, category: 'other', amount_minor: 1, note: null }] }))
  ok('MIG-047: another member cannot edit or remove the caller\'s expenses (their list is their own)',
    foreign?.code === 'PT409' && foreignNamed?.code === '22023' && JSON.stringify(await listed(BEN)) === snapshot)
  const calRows = await save(CAL, [], { inserts: [{ category: 'travel', amount_minor: 900 }] })
  ok('MIG-047: the result lists only the caller\'s own rows', calRows.length === 1 && calRows[0].user_id === CAL)
  ok('MIG-047: a missing show is refused', (await failure(() => save(BEN, [], { inserts: [{ category: 'other', amount_minor: 1 }] }, MISSING_SHOW)))?.code === 'P0002')
  ok('MIG-047: rows of another show are separate', (await save(BEN, [], {}, OTHER_SHOW)).length === 0)
  const signedOut = await failure(() => member(null, () => q('select * from public.save_show_costs($1, $2, $3)', [SHOW, '[]', '{}'])))
  ok('MIG-047: a signed-out caller is refused', signedOut?.code === '42501')
  const anon = await failure(() => as('anon', null, () => q('select * from public.save_show_costs($1, $2, $3)', [SHOW, '[]', '{}'])))
  ok('MIG-047: anon cannot execute the function', anon?.code === '42501', anon?.message)
  const fnAcl = await one("select proacl::text acl, prosecdef from pg_proc where proname = 'save_show_costs'")
  ok('MIG-047: SECURITY INVOKER, executable by authenticated only', fnAcl.prosecdef === false && /authenticated=X/.test(fnAcl.acl) && !/(anon|service_role)=X/.test(fnAcl.acl) && !/(^|,|{)=X/.test(fnAcl.acl), fnAcl.acl)
  const imported = await one("insert into show_costs(show_id, legacy_user_name, category, amount_minor, created_at) values ($1, 'Fixture Legacy', 'other', 100, '2020-01-01T00:00:00Z') returning created_at", [SHOW])
  ok('MIG-047: an explicit created_at (the import) is kept', imported.created_at.toISOString() === '2020-01-01T00:00:00.000Z')

  // -- MIG-048: global secret badge revocation -----------------------------------------------------------------------
  const define = (key, spotify, scope = 'lifetime') => server(() => one(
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
    server(() => one('select public.revoke_secret_badge($1, $2, $3, $4) r', [id, reason, expectedAwards, expectedMembers]).then((r) => r.r), actor)

  ok('MIG-048: the fixture holds 5 awards of the badge and its twin across 3 holders (one unclaimed) and 2 yearly editions',
    (await one("select count(*)::int n from user_badges where badge_key in ('secret_revocable_fx', 'secret_merch_revocable_fx')")).n === 5)
  const notAdmin = await failure(() => revoke(BEN, 5, 3))
  const noActor = await failure(() => revoke(null, 5, 3))
  const memberCall = await failure(() => member(ADA, () => q('select public.revoke_secret_badge($1, $2, 5, 3)', [target.id, 'Created by mistake'])))
  ok('MIG-048: only an administrator, through the secret-key route, can revoke (member actor, no actor, a member session refused)',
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
  const restore = await failure(() => server(() => q('update secret_badge_definitions set archived_at = null where id = $1', [target.id]), ADA))
  const unrevoke = await failure(() => server(() => q('update secret_badge_definitions set revoked_at = null, revoked_reason = null where id = $1', [target.id]), ADA))
  ok('MIG-048: an ordinary Restore, or clearing the revocation, is refused', [restore, unrevoke].every((e) => e?.code === '23514'), [restore, unrevoke].map((e) => e?.message).join(' | '))
  const deleted = await failure(() => server(() => q('delete from secret_badge_definitions where id = $1', [target.id]), ADA))
  ok('MIG-048: a revoked badge (ever awarded) still cannot be deleted, so its key stays reserved', deleted?.message === 'secret_badge_awarded')
  await server(() => q("update secret_badge_definitions set name = 'Renamed Revoked', description = 'Still synthetic.' where id = $1", [target.id]), ADA)
  ok('MIG-048: name and description of a revoked badge stay editable', (await one('select name, revoked_at from secret_badge_definitions where id = $1', [target.id])).name === 'Renamed Revoked')
  const direct2 = await failure(() => server(() => q("update secret_badge_definitions set revoked_at = now(), revoked_reason = 'shortcut', archived_at = now() where id = $1", [keep.id]), ADA))
  ok('MIG-048: a badge cannot be marked revoked directly while awards remain', direct2?.message === 'secret_badge_awards_remain', direct2?.message)

  // Ordinary archive and restore are unchanged.
  await server(() => q('update secret_badge_definitions set archived_at = now() where id = $1', [keep.id]), ADA)
  await server(() => q('update secret_badge_definitions set archived_at = null where id = $1', [keep.id]), ADA)
  ok('MIG-048: archiving and restoring an ordinary badge still works and keeps its awards',
    (await one('select archived_at from secret_badge_definitions where id = $1', [keep.id])).archived_at === null &&
    (await one("select count(*)::int n from user_badges where badge_key = 'secret_kept_fx'")).n === 1)
  const missing = await failure(() => revoke(ADA, 0, 0, 'Created by mistake', MISSING_SHOW))
  ok('MIG-048: an unknown badge is reported as not found', missing?.code === 'P0002')
  const revokeAcl = await one("select proacl::text acl, prosecdef, proconfig::text config from pg_proc where proname = 'revoke_secret_badge'")
  ok('MIG-048: SECURITY DEFINER with a fixed search_path, executable by service_role only',
    revokeAcl.prosecdef === true && /search_path=\\?"\\?"/.test(revokeAcl.config) && /service_role=X/.test(revokeAcl.acl) &&
    !/(anon|authenticated)=X/.test(revokeAcl.acl) && !/(^|,|\{)=X/.test(revokeAcl.acl), `${revokeAcl.acl} ${revokeAcl.config}`)

  // -- MIG-049: explicit reactivation of a revoked secret badge -------------------------------------------------------
  // `target` is revoked here (MIG-048 checks above); BEN and CAL held its awards before.
  const reactivate = (actor, reason = 'Revoked for the wrong artist', id = target.id) =>
    server(() => one('select public.reactivate_secret_badge($1, $2) r', [id, reason]).then((r) => r.r), actor)
  const holders = () => one("select count(*)::int awards, count(distinct user_id)::int members from user_badges where badge_key in ('secret_revocable_fx', 'secret_merch_revocable_fx')")
  const evaluate = async (user, proposal) => {
    const e = await server(async () => (await one('select public.read_badge_input_epoch() e')).e)
    return server(async () => (await one('select public.award_badges($1, $2, $3) r', [user, e, JSON.stringify(proposal)])).r)
  }

  const reNotAdmin = await failure(() => reactivate(BEN))
  const reNoActor = await failure(() => reactivate(null))
  const reMember = await failure(() => member(ADA, () => q('select public.reactivate_secret_badge($1, $2)', [target.id, 'Revoked for the wrong artist'])))
  ok('MIG-049: only an administrator, through the secret-key route, can reactivate (member actor, no actor, a member session refused)',
    reNotAdmin?.code === '42501' && reNoActor?.code === '42501' && reMember?.code === '42501', [reNotAdmin, reNoActor, reMember].map((e) => e?.message).join(' | '))
  ok('MIG-049: a reason is required', (await failure(() => reactivate(ADA, ' x ')))?.code === '22023')
  ok('MIG-049: an unknown badge is reported as not found', (await failure(() => reactivate(ADA, 'Revoked for the wrong artist', MISSING_SHOW)))?.code === 'P0002')
  const stillRevoked = await one('select revoked_at, archived_at from secret_badge_definitions where id = $1', [target.id])
  ok('MIG-049: refused and cancelled attempts leave the badge revoked and archived', stillRevoked.revoked_at !== null && stillRevoked.archived_at !== null)

  // Protections hold while revoked: only the function (its own mark, this definition) may clear the revocation.
  const clearDirect = await failure(() => server(() => q('update secret_badge_definitions set revoked_at = null, revoked_reason = null, archived_at = null where id = $1', [target.id]), ADA))
  // One transaction: the mark names another definition, so the update is still refused.
  const clearWrongMark = await failure(() => server(async () => {
    try {
      await db.exec(`begin;
        select set_config('show_tracker.badge_reactivation', '${keep.id}', true);
        update secret_badge_definitions set revoked_at = null, revoked_reason = null, archived_at = null where id = '${target.id}';
        commit;`)
    } catch (e) { await db.exec('rollback'); throw e }
  }, ADA))
  const partial = await failure(() => server(() => q("update secret_badge_definitions set revoked_at = now() + interval '1 second' where id = $1", [target.id]), ADA))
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
  await server(() => q('update secret_badge_definitions set archived_at = now() where id = $1', [target.id]), ADA)
  await server(() => q('update secret_badge_definitions set archived_at = null where id = $1', [target.id]), ADA)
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
  ok('MIG-049: SECURITY DEFINER with a fixed search_path, executable by service_role only',
    reactivateAcl.prosecdef === true && /search_path=\\?"\\?"/.test(reactivateAcl.config) && /service_role=X/.test(reactivateAcl.acl) &&
    !/(anon|authenticated)=X/.test(reactivateAcl.acl) && !/(^|,|\{)=X/.test(reactivateAcl.acl), `${reactivateAcl.acl} ${reactivateAcl.config}`)
}

/**
 * MIG-049 on a database that already holds a badge revoked under MIG-048 (the hosted state): `db` has every migration
 * through MIG-048, `applyCorrection` applies MIG-049. The badge revoked before is reactivated afterwards, with no repair.
 */
export async function maint19UpgradeChecks(db, ok, applyCorrection) {
  const { q, one, server, failure } = tools(db)
  await seedPeople(db)
  const definition = await server(() => one(
    "insert into secret_badge_definitions (key, spotify_id, name, description, scope) values ('secret_legacy_revoked_fx', 'spLegacyRevokedAAAAAAAA', 'Legacy Revoked', 'Synthetic.', 'lifetime') returning *"))
  await db.query("insert into user_badges(user_id, badge_key, unlocked_at) values ($1, 'secret_legacy_revoked_fx', '2025-05-01Z'), ($2, 'secret_merch_legacy_revoked_fx', '2025-05-01Z')", [BEN, CAL])
  const revoked = await server(() => one('select public.revoke_secret_badge($1, $2, 2, 2) r', [definition.id, 'Revoked under MIG-048']).then((r) => r.r), ADA)
  const before = await failure(() => server(() => q('select public.reactivate_secret_badge($1, $2)', [definition.id, 'Too early']), ADA))
  ok('MIG-049 upgrade: before it is applied there is no reactivation, and the badge is revoked', revoked.awards === 2 && before?.code === '42883', before?.message)
  await applyCorrection()
  const afterApply = await one('select revoked_at, revoked_reason, archived_at from secret_badge_definitions where id = $1', [definition.id])
  ok('MIG-049 upgrade: applying it leaves the badge revoked, with its reason', afterApply.revoked_at !== null && afterApply.revoked_reason === 'Revoked under MIG-048' && afterApply.archived_at !== null)
  const ordinary = await failure(() => server(() => q('update secret_badge_definitions set archived_at = null where id = $1', [definition.id]), ADA))
  ok('MIG-049 upgrade: Restore is still refused for it', ordinary?.code === '23514' && ordinary.message === 'secret_badge_revoked')
  const result = await server(() => one('select public.reactivate_secret_badge($1, $2) r', [definition.id, 'Revoked in error']).then((r) => r.r), ADA)
  const reactivated = await one('select revoked_at, revoked_reason, archived_at from secret_badge_definitions where id = $1', [definition.id])
  ok('MIG-049 upgrade: a badge revoked under MIG-048 is reactivated with no remediation', result.reactivated === true &&
    reactivated.revoked_at === null && reactivated.revoked_reason === null && reactivated.archived_at === null)
  const awards = await one("select count(*)::int n from user_badges where badge_key like '%legacy_revoked_fx'")
  ok('MIG-049 upgrade: reactivating restores no deleted award', awards.n === 0)
}
