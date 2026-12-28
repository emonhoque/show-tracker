import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// The batch expense save (MIG-047) inside the canonical database suite. All data is synthetic. PGlite is one session: the
// advisory lock is checked by its effect on sequential calls, and the grants and real roles by `npm run test:auth`.

const ADA = 'a1900000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'a1900000-0000-4000-8000-000000000001'
const CAL = 'a1900000-0000-4000-8000-000000000002'
const SHOW = 'b1900000-0000-4000-8000-000000000001'
const OTHER_SHOW = 'b1900000-0000-4000-8000-000000000002'
const MISSING_SHOW = 'b1900000-0000-4000-8000-0000000000ff'
const PEOPLE = [{ id: ADA, email: 'm19-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'm19-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'm19-2@example.test', name: 'Cal Member' }]

function tools(db) {
  const { q, one, as, member, failure } = dbSession(db, { headers: true })
  const server = (fn, actor) => as('service_role', null, fn, actor ? { 'x-audit-actor': actor } : undefined)

  return { q, one, as, member, server, failure }
}

export async function expenseBatchSaveChecks(db, ok) {
  const { q, one, as, member, failure } = tools(db)
  await seedMembers(db, PEOPLE, [ADA])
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

  // -- MIG-144: a free ticket ----------------------------------------------------------------------------------------------
  const DOOR = 'b1900000-0000-4000-8000-000000000003'
  await db.query(`insert into shows(id, title, date_time, time_local, venue, city) values ($1, 'Free Fixture', '2026-05-01T01:00:00Z', '20:00', 'Hall', 'City')`, [DOOR])
  const free = await save(CAL, [], { inserts: [{ category: 'ticket', amount_minor: 0, note: null }] }, DOOR)
  ok('MIG-144: a ticket may cost nothing', free.length === 1 && free[0].amount_minor === 0 && free[0].user_id === CAL, JSON.stringify(free))
  const again = await failure(() => save(CAL, [], { inserts: [{ category: 'ticket', amount_minor: 4500 }] }, DOOR))
  ok('MIG-144: the same question answered twice records one ticket (the second save is stale)', again?.code === 'PT409' && (await listed(CAL, DOOR)).length === 1)
  const freeMerch = await failure(() => save(CAL, expect(free), { inserts: [{ category: 'merch', amount_minor: 0 }] }, DOOR))
  const turned = await failure(() => save(CAL, expect(free), { updates: [{ id: free[0].id, category: 'travel', amount_minor: 0, note: null }] }, DOOR))
  const negative = await failure(() => save(CAL, expect(free), { inserts: [{ category: 'ticket', amount_minor: -1 }] }, DOOR))
  ok('MIG-144: no other expense may be zero, nor a free ticket become one, and no amount is negative', [freeMerch, turned, negative].every((e) => e?.code === '22023'), [freeMerch, turned, negative].map((e) => e?.code).join())
  const directly = await failure(() => member(CAL, () => q(`insert into show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'merch', 0)`, [DOOR, CAL])))
  const directTicket = await failure(() => member(CAL, () => q(`update show_costs set category = 'other' where id = $1`, [free[0].id])))
  ok('MIG-144: the table holds the same rule for a direct write', directly?.code === '23514' && directTicket?.code === '23514', `${directly?.code}/${directTicket?.code}`)
  const seen = await member(BEN, () => q('select id from show_costs where show_id = $1', [DOOR]))
  const seenByAdmin = await member(ADA, () => q('select id from show_costs where show_id = $1', [DOOR]))
  ok('MIG-144: a free ticket is as private as any expense: another member and an administrator read nothing', seen.length === 0 && seenByAdmin.length === 0)

  const imported = await one("insert into show_costs(show_id, legacy_user_name, category, amount_minor, created_at) values ($1, 'Fixture Legacy', 'other', 100, '2020-01-01T00:00:00Z') returning created_at", [SHOW])
  ok('MIG-047: an explicit created_at (the import) is kept', imported.created_at.toISOString() === '2020-01-01T00:00:00.000Z')
}
