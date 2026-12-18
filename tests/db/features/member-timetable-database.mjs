import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// MIG-082: any member can add, change and delete a show's timetable; the database records who last changed it and the audit
// log records every change, attributed to the member. Synthetic data only. The rules under test: a member (not an
// administrator) saves a timetable through public.save_show_schedule or writes the table directly; each change is one
// audit record per show and transaction, written at commit, with counts and the entries added, removed and changed; a save
// that changes nothing writes nothing; the "last edited by" stamp follows every real change (a deletion too), is written
// only by the row trigger, and survives the removal of its member as null; a show's own removal leaves no timetable record;
// the 300-entry cap, the day-of information rule and the privileges stand.

const ADA = 'f1820000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f1820000-0000-4000-8000-000000000001'
const CAL = 'f1820000-0000-4000-8000-000000000002'
const DEL = 'f1820000-0000-4000-8000-000000000003' // a member who is later removed
const OUTSIDER = 'f1820000-0000-4000-8000-0000000000ff' // an Auth account with no profile
const SHOW = 'f1821000-0000-4000-8000-000000000001'
const GONE_SHOW = 'f1821000-0000-4000-8000-000000000002'
const BIG_SHOW = 'f1821000-0000-4000-8000-000000000003'
const REMOVAL_SHOW = 'f1821000-0000-4000-8000-000000000004'
const PEOPLE = [
  { id: ADA, email: 'mig082-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'mig082-1@example.test', name: 'Ben Member' },
  { id: CAL, email: 'mig082-2@example.test', name: 'Cal Member' }, { id: DEL, email: 'mig082-3@example.test', name: 'Del Member' },
]

export async function memberTimetableChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db, { headers: true })
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? String(e)) } }
  await seedMembers(db, PEOPLE, [ADA])
  await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'mig082-out@example.test', now(), '{"provider":"email"}', '{}') on conflict do nothing`, [OUTSIDER])
  await db.query('delete from public.profiles where id = $1', [OUTSIDER])
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city) values
    ($1, 'Timetable Fixture', now() + interval '2 days', '20:00', 'Hall', 'City'),
    ($2, 'Gone Fixture', now() + interval '3 days', '20:00', 'Hall', 'City'),
    ($3, 'Big Fixture', now() + interval '4 days', '20:00', 'Hall', 'City'),
    ($4, 'Removal Fixture', now() + interval '5 days', '20:00', 'Hall', 'City')`, [SHOW, GONE_SHOW, BIG_SHOW, REMOVAL_SHOW])
  const startOf = async (show) => (await one('select date_time from public.shows where id = $1', [show])).date_time
  const at = async (show, hours) => new Date(new Date(await startOf(show)).getTime() + hours * 3600000).toISOString()
  const t = {
    doors: await at(SHOW, -1), open0: await at(SHOW, 0), open1: await at(SHOW, 1), head2: await at(SHOW, 2), head35: await at(SHOW, 3.5),
    half: await at(SHOW, 0.5), onehalf: await at(SHOW, 1.5), late: await at(SHOW, 5),
  }

  const save = (user, items, known = [], show = SHOW) => member(user, () => one('select public.save_show_schedule($1, $2::jsonb, $3::uuid[]) n', [show, JSON.stringify(items), known])).then((r) => r.n)
  const items = (show = SHOW) => q('select * from public.show_schedule_items where show_id = $1 order by starts_at, label', [show])
  const asInput = (rows) => rows.map((r) => ({ id: r.id, kind: r.kind, label: r.label, entry_id: r.entry_id, stage: r.stage, starts_at: new Date(r.starts_at).toISOString(), ends_at: r.ends_at && new Date(r.ends_at).toISOString() }))
  const code = (error) => error?.code ?? null
  const stamp = (show = SHOW) => one('select edited_by, edited_at from public.show_schedule_edits where show_id = $1', [show])
  const mark = async () => (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m
  const since = async (m) => {
    const events = await q('select * from private.audit_events where id > $1 order by id', [m])
    for (const event of events) event.changes = await q('select * from private.audit_changes where event_id = $1 order by id', [event.id])
    return events
  }
  const recorded = async (fn) => { const m = await mark(); await fn(); return since(m) }
  const timetableOf = (events) => events.flatMap((e) => e.changes).filter((c) => c.entity_type === 'timetable')

  await step('a member who is not an administrator publishes a timetable; the audit log records one change, attributed to them', async () => {
    let n
    const events = await recorded(async () => {
      n = await save(BEN, [
        { kind: 'doors', label: 'Doors', starts_at: t.doors },
        { kind: 'set', label: 'Opener', stage: 'Tent', starts_at: t.open0, ends_at: t.open1 },
        { kind: 'set', label: 'Headliner Act', stage: 'Main', starts_at: t.head2, ends_at: t.head35 },
      ])
    })
    const [event] = events
    const [change] = event?.changes ?? []
    const added = change?.changes?.added ?? []
    return (n === 3 && events.length === 1 && event.actor_kind === 'member' && event.actor_id === BEN && event.actor_is_admin === false
      && event.changes.length === 1 && change.entity_type === 'timetable' && change.entity_id === SHOW && change.entity_label === 'Timetable Fixture'
      && change.operation === 'updated' && JSON.stringify(change.changes.counts) === '{"added":3,"changed":0,"removed":0}'
      && added.length === 3 && added.every((e) => !('id' in e) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(e.starts_at))
      && added.some((e) => e.label === 'Opener' && e.stage === 'Tent' && e.kind === 'set' && e.ends_at)
      && added.some((e) => e.label === 'Doors' && !('ends_at' in e) && !('stage' in e)))
      || JSON.stringify([n, events])
  })
  await step('the page can read who last changed the times: the member, and a time', async () => {
    const own = await stamp()
    const seen = await member(CAL, () => q('select edited_by from public.show_schedule_edits where show_id = $1', [SHOW]))
    return (own.edited_by === BEN && own.edited_at && seen.length === 1 && seen[0].edited_by === BEN) || JSON.stringify([own, seen])
  })
  await step('nobody can write the stamp: not a member, not an administrator, not anon; anon cannot read it', async () => {
    const results = []
    for (const [user, sql] of [
      [BEN, `insert into public.show_schedule_edits (show_id, edited_by, edited_at) values ('${GONE_SHOW}', '${BEN}', now())`],
      [ADA, `update public.show_schedule_edits set edited_by = '${ADA}'`],
      [ADA, 'delete from public.show_schedule_edits'],
    ]) results.push(code(await failure(() => member(user, () => q(sql)))))
    results.push(code(await failure(() => as('anon', null, () => q('select 1 from public.show_schedule_edits')))))
    const privileges = await q(`select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = 'show_schedule_edits'
      and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC') order by 1, 2`)
    return (results.every((c) => c === '42501') && JSON.stringify(privileges) === '[{"grantee":"authenticated","privilege_type":"SELECT"}]') || JSON.stringify([results, privileges])
  })
  await step('a save that changes nothing writes no audit record and leaves the stamp alone', async () => {
    const before = await stamp()
    const rows = await items()
    const events = await recorded(async () => { await save(CAL, asInput(rows), rows.map((r) => r.id)) })
    const after = await stamp()
    return (events.length === 0 && after.edited_by === BEN && new Date(after.edited_at).getTime() === new Date(before.edited_at).getTime()) || JSON.stringify([events, before, after])
  })
  await step('another member moves a time, adds an entry and removes one: one record with counts, the old and new values, and their name on the stamp', async () => {
    const rows = await items()
    const opener = rows.find((r) => r.label === 'Opener')
    const headliner = rows.find((r) => r.label === 'Headliner Act')
    const events = await recorded(async () => {
      await save(CAL, [
        { ...asInput([opener])[0], starts_at: t.half, ends_at: t.onehalf },
        asInput([headliner])[0],
        { kind: 'other', label: 'Curfew', starts_at: t.late },
      ], rows.map((r) => r.id)) // the doors entry was loaded and is no longer sent: removed
    })
    const [change] = timetableOf(events)
    const c = change?.changes
    return (events.length === 1 && events[0].actor_id === CAL && JSON.stringify(c.counts) === '{"added":1,"changed":1,"removed":1}'
      && c.added[0].label === 'Curfew' && c.added[0].kind === 'other' && c.removed[0].label === 'Doors'
      && c.changed[0].from.label === 'Opener' && c.changed[0].from.starts_at !== c.changed[0].to.starts_at && c.changed[0].to.starts_at === new Date(t.half).toISOString().replace(/\.\d+Z$/, 'Z')
      && (await stamp()).edited_by === CAL) || JSON.stringify([events, await stamp()])
  })
  await step('removing times only is a change too: it is recorded and the stamp moves to whoever removed them', async () => {
    const rows = await items()
    const curfew = rows.find((r) => r.label === 'Curfew')
    const events = await recorded(async () => { await save(BEN, asInput(rows.filter((r) => r.id !== curfew.id)), rows.map((r) => r.id)) })
    const [change] = timetableOf(events)
    return (JSON.stringify(change?.changes.counts) === '{"added":0,"changed":0,"removed":1}' && change.changes.removed[0].label === 'Curfew'
      && (await stamp()).edited_by === BEN) || JSON.stringify([events, await stamp()])
  })
  await step('a direct table write by a member is audited and stamped the same way', async () => {
    let inserted
    const events = await recorded(async () => {
      inserted = await member(CAL, () => q(`insert into public.show_schedule_items (show_id, kind, label, starts_at) values ($1, 'other', 'Last entry', $2) returning id`, [SHOW, t.late]))
    })
    const added = timetableOf(events)[0]
    const stamped = (await stamp()).edited_by
    const removed = timetableOf(await recorded(async () => { await member(BEN, () => q('delete from public.show_schedule_items where id = $1', [inserted[0].id])) }))[0]
    return (JSON.stringify(added?.changes.counts) === '{"added":1,"changed":0,"removed":0}' && stamped === CAL
      && JSON.stringify(removed?.changes.counts) === '{"added":0,"changed":0,"removed":1}' && (await stamp()).edited_by === BEN) || JSON.stringify([added, stamped, removed])
  })
  await step('two changes in one transaction are one record, and a change put back leaves none', async () => {
    const run = (user, work) => member(user, async () => { await db.exec('begin'); try { await work(); await db.exec('commit') } catch (e) { await db.exec('rollback'); throw e } })
    const rows = await items()
    const known = rows.map((r) => r.id)
    const twice = await recorded(() => run(BEN, async () => {
      await q('select public.save_show_schedule($1, $2::jsonb, $3::uuid[])', [SHOW, JSON.stringify([...asInput(rows), { kind: 'other', label: 'Encore', starts_at: t.late }]), known])
      const now = await items()
      await q('select public.save_show_schedule($1, $2::jsonb, $3::uuid[])', [SHOW, JSON.stringify([...asInput(now), { kind: 'other', label: 'Second encore', starts_at: t.late }]), now.map((r) => r.id)])
    }))
    const added = timetableOf(twice)
    const mid = await items()
    const opener = mid.find((r) => r.label === 'Opener')
    const back = await recorded(() => run(BEN, async () => {
      await q(`update public.show_schedule_items set label = 'Renamed' where id = $1`, [opener.id])
      await q(`update public.show_schedule_items set label = 'Opener' where id = $1`, [opener.id])
    }))
    const cleanup = await items()
    await save(BEN, asInput(cleanup.filter((r) => !/encore/i.test(r.label))), cleanup.map((r) => r.id))
    return (twice.length === 1 && added.length === 1 && JSON.stringify(added[0].changes.counts) === '{"added":2,"changed":0,"removed":0}'
      && back.length === 0 && timetableOf(back).length === 0) || JSON.stringify([twice, back])
  })
  await step('day-of information is still administrator-only; a person with no profile cannot change times; anon cannot call the function', async () => {
    const companion = await failure(() => member(BEN, () => q('select public.save_show_companion($1, $2, false)', [SHOW, 'Bags'])))
    const outsider = await failure(() => save(OUTSIDER, [{ kind: 'doors', label: 'Doors', starts_at: t.doors }]))
    const anon = await failure(() => as('anon', null, () => q(`select public.save_show_schedule('${SHOW}', '[]'::jsonb, '{}')`)))
    const readBack = await member(OUTSIDER, () => q('select id from public.show_schedule_items'))
    return (code(companion) === '42501' && code(outsider) === '42501' && /Only members/.test(outsider.message) && code(anon) === '42501' && readBack.length === 0)
      || JSON.stringify([code(companion), code(outsider), outsider?.message, code(anon), readBack.length])
  })
  await step('the audit log lists the change under the Shows record for an administrator, and names the member who made it; members cannot read the log', async () => {
    const page = await member(ADA, () => one(`select public.admin_audit_log('{"record":"show"}'::jsonb) r`)).then((r) => r.r)
    const events = page.events.filter((e) => e.changes.some((c) => c.entity_type === 'timetable'))
    const refused = await failure(() => member(BEN, () => q(`select public.admin_audit_log('{}'::jsonb)`)))
    const text = JSON.stringify(events.flatMap((e) => e.changes.map((c) => c.changes)))
    return (events.length >= 4 && events.some((e) => e.actor_name === 'Cal Member' && e.actor_is_admin === false) && code(refused) === '42501'
      && !/Ben|Cal|mig082|@/.test(text)) || JSON.stringify([events.length, code(refused)])
  })
  await step('the audit tables and the new functions stay closed to every API role', async () => {
    const callable = await q(`select p.oid::regprocedure::text f, r.role from pg_proc p, (values ('anon'), ('authenticated'), ('service_role')) r(role)
      where p.proname in ('audit_timetable', 'audit_timetable_close', 'audit_timetable_snapshot') and p.pronamespace = 'private'::regnamespace
        and has_function_privilege(r.role, p.oid, 'execute')`)
    const policies = await q(`select policyname, cmd, coalesce(qual, '') || coalesce(with_check, '') def from pg_policies where tablename = 'show_schedule_items' order by policyname`)
    const members = policies.filter((p) => /_members$/.test(p.policyname))
    return (callable.length === 0 && members.length === 4 && members.every((p) => /is_member/.test(p.def) && !/is_admin/.test(p.def)) && !policies.some((p) => /is_admin|administrators/.test(p.policyname + p.def)))
      || JSON.stringify([callable, policies])
  })
  await step('removing a show removes its times and its stamp and writes no timetable record', async () => {
    await save(BEN, [{ kind: 'doors', label: 'Doors', starts_at: await at(GONE_SHOW, -1) }, { kind: 'set', label: 'Solo', starts_at: await at(GONE_SHOW, 1) }], [], GONE_SHOW)
    const had = (await stamp(GONE_SHOW)) !== undefined
    const events = await recorded(async () => { await db.query('delete from public.shows where id = $1', [GONE_SHOW]) })
    const left = await one(`select (select count(*) from public.show_schedule_items where show_id = $1)::int i, (select count(*) from public.show_schedule_edits where show_id = $1)::int e,
      (select count(*) from private.audit_changes c join private.audit_events v on v.id = c.event_id where v.id > 0 and c.entity_type = 'timetable' and c.entity_id = $1
        and c.changes ? 'from')::int pending`, [GONE_SHOW])
    return (had && timetableOf(events).length === 0 && left.i === 0 && left.e === 0 && left.pending === 0) || JSON.stringify([had, timetableOf(events), left])
  })
  await step('the 300-entry cap stands: 300 are accepted, 301 are refused with the companion message, and a refusal changes nothing', async () => {
    const many = async (n) => Promise.all(Array.from({ length: n }, async (_, i) => ({ kind: 'other', label: `Entry ${i}`, starts_at: await at(BIG_SHOW, 1 + i / 600) })))
    const ok300 = await save(BEN, await many(300), [], BIG_SHOW)
    const rows = await items(BIG_SHOW)
    const tooMany = await many(301)
    const over = await failure(() => save(BEN, tooMany, rows.map((r) => r.id), BIG_SHOW))
    const events = timetableOf(await since(0)).filter((c) => c.entity_id === BIG_SHOW)
    return (ok300 === 300 && rows.length === 300 && code(over) === '22023' && over.hint === 'companion' && /at most 300/.test(over.message) && (await items(BIG_SHOW)).length === 300
      && events.length === 1 && events[0].changes.counts.added === 300) || JSON.stringify([ok300, rows.length, code(over), events.length])
  })
  await step('when the member who last changed the times is removed, the times stay, the stamp stays and names nobody; the audit record keeps its actor', async () => {
    await save(DEL, [{ kind: 'doors', label: 'Doors', starts_at: await at(REMOVAL_SHOW, -1) }, { kind: 'set', label: 'Only act', starts_at: await at(REMOVAL_SHOW, 1) }], [], REMOVAL_SHOW)
    const before = await stamp(REMOVAL_SHOW)
    await db.exec('begin')
    try {
      await db.query(`select set_config('show_tracker.member_removal', $1, true)`, [DEL])
      await db.query('delete from auth.users where id = $1', [DEL])
      await db.exec('commit')
    } catch (e) { await db.exec('rollback').catch(() => {}); throw e }
    const after = await stamp(REMOVAL_SHOW)
    const kept = await items(REMOVAL_SHOW)
    const actor = await one(`select e.actor_id from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'timetable' and c.entity_id = $1`, [REMOVAL_SHOW])
    return (before.edited_by === DEL && after && after.edited_by === null && after.edited_at && kept.length === 2 && actor.actor_id === DEL) || JSON.stringify([before, after, kept.length, actor])
  })
}
