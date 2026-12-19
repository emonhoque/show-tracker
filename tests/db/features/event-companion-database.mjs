import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0171 to FT-0174: the event companion tables. Synthetic data only. The rules under test: members read the published
// timetable and day-of information, any member writes a timetable and only administrators write day-of information; editing a timetable keeps the ids (and so the plans)
// of the items it keeps and never deletes what the editor did not load; a member's planned sets are visible to members but
// written only by that member, only for sets; the checklist is the member's own; none of it touches attendance.

const ADA = 'f1710000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f1710000-0000-4000-8000-000000000001'
const CAL = 'f1710000-0000-4000-8000-000000000002'
const OUTSIDER = 'f1710000-0000-4000-8000-0000000000ff' // an Auth account with no profile
const SHOW = 'f1711000-0000-4000-8000-000000000001'
const OTHER_SHOW = 'f1711000-0000-4000-8000-000000000002'
const GROUP = 'f1712000-0000-4000-8000-000000000001'
const ENTRY = 'f1713000-0000-4000-8000-000000000001'
const OTHER_ENTRY = 'f1713000-0000-4000-8000-000000000002'
const MISSING = 'f1711000-0000-4000-8000-0000000000ff'
const NIGHT = 'f1711000-0000-4000-8000-0000000000a1' // on now: arrivals are accepted
const NIGHT_TWO = 'f1711000-0000-4000-8000-0000000000a2' // the next festival day, 20 hours ahead: accepted, and independent
const OLD_NIGHT = 'f1711000-0000-4000-8000-0000000000a3' // four days ago: refused
const PEOPLE = [{ id: ADA, email: 'ft171-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft171-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ft171-2@example.test', name: 'Cal Member' }]

export async function eventCompanionChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, PEOPLE, [ADA])
  await db.query("update private.registration_policy set mode = 'open'")
  await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'ft171-out@example.test', now(), '{"provider":"email"}', '{}') on conflict do nothing`, [OUTSIDER])
  await db.query('delete from public.profiles where id = $1', [OUTSIDER])
  await db.query(`insert into public.show_series (id, name, type) values ($1, 'Fixture Festival', 'festival')`, [GROUP])
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city, series_id) values
    ($1, 'Companion Fixture', now() + interval '2 days', '20:00', 'Hall', 'City', $3),
    ($2, 'Other Fixture', now() + interval '9 days', '20:00', 'Hall', 'City', null)`, [SHOW, OTHER_SHOW, GROUP])
  await db.query(`insert into public.show_lineup (id, show_id, slot, billed_name, billing) values ($1, $2, 0, 'Headliner Act', 'Headliner'), ($3, $4, 0, 'Elsewhere Act', 'Headliner')`,
    [ENTRY, SHOW, OTHER_ENTRY, OTHER_SHOW])
  const start = (await one('select date_time from public.shows where id = $1', [SHOW])).date_time
  const at = (hours) => new Date(new Date(start).getTime() + hours * 3600000).toISOString()

  const save = (user, items, known = [], show = SHOW) => member(user, () => one('select public.save_show_schedule($1, $2::jsonb, $3::uuid[]) n', [show, JSON.stringify(items), known])).then((r) => r.n)
  const items = (show = SHOW) => q('select * from public.show_schedule_items where show_id = $1 order by starts_at, label', [show])
  const code = (error) => error?.code ?? null

  // -- Timetable --------------------------------------------------------------------------------------------------------
  await step('an administrator publishes doors, a set for a lineup entry and a staged set; members read them in time order', async () => {
    const n = await save(ADA, [
      { kind: 'doors', label: 'Doors', starts_at: at(-1) },
      { kind: 'set', label: 'Headliner Act', entry_id: ENTRY, stage: 'Main', starts_at: at(2), ends_at: at(3.5) },
      { kind: 'set', label: 'Opener', stage: 'Tent', starts_at: at(0), ends_at: at(1) },
    ])
    const read = await member(BEN, () => q('select kind, label, stage, entry_id from public.show_schedule_items where show_id = $1 order by starts_at', [SHOW]))
    return (n === 3 && read.map((r) => r.label).join('|') === 'Doors|Opener|Headliner Act' && read[2].entry_id === ENTRY && read[1].stage === 'Tent') || JSON.stringify([n, read])
  })
  await step('a member publishes and removes times (MIG-082, see member-timetable-database) but cannot change day-of information', async () => {
    const before = await items()
    const viaFunction = await save(BEN, before.map((r) => ({ id: r.id, kind: r.kind, label: r.label, entry_id: r.entry_id, stage: r.stage, starts_at: new Date(r.starts_at).toISOString(), ends_at: r.ends_at && new Date(r.ends_at).toISOString() })), before.map((r) => r.id))
    const direct = await member(BEN, () => q(`insert into public.show_schedule_items (show_id, kind, label, starts_at) values ($1, 'other', 'Extra', $2) returning id`, [SHOW, at(1)]))
    const deleted = await member(CAL, () => q('delete from public.show_schedule_items where id = $1 returning id', [direct[0].id]))
    const companion = await failure(() => member(BEN, () => q('select public.save_show_companion($1, $2, false)', [SHOW, 'Bags'])))
    return (viaFunction === 3 && direct.length === 1 && deleted.length === 1 && code(companion) === '42501' && (await items()).length === 3)
      || JSON.stringify([viaFunction, direct.length, deleted.length, code(companion)])
  })
  await step('an Auth account without a profile reads nothing and writes nothing', async () => {
    const read = await member(OUTSIDER, () => q('select id from public.show_schedule_items'))
    const write = await failure(() => save(OUTSIDER, []))
    return (read.length === 0 && code(write) === '42501') || JSON.stringify([read.length, code(write)])
  })
  await step('anon has no access to any companion table or function', async () => {
    const failures = []
    for (const sql of ['select 1 from public.show_schedule_items', 'select 1 from public.show_companion', 'select 1 from public.companion_set_picks', 'select 1 from public.companion_checklist_items', 'select 1 from public.companion_arrivals',
      `select public.save_show_schedule('${SHOW}', '[]'::jsonb, '{}')`, `select public.save_show_companion('${SHOW}', null, false)`]) {
      failures.push(code(await failure(() => as('anon', null, () => q(sql)))))
    }
    return failures.every((c) => c === '42501') || JSON.stringify(failures)
  })

  // A member's plan for the headliner, to prove an edit keeps it.
  await step('a member plans a set; members see the plan; doors cannot be planned', async () => {
    const headliner = (await items()).find((r) => r.label === 'Headliner Act')
    const doors = (await items()).find((r) => r.kind === 'doors')
    await member(BEN, () => q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [BEN, headliner.id]))
    const seen = await member(CAL, () => q('select user_id from public.companion_set_picks where item_id = $1', [headliner.id]))
    const doorsPick = await failure(() => member(BEN, () => q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [BEN, doors.id])))
    return (seen.length === 1 && seen[0].user_id === BEN && code(doorsPick) === '42501') || JSON.stringify([seen, code(doorsPick)])
  })
  await step('a member cannot plan for someone else or remove someone else\'s plan', async () => {
    const opener = (await items()).find((r) => r.label === 'Opener')
    const forOther = await failure(() => member(CAL, () => q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [BEN, opener.id])))
    const removed = await member(CAL, () => q('delete from public.companion_set_picks where user_id = $1 returning item_id', [BEN]))
    return (code(forOther) === '42501' && removed.length === 0) || JSON.stringify([code(forOther), removed.length])
  })
  await step('editing the timetable keeps the ids of kept items, so plans survive; a removed item goes with its plans', async () => {
    const before = await items()
    const headliner = before.find((r) => r.label === 'Headliner Act')
    const opener = before.find((r) => r.label === 'Opener')
    await member(CAL, () => q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [CAL, opener.id]))
    await save(ADA, [
      { id: headliner.id, kind: 'set', label: 'Headliner Act', entry_id: ENTRY, stage: 'Main', starts_at: at(2.5), ends_at: at(4) },
      { kind: 'other', label: 'Curfew', starts_at: at(5) },
    ], before.map((r) => r.id))
    const after = await items()
    const picks = await q('select user_id, item_id from public.companion_set_picks')
    const moved = after.find((r) => r.id === headliner.id)
    return (after.length === 2 && moved && new Date(moved.starts_at).toISOString() === at(2.5) && picks.length === 1 && picks[0].item_id === headliner.id)
      || JSON.stringify([after.map((r) => r.label), picks])
  })
  await step('an item another administrator added after the editor loaded is kept', async () => {
    const loaded = (await items()).map((r) => r.id)
    await save(ADA, [...(await items()).map((r) => ({ id: r.id, kind: r.kind, label: r.label, entry_id: r.entry_id, stage: r.stage, starts_at: new Date(r.starts_at).toISOString(), ends_at: r.ends_at && new Date(r.ends_at).toISOString() })),
      { kind: 'other', label: 'Last entry', starts_at: at(1) }], loaded)
    // The first editor saves what it loaded, without the new item.
    const firstEditor = (await items()).filter((r) => loaded.includes(r.id))
    await save(ADA, firstEditor.map((r) => ({ id: r.id, kind: r.kind, label: r.label, entry_id: r.entry_id, stage: r.stage, starts_at: new Date(r.starts_at).toISOString(), ends_at: r.ends_at && new Date(r.ends_at).toISOString() })), loaded)
    return (await items()).some((r) => r.label === 'Last entry') || JSON.stringify((await items()).map((r) => r.label))
  })
  await step('an item deleted meanwhile (an id the show no longer has) is a conflict (PT409), and nothing changes', async () => {
    const before = (await items()).length
    const error = await failure(() => save(ADA, [{ id: MISSING, kind: 'other', label: 'Gone', starts_at: at(1) }, { kind: 'other', label: 'Added', starts_at: at(1) }]))
    return (code(error) === 'PT409' && (await items()).length === before) || JSON.stringify([code(error), before])
  })
  await step('an item of another show cannot be edited through this show (PT409)', async () => {
    await save(ADA, [{ kind: 'doors', label: 'Doors', starts_at: new Date(Date.now() + 9 * 86400000).toISOString() }], [], OTHER_SHOW)
    const foreign = (await items(OTHER_SHOW))[0]
    const error = await failure(() => save(ADA, [{ id: foreign.id, kind: 'other', label: 'Hijack', starts_at: at(1) }]))
    return (code(error) === 'PT409' && (await items(OTHER_SHOW))[0].label === 'Doors') || code(error)
  })
  await step('validation: a lineup entry of another show, a non-set with an artist, times outside the show, a reversed end, a blank name and a bad type are refused', async () => {
    const results = [] // sequential: PGlite is one session
    const cases = [
      [{ kind: 'set', label: 'X', entry_id: OTHER_ENTRY, starts_at: at(1) }, 'PT409'],
      [{ kind: 'other', label: 'X', entry_id: ENTRY, starts_at: at(1) }, '22023'],
      [{ kind: 'set', label: 'X', starts_at: at(40) }, '22023'],
      [{ kind: 'set', label: 'X', starts_at: at(-30) }, '22023'],
      [{ kind: 'set', label: 'X', starts_at: at(2), ends_at: at(1) }, '22023'],
      [{ kind: 'set', label: '   ', starts_at: at(1) }, '22023'],
      [{ kind: 'headline', label: 'X', starts_at: at(1) }, '22023'],
      [{ kind: 'set', label: 'X', stage: 'S'.repeat(81), starts_at: at(1) }, '22023'],
    ]
    for (const [item, expected] of cases) results.push([code(await failure(() => save(ADA, [item]))), expected])
    return results.every(([got, expected]) => got === expected) || JSON.stringify(results)
  })
  await step('a set past midnight within the window is accepted', async () => {
    const kept = (await items()).map((r) => ({ id: r.id, kind: r.kind, label: r.label, entry_id: r.entry_id, stage: r.stage, starts_at: new Date(r.starts_at).toISOString(), ends_at: r.ends_at && new Date(r.ends_at).toISOString() }))
    await save(ADA, [...kept, { kind: 'set', label: 'After hours', stage: 'Tent', starts_at: at(6), ends_at: at(8) }], kept.map((r) => r.id))
    return (await items()).some((r) => r.label === 'After hours')
  })
  await step('removing the lineup entry keeps the set and its name, without the link', async () => {
    await db.query('delete from public.show_lineup where id = $1', [ENTRY])
    const headliner = (await items()).find((r) => r.label === 'Headliner Act')
    await db.query(`insert into public.show_lineup (id, show_id, slot, billed_name, billing) values ($1, $2, 0, 'Headliner Act', 'Headliner')`, [ENTRY, SHOW])
    return (headliner && headliner.entry_id === null) || JSON.stringify(headliner)
  })

  await step('a planned set turned into another act or another kind is replaced, and its plans go; a renamed set keeps them', async () => {
    const SECOND = 'f1713000-0000-4000-8000-000000000003'
    await db.query(`insert into public.show_lineup (id, show_id, slot, billed_name, billing) values ($1, $2, 1, 'Second Act', 'Support')`, [SECOND, SHOW])
    const row = (r) => ({ id: r.id, kind: r.kind, label: r.label, entry_id: r.entry_id, stage: r.stage, starts_at: new Date(r.starts_at).toISOString(), ends_at: r.ends_at && new Date(r.ends_at).toISOString() })
    const loaded = await items()
    await save(ADA, [{ kind: 'set', label: 'Linked', entry_id: ENTRY, starts_at: at(1), ends_at: at(2) }, { kind: 'set', label: 'Plain', starts_at: at(3), ends_at: at(4) },
      { kind: 'set', label: 'Typo Nmae', entry_id: ENTRY, starts_at: at(5), ends_at: at(6) }], loaded.map((r) => r.id))
    const fresh = await items()
    const [linked, plain, typo] = ['Linked', 'Plain', 'Typo Nmae'].map((label) => fresh.find((r) => r.label === label))
    for (const item of [linked, plain, typo]) {
      await member(BEN, () => q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [BEN, item.id]))
      await member(CAL, () => q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [CAL, item.id]))
    }
    const n = await save(ADA, [
      { ...row(linked), entry_id: SECOND, label: 'Second Act' }, // another act
      { ...row(plain), kind: 'other' }, // no longer a set
      { ...row(typo), label: 'Typo Name' }, // the same act, renamed
    ], [linked.id, plain.id, typo.id])
    const after = await items()
    const picks = await q('select item_id from public.companion_set_picks')
    const renamed = after.find((r) => r.id === typo.id)
    return (n === 3 && after.length === 3 && !after.some((r) => r.id === linked.id || r.id === plain.id) && renamed?.label === 'Typo Name'
      && picks.length === 2 && picks.every((p) => p.item_id === typo.id)
      && after.some((r) => r.label === 'Second Act' && r.entry_id === SECOND) && after.some((r) => r.label === 'Plain' && r.kind === 'other'))
      || JSON.stringify([n, after.map((r) => [r.label, r.kind, r.id === typo.id]), picks])
  })

  // -- Day-of information -----------------------------------------------------------------------------------------------
  await step('an administrator saves day-of information (blank is none); members read it', async () => {
    await member(ADA, () => q('select public.save_show_companion($1, $2, false)', [SHOW, '  Clear bags only.  ']))
    const read = await member(BEN, () => one('select details, hidden from public.show_companion where show_id = $1', [SHOW]))
    await member(ADA, () => q('select public.save_show_companion($1, $2, true)', [SHOW, '   ']))
    const cleared = await one('select details, hidden from public.show_companion where show_id = $1', [SHOW])
    await member(ADA, () => q('select public.save_show_companion($1, $2, false)', [SHOW, 'Clear bags only.']))
    return (read.details === 'Clear bags only.' && read.hidden === false && cleared.details === null && cleared.hidden === true) || JSON.stringify([read, cleared])
  })
  await step('day-of information for an unknown show is P0002, and over 2,000 characters is 22023', async () => {
    const missing = await failure(() => member(ADA, () => q('select public.save_show_companion($1, null, false)', [MISSING])))
    const long = await failure(() => member(ADA, () => q('select public.save_show_companion($1, $2, false)', [SHOW, 'x'.repeat(2001)])))
    return (code(missing) === 'P0002' && code(long) === '22023') || JSON.stringify([code(missing), code(long)])
  })

  // -- Checklist --------------------------------------------------------------------------------------------------------
  await step('a member keeps a checklist for a show and for another show; nobody else reads or changes it', async () => {
    await member(BEN, () => q(`insert into public.companion_checklist_items (user_id, show_id, builtin, done) values ($1, $2, 'transport', true)`, [BEN, SHOW]))
    await member(BEN, () => q(`insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, 'Bring earplugs')`, [BEN, OTHER_SHOW]))
    const mine = await member(BEN, () => q('select id from public.companion_checklist_items'))
    const theirs = await member(CAL, () => q('select id from public.companion_checklist_items'))
    const changed = await member(CAL, () => q('update public.companion_checklist_items set done = true returning id'))
    const forged = await failure(() => member(CAL, () => q(`insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, 'Forged')`, [BEN, SHOW])))
    return (mine.length === 2 && theirs.length === 0 && changed.length === 0 && code(forged) === '42501') || JSON.stringify([mine.length, theirs.length, changed.length, code(forged)])
  })
  await step('the checklist refuses a duplicate built-in item, an item for no show, and a built-in with a label', async () => {
    const results = []
    for (const [sql, params, expected] of [
      [`insert into public.companion_checklist_items (user_id, show_id, builtin) values ($1, $2, 'transport')`, [BEN, SHOW], '23505'],
      [`insert into public.companion_checklist_items (user_id, label) values ($1, 'Neither')`, [BEN], '23502'],
      [`insert into public.companion_checklist_items (user_id, show_id, builtin, label) values ($1, $2, 'policies', 'Both kinds')`, [BEN, SHOW], '23514'],
      [`insert into public.companion_checklist_items (user_id, show_id, builtin) values ($1, $2, 'tickets')`, [BEN, SHOW], '23514'],
    ]) results.push([code(await failure(() => member(BEN, () => q(sql, params)))), expected])
    return results.every(([got, expected]) => got === expected) || JSON.stringify(results)
  })

  await step('at most 20 reminders per member and show, enforced in the database; a reminder\'s text cannot be changed afterwards', async () => {
    for (let i = 0; i < 20; i++) await member(CAL, () => q(`insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, $3)`, [CAL, SHOW, `Reminder ${i}`]))
    const over = await failure(() => member(CAL, () => q(`insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, 'One too many')`, [CAL, SHOW])))
    const builtin = await member(CAL, () => q(`insert into public.companion_checklist_items (user_id, show_id, builtin) values ($1, $2, 'essentials') returning id`, [CAL, SHOW]))
    const elsewhere = await member(CAL, () => q(`insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, 'Another show') returning id`, [CAL, OTHER_SHOW]))
    const relabel = await failure(() => member(CAL, () => q(`update public.companion_checklist_items set label = 'Changed' where user_id = $1`, [CAL])))
    return (code(over) === '22023' && over.hint === 'companion' && builtin.length === 1 && elsewhere.length === 1 && code(relabel) === '42501')
      || JSON.stringify([code(over), over?.hint, builtin.length, elsewhere.length, code(relabel)])
  })

  // -- Arrivals (Live Mode, MIG-087) ------------------------------------------------------------------------------------
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city, series_id) values
    ($1, 'Night One', now() - interval '1 hour', '20:00', 'Hall', 'City', $4),
    ($2, 'Night Two', now() + interval '20 hours', '20:00', 'Hall', 'City', $4),
    ($3, 'Long Ago', now() - interval '4 days', '20:00', 'Hall', 'City', null)`, [NIGHT, NIGHT_TWO, OLD_NIGHT, GROUP])
  await step('a member checks in for themselves; every member reads who has arrived; undoing deletes only their own row', async () => {
    await member(BEN, () => q('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [BEN, NIGHT]))
    await member(CAL, () => q('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [CAL, NIGHT]))
    const seen = await member(CAL, () => q('select user_id from public.companion_arrivals where show_id = $1 order by user_id', [NIGHT]))
    const foreign = await member(CAL, () => q('delete from public.companion_arrivals where user_id = $1 returning user_id', [BEN]))
    const own = await member(CAL, () => q('delete from public.companion_arrivals where user_id = $1 and show_id = $2 returning user_id', [CAL, NIGHT]))
    const left = await member(BEN, () => q('select user_id from public.companion_arrivals where show_id = $1', [NIGHT]))
    return (seen.length === 2 && foreign.length === 0 && own.length === 1 && left.length === 1 && left[0].user_id === BEN) || JSON.stringify([seen.length, foreign.length, own.length, left])
  })
  await step('a member cannot check in for another member, twice, or with an arrival time of their own', async () => {
    const other = await failure(() => member(CAL, () => q('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [BEN, NIGHT_TWO])))
    const twice = await failure(() => member(BEN, () => q('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [BEN, NIGHT])))
    const stamped = await failure(() => member(CAL, () => q("insert into public.companion_arrivals (user_id, show_id, arrived_at) values ($1, $2, now() - interval '5 hours')", [CAL, NIGHT])))
    const edit = await failure(() => member(BEN, () => q("update public.companion_arrivals set arrived_at = now() where user_id = $1", [BEN])))
    return (code(other) === '42501' && code(twice) === '23505' && code(stamped) === '42501' && code(edit) === '42501') || JSON.stringify([code(other), code(twice), code(stamped), code(edit)])
  })
  await step('a check-in far from the show is refused: a past show and a show nine days away', async () => {
    const past = await failure(() => member(CAL, () => q('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [CAL, OLD_NIGHT])))
    const far = await failure(() => member(CAL, () => q('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [CAL, OTHER_SHOW])))
    return (code(past) === '42501' && code(far) === '42501') || JSON.stringify([code(past), code(far)])
  })
  await step('festival days are independent: a check-in on one day says nothing about the next', async () => {
    await member(BEN, () => q('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [BEN, NIGHT_TWO]))
    await member(BEN, () => q('delete from public.companion_arrivals where user_id = $1 and show_id = $2', [BEN, NIGHT]))
    const rows = await q('select show_id from public.companion_arrivals where user_id = $1', [BEN])
    return (rows.length === 1 && rows[0].show_id === NIGHT_TWO) || JSON.stringify(rows)
  })
  await step('an Auth account without a profile reads and writes no arrivals', async () => {
    const read = await member(OUTSIDER, () => q('select user_id from public.companion_arrivals'))
    const write = await failure(() => member(OUTSIDER, () => q('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [OUTSIDER, NIGHT])))
    return (read.length === 0 && code(write) === '42501') || JSON.stringify([read.length, code(write)])
  })
  await step('checking in creates no RSVP, attendance, ticket or artist selection row, and a show deletion removes the arrivals', async () => {
    const rows = await one(`select (select count(*) from public.rsvps where show_id in ($1, $2))::int r, (select count(*) from public.show_attendance_entries where show_id in ($1, $2))::int e,
      (select count(*) from public.show_attendance_selections where show_id in ($1, $2))::int s, (select count(*) from public.show_ticket_status where show_id in ($1, $2))::int t`, [NIGHT, NIGHT_TWO])
    await db.query('delete from public.shows where id = $1', [NIGHT_TWO])
    const left = await one('select count(*)::int n from public.companion_arrivals where show_id = $1', [NIGHT_TWO])
    return (rows.r === 0 && rows.e === 0 && rows.s === 0 && rows.t === 0 && left.n === 0) || JSON.stringify([rows, left])
  })

  // -- Isolation from attendance and cleanup ----------------------------------------------------------------------------
  await step('planning sets and keeping a checklist create no RSVP, artist selection or attendance row', async () => {
    const rows = await one(`select (select count(*) from public.rsvps where show_id = $1)::int r,
      (select count(*) from public.show_attendance_entries where show_id = $1)::int e,
      (select count(*) from public.show_attendance_selections where show_id = $1)::int s`, [SHOW])
    return (rows.r === 0 && rows.e === 0 && rows.s === 0) || JSON.stringify(rows)
  })
  await step('deleting a show removes its timetable, plans, day-of information and checklist items', async () => {
    await db.query('delete from public.shows where id = $1', [SHOW])
    const left = await one(`select (select count(*) from public.show_schedule_items where show_id = $1)::int i, (select count(*) from public.companion_set_picks)::int p,
      (select count(*) from public.show_companion where show_id = $1)::int c, (select count(*) from public.companion_checklist_items where show_id = $1)::int k`, [SHOW])
    return (left.i === 0 && left.p === 0 && left.c === 0 && left.k === 0) || JSON.stringify(left)
  })
  await step('the API roles hold no TRUNCATE, REFERENCES or TRIGGER on the companion tables', async () => {
    const rows = await q(`select table_name, grantee, privilege_type from information_schema.role_table_grants
      where table_schema = 'public' and table_name in ('show_schedule_items', 'show_companion', 'companion_set_picks', 'companion_checklist_items', 'companion_arrivals')
        and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC') and privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER')`)
    return rows.length === 0 || JSON.stringify(rows)
  })
}
