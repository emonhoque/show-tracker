import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0242: audit-log actor exclusion. Synthetic data only. The rules under test: the administrator can leave out the changes of up
// to 20 people; an event with no person (the system, the operator, a migration) is never left out; it combines with the other
// filters and paging; bad input is refused; only administrators can read the log; and reading it never changes it.

const ADA = 'f2420000-0000-4000-8000-0000000000ad'
const BEN = 'f2420000-0000-4000-8000-000000000001'
const CAL = 'f2420000-0000-4000-8000-000000000002'
const SHOW = 'f2421000-0000-4000-8000-000000000001'
const PEOPLE = [{ id: ADA, email: 'ft242-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft242-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ft242-2@example.test', name: 'Cal Member' }]

export async function auditExclusionChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db, { headers: true })
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, PEOPLE, [ADA])
  const read = async (filter = {}, who = ADA) => (await member(who, () => one('select public.admin_audit_log($1::jsonb) r', [JSON.stringify(filter)]))).r
  const actors = (page) => page.events.map((e) => e.actor_id)
  const stored = async () => JSON.stringify([await q('select * from private.audit_events order by id'), await q('select * from private.audit_changes order by id')])

  await db.query("insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, 'Audit Exclusion Fixture', now() + interval '10 days', '20:00', 'Hall', 'City')", [SHOW])
  // One change each by an administrator, two members and, with no signed-in person, the database operator.
  await member(ADA, () => q("update public.shows set notes = 'by ada' where id = $1", [SHOW]))
  await member(BEN, () => q("update public.shows set notes = 'by ben' where id = $1", [SHOW]))
  await member(CAL, () => q("update public.shows set notes = 'by cal' where id = $1", [SHOW]))
  await db.query("update public.shows set notes = 'by the operator' where id = $1", [SHOW])
  const everything = await read({ entity: SHOW })
  const kinds = new Set(everything.events.map((e) => e.actor_kind))

  await step('the fixture holds changes by three people and one with no person', async () => {
    const ids = actors(everything)
    return (ids.includes(ADA) && ids.includes(BEN) && ids.includes(CAL) && ids.includes(null) && kinds.has('operator')) || JSON.stringify([...kinds])
  })
  await step('excluding one person leaves out exactly their changes and no one else\'s', async () => {
    const page = await read({ entity: SHOW, exclude_actors: [BEN] })
    const ids = actors(page)
    return (!ids.includes(BEN) && ids.includes(ADA) && ids.includes(CAL) && ids.includes(null) && page.events.length === everything.events.length - 1) || JSON.stringify(ids)
  })
  await step('excluding several people leaves only the rest, and an event with no person is never left out', async () => {
    const page = await read({ entity: SHOW, exclude_actors: [ADA, BEN, CAL] })
    return (page.events.length >= 1 && page.events.every((e) => e.actor_id === null)) || JSON.stringify(actors(page))
  })
  await step('a repeated or unknown person is harmless, and an empty list or null leaves everything', async () => {
    const repeated = await read({ entity: SHOW, exclude_actors: [BEN, BEN, 'f2420000-0000-4000-8000-0000000000ee'] })
    const empty = await read({ entity: SHOW, exclude_actors: [] })
    const nothing = await read({ entity: SHOW, exclude_actors: null })
    return (repeated.events.length === everything.events.length - 1 && empty.events.length === everything.events.length && nothing.events.length === everything.events.length) || JSON.stringify([repeated.events.length, empty.events.length, nothing.events.length])
  })
  await step('it combines with the person filter, the record filter and paging', async () => {
    const asBen = await read({ actor: BEN, exclude_actors: [BEN] })
    const withCal = await read({ actor: CAL, exclude_actors: [BEN] })
    const record = await read({ record: 'show', exclude_actors: [ADA, BEN, CAL] })
    const first = await read({ entity: SHOW, exclude_actors: [BEN] })
    const last = first.events.at(-1)
    const next = await read({ entity: SHOW, exclude_actors: [BEN], before_at: last.occurred_at, before_id: String(last.id) })
    return (asBen.events.length === 0 && withCal.events.length >= 1 && withCal.events.every((e) => e.actor_id === CAL) && record.events.every((e) => e.actor_id === null) &&
      next.events.every((e) => e.id < last.id && e.actor_id !== BEN)) || JSON.stringify({ asBen: asBen.events.length, withCal: withCal.events.length })
  })
  await step('bad input is refused: more than 20 people, a value that is not a list, a value that is not an id', async () => {
    const many = await failure(() => read({ exclude_actors: Array.from({ length: 21 }, (_, i) => `f2420000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`) }))
    const text = await failure(() => read({ exclude_actors: BEN }))
    const junk = await failure(() => read({ exclude_actors: ['not-an-id'] }))
    return (many?.code === '22023' && text?.code === '22023' && junk && junk.code !== undefined) || JSON.stringify([many?.code, text?.code, junk?.code])
  })
  await step('exactly 20 people are accepted', async () => {
    const page = await read({ entity: SHOW, exclude_actors: Array.from({ length: 20 }, (_, i) => `f2420000-0000-4000-8000-${String(200 + i).padStart(12, '0')}`) })
    return page.events.length === everything.events.length || 'the filter changed the result'
  })
  await step('the kinds of record of V2.3.6 come only for an application that asks for them: the one before it could not show them (MIG-156)', async () => {
    await db.query("insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes) values (private.audit_event(), 'member_permissions', $1, 'Fixture Member', 'updated', '{}')", [BEN])
    const kinds = (page) => page.events.flatMap((e) => e.changes.map((c) => c.entity_type))
    const old = await read({ entity: BEN }), now = await read({ entity: BEN, kinds: 'all' }), other = await read({ entity: SHOW }), otherNow = await read({ entity: SHOW, kinds: 'all' })
    return (!kinds(old).includes('member_permissions') && kinds(now).includes('member_permissions') && other.events.length > 0 && JSON.stringify(other) === JSON.stringify(otherNow)) || JSON.stringify([kinds(old), kinds(now)])
  })
  await step('only administrators read the log: a member, an anonymous caller and the service role are refused, with or without the filter', async () => {
    for (const filter of [{}, { exclude_actors: [BEN] }]) {
      const e = await failure(() => read(filter, BEN))
      if (e?.code !== '42501') return `member: ${e?.code}`
    }
    for (const role of ['anon', 'service_role']) {
      const e = await failure(() => as(role, null, () => q("select public.admin_audit_log('{\"exclude_actors\": []}'::jsonb)")))
      if (!e || !/permission denied/.test(e.message)) return `${role}: ${e?.message}`
    }
    return true
  })
  await step('reading with the filter changes nothing: the audit tables are identical before and after, and no API role can write them', async () => {
    const before = await stored()
    await read({ exclude_actors: [BEN, CAL] })
    const writable = await q(`select r.rolname from pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role')
      and (has_table_privilege(r.oid, 'private.audit_events', 'insert,update,delete,truncate') or has_table_privilege(r.oid, 'private.audit_changes', 'insert,update,delete,truncate'))`)
    return ((await stored()) === before && writable.length === 0) || JSON.stringify(writable)
  })
}
