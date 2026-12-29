// The Hall of Fame (FT-0389, MIG-150): up to three concerts, sets and festival editions a member chose by
// hand from their own history. The save refuses anything the member did not attend or see; every read leaves out a choice that no longer
// holds (attendance taken back, a show recycled, a set off the lineup, a group no longer a festival) and keeps the member's order. What is
// hidden stays the member's own until they remove it, and a chosen set never becomes another performance (MIG-149, DEC-1014).
// Other members read it only through member_hall_of_fame. Synthetic data only; real roles through PostgREST are in `npm run test:auth`.
import { dbSession } from '../../helpers/database/db-session.mjs'
import { removeShowsPermanently } from '../../helpers/database/show-removal.mjs'

const id = (n) => `f3890000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad), BEN = id(1), CAL = id(2), DEV = id(3)
const PEOPLE = [[ADA, 'Ada Admin'], [BEN, 'Ben Member'], [CAL, 'Cal Member'], [DEV, 'Dev Member']]
const PAST_A = id(0x21), PAST_B = id(0x22), PAST_C = id(0x23), PAST_D = id(0x24), FUTURE = id(0x25), MAYBE = id(0x26), FEST_1 = id(0x27), FEST_2 = id(0x28)
const SERIES = id(0x31), TOUR = id(0x32)
const ALPHA = id(0x41), BETA = id(0x42), GAMMA = id(0x43), DELTA = id(0x44), SOLO = id(0x45)

export async function hallOfFameChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db)
  const step = async (title, fn) => {
    try { const r = await fn(); ok(title, r === true, r === true ? undefined : `not true: ${JSON.stringify(r) ?? String(r)}`) }
    catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e instanceof Error ? e.message : String(e)) }
  }
  await db.exec(`create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
    created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, name] of PEOPLE) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, `${name.toLowerCase().replace(' ', '.')}@example.test`, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])
  for (const [user, username] of [[BEN, 'ben_hof'], [CAL, 'cal_hof'], [DEV, 'dev_hof']]) await member(user, () => one('select public.set_my_username($1)', [username]))

  await db.query(`insert into public.show_series (id, name, type, slug) values ($1, 'Synthetic Fest', 'festival', 'synthetic-fest'), ($2, 'Synthetic Tour', 'tour', 'synthetic-tour')`, [SERIES, TOUR])
  const show = (sid, title, when, series = null) => db.query(`insert into public.shows (id, title, date_time, time_local, venue, city, series_id) values ($1, $2, now() + $3::interval, '20:00', 'Hall', 'City', $4)`, [sid, title, when, series])
  await show(PAST_A, 'Past A', '-30 days')
  await show(PAST_B, 'Past B', '-20 days')
  await show(PAST_C, 'Past C', '-10 days', TOUR)
  await show(PAST_D, 'Past D', '-5 days')
  await show(FUTURE, 'Future', '10 days')
  await show(MAYBE, 'Maybe', '-15 days')
  await show(FEST_1, 'Fest day one', '-61 days', SERIES)
  await show(FEST_2, 'Fest day two', '-60 days', SERIES)
  // Past B: a back-to-back set (Alpha b2b Beta) and a solo set (Gamma).
  await db.query(`insert into public.show_lineup (id, show_id, slot, billed_name, billing, b2b_group) values
    ($1, $4, 0, 'Alpha', 'Headliner', 1), ($2, $4, 1, 'Beta', 'Headliner', 1), ($3, $4, 2, 'Gamma', 'Support', null)`, [ALPHA, BETA, GAMMA, PAST_B])
  await db.query(`insert into public.show_lineup (id, show_id, slot, billed_name, billing, set_tag) values ($1, $2, 0, 'Delta', 'Headliner', 'Detox'), ($3, $2, 1, 'Solo', 'Support', null)`, [DELTA, PAST_A, SOLO])
  // A past show cannot be answered through set_my_rsvp, so the answers are written as the history would hold them.
  const answer = (user, sid, status) => db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, $3)
    on conflict (show_id, user_id) do update set status = excluded.status`, [sid, user, status])
  for (const sid of [PAST_A, PAST_B, PAST_C, PAST_D, FUTURE, FEST_1, FEST_2]) await answer(BEN, sid, 'going')
  await answer(BEN, MAYBE, 'maybe')

  const own = async (user) => (await one('select hall_of_fame v from public.member_preferences where user_id = $1', [user]))?.v ?? {}
  /** A save as the editor makes it: from the value that is stored, unless another is given. */
  const save = async (user, value, expected) => {
    const from = JSON.stringify(expected ?? await own(user))
    return (await member(user, () => one('select public.set_my_hall_of_fame($1::jsonb, $2::jsonb) v', [JSON.stringify(value), from]))).v
  }
  const shown = (viewer, owner) => member(viewer, () => one('select public.member_hall_of_fame($1) v', [owner])).then((row) => row.v)
  /** The same lists in the same order (jsonb keeps its own key order, so each list is compared). */
  const text = (list) => JSON.stringify((list ?? []).map((pick) => Object.keys(pick).sort().filter((k) => k !== 'label').map((k) => `${k}=${pick[k]}`).join('&')))
  const same = (a, b) => ['concerts', 'sets', 'festivals'].every((k) => text(a?.[k]) === text(b?.[k]))
  const full = {
    concerts: [{ show: PAST_D }, { show: PAST_A }, { show: PAST_B }],
    sets: [{ show: PAST_B, entries: [GAMMA] }, { show: PAST_B, entries: [ALPHA, BETA] }, { show: PAST_A, entries: [DELTA] }],
    festivals: [{ series: SERIES, show: FEST_1 }],
  }

  await step('Hall of Fame: a member saves three concerts, three sets and a festival edition, and gets them back in the order they chose', async () => {
    const saved = await save(BEN, full)
    return (same(saved, full) && saved.sets.map((set) => set.label).join() === 'Gamma,Alpha b2b Beta,Delta (Detox)') || saved
  })
  await step('Hall of Fame: another signed-in member sees the same lists, in the same order', async () => same(await shown(CAL, BEN), full))
  await step('Hall of Fame: an empty list is allowed, each category on its own', async () => {
    const saved = await save(CAL, { concerts: [] })
    return saved.concerts.length === 0 && saved.sets.length === 0 && saved.festivals.length === 0
  })

  const refused = async (value, code) => {
    const error = await failure(() => save(BEN, value))
    return !!error && (!code || error.code === code) ? true : `${error?.code ?? 'saved'} ${error?.message ?? ''}`
  }
  await step('Hall of Fame: a fourth concert is refused', () => refused({ concerts: [{ show: PAST_A }, { show: PAST_B }, { show: PAST_C }, { show: PAST_D }] }, '22023'))
  await step('Hall of Fame: the same concert twice is refused', () => refused({ concerts: [{ show: PAST_A }, { show: PAST_A }] }, '22023'))
  await step('Hall of Fame: an unknown category or field is refused', async () =>
    (await refused({ songs: [] }, '22023')) === true && (await refused({ concerts: [{ show: PAST_A, rank: 1 }] }, '22023')) === true
    && (await refused({ sets: [{ show: PAST_A, entries: [] }] }, '22023')) === true && (await refused({ sets: [{ show: PAST_A, entries: DELTA }] }, '22023')) === true
    && (await refused({ sets: [{ show: PAST_A, entries: [DELTA], label: 'Mine' }] }, '22023')) === true && (await refused({ sets: 3 }, '22023')) === true && (await refused([], '22023')) === true)
  await step('Hall of Fame: a concert that has not happened yet is refused', () => refused({ concerts: [{ show: FUTURE }] }, 'P0002'))
  await step('Hall of Fame: a show answered Maybe is not attended and is refused', () => refused({ concerts: [{ show: MAYBE }] }, 'P0002'))
  await step('Hall of Fame: a set from another show\'s lineup is refused', () => refused({ sets: [{ show: PAST_A, entries: [GAMMA] }] }, 'P0002'))
  await step('Hall of Fame: one half of a back-to-back set is not a set', () => refused({ sets: [{ show: PAST_B, entries: [ALPHA] }] }, 'P0002'))
  await step('Hall of Fame: a tour is not a festival edition', () => refused({ festivals: [{ series: TOUR, show: PAST_C }] }, 'P0002'))
  await step('Hall of Fame: a festival edition named by a day of another group is refused', () => refused({ festivals: [{ series: SERIES, show: PAST_D }] }, 'P0002'))
  await step('Hall of Fame: a refused save changes nothing that was kept', async () => same(await shown(CAL, BEN), full))
  await step('Hall of Fame: someone else\'s history is not the caller\'s: Cal cannot pick a show only Ben attended', async () => {
    const error = await failure(() => save(CAL, { concerts: [{ show: PAST_A }] }))
    return error?.code === 'P0002' || error?.message
  })

  await step('Hall of Fame: the column cannot be written directly, so every save goes through the checks', async () => {
    const error = await failure(() => member(BEN, () => q(`update public.member_preferences set hall_of_fame = '{"concerts": [{"show": "${FUTURE}"}]}' where user_id = $1`, [BEN])))
    return !!error || 'direct write allowed'
  })
  await step('Hall of Fame: another member cannot read the stored row itself', async () => (await member(CAL, () => q('select hall_of_fame from public.member_preferences where user_id = $1', [BEN]))).length === 0)
  await step('Hall of Fame: a caller that is not signed in cannot read it', async () => !!(await failure(() => db.exec('set role anon').then(() => q('select public.member_hall_of_fame($1)', [BEN])).finally(() => db.exec('reset role')))))
  await step('Hall of Fame: an unknown member has none', async () => (await shown(CAL, id(0x999))) === null)

  // Selected artists (FT-0066 to FT-0068): with a selection, a set counts only if the member saw it; a b2b partner's tick is the whole set's.
  await db.query(`insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 0)`, [BEN, PAST_B])
  await db.query(`insert into public.show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3)`, [BEN, PAST_B, ALPHA])
  await step('Hall of Fame: with a selection, a set the member did not see leaves the list and a back-to-back partner\'s tick keeps the joint set', async () => {
    const sets = (await shown(CAL, BEN)).sets
    return (sets.length === 2 && sets[0].entries.join() === [ALPHA, BETA].join() && sets[1].entries.join() === DELTA) || sets
  })
  await step('Hall of Fame: a set the member did not see is refused as a new choice', async () => {
    await answer(CAL, PAST_B, 'going')
    await db.query('insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 0)', [CAL, PAST_B])
    await db.query('insert into public.show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3)', [CAL, PAST_B, ALPHA])
    const error = await failure(() => save(CAL, { sets: [{ show: PAST_B, entries: [GAMMA] }] }))
    return error?.code === 'P0002' || (error?.message ?? 'saved')
  })
  await step('Hall of Fame: a hidden choice is kept, in its place and as it read, by a save of something else, and goes only when the member removes it', async () => {
    const saved = await save(BEN, { ...full, concerts: [{ show: PAST_A }] })
    const kept = saved.sets.length === 3 && saved.sets[0].label === 'Gamma' && (await shown(CAL, BEN)).sets.length === 2
    const removed = await save(BEN, { ...full, sets: full.sets.slice(1) })
    const again = await failure(() => save(BEN, full))
    return (kept && removed.sets.length === 2 && again?.code === 'P0002') || { saved, removed, again: again?.code }
  })
  await db.query('delete from public.show_attendance_entries where user_id = $1 and show_id = $2', [BEN, PAST_B])
  await db.query('delete from public.show_attendance_selections where user_id = $1 and show_id = $2', [BEN, PAST_B])

  await step('Hall of Fame: a list changed on another device is not written over, and the same save sent again is simply done', async () => {
    const before = await own(BEN)
    await save(BEN, full)
    const stale = await failure(() => save(BEN, { concerts: [{ show: PAST_B }] }, before))
    const repeated = await save(BEN, full, before)
    return (stale?.code === 'PT409' && same(repeated, full) && same(await own(BEN), full)) || { stale: stale?.code, repeated }
  })

  await step('Hall of Fame: taking back the attendance takes the show out of every view, and answering Going again brings it back', async () => {
    await answer(BEN, PAST_A, 'not_going')
    const without = await shown(CAL, BEN)
    await answer(BEN, PAST_A, 'going')
    const back = await shown(CAL, BEN)
    return (without.concerts.map((c) => c.show).join() === [PAST_D, PAST_B].join() && without.sets.length === 2 && back.concerts.length === 3 && back.sets.length === 3)
      || { without, back }
  })
  await step('Hall of Fame: a show in the recycling bin leaves the list, for the member and for everyone else', async () => {
    await db.query('update public.shows set recycled_at = now() where id = $1', [PAST_D])
    const mine = await member(BEN, () => one('select public.member_hall_of_fame($1) v', [BEN])).then((row) => row.v)
    const theirs = await shown(CAL, BEN)
    await db.query('update public.shows set recycled_at = null where id = $1', [PAST_D])
    return (mine.concerts.length === 2 && theirs.concerts.length === 2 && !theirs.concerts.some((c) => c.show === PAST_D)) || { mine, theirs }
  })
  await step('Hall of Fame: an entry taken off the lineup takes its set out; the other sets keep their order', async () => {
    await db.query('delete from public.show_lineup where id = $1', [GAMMA])
    const sets = (await shown(CAL, BEN)).sets
    return (sets.map((s) => s.entries.join('+')).join() === [`${ALPHA}+${BETA}`, DELTA].join()) || sets
  })
  await step('Hall of Fame: a group that is no longer a festival takes its edition out', async () => {
    await db.query("update public.show_series set type = 'other' where id = $1", [SERIES])
    const without = (await shown(CAL, BEN)).festivals.length
    await db.query("update public.show_series set type = 'festival' where id = $1", [SERIES])
    return (without === 0 && (await shown(CAL, BEN)).festivals.length === 1) || without
  })
  await step('Hall of Fame: the stored list is never changed by a read', async () => (await own(BEN)).sets.length === 3)

  // The rule of MIG-149 for a set whose lineup changed, through the one function that rewrites a lineup.
  const [ACT, PARTNER, OTHER] = [0x61, 0x62, 0x63].map(id)
  for (const [artist, name] of [[ACT, 'Act'], [PARTNER, 'Partner'], [OTHER, 'Other']]) await db.query('insert into public.artists (id, artist_name, is_active) values ($1, $2, false)', [artist, name])
  const named = { [ACT]: 'Act', [PARTNER]: 'Partner', [OTHER]: 'Other' }
  const act = (artist, extra = {}) => ({ name: named[artist], artist_id: artist, position: 'Support', set_tag: '', b2b_group: null, ...extra })
  const lineup = async (sid, acts) => {
    await member(BEN, async () => one('select public.set_show_lineup($1, $2::jsonb, $3)', [sid, JSON.stringify(acts), (await one('select lineup_revision r from public.shows where id = $1', [sid])).r]))
    return (await q('select id, billed_name, artist_id, b2b_group from public.show_lineup where show_id = $1 order by slot', [sid])).map((row) => ({ entry_id: row.id, name: row.billed_name, artist_id: row.artist_id, position: 'Support', set_tag: '', b2b_group: row.b2b_group }))
  }
  await step('Hall of Fame: a chosen set never becomes another performance when a partner joins it or it is split, and holds again when that is undone', async () => {
    const [solo, , other] = await lineup(PAST_D, [act(ACT), act(PARTNER), act(OTHER)])
    await save(BEN, { ...full, sets: [{ show: PAST_D, entries: [solo.entry_id] }, { show: PAST_D, entries: [other.entry_id] }] })
    await save(CAL, { concerts: [] })
    const joined = await lineup(PAST_D, [{ ...solo, b2b_group: 1 }, act(PARTNER, { b2b_group: 1 }), other])
    const during = (await shown(CAL, BEN)).sets
    await lineup(PAST_D, [{ ...joined[0], b2b_group: null }, { ...joined[1], b2b_group: null }, joined[2]])
    const after = (await shown(CAL, BEN)).sets
    return (during.length === 1 && during[0].entries.join() === other.entry_id && after.length === 2 && after[0].entries.join() === solo.entry_id) || { during, after }
  })
  await step('Hall of Fame: a chosen artist taken off a lineup and added again is the same choice, in its place, for every member who chose it', async () => {
    await answer(CAL, PAST_D, 'going')
    const [chosen] = (await own(BEN)).sets
    await save(CAL, { sets: [{ show: PAST_D, entries: chosen.entries }] })
    const rows = (await q('select id, billed_name, artist_id from public.show_lineup where show_id = $1 order by slot', [PAST_D])).map((row) => ({ entry_id: row.id, name: row.billed_name, artist_id: row.artist_id, position: 'Support', set_tag: '', b2b_group: null }))
    const rest = await lineup(PAST_D, rows.filter((row) => row.artist_id !== ACT))
    const gone = [(await shown(CAL, BEN)).sets.length, (await shown(BEN, CAL)).sets.length, (await own(BEN)).sets.length]
    const back = (await lineup(PAST_D, [...rest, act(ACT, { name: 'ACT' })])).find((row) => row.artist_id === ACT)
    const ben = (await shown(CAL, BEN)).sets, cal = (await shown(BEN, CAL)).sets
    return (gone.join() === '1,0,2' && ben.length === 2 && ben[0].entries.join() === back.entry_id && cal[0]?.entries.join() === back.entry_id && (await own(CAL)).sets[0].label === 'ACT') || { gone, back, ben, cal }
  })
  await step('Hall of Fame: an artist added twice is not guessed: the choice stays hidden, also when one of them goes again', async () => {
    const rows = (await q('select id, billed_name, artist_id from public.show_lineup where show_id = $1 order by slot', [PAST_D])).map((row) => ({ entry_id: row.id, name: row.billed_name, artist_id: row.artist_id, position: 'Support', set_tag: '', b2b_group: null }))
    const rest = await lineup(PAST_D, rows.filter((row) => row.artist_id !== ACT))
    const twice = await lineup(PAST_D, [...rest, act(ACT), act(ACT)])
    await lineup(PAST_D, twice.slice(0, -1))
    return ((await shown(CAL, BEN)).sets.length === 1 && (await own(BEN)).sets.length === 2) || { shown: await shown(CAL, BEN), own: await own(BEN) }
  })

  await step('Hall of Fame: a show deleted for good leaves every list that named it', async () => {
    await removeShowsPermanently(db, ADA, PAST_C)
    await save(CAL, {})
    const kept = await shown(CAL, BEN)
    return (kept.concerts.length > 0 && !kept.concerts.some((c) => c.show === PAST_C)) || kept
  })
  await step('Hall of Fame: a removed member\'s list goes with their account', async () => {
    await answer(DEV, PAST_A, 'going')
    await save(DEV, { concerts: [{ show: PAST_A }] })
    const call = (fn, params) => member(ADA, async () => (await one(`select public.${fn}(${params.map((_, i) => `$${i + 1}`).join(', ')}) r`, params)).r)
    const digest = (await call('admin_member_removal_preview', [DEV])).digest
    await call('admin_remove_member', [DEV, 'dev_hof', digest])
    await db.query('delete from auth.users where id = $1', [DEV])
    return (await q('select 1 from public.member_preferences where user_id = $1', [DEV])).length === 0
  })
  await step('Hall of Fame: the functions are SECURITY DEFINER with a fixed search path, callable by signed-in members only', async () => {
    const rows = await q(`select p.proname, p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') member
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('set_my_hall_of_fame', 'member_hall_of_fame')`)
    return (rows.length === 2 && rows.every((r) => r.prosecdef && String(r.proconfig).includes('search_path=""') && !r.anon && r.member)) || rows
  })
  await step('Hall of Fame: joining two accounts keeps the kept account\'s lists, takes over a list it does not have, and archives one that gives way', async () => {
    await db.exec('alter table auth.users add column if not exists banned_until timestamptz')
    await save(BEN, { concerts: [{ show: PAST_A }], festivals: [{ series: SERIES, show: FEST_1 }] })
    await save(CAL, { concerts: [{ show: PAST_B }], sets: [{ show: PAST_B, entries: [ALPHA, BETA] }] })
    await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [CAL])
    const plan = (await one('select private.preview_consolidation($1, $2, false, false) r', [BEN, CAL])).r
    await one('select private.consolidate_accounts($1, $2, $3, $4, $5, $6, false, false) r', [BEN, CAL, ADA, 'signed_in_to_both', plan.digest, plan.confirm_with ?? 'keep ben_hof retire cal_hof'])
    const joined = await own(BEN)
    const archived = (await q("select row_data from private.consolidation_archive where source = 'hall_of_fame'")).map((row) => row.row_data)
    return (joined.concerts.length === 1 && joined.concerts[0].show === PAST_A && joined.sets.length === 1 && joined.festivals.length === 1
      && archived.length === 1 && archived[0].concerts?.[0].show === PAST_B) || { joined, archived }
  })
}
