import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0391 (MIG-149): a member's Set of the Night, on PostgreSQL. Synthetic data only. The rules under test:
//   * one pick per member and show, of one performance of the current lineup: an entry on its own, or every entry of one back-to-back set
//     (Alpha b2b Beta is one set; a regular and a Detox set by one artist are two); a festival day is its own show, so each day has its own;
//   * only at a past show the member is Going to, and only a set they saw (all of them without a stored selection, else a selected one),
//     checked on the server; a part of a back-to-back set, entries of another show or a set they did not see are refused;
//   * a member writes only their own pick, through the two functions; nobody writes the table; anonymous callers reach nothing;
//   * a pick that a lineup edit, a change of answer or of Artists Seen no longer supports is never moved onto another set: it is hidden
//     from everyone else and reported to its member. When it comes back is tested in chosen-set-identity-database.mjs;
//   * the recycling bin hides and refuses picks, restores them unchanged, and a permanent deletion or a removed member takes them away;
//   * account consolidation moves or archives them; attendance, statistics inputs and badges inputs are untouched by any of it.

const id = (n) => `f3910000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(1), BEN = id(2), CAL = id(3), DEV = id(4), ADMIN = id(0xad)
const CONCERT = id(101), UPCOMING = id(102), DAY1 = id(103), DAY2 = id(104), OTHER = id(105)
const FEST = id(201)
const EXCISION = id(301)
const PEOPLE = [
  { id: ADA, email: 'sotn-ada@example.test', name: 'Ada Night' }, { id: BEN, email: 'sotn-ben@example.test', name: 'Ben Night' },
  { id: CAL, email: 'sotn-cal@example.test', name: 'Cal Night' }, { id: DEV, email: 'sotn-dev@example.test', name: 'Dev Night' },
  { id: ADMIN, email: 'sotn-admin@example.test', name: 'Adam Admin' },
]

export async function setOfTheNightChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db)
  const step = async (title, fn) => {
    try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) }
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const code = async (fn) => { const e = await failure(fn); return e ? `${e.code}${e.hint ? `/${e.hint}` : ''}` : 'ok' }

  await seedMembers(db, PEOPLE, [ADMIN])
  await db.query("insert into public.show_series (id, name, slug, type) values ($1, 'Night Fest', 'night-fest', 'festival')", [FEST])
  await db.query(`insert into public.artists (id, artist_name, is_active) values ($1, 'Excision', false)`, [EXCISION])
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city, series_id) values
    ($1, 'Club Night', now() - interval '10 days', '21:00', 'Hall', 'City', null),
    ($2, 'Next Week', now() + interval '7 days', '21:00', 'Hall', 'City', null),
    ($3, 'Night Fest Day 1', now() - interval '3 days', '14:00', 'Field', 'City', $6),
    ($4, 'Night Fest Day 2', now() - interval '2 days', '14:00', 'Field', 'City', $6),
    ($5, 'Elsewhere', now() - interval '20 days', '21:00', 'Club', 'City', null)`, [CONCERT, UPCOMING, DAY1, DAY2, OTHER, FEST])

  const lineup = (show, acts) => member(ADA, async () => {
    const revision = (await one('select lineup_revision r from public.shows where id = $1', [show])).r
    return (await one('select public.set_show_lineup($1, $2::jsonb, $3) j', [show, JSON.stringify(acts), revision])).j
  })
  const act = (name, extra = {}) => ({ name, position: 'Support', ...extra })
  // Club Night: an opener, Excision's regular set and its Detox set, and a back-to-back pair.
  await lineup(CONCERT, [act('Opener', { position: 'Local', b2b_group: null }), act('Excision', { position: 'Headliner', artist_id: EXCISION, b2b_group: null }),
    act('Excision', { position: 'Headliner', artist_id: EXCISION, set_tag: 'Detox', b2b_group: null }), act('Alpha', { b2b_group: 1 }), act('Beta', { b2b_group: 1 })])
  await lineup(UPCOMING, [act('Opener')])
  await lineup(DAY1, [act('Day One Headliner', { position: 'Headliner' }), act('Day One Support')])
  await lineup(DAY2, [act('Day Two Headliner', { position: 'Headliner' }), act('Excision', { artist_id: EXCISION })])
  await lineup(OTHER, [act('Somewhere Else')])
  const entries = async (show) => q('select id, billed_name, set_tag, b2b_group from public.show_lineup where show_id = $1 order by slot', [show])
  const [opener, excision, detox, alpha, beta] = await entries(CONCERT)
  const [day1a, day1b] = await entries(DAY1)
  const [day2a, day2b] = await entries(DAY2)
  const [elsewhere] = await entries(OTHER)

  for (const [user, show, status] of [[ADA, CONCERT, 'going'], [BEN, CONCERT, 'going'], [CAL, CONCERT, 'going'], [DEV, CONCERT, 'maybe'],
    [ADA, UPCOMING, 'going'], [ADA, DAY1, 'going'], [ADA, DAY2, 'going'], [BEN, DAY1, 'going']]) {
    await db.query('insert into public.rsvps (show_id, user_id, status) values ($1, $2, $3)', [show, user, status])
  }

  const save = (user, show, ids) => member(user, () => one('select public.save_set_of_the_night($1, $2::uuid[]) r', [show, ids])).then((row) => row.r)
  const clear = (user, show) => member(user, () => one('select public.clear_set_of_the_night($1) r', [show])).then((row) => row.r)
  const board = (user, show) => member(user, () => q('select user_id, entry_ids, state from public.show_sets_of_the_night($1)', [show]))
  const sorted = (...rows) => rows.map((row) => row.id).sort()
  const stored = (user, show) => one('select entry_ids, label from public.sets_of_the_night where user_id = $1 and show_id = $2', [user, show])
  const figures = () => one(`select (select jsonb_agg(to_jsonb(r) order by r.show_id, r.user_id) from public.rsvps r) rsvps,
    (select jsonb_agg(to_jsonb(s) order by s.user_id, s.show_id) from public.show_attendance_selections s) selections,
    (select jsonb_agg(to_jsonb(e) order by e.user_id, e.entry_id) from public.show_attendance_entries e) entries,
    (select epoch from private.badge_input_epoch) epoch, (select jsonb_agg(to_jsonb(m) order by m.user_id) from public.member_attendance_state m) state`)

  // -- Choosing, changing, removing -------------------------------------------------------------------------------------------
  await step('an ordinary concert: a member chooses one set they saw, and the pick stores exactly its entry and how it read', async () => {
    const r = await save(ADA, CONCERT, [opener.id])
    const row = await stored(ADA, CONCERT)
    return (r.status === 'chosen' && same(row.entry_ids, [opener.id]) && row.label === 'Opener') || JSON.stringify({ r, row })
  })
  await step('a back-to-back set is one set: both entries together are chosen, in any order, as one pick that reads "Alpha b2b Beta"', async () => {
    const r = await save(ADA, CONCERT, [beta.id, alpha.id])
    const row = await stored(ADA, CONCERT)
    return (r.status === 'changed' && same(row.entry_ids, sorted(alpha, beta)) && row.label === 'Alpha b2b Beta') || JSON.stringify({ r, row })
  })
  await step('a part of a back-to-back set, a repeated entry, no entry, or entries of two sets are not a set, and change nothing', async () => {
    const codes = [await code(() => save(ADA, CONCERT, [alpha.id])), await code(() => save(ADA, CONCERT, [alpha.id, beta.id, opener.id])),
      await code(() => save(ADA, CONCERT, [alpha.id, alpha.id])), await code(() => save(ADA, CONCERT, [])), await code(() => save(ADA, CONCERT, null))]
    return (same(codes, ['PT409/lineup', 'PT409/lineup', '22023', '22023', '22023']) && same((await stored(ADA, CONCERT)).entry_ids, sorted(alpha, beta))) || codes
  })
  await step('two sets by one artist are two picks: the regular set and the Detox set are told apart, and switching between them is a change', async () => {
    const regular = await save(BEN, CONCERT, [excision.id])
    const regularRow = await stored(BEN, CONCERT)
    const special = await save(BEN, CONCERT, [detox.id])
    const specialRow = await stored(BEN, CONCERT)
    return (regular.status === 'chosen' && regularRow.label === 'Excision' && special.status === 'changed' && specialRow.label === 'Excision (Detox)'
      && same(specialRow.entry_ids, [detox.id])) || JSON.stringify({ regularRow, specialRow })
  })
  await step('choosing the same set again changes nothing; removing it leaves no row; removing nothing is not an error', async () => {
    const again = await save(BEN, CONCERT, [detox.id])
    const at = (await one('select updated_at from public.sets_of_the_night where user_id = $1 and show_id = $2', [BEN, CONCERT])).updated_at
    await save(CAL, CONCERT, [opener.id])
    const removed = await clear(CAL, CONCERT)
    const gone = await stored(CAL, CONCERT)
    const nothing = await clear(CAL, CONCERT)
    const still = (await one('select updated_at from public.sets_of_the_night where user_id = $1 and show_id = $2', [BEN, CONCERT])).updated_at
    return (again.status === 'unchanged' && removed.status === 'cleared' && gone === undefined && nothing.status === 'unchanged' && String(at) === String(still)) || JSON.stringify({ again, removed, nothing })
  })
  await step('festival days: each attended day is its own show with its own pick, and one day\'s pick never replaces another\'s', async () => {
    await save(ADA, DAY1, [day1a.id])
    await save(ADA, DAY2, [day2b.id])
    const rows = await q('select show_id, entry_ids from public.sets_of_the_night where user_id = $1 and show_id in ($2, $3) order by show_id', [ADA, DAY1, DAY2])
    const crossed = await code(() => save(ADA, DAY1, [day2a.id]))
    const notThere = await code(() => save(ADA, DAY2, [day1b.id]))
    return (rows.length === 2 && same(rows[0].entry_ids, [day1a.id]) && same(rows[1].entry_ids, [day2b.id]) && crossed === 'PT409/lineup' && notThere === 'PT409/lineup') || JSON.stringify({ rows, crossed, notThere })
  })

  // -- Eligibility, on the server -----------------------------------------------------------------------------------------------
  await step('ineligible: an upcoming show, a show the member is Maybe or not answering for, a show of another member, and a missing show', async () => {
    const [soon] = await entries(UPCOMING)
    const codes = [
      await code(() => save(ADA, UPCOMING, [soon.id])),
      await code(() => save(DEV, CONCERT, [opener.id])),
      await code(() => save(CAL, OTHER, [elsewhere.id])),
      await code(() => save(BEN, DAY2, [day2a.id])),
      await code(() => save(ADA, id(999), [opener.id])),
      await code(() => save(ADA, CONCERT, [elsewhere.id])),
    ]
    return same(codes, ['42501/not_attended', '42501/not_attended', '42501/not_attended', '42501/not_attended', 'P0002', 'PT409/lineup']) || codes
  })
  await step('only a set the member saw: with Artists Seen customized, an unticked set is refused and a ticked one is accepted', async () => {
    await db.query('insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 1)', [CAL, CONCERT])
    await db.query('insert into public.show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3)', [CAL, CONCERT, beta.id])
    const unseen = await code(() => save(CAL, CONCERT, [opener.id]))
    // A tick on one artist of a back-to-back set is a tick on the whole set (lib/performances.ts seenPerformances).
    const seen = await code(() => save(CAL, CONCERT, [alpha.id, beta.id]))
    return (unseen === 'PT403/not_seen' && seen === 'ok') || { unseen, seen }
  })

  // -- Permissions ----------------------------------------------------------------------------------------------------------
  await step('nobody writes the table directly, not even their own row; a member reads only their own rows from it', async () => {
    const insert = await code(() => member(DEV, () => q('insert into public.sets_of_the_night (user_id, show_id, entry_ids, label) values ($1, $2, $3, $4)', [DEV, CONCERT, [opener.id], 'x'])))
    const update = await code(() => member(BEN, () => q('update public.sets_of_the_night set entry_ids = $1 where user_id = $2', [[opener.id], ADA])))
    const own = await code(() => member(ADA, () => q('delete from public.sets_of_the_night where user_id = $1', [ADA])))
    const visible = await member(BEN, () => q('select user_id from public.sets_of_the_night'))
    return (insert === '42501' && update === '42501' && own === '42501' && visible.every((row) => row.user_id === BEN) && visible.length === 1) || JSON.stringify({ insert, update, own, visible })
  })
  await step('another member cannot change or remove a pick: the functions act for the caller alone', async () => {
    const ada = await stored(ADA, CONCERT)
    await clear(BEN, CONCERT)
    await save(BEN, CONCERT, [excision.id])
    const after = await stored(ADA, CONCERT)
    const signatures = (await q(`select pg_get_function_identity_arguments(p.oid) a from pg_proc p where p.proname in ('save_set_of_the_night', 'clear_set_of_the_night', 'show_sets_of_the_night') order by p.proname`)).map((row) => row.a)
    return (same(ada, after) && same(signatures, ['p_show_id uuid', 'p_show_id uuid, p_entry_ids uuid[]', 'p_show_id uuid'])) || JSON.stringify({ ada, after, signatures })
  })
  await step('anonymous callers have no access: no table read, no function, no pick', async () => {
    const read = await code(() => as('anon', null, () => q('select * from public.sets_of_the_night')))
    const listed = await code(() => as('anon', null, () => q('select * from public.show_sets_of_the_night($1)', [CONCERT])))
    const saved = await code(() => as('anon', null, () => q('select public.save_set_of_the_night($1, $2::uuid[])', [CONCERT, [opener.id]])))
    const cleared = await code(() => as('anon', null, () => q('select public.clear_set_of_the_night($1)', [CONCERT])))
    // A signed-in role without a member session (no subject) gets nothing either.
    const nobody = await as('authenticated', null, () => q('select * from public.show_sets_of_the_night($1)', [CONCERT]))
    const nobodySaves = await code(() => as('authenticated', null, () => q('select public.save_set_of_the_night($1, $2::uuid[])', [CONCERT, [opener.id]])))
    return (read === '42501' && listed === '42501' && saved === '42501' && cleared === '42501' && nobody.length === 0 && nobodySaves === '42501') || { read, listed, saved, cleared, nobody, nobodySaves }
  })
  await step('signed-in members see who picked which set; a member who is not going to the show sees them too', async () => {
    const seen = await board(DEV, CONCERT)
    const picks = Object.fromEntries(seen.map((row) => [row.user_id, row.entry_ids]))
    return (seen.length === 3 && same(picks[ADA], sorted(alpha, beta)) && same(picks[BEN], [excision.id]) && same(picks[CAL], sorted(alpha, beta))
      && seen.every((row) => row.state === 'current')) || JSON.stringify(seen)
  })

  // -- Attendance changes ---------------------------------------------------------------------------------------------------
  await step('a member who stops going: their pick is hidden from everyone else and kept for them as not attended; going again shows it', async () => {
    await db.query("update public.rsvps set status = 'not_going' where user_id = $1 and show_id = $2", [BEN, CONCERT])
    const others = (await board(ADA, CONCERT)).map((row) => row.user_id)
    const mine = (await board(BEN, CONCERT)).find((row) => row.user_id === BEN)
    const refused = await code(() => save(BEN, CONCERT, [opener.id]))
    await db.query("update public.rsvps set status = 'going' where user_id = $1 and show_id = $2", [BEN, CONCERT])
    const back = (await board(ADA, CONCERT)).find((row) => row.user_id === BEN)
    return (!others.includes(BEN) && mine?.state === 'not_attended' && refused === '42501/not_attended' && same(back?.entry_ids, [excision.id])) || JSON.stringify({ others, mine, refused, back })
  })
  await step('a set unticked in Artists Seen: the pick is hidden and reported as not seen, never moved to another set; ticked again, it is back', async () => {
    await db.query('delete from public.show_attendance_entries where user_id = $1 and show_id = $2', [CAL, CONCERT])
    await db.query('insert into public.show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3)', [CAL, CONCERT, opener.id])
    const mine = (await board(CAL, CONCERT)).find((row) => row.user_id === CAL)
    const hidden = !(await board(ADA, CONCERT)).some((row) => row.user_id === CAL)
    const kept = await stored(CAL, CONCERT)
    await db.query('insert into public.show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3)', [CAL, CONCERT, alpha.id])
    const back = (await board(ADA, CONCERT)).find((row) => row.user_id === CAL)
    return (mine?.state === 'not_seen' && hidden && same(kept.entry_ids, sorted(alpha, beta)) && back?.state === 'current') || JSON.stringify({ mine, hidden, kept, back })
  })

  // -- Lineup changes -------------------------------------------------------------------------------------------------------
  const current = async () => (await entries(CONCERT)).map((row) => ({ entry_id: row.id, name: row.billed_name, position: row.billed_name === 'Opener' ? 'Local' : row.billed_name === 'Excision' ? 'Headliner' : 'Support', ...(row.billed_name === 'Excision' ? { artist_id: EXCISION } : {}), set_tag: row.set_tag, b2b_group: row.b2b_group }))
  const states = async () => Object.fromEntries((await q('select user_id, private.set_of_the_night_state(user_id, show_id, entry_ids) s from public.sets_of_the_night where show_id = $1', [CONCERT])).map((row) => [row.user_id, row.s]))
  await step('an edit that keeps the entries (a spelling, the billing, the order) keeps every pick as it was', async () => {
    const acts = await current()
    acts.reverse()
    acts.find((a) => a.name === 'Alpha').name = 'ALPHA'
    acts.find((a) => a.name === 'Opener').position = 'Support'
    await lineup(CONCERT, acts)
    const s = await states()
    return (s[ADA] === 'current' && s[BEN] === 'current' && s[CAL] === 'current' && same((await stored(ADA, CONCERT)).entry_ids, sorted(alpha, beta))) || s
  })
  await step('a back-to-back set split in two: the pick of the pair is not moved to either artist, and nobody else sees it', async () => {
    const acts = (await current()).map((a) => ({ ...a, b2b_group: null }))
    await lineup(CONCERT, acts)
    const s = await states()
    const shown = (await board(DEV, CONCERT)).map((row) => row.user_id)
    return (s[ADA] === 'lineup_changed' && s[CAL] === 'lineup_changed' && s[BEN] === 'current' && same(shown, [BEN])
      && same((await stored(ADA, CONCERT)).entry_ids, sorted(alpha, beta))) || JSON.stringify({ s, shown })
  })
  await step('the pair grouped again with the same entries: the picks are current again, unchanged', async () => {
    const acts = (await current()).map((a) => ({ ...a, b2b_group: ['ALPHA', 'Beta'].includes(a.name) ? 4 : null }))
    await lineup(CONCERT, acts)
    const s = await states()
    return (s[ADA] === 'current' && s[CAL] === 'current') || s
  })
  await step('a partner added to the back-to-back set makes it another set: the earlier pick is not carried over to the trio', async () => {
    const acts = (await current()).map((a) => ({ ...a, b2b_group: ['ALPHA', 'Beta'].includes(a.name) || a.set_tag === 'Detox' ? 4 : null }))
    await lineup(CONCERT, acts)
    const s = await states()
    const trio = (await entries(CONCERT)).filter((row) => row.b2b_group !== null).map((row) => row.id).sort()
    const refused = await code(() => save(ADA, CONCERT, [alpha.id, beta.id]))
    const trioChosen = await code(() => save(DEV, CONCERT, trio))
    // Undo: the trio becomes the pair again, with the Detox set its own.
    await lineup(CONCERT, (await current()).map((a) => ({ ...a, b2b_group: ['ALPHA', 'Beta'].includes(a.name) ? 4 : null })))
    const undone = await states()
    // Ben's pick is Excision's regular set, which the regrouping of the Detox set does not touch.
    return (s[ADA] === 'lineup_changed' && s[CAL] === 'lineup_changed' && s[BEN] === 'current' && refused === 'PT409/lineup' && trioChosen === '42501/not_attended'
      && undone[ADA] === 'current' && undone[CAL] === 'current') || JSON.stringify({ s, refused, trioChosen, undone })
  })
  await step('an entry removed, or replaced by another act, leaves its pick dormant; an act without an artist record, added again, is a new entry that is not the pick', async () => {
    await save(BEN, CONCERT, [opener.id])
    await lineup(CONCERT, (await current()).filter((a) => a.name !== 'Opener'))
    const removed = (await states())[BEN]
    await lineup(CONCERT, [...(await current()), act('Opener', { position: 'Local' })])
    const readded = (await states())[BEN]
    const fresh = (await entries(CONCERT)).find((row) => row.billed_name === 'Opener')
    const shown = (await board(DEV, CONCERT)).map((row) => row.user_id)
    const label = (await stored(BEN, CONCERT)).label
    return (removed === 'lineup_changed' && readded === 'lineup_changed' && fresh.id !== opener.id && !shown.includes(BEN) && label === 'Opener') || JSON.stringify({ removed, readded, shown, label })
  })
  await step('a dormant pick can be replaced by choosing again, or removed', async () => {
    const replaced = await save(BEN, CONCERT, [detox.id])
    await save(DEV, CONCERT, [opener.id]).catch(() => null)
    await db.query("update public.rsvps set status = 'going' where user_id = $1 and show_id = $2", [DEV, CONCERT])
    const fresh = (await entries(CONCERT)).find((row) => row.billed_name === 'Opener')
    const devChose = await save(DEV, CONCERT, [fresh.id])
    await db.query("update public.rsvps set status = 'maybe' where user_id = $1 and show_id = $2", [DEV, CONCERT])
    const devCleared = await clear(DEV, CONCERT)
    return (replaced.status === 'changed' && devChose.status === 'chosen' && devCleared.status === 'cleared') || JSON.stringify({ replaced, devChose, devCleared })
  })

  // -- The recycling bin, permanent deletion and removed members ----------------------------------------------------------
  await step('a recycled show: its picks are hidden from their members and from the board, and choosing or removing one is refused', async () => {
    const kept = await q('select * from public.sets_of_the_night where show_id = $1 order by user_id', [CONCERT])
    await db.query('update public.shows set recycled_at = now() where id = $1', [CONCERT])
    const own = await member(ADA, () => q('select * from public.sets_of_the_night where show_id = $1', [CONCERT]))
    const shown = await board(ADA, CONCERT)
    const saved = await code(() => save(ADA, CONCERT, [alpha.id, beta.id]))
    const cleared = await code(() => clear(ADA, CONCERT))
    const direct = await code(() => db.query('insert into public.sets_of_the_night (user_id, show_id, entry_ids, label) values ($1, $2, $3, $4)', [DEV, CONCERT, [alpha.id], 'x']))
    await db.query('update public.shows set recycled_at = null where id = $1', [CONCERT])
    const restored = await q('select * from public.sets_of_the_night where show_id = $1 order by user_id', [CONCERT])
    return (kept.length === 3 && own.length === 0 && shown.length === 0 && saved === 'P0002' && cleared === 'P0002' && direct === 'P0002' && same(kept, restored)) || JSON.stringify({ own, shown, saved, cleared, direct })
  })
  await step('a member\'s pick stops the creator\'s own deletion of the show, like their other records (FT-0058)', async () => {
    const theirs = (await one('select private.show_has_other_member_records($1, $2) r', [DAY2, BEN])).r
    const onlyMine = (await one(`select exists (select 1 from public.sets_of_the_night n where n.show_id = $1 and n.user_id is distinct from $2) r`, [DAY2, ADA])).r
    return (theirs === true && onlyMine === false) || { theirs, onlyMine }
  })
  await step('a show deleted for good takes its picks with it; a removed member\'s picks go with the account', async () => {
    await db.query('delete from public.shows where id = $1', [DAY2])
    const day2 = (await one('select count(*)::int n from public.sets_of_the_night where show_id = $1', [DAY2])).n
    await db.query('delete from public.profiles where id = $1', [CAL])
    const cal = (await one('select count(*)::int n from public.sets_of_the_night where user_id = $1', [CAL])).n
    return (day2 === 0 && cal === 0) || { day2, cal }
  })

  // -- Nothing else moves -----------------------------------------------------------------------------------------------------
  await step('choosing, changing and removing picks changes no answer, Artists Seen, attendance version or badge input', async () => {
    const before = await figures()
    await save(ADA, DAY1, [day1b.id])
    await save(ADA, DAY1, [day1a.id])
    await clear(ADA, DAY1)
    await save(ADA, DAY1, [day1a.id])
    await code(() => save(BEN, DAY1, [elsewhere.id]))
    const after = await figures()
    const triggers = (await q("select tgname from pg_trigger where tgrelid = 'public.sets_of_the_night'::regclass and not tgisinternal")).map((row) => row.tgname)
    return (same(before, after) && same(triggers, ['sets_of_the_night_refuse_recycled_show'])) || JSON.stringify({ before, after, triggers })
  })
  await step('no statistic, badge, goal or Recap function reads the table: only the Set of the Night functions, the rule that follows a set, account consolidation and the count of feature use (how many picks, never which) mention it', async () => {
    const readers = (await q(`select n.nspname || '.' || p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and p.prosrc ~ 'sets_of_the_night' order by 1`)).map((row) => row.f)
    return same(readers, ['private.chosen_sets', 'private.consolidate_accounts', 'private.join_favorites', 'private.move_chosen_set', 'private.show_has_other_member_records', 'public.admin_feature_usage', 'public.clear_set_of_the_night', 'public.save_set_of_the_night', 'public.show_sets_of_the_night']) || readers
  })

  // -- Account consolidation --------------------------------------------------------------------------------------------------
  await step('account consolidation: a pick on the duplicate alone moves; where both picked, the pick follows the winning answer and the other is archived', async () => {
    await db.exec(`alter table auth.users add column if not exists banned_until timestamptz;
      create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
        created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
    await db.query('update auth.users set email_confirmed_at = now() where id = any($1)', [[ADA, BEN, ADMIN]])
    await member(ADA, () => one('select public.set_my_username($1)', ['sotn_ada']))
    await member(BEN, () => one('select public.set_my_username($1)', ['sotn_ben']))
    // Ben is Ada's duplicate. Both picked at Club Night; Ben's answer there is older, so Ada's stands. Ben alone picked on festival day 1.
    await db.query("update public.rsvps set updated_at = now() - interval '30 days' where user_id = $1", [BEN])
    await db.query("update public.rsvps set updated_at = now() where user_id = $1", [ADA])
    await save(BEN, DAY1, [day1b.id])
    await clear(ADA, DAY1)
    const adaClub = await stored(ADA, CONCERT)
    // The duplicate is frozen before it can be consolidated (MIG-064).
    await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [BEN])
    const plan = (await one('select private.preview_consolidation($1, $2, false, false) r', [ADA, BEN])).r
    const done = (await one('select private.consolidate_accounts($1, $2, $3, $4, $5, $6, false, false) r',
      [ADA, BEN, ADMIN, 'signed_in_to_both', plan.digest, plan.confirm_with ?? 'keep sotn_ada retire sotn_ben'])).r
    const club = await stored(ADA, CONCERT)
    const day = await stored(ADA, DAY1)
    const left = (await one('select count(*)::int n from public.sets_of_the_night where user_id = $1', [BEN])).n
    const archived = (await q(`select reason, count(*)::int n from private.consolidation_archive where source = 'sets_of_the_night' group by 1 order by 1`)).map((row) => `${row.reason}:${row.n}`)
    return (done.status === 'consolidated' && same(club, adaClub) && same(day?.entry_ids, [day1b.id]) && left === 0 && same(archived, ['moved:1', 'superseded:1'])) || JSON.stringify({ done, club, day, left, archived })
  })
}
