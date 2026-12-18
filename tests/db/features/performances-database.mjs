import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// V2.1 Task 6 (FT-0066, FT-0067, FT-0068, FT-0074; MIG-076): back-to-back groups, set labels and the post-show review
// record, on PostgreSQL. Synthetic data only. The rules under test:
//   * set_show_lineup writes a set label and "plays with the entry above" per entry, copies both into the stored
//     show_artists JSON, counts a change of either as a lineup change (the revision increases and a stale page is refused),
//     clears a group of one, and leaves tags and groups alone for a caller that sends neither key (Bulk Import, old clients);
//   * a second set by the same artist is a second entry under the same canonical artist;
//   * existing lineups are untouched by the migration and the writer accepts every old payload;
//   * attendance_reviews is the member's own record, only for a past Going show, never downgraded from confirmed, and readable
//     by nobody else.

const ADA = 'f6600000-0000-4000-8000-000000000001'
const BOB = 'f6600000-0000-4000-8000-000000000002'
const OUTSIDER = 'f6600000-0000-4000-8000-0000000000ff' // an Auth account with no profile
const PAST = 'f6601000-0000-4000-8000-000000000001'
const UPCOMING = 'f6601000-0000-4000-8000-000000000002'
const MISSING = 'f6601000-0000-4000-8000-0000000000ff'
const EXCISION = 'f6602000-0000-4000-8000-000000000001'
const PEOPLE = [{ id: ADA, email: 'ft66-1@example.test', name: 'Ada Member' }, { id: BOB, email: 'ft66-2@example.test', name: 'Bob Member' }]

export async function performanceChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, PEOPLE)
  await db.query("update private.registration_policy set mode = 'open'")
  await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'ft66-out@example.test', now(), '{"provider":"email"}', '{}') on conflict do nothing`, [OUTSIDER])
  await db.query('delete from public.profiles where id = $1', [OUTSIDER])
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city) values
    ($1, 'Past Fixture', now() - interval '3 days', '20:00', 'Hall', 'City'),
    ($2, 'Upcoming Fixture', now() + interval '3 days', '20:00', 'Hall', 'City')`, [PAST, UPCOMING])
  await db.query(`insert into public.artists (id, artist_name, is_active) values ($1, 'Excision', false)`, [EXCISION])

  const code = (error) => error?.code ?? null
  const revision = async (show) => (await one('select lineup_revision r from public.shows where id = $1', [show])).r
  const rows = (show) => q('select id, slot, billed_name, set_tag, b2b_group, artist_id from public.show_lineup where show_id = $1 order by slot', [show])
  const ids = async (show) => (await rows(show)).map((row) => row.id)
  const save = (show, lineup, expected) => member(ADA, async () => (await one('select public.set_show_lineup($1, $2::jsonb, $3) j', [show, JSON.stringify(lineup), expected])).j)
  const entry = (name, extra = {}) => ({ name, position: 'Support', ...extra })

  await step('the columns are new and null: a lineup written before them reads as one set per entry, no label', async () => {
    const before = await save(PAST, [entry('Old One'), entry('Old Two')], 0)
    const stored = await rows(PAST)
    return (stored.length === 2 && stored.every((row) => row.set_tag === null && row.b2b_group === null)
      && before.every((element) => !('set_tag' in element) && !('b2b_group' in element))) || JSON.stringify([stored, before])
  })

  await step('a set label and a back-to-back group are saved as sent, and copied into show_artists', async () => {
    const r0 = await revision(PAST)
    const result = await save(PAST, [
      entry('Opener', { b2b_group: null }),
      entry('Alpha', { b2b_group: 7 }),
      entry('Beta', { b2b_group: 7 }),
      entry('Gamma', { b2b_group: 7, set_tag: '  Alter ego  ' }),
      entry('Closer', { position: 'Headliner', b2b_group: null }),
    ], r0)
    const stored = await rows(PAST)
    const groups = stored.map((row) => row.b2b_group)
    const json = (await one('select show_artists j from public.shows where id = $1', [PAST])).j
    return (JSON.stringify(groups) === JSON.stringify([null, 7, 7, 7, null])
      && stored[3].set_tag === 'Alter ego' && stored.filter((row) => row.set_tag).length === 1
      && result[2].b2b_group === 7 && result[3].set_tag === 'Alter ego' && !('b2b_group' in result[0])
      && JSON.stringify(json) === JSON.stringify(result) && (await revision(PAST)) === r0 + 1) || JSON.stringify([groups, stored, result])
  })

  await step('a second set by the same artist is a second entry under the same canonical artist, labelled and counted as its own', async () => {
    const r0 = await revision(UPCOMING)
    await save(UPCOMING, [
      entry('Excision', { position: 'Headliner', artist_id: EXCISION }),
      entry('Excision', { position: 'Headliner', artist_id: EXCISION, set_tag: 'Detox', b2b_group: null }),
    ], r0)
    const stored = await rows(UPCOMING)
    return (stored.length === 2 && stored.every((row) => row.artist_id === EXCISION) && stored[0].set_tag === null && stored[1].set_tag === 'Detox'
      && (await q('select count(distinct id)::int c from public.show_lineup where show_id = $1', [UPCOMING]))[0].c === 2) || JSON.stringify(stored)
  })

  await step('changing only a label, or only a grouping, is a lineup change: the revision increases and a stale page is refused', async () => {
    const r0 = await revision(PAST)
    const [i0, i1, i2, i3, i4] = await ids(PAST)
    const withIds = (groups, tags = {}) => ['Opener', 'Alpha', 'Beta', 'Gamma', 'Closer'].map((name, index) => entry(name, {
      entry_id: [i0, i1, i2, i3, i4][index], b2b_group: groups[index], position: index === 4 ? 'Headliner' : 'Support', ...(index in tags ? { set_tag: tags[index] } : {}) }))
    // Only a label added (Opener), everything else as stored: Gamma's label is kept by the entry, the group is the same set under another number.
    await save(PAST, withIds([null, 3, 3, 3, null], { 0: 'Sunrise', 3: 'Alter ego' }), r0)
    const afterLabel = await revision(PAST)
    // The same partition under other numbers is not a change.
    await save(PAST, withIds([null, 9, 9, 9, null], { 0: 'Sunrise', 3: 'Alter ego' }), afterLabel)
    const renumbered = await revision(PAST)
    // Only the grouping: Gamma leaves the set.
    await save(PAST, withIds([null, 9, 9, null, null], { 0: 'Sunrise', 3: 'Alter ego' }), renumbered)
    const afterGroup = await revision(PAST)
    const stale = await failure(() => save(PAST, withIds([null, null, null, null, null], { 0: 'Sunrise', 3: 'Alter ego' }), r0))
    const stored = await rows(PAST)
    return (afterLabel === r0 + 1 && renumbered === afterLabel && afterGroup === renumbered + 1 && code(stale) === 'PT409'
      && JSON.stringify(stored.map((row) => row.b2b_group)) === JSON.stringify([null, 9, 9, null, null]) && stored[0].set_tag === 'Sunrise')
      || JSON.stringify([afterLabel, r0, renumbered, afterGroup, code(stale), stored])
  })

  await step('saving the same lineup again changes nothing and does not move the revision', async () => {
    const r0 = await revision(PAST)
    const current = (await rows(PAST)).map((row, index) => entry(row.billed_name, { entry_id: row.id, set_tag: row.set_tag ?? '', b2b_group: row.b2b_group, position: index === 4 ? 'Headliner' : 'Support' }))
    await save(PAST, current, r0)
    return (await revision(PAST)) === r0 || JSON.stringify([await revision(PAST), r0])
  })

  await step('a caller that sends neither key (Bulk Import, an older client) keeps every label and group, even when it reorders', async () => {
    const before = await rows(PAST)
    const r1 = await revision(PAST)
    const legacy = before.map((row, index) => ({ name: row.billed_name, position: index === 4 ? 'Headliner' : 'Support', entry_id: row.id }))
    await save(PAST, legacy, r1)
    const unchanged = await rows(PAST)
    const unchangedRevision = await revision(PAST)
    await save(PAST, [...legacy].reverse(), r1)
    const reordered = await rows(PAST)
    const byName = (list) => JSON.stringify(list.map((row) => [row.billed_name, row.b2b_group, row.set_tag]).sort())
    return (byName(unchanged) === byName(before) && unchangedRevision === r1
      && byName(reordered) === byName(before) && (await revision(PAST)) === r1 + 1 && reordered[0].billed_name === 'Closer')
      || JSON.stringify([before, unchanged, reordered, unchangedRevision, await revision(PAST)])
  })

  await step('removing one member of a back-to-back set clears the group of one', async () => {
    const current = await rows(PAST)
    const r0 = await revision(PAST)
    const keep = current.filter((row) => row.billed_name !== 'Beta')
    await save(PAST, keep.map((row) => ({ name: row.billed_name, position: 'Support', entry_id: row.id, b2b_group: row.b2b_group })), r0)
    const stored = await rows(PAST)
    return (stored.length === 4 && stored.every((row) => row.b2b_group === null)) || JSON.stringify(stored)
  })

  await step('the group number is range-checked (23514) and the set label is limited to 40 characters (22023)', async () => {
    const current = await revision(PAST)
    const long = await failure(() => save(PAST, [entry('Opener', { set_tag: 'x'.repeat(41) })], current))
    const range = await failure(() => save(PAST, [entry('Opener', { b2b_group: 200 }), entry('Alpha', { b2b_group: 200 })], current))
    const cleared = await save(PAST, [entry('Opener', { set_tag: '   ' }), entry('Alpha'), entry('Gamma'), entry('Closer', { position: 'Headliner' })], current)
    return (code(long) === '22023' && code(range) === '23514' && cleared.every((element) => !('set_tag' in element))) || JSON.stringify([code(long), code(range), cleared])
  })

  await step('the database refuses a label that is empty, padded or too long, and a group outside the lineup range', async () => {
    const stray = (sql) => failure(() => db.query(sql, [PAST]))
    const empty = await stray("update public.show_lineup set set_tag = '' where show_id = $1 and slot = 0")
    const padded = await stray("update public.show_lineup set set_tag = ' Detox' where show_id = $1 and slot = 0")
    const group = await stray('update public.show_lineup set b2b_group = 200 where show_id = $1 and slot = 0')
    return (code(empty) === '23514' && code(padded) === '23514' && code(group) === '23514') || JSON.stringify([code(empty), code(padded), code(group)])
  })

  await step('members read the new columns; nobody writes them directly (the table has no write grant)', async () => {
    const seen = await member(BOB, () => q('select set_tag, b2b_group from public.show_lineup where show_id = $1', [UPCOMING]))
    const write = await failure(() => member(ADA, () => q("update public.show_lineup set set_tag = 'X' where show_id = $1", [UPCOMING])))
    return (seen.length === 2 && code(write) === '42501') || JSON.stringify([seen, code(write)])
  })

  // -- Post-show review record --------------------------------------------------------------------------------------------
  const rsvp = (user, show, status) => member(user, () => one('select * from public.set_my_rsvp($1, $2)', [show, status]))
  const review = (user, show, status) => member(user, () => q('select public.save_attendance_review($1, $2)', [show, status]))
  const stored = (user, show) => q('select status from public.attendance_reviews where user_id = $1 and show_id = $2', [user, show]).then((r) => r[0]?.status ?? null)
  await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going') on conflict do nothing`, [PAST, ADA])

  await step('a Going member confirms the review of a past show; the record is theirs alone', async () => {
    await review(ADA, PAST, 'confirmed')
    const own = await stored(ADA, PAST)
    const others = await member(BOB, () => q('select * from public.attendance_reviews'))
    return (own === 'confirmed' && others.length === 0) || JSON.stringify([own, others])
  })

  await step('a confirmed review is not downgraded by a later dismissal, and a dismissed one can still be confirmed', async () => {
    await review(ADA, PAST, 'dismissed')
    const stillConfirmed = await stored(ADA, PAST)
    await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going') on conflict do nothing`, [PAST, BOB])
    await review(BOB, PAST, 'dismissed')
    const dismissed = await stored(BOB, PAST)
    await review(BOB, PAST, 'confirmed')
    return (stillConfirmed === 'confirmed' && dismissed === 'dismissed' && (await stored(BOB, PAST)) === 'confirmed') || JSON.stringify([stillConfirmed, dismissed])
  })

  await step('a review needs a past show the member is Going to (RLS 42501), a valid status (22023) and an existing show (P0002)', async () => {
    await rsvp(ADA, UPCOMING, 'going')
    const upcoming = await failure(() => review(ADA, UPCOMING, 'confirmed'))
    await db.query('delete from public.rsvps where show_id = $1 and user_id = $2', [PAST, BOB])
    const notGoing = await failure(() => review(BOB, PAST, 'dismissed'))
    const status = await failure(() => review(ADA, PAST, 'attended'))
    const none = await failure(() => review(ADA, PAST, null))
    const missing = await failure(() => review(ADA, MISSING, 'confirmed'))
    return (code(upcoming) === '42501' && (await stored(ADA, UPCOMING)) === null && code(status) === '22023' && code(none) === '22023' && code(missing) === 'P0002'
      && (notGoing === null || code(notGoing) === '42501')) || JSON.stringify([code(upcoming), code(notGoing), code(status), code(none), code(missing)])
  })

  await step('an account that is not a member and anon cannot review or read (42501); direct writes of another member\'s row are refused', async () => {
    const outsider = await failure(() => review(OUTSIDER, PAST, 'confirmed'))
    const anon = await failure(() => as('anon', null, () => q('select public.save_attendance_review($1, $2)', [PAST, 'confirmed'])))
    const anonRead = await failure(() => as('anon', null, () => q('select * from public.attendance_reviews')))
    const forged = await failure(() => member(BOB, () => q("insert into public.attendance_reviews (user_id, show_id, status) values ($1, $2, 'confirmed')", [ADA, UPCOMING])))
    const delete_ = await failure(() => member(ADA, () => q('delete from public.attendance_reviews')))
    return (outsider !== null && code(anon) === '42501' && code(anonRead) === '42501' && code(forged) === '42501' && code(delete_) === '42501') || JSON.stringify([code(outsider), code(anon), code(anonRead), code(forged), code(delete_)])
  })

  await step('deleting a show or a member removes their review records', async () => {
    await db.query("insert into public.shows (id, title, date_time, time_local, venue, city) values ('f6601000-0000-4000-8000-000000000009', 'Gone', now() - interval '1 day', '20:00', 'Hall', 'City')")
    await db.query("insert into public.rsvps (show_id, user_id, status) values ('f6601000-0000-4000-8000-000000000009', $1, 'going')", [ADA])
    await review(ADA, 'f6601000-0000-4000-8000-000000000009', 'dismissed')
    await db.query("delete from public.shows where id = 'f6601000-0000-4000-8000-000000000009'")
    return (await stored(ADA, 'f6601000-0000-4000-8000-000000000009')) === null
  })

  await step('a review is never attendance: it changes no RSVP and no selection', async () => {
    const selections = await q('select count(*)::int c from public.show_attendance_selections')
    const rsvps = await q("select status from public.rsvps where show_id = $1 and user_id = $2", [PAST, ADA])
    return (selections[0].c === 0 && rsvps[0].status === 'going') || JSON.stringify([selections, rsvps])
  })

  await step('DR-416: the notification job reads review candidates through three service-role functions: active Going members of started shows with no answer, their shows, timetables and festival days, and nothing private', async () => {
    const [JOB, FEST_A, FEST_B, SERIES] = ['f6601000-0000-4000-8000-00000000000a', 'f6601000-0000-4000-8000-00000000000b', 'f6601000-0000-4000-8000-00000000000c', 'f6603000-0000-4000-8000-000000000001']
    const CAL = 'f6600000-0000-4000-8000-000000000003'
    await seedMembers(db, [{ id: CAL, email: 'ft66-3@example.test', name: 'Cal Member' }])
    await db.exec('alter table auth.users add column if not exists banned_until timestamptz')
    await db.query("insert into public.show_series (id, name, type) values ($1, 'Review Fest', 'festival')", [SERIES])
    await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city, series_id) values
      ($1, 'Job Fixture', now() - interval '2 days', '20:00', 'Hall', 'City', null),
      ($2, 'Fest Day 1', now() - interval '2 days', '14:00', 'Park', 'City', $4),
      ($3, 'Fest Day 2', now() + interval '1 day', '14:00', 'Park', 'City', $4)`, [JOB, FEST_A, FEST_B, SERIES])
    await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going'), ($1, $3, 'going'), ($1, $4, 'going'), ($5, $2, 'going'), ($5, $3, 'maybe'), ($6, $2, 'going')`, [JOB, ADA, BOB, CAL, FEST_A, FEST_B])
    await db.query("insert into public.attendance_reviews (user_id, show_id, status) values ($1, $2, 'dismissed')", [BOB, JOB])
    await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [CAL])
    await db.query("insert into public.show_schedule_items (show_id, kind, label, starts_at, ends_at) values ($1, 'set', 'Main', now() - interval '2 days', now() - interval '2 days' + interval '2 hours')", [JOB])
    // Plans and selections that must never be reachable through these functions.
    await db.query("insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 1)", [ADA, JOB])
    const asJob = (sql, params) => as('service_role', null, () => q(sql, params))
    const candidates = await asJob("select show_id, user_id from public.notification_review_candidates(now() - interval '12 days', now()) order by show_id, user_id")
    const pairs = candidates.map((row) => `${row.show_id.slice(-1)}:${row.user_id.slice(-1)}`).sort().join()
    const window = await asJob("select show_id, series_id, schedule from public.notification_review_shows(now() - interval '12 days', now()) order by date_time, show_id")
    const days = await asJob("select show_id, series_id, schedule from public.notification_series_days($1::uuid[], now() - interval '12 days', now()) order by date_time, show_id", [[SERIES]])
    const shows = [...window, ...days]
    const byId = Object.fromEntries(shows.map((row) => [row.show_id.slice(-1), row]))
    const tooWide = (await asJob("select * from public.notification_review_candidates(now() - interval '30 days', now())")).length
    const noGroups = (await asJob("select * from public.notification_series_days(null, now() - interval '12 days', now())")).length
    const privileges = await q(`select r.rolname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r
      where n.nspname = 'public' and p.proname in ('notification_review_candidates', 'notification_review_shows', 'notification_series_days') and r.rolname in ('anon', 'authenticated', 'service_role') and has_function_privilege(r.oid, p.oid, 'execute') order by 1, 2`)
    const tableRead = await q("select has_table_privilege('service_role', 'public.attendance_reviews', 'select') s, has_table_privilege('service_role', 'public.show_schedule_items', 'select') i")
    const asMember = await failure(() => member(ADA, () => q("select * from public.notification_review_candidates(now() - interval '12 days', now())")))
    const columns = Object.keys(candidates[0] ?? {}).concat(Object.keys(shows[0] ?? {}))
    // Ada is Going to the job show (a pair), Bob answered, Cal is frozen; Ada's Going festival day 1 is a pair, Bob's Maybe is not; day 2 has not started.
    return (pairs.includes('a:1') && !pairs.includes('a:2') && !pairs.includes('a:3') && pairs.includes('b:1') && !pairs.includes('b:2') && !pairs.includes('c:1')
      && byId.a && byId.b && byId.c && byId.a.series_id === null && byId.b.series_id === SERIES && byId.c.series_id === SERIES && !window.some((row) => row.show_id.endsWith('c'))
      && byId.a.schedule.length === 1 && byId.a.schedule[0].kind === 'set' && byId.b.schedule.length === 0
      && privileges.map((row) => `${row.rolname}:${row.proname}`).join() === 'service_role:notification_review_candidates,service_role:notification_review_shows,service_role:notification_series_days'
      && tableRead[0].s === false && tableRead[0].i === false && code(asMember) === '42501'
      && !columns.some((name) => /select|pick|ticket|cost|note|entry/i.test(name)) && tooWide === 0 && noGroups === 0) || JSON.stringify({ pairs, byId: Object.keys(byId), privileges, tableRead, asMember: code(asMember), tooWide, noGroups, columns })
  })
}
