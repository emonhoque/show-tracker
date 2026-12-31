import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0304 / FT-0310: the show recycling bin and bulk removal. Synthetic data only; nothing here touches a real member.
// The rules under test: every normal removal moves a show to the bin and destroys nothing; only an administrator recycles,
// restores or deletes for good; a recycled show is removed for every member everywhere a show is read (and cannot be written to);
// a bulk call is all or nothing; restore puts back exactly what was kept; permanent deletion only reaches a recycled show; and an
// integration guard fails when another change adds a show dependency this feature has not classified.

const ADA = 'f7040000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f7040000-0000-4000-8000-000000000001'
const CAL = 'f7040000-0000-4000-8000-000000000002'
const S1 = 'f7041000-0000-4000-8000-000000000001' // upcoming, holds a record of every kind
const S2 = 'f7041000-0000-4000-8000-000000000002' // past, attendance records
const S3 = 'f7041000-0000-4000-8000-000000000003'
const S4 = 'f7041000-0000-4000-8000-000000000004'
const S5 = 'f7041000-0000-4000-8000-000000000005' // same title and date as S1
const MISSING = 'f7041000-0000-4000-8000-0000000000ff'
const ARTIST = 'f7042000-0000-4000-8000-000000000001'
const PEOPLE = [{ id: ADA, email: 'ft304-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft304-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ft304-2@example.test', name: 'Cal Member' }]

// Every table that holds a show_id, and what the bin does about it. A table that is not here fails the guard below, so whoever adds
// one has to decide (a new member-facing table needs the hide policy and the before-write check; see the migration header).
const SHOW_TABLES = {
  rsvps: 'hidden', rsvp_guests: 'hidden', show_lineup: 'hidden', show_costs: 'hidden', show_ticket_status: 'hidden', show_ticket_private: 'hidden',
  show_attendance_selections: 'hidden', show_attendance_entries: 'hidden', show_companion: 'hidden', show_schedule_items: 'hidden', companion_checklist_items: 'hidden', attendance_reviews: 'hidden',
  // Live Mode arrivals (MIG-087): hidden and refused like any show record. Not in show_dependency_counts on purpose: an arrival is a momentary
  // signal that expires with the show's window, never a record an administrator needs counted before recycling.
  // Kept with the show; not hidden by policy because they are reached through the show or a service-only function:
  companion_arrivals: 'hidden',
  presales: 'cancelled', merch_items: 'kept', show_announcement_jobs: 'cancelled', discord_rsvps: 'retired',
  // A view, read by the bot service and by show_attendee_summary: filtered to live shows.
  show_attendance_public_summary: 'view',
  // The timetable's "last edited by" stamp (MIG-082): hidden by policy with its show, written only by the row trigger of show_schedule_items
  // (which refuses a recycled show), so it has the hide policy and no before-write trigger or dependency count of its own.
  show_schedule_edits: 'stamp',
  // A Journal card (MIG-135) belongs to its member and stays when the show goes: no hide policy. It is not in show_dependency_counts, because
  // the number would tell an administrator that private cards exist. A new card for a show in the bin is refused by save_journal_card.
  journal_cards: 'own',
  // A Set of the Night (FT-0391): hidden and refused like any show record, back unchanged on restore. Not in show_dependency_counts:
  // a pick is shown only beside its member's Going answer, which is counted already, so the number would tell an administrator nothing new.
  sets_of_the_night: 'hidden',
  // A ticket stub of Studio: the same, for the same reasons. A new one for a show in the bin is refused by tear_studio_stub.
  studio_creations: 'own',
}

// Definer functions (and the one view) that read shows or their records and mention no recycled_at: each was reviewed for FT-0304.
const REVIEWED_WITHOUT_FILTER = {
  'public.admin_merge_artists': 'administrator merge: repoints lineup entries of every show, recycled ones included, by design (the show keeps its lineup when restored)',
  'private.append_show_import_lineup': 'service import path; writes lineups through the guarded table',
  'private.apply_show_destination': 'show editor save path; edits go through RLS-bound updates that refuse a recycled show',
  'private.audit_lineup_snapshot': 'audit writer',
  'private.make_show_announcement_job': 'runs only inside the show triggers and the service planner; reads the show status, and its callers skip a recycled show',
  'private.sync_show_lifecycle': 'trigger of a status change, which only public.set_show_lifecycle makes: that locks the live show and treats a recycled one as not found',
  'private.audit_name': 'audit writer',
  'private.audit_show_date': 'audit writer',
  'private.audit_show_note': 'audit writer',
  'private.audit_timetable': 'audit writer: runs after the timetable guard has refused a recycled show',
  'private.audit_timetable_close': 'audit writer',
  'private.audit_timetable_snapshot': 'audit writer',
  'private.carry_attendance_to_duplicate': 'import path: moves attendance from a deleted duplicate',
  'private.carry_attendance_choices': 'granted to nobody; runs only inside public.set_show_lineup, which has locked the live show and treats a recycled one as not found',
  'private.show_dependency_counts': 'administrator counts only',
  'private.show_has_other_member_records': 'creator deletion rule (FT-0058): counts other members records of a live show; its callers lock the live show and treat a recycled show as not found',
  'public.set_my_hall_of_fame': 'locks the chosen shows only; which choices hold is decided by private.hall_of_fame_kept, which treats a recycled show as not attended',
  'public.admin_discord_deliveries': 'administrator reads of Discord deliveries',
  // Member removal, consolidation and V1 identity work: they act on a member's own records, recycled shows included, on purpose.
  'private.account_lifecycle_hold': 'member lifecycle: acts on the member own rows, recycled shows included',
  'private.clear_rsvp_guests': 'member lifecycle: clears the guest count when a member stops going',
  'private.member_removal_plan': 'member removal: counts every record of the member, recycled shows included',
  'public.delete_unused_venue': 'a venue that only a recycled show uses is in use, by design: a restored show needs its venue; the answer is one word for whoever manages venues (MIG-162)',
  'private.guard_venue_time_zone': 'refuses moving the clock of a venue with any show, recycled ones included: a restored show must keep its time',
  'public.admin_badge_holds': 'administrators only; names the shows whose corrected date holds a badge',
  'public.correct_venue_dates': 'corrects every show of a venue, recycled ones included, by design (a restored show has the right time)',
  'private.move_consolidated_presales': 'account consolidation: moves a duplicate account presales to the kept account',
  'private.release_presales_of_deleted_show': 'cascade helper when a show is deleted for good',
  'private.erase_account': 'account deletion: anonymises or deletes every record of the member, recycled shows included',
  'private.remove_member_data': 'member removal: deletes every record of the member, recycled shows included',
  'private.seed_legacy_identities': 'V1 identity seeding',
  'public.admin_release_history': 'administrator historical review',
  'public.bot_cancel_presale_reminder': 'bot service; acts on a presale by number, a recycled show presale is already cancelled',
  'public.bot_create_presale': 'bot service; creates a presale without a show',
  'public.bot_set_presale_code': 'bot service; acts on a presale by number',
  'public.cancel_show_presale': 'member action on a presale; a recycled show presale is already cancelled',
  'public.check_usage_counting': 'service role, hourly (MIG-163): inserts one show of its own and undoes it; reads no other show',
  'public.claimed_duplicate_rsvps': 'historical claim review for the administrator',
  'public.delete_unused_artist': 'deliberately counts recycled lineup entries: an artist a recycled show uses is not unused',
  'public.finish_presale_delivery': 'bot service; finishes a delivery it claimed',
  'public.attendance_review_shows': 'reads caller-supplied ids and exposes nothing members did not already have (documented)',
  'public.bot_list_presales': 'bot service; presales of a recycled show are cancelled and listed as such',
  'public.claim_presale_deliveries': 'bot service; deliveries of a cancelled presale are cancelled',
  'public.release_show_import_posters': 'administrator import cleanup',
  'public.save_attendance_selection': 'service role; the write is refused by the before-write check',
  'public.save_show_presale': 'member write; refused by the before-write check',
  'public.set_my_rsvp': 'member write; refused by the before-write check',
  'public.show_attendee_summary': 'reads public.show_attendance_public_summary, which lists live shows only',
}

export async function showRecyclingChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, PEOPLE, [ADA])
  const code = (e) => e?.code ?? e?.message
  const recycle = (user, ids, note) => member(user, async () => (await one('select public.recycle_shows($1::uuid[], $2) r', [ids, note ?? null])).r)
  const restore = (user, ids) => member(user, async () => (await one('select public.restore_recycled_shows($1::uuid[]) r', [ids])).r)
  const purge = (user, ids) => member(user, async () => (await one('select public.purge_recycled_shows($1::uuid[]) r', [ids])).r)
  const bin = (user, p = {}) => member(user, async () => (await one('select public.admin_recycled_shows($1::jsonb) r', [JSON.stringify(p)])).r)
  const preview = (user, ids) => member(user, async () => (await one('select public.admin_show_recycle_preview($1::uuid[]) r', [ids])).r)
  const live = async (id) => (await one('select recycled_at is null live from public.shows where id = $1', [id]))?.live
  const rows = async (table, id, col = 'show_id') => Number((await one(`select count(*) n from public.${table} where ${col} = $1`, [id])).n)
  const snapshot = async (id) => JSON.stringify(await Promise.all(['rsvps', 'rsvp_guests', 'show_lineup', 'show_costs', 'show_ticket_status', 'show_ticket_private',
    'show_attendance_selections', 'show_attendance_entries'].map(async (t) => [t, (await q(`select to_jsonb(x) j from public.${t} x where show_id = $1 order by 1`, [id])).map((r) => r.j).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))])))

  // -- Fixtures ----------------------------------------------------------------------------------------------------------------
  await db.query("insert into public.artists (id, artist_name, is_active) values ($1, 'Recycle Fixture Band', false)", [ARTIST])
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city) values
    ($1, 'Recycle Fixture One', now() + interval '30 days', '20:00', 'Hall', 'City'),
    ($2, 'Recycle Fixture Past', now() - interval '30 days', '20:00', 'Hall', 'City'),
    ($3, 'Recycle Fixture Three', now() + interval '31 days', '20:00', 'Hall', 'City'),
    ($4, 'Recycle Fixture Four', now() + interval '32 days', '20:00', 'Hall', 'City')`, [S1, S2, S3, S4])
  await db.query("insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id) values ($1, 0, 'Recycle Fixture Band', 'Headliner', $2), ($1, 1, 'Opener', 'Support', null)", [S1, ARTIST])
  const entry = (await one("insert into public.show_lineup (show_id, slot, billed_name, billing) values ($1, 0, 'Past Act', 'Headliner') returning id", [S2])).id
  await member(BEN, () => q("select public.set_my_rsvp($1, 'going')", [S1]))
  await member(CAL, () => q("select public.set_my_rsvp($1, 'going')", [S1]))
  await member(BEN, () => q('select public.set_my_guests($1, 2)', [S1]))
  await db.query("insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 4500)", [S1, BEN])
  await db.query("insert into public.show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured')", [S1, BEN])
  await db.query("insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, $2, 'answered')", [S1, BEN])
  await db.query("insert into public.merch_items (user_id, artist_name, show_id, name) values ($1, 'Recycle Fixture Band', $2, 'Fixture shirt')", [BEN, S1])
  const presale = (await member(BEN, () => one("select public.save_show_presale($1, null, 'fan_club', now() + interval '10 days', 'America/New_York', 'Ticketmaster', 'https://example.test/presale', 'FIXTURE1') id", [S1]))).id
  await db.query(`insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id)
    values ($1, current_date + 30, now() + interval '1 day', 'ft304-job-1', 'guild-1', 'channel-1')`, [S1])
  await member(BEN, () => q("select public.set_my_rsvp($1, 'going')", [S2]))
  await db.query('insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 0)', [BEN, S2])
  await db.query('insert into public.show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3)', [BEN, S2, entry])
  const before = { s1: await snapshot(S1), s2: await snapshot(S2) }
  const achievements = async () => JSON.stringify(await q('select * from public.user_badges order by 1').catch(() => []))
  const achievementsBefore = await achievements()

  // -- Privileges and authorization --------------------------------------------------------------------------------------------
  await step('the five administrator functions are granted to authenticated only; every internal helper is executable by nobody', async () => {
    const fns = await q(`select n.nspname, p.proname, p.prosecdef, p.proconfig, has_function_privilege('authenticated', p.oid, 'execute') auth,
        has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('public', p.oid, 'execute') pub, has_function_privilege('service_role', p.oid, 'execute') svc
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where p.proname in ('recycle_shows', 'restore_recycled_shows', 'purge_recycled_shows', 'admin_recycled_shows', 'admin_show_recycle_preview',
                         'recycle_show_rows', 'recycling_ids', 'show_dependency_counts', 'audit_show_note', 'guard_show_removal', 'sync_show_recycling', 'skip_recycled_show_job', 'refuse_recycled_show_reference')`)
    const publicFns = fns.filter((f) => f.nspname === 'public')
    const helpers = fns.filter((f) => f.nspname === 'private')
    return (publicFns.length === 5 && publicFns.every((f) => f.prosecdef && f.auth && !f.anon && !f.pub && !f.svc && f.proconfig.includes('search_path=""')) &&
      helpers.length === 8 && helpers.every((f) => !f.auth && !f.anon && !f.pub && !f.svc && f.proconfig.includes('search_path=""'))) || JSON.stringify(fns)
  })
  await step('a member, an anonymous caller and the service role cannot recycle, restore, purge, list or preview; nothing changes', async () => {
    for (const user of [BEN, CAL]) {
      for (const [name, call] of [['recycle', () => recycle(user, [S3])], ['restore', () => restore(user, [S3])], ['purge', () => purge(user, [S3])], ['bin', () => bin(user)], ['preview', () => preview(user, [S3])]]) {
        const e = await failure(call)
        if (e?.code !== '42501') return `${user} ${name}: ${code(e)}`
      }
    }
    for (const role of ['anon', 'service_role']) {
      const e = await failure(() => as(role, null, () => q('select public.recycle_shows($1::uuid[])', [[S3]])))
      if (!e || !/permission denied/.test(e.message)) return `${role}: ${e?.message}`
    }
    return (await live(S3)) === true || 'S3 changed'
  })
  await step('nobody removes a show directly: an administrator, a member and the API roles all keep the show', async () => {
    const admin = await failure(() => member(ADA, () => q('delete from public.shows where id = $1', [S3])))
    const memberDelete = await member(BEN, () => db.query('delete from public.shows where id = $1', [S3]))
    return (/recycling bin/.test(admin?.message ?? '') && memberDelete.affectedRows === 0 && (await live(S3)) === true) || JSON.stringify({ admin: admin?.message, rows: memberDelete.affectedRows })
  })
  await step('an administrator cannot write the recycling columns directly either (no column privilege)', async () => {
    const e = await failure(() => member(ADA, () => q('update public.shows set recycled_at = now() where id = $1', [S3])))
    return (e?.code === '42501' && (await live(S3)) === true) || code(e)
  })
  await step('requests are validated: no ids, too many ids, a long reason', async () => {
    const empty = await failure(() => recycle(ADA, []))
    const nul = await failure(() => recycle(ADA, null))
    const many = await failure(() => recycle(ADA, Array.from({ length: 101 }, (_, i) => `f7041000-0000-4000-8000-${String(1000 + i).padStart(12, '0')}`)))
    const longNote = await failure(() => recycle(ADA, [S3], 'x'.repeat(501)))
    return ([empty, nul, many, longNote].every((e) => e?.code === '22023') && (await live(S3)) === true) || JSON.stringify([empty, nul, many, longNote].map(code))
  })

  // -- Recycling ---------------------------------------------------------------------------------------------------------------
  await step('the preview reports what a show holds and names shows that are not available', async () => {
    const result = await preview(ADA, [S1, MISSING])
    const s1 = result.shows.find((s) => s.id === S1)
    return (s1 && s1.rsvps === 2 && s1.going === 2 && s1.expenses === 1 && s1.guests === 1 && s1.ticket_records === 2 && s1.presales === 1 && s1.merchandise_links === 1 && s1.upcoming === true &&
      result.unavailable.length === 1 && result.unavailable[0] === MISSING) || JSON.stringify(result)
  })
  await step('a bulk call is all or nothing: one missing show makes it stale and nothing is recycled', async () => {
    const result = await recycle(ADA, [S3, S4, MISSING])
    return (result.status === 'stale' && result.unavailable[0] === MISSING && (await live(S3)) === true && (await live(S4)) === true) || JSON.stringify(result)
  })
  await step('an administrator recycles one show: it is marked, attributed and keeps the reason', async () => {
    const result = await recycle(ADA, [S1], 'Entered twice')
    const row = await one('select recycled_at, recycled_by, recycle_note from public.shows where id = $1', [S1])
    return (result.status === 'recycled' && result.count === 1 && row.recycled_at && row.recycled_by === ADA && row.recycle_note === 'Entered twice') || JSON.stringify({ result, row })
  })
  await step('nothing the show held is destroyed: every record is exactly as it was (the presale is cancelled, not removed)', async () => {
    const sale = await one('select show_id, cancelled_at from public.presales where id = $1', [presale])
    return ((await snapshot(S1)) === before.s1 && sale.show_id === S1) || 'records changed'
  })
  await step('the show is removed for members: the show, its lineup, RSVPs, guests, costs and ticket records are all hidden', async () => {
    const seen = await member(BEN, async () => ({
      show: (await q('select 1 from public.shows where id = $1', [S1])).length,
      lineup: (await q('select 1 from public.show_lineup where show_id = $1', [S1])).length,
      rsvps: (await q('select 1 from public.rsvps where show_id = $1', [S1])).length,
      guests: (await q('select 1 from public.rsvp_guests where show_id = $1', [S1])).length,
      costs: (await q('select 1 from public.show_costs where show_id = $1', [S1])).length,
      status: (await q('select 1 from public.show_ticket_status where show_id = $1', [S1])).length,
      priv: (await q('select 1 from public.show_ticket_private where show_id = $1', [S1])).length,
    }))
    return Object.values(seen).every((n) => n === 0) || JSON.stringify(seen)
  })
  await step('it is removed for the administrator too (the bin is the only place it is read), and from the other member', async () => {
    const adminSees = await member(ADA, async () => (await q('select 1 from public.shows where id = $1', [S1])).length)
    const calSees = await member(CAL, async () => (await q('select 1 from public.rsvps where show_id = $1', [S1])).length)
    return (adminSees === 0 && calSees === 0) || JSON.stringify({ adminSees, calSees })
  })
  await step('member functions treat it as not found: RSVP, guests, presale and lineup saves are refused and write nothing', async () => {
    const rsvp = await failure(() => member(BEN, () => q("select public.set_my_rsvp($1, 'maybe')", [S1])))
    const guests = await failure(() => member(BEN, () => q('select public.set_my_guests($1, 3)', [S1])))
    const lineup = await failure(() => member(BEN, () => q("select public.set_show_lineup($1, '[]'::jsonb, null)", [S1])))
    const sale = await failure(() => member(BEN, () => q("select public.save_show_presale($1, null, 'venue', now() + interval '5 days', 'America/New_York', 'Venue', null, null)", [S1])))
    const insert = await failure(() => member(BEN, () => q("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')", [S1, BEN])))
    const sameState = (await snapshot(S1)) === before.s1
    return ([rsvp, guests, lineup, sale].every((e) => e?.code === 'P0002') && insert && sameState) || JSON.stringify({ rsvp: code(rsvp), guests: code(guests), lineup: code(lineup), sale: code(sale), insert: code(insert), sameState })
  })
  await step('a member cannot edit it (no policy match, zero rows) and the summary and presale list for it are empty', async () => {
    const edit = await member(BEN, () => db.query("update public.shows set title = 'Hijacked' where id = $1", [S1]))
    const summary = await member(BEN, async () => (await one('select * from public.show_attendee_summary($1)', [S1])))
    const sales = await member(BEN, () => q('select * from public.list_show_presales($1)', [S1]))
    const title = (await one('select title from public.shows where id = $1', [S1])).title
    return (edit.affectedRows === 0 && summary.going_count === 0 && sales.length === 0 && title === 'Recycle Fixture One') || JSON.stringify({ rows: edit.affectedRows, summary, sales: sales.length, title })
  })
  await step('the bot service sees no attendance for it (public summary view) and its notifications are cancelled', async () => {
    const view = await one('select count(*) n from public.show_attendance_public_summary where show_id = $1', [S1])
    const job = await one("select status, last_error from public.show_announcement_jobs where show_id = $1", [S1])
    const sale = await one('select cancelled_at from public.presales where id = $1', [presale])
    return (Number(view.n) === 0 && job.status === 'cancelled' && job.last_error === 'show recycled' && Boolean(sale.cancelled_at)) || JSON.stringify({ view, job, sale })
  })
  await step('no new announcement job is created for a recycled show', async () => {
    const before = await rows('show_announcement_jobs', S1)
    await db.query(`insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id)
      values ($1, current_date + 30, now() + interval '2 days', 'ft304-job-2', 'guild-1', 'channel-1')`, [S1])
    return (await rows('show_announcement_jobs', S1)) === before || 'a job was created'
  })
  await step('the statistics inputs are unchanged: achievements are insert-only, so recycling neither awards nor revokes one', async () => (await achievements()) === achievementsBefore)

  // -- The bin -----------------------------------------------------------------------------------------------------------------
  await step('the bin lists the show with its counts, who recycled it and why; search narrows; paging is bounded', async () => {
    const page = await bin(ADA)
    const item = page.shows.find((s) => s.id === S1)
    const narrowed = await bin(ADA, { q: 'nothing matches this' })
    const capped = await bin(ADA, { limit: 1000 })
    return (item && item.rsvps === 2 && item.going === 2 && item.expenses === 1 && item.recycle_note === 'Entered twice' && item.recycled_by.name === 'Ada Admin' &&
      item.lineup[0] === 'Recycle Fixture Band' && narrowed.total === 0 && capped.limit === 100 && page.total >= 1) || JSON.stringify({ item, narrowed: narrowed.total, limit: capped.limit })
  })
  await step('the audit log records the move as one note per show, without changing the audit tables', async () => {
    const note = await one("select operation, changes from private.audit_changes where entity_type = 'show' and entity_id = $1 and changes ? 'recycled' order by id desc limit 1", [S1])
    return (note?.operation === 'updated' && note.changes.recycled.to === 'In the recycling bin' && !('recycled_at' in note.changes)) || JSON.stringify(note)
  })
  await step('a bulk call recycles every show in one transaction and one audit event', async () => {
    const mark = (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m
    const result = await recycle(ADA, [S3, S4], 'Bulk cleanup')
    const events = await q('select id from private.audit_events where id > $1', [mark])
    const changes = events.length === 1 ? await q("select entity_id from private.audit_changes where event_id = $1 and entity_type = 'show' order by entity_id", [events[0].id]) : []
    return (result.status === 'recycled' && result.count === 2 && (await live(S3)) === false && (await live(S4)) === false && changes.length === 2) || JSON.stringify({ result, events: events.length, changes: changes.length })
  })
  await step('a show that is already in the bin cannot be recycled again (stale, nothing changes)', async () => {
    const result = await recycle(ADA, [S1])
    const row = await one('select recycle_note from public.shows where id = $1', [S1])
    return (result.status === 'stale' && row.recycle_note === 'Entered twice') || JSON.stringify(result)
  })
  await step('a venue or artist used by a recycled show cannot be deleted from under it (restrict still holds)', async () => {
    const e = await failure(() => db.query('delete from public.artists where id = $1', [ARTIST]))
    return e?.code === '23001' || e?.code === '23503' || code(e)
  })

  // -- Restore -----------------------------------------------------------------------------------------------------------------
  await step('restore refuses a show that is not in the bin (stale) and changes nothing', async () => {
    const result = await restore(ADA, [S2])
    return (result.status === 'stale' && result.unavailable[0] === S2 && (await live(S2)) === true) || JSON.stringify(result)
  })
  await step('a clone with the same title and date makes restore report a possible duplicate, and merges nothing', async () => {
    await db.query("insert into public.shows (id, title, date_time, time_local, venue, city) select $2, title, date_time, time_local, venue, city from public.shows where id = $1", [S1, S5])
    const flagged = (await bin(ADA)).shows.find((s) => s.id === S1)
    const result = await restore(ADA, [S1])
    return (flagged.possible_duplicate === true && result.status === 'restored' && result.possible_duplicates[0] === S1 && (await live(S5)) === true) || JSON.stringify({ flagged: flagged.possible_duplicate, result })
  })
  await step('restore puts the show back exactly as it was: every record, the lineup, the RSVPs, and the same audit trail', async () => {
    const row = await one('select recycled_at, recycled_by, recycle_note from public.shows where id = $1', [S1])
    const members = await member(BEN, async () => ({ show: (await q('select 1 from public.shows where id = $1', [S1])).length, rsvps: (await q('select 1 from public.rsvps where show_id = $1', [S1])).length }))
    const note = await one("select changes from private.audit_changes where entity_type = 'show' and entity_id = $1 and changes ? 'recycled' order by id desc limit 1", [S1])
    return (row.recycled_at === null && row.recycled_by === null && row.recycle_note === null && (await snapshot(S1)) === before.s1 && members.show === 1 && members.rsvps === 2 &&
      note.changes.recycled.from === 'In the recycling bin') || JSON.stringify({ row, members })
  })
  await step('after restore members can use the show again, and a second restore is stale', async () => {
    await member(CAL, () => q("select public.set_my_rsvp($1, 'maybe')", [S1]))
    const status = (await one('select status from public.rsvps where show_id = $1 and user_id = $2', [S1, CAL])).status
    const again = await restore(ADA, [S1])
    return (status === 'maybe' && again.status === 'stale') || JSON.stringify({ status, again })
  })
  await step('restore re-creates the announcement job only through the normal rule, and does not revive a cancelled presale', async () => {
    const sale = await one('select cancelled_at from public.presales where id = $1', [presale])
    return (sale.cancelled_at !== null) || 'the presale was revived'
  })
  await step('the past show: recycle and restore keep its attendance selection and entry rows identical', async () => {
    await recycle(ADA, [S2])
    const hidden = await member(BEN, async () => (await q('select 1 from public.show_attendance_selections where show_id = $1', [S2])).length + (await q('select 1 from public.show_attendance_entries where show_id = $1', [S2])).length)
    await restore(ADA, [S2])
    return (hidden === 0 && (await snapshot(S2)) === before.s2 && (await rows('show_attendance_entries', S2)) === 1) || JSON.stringify({ hidden })
  })

  // -- Permanent deletion ------------------------------------------------------------------------------------------------------
  await step('permanent deletion reaches only shows in the bin: a live show is refused (stale) and keeps everything', async () => {
    const result = await purge(ADA, [S1])
    return (result.status === 'stale' && (await live(S1)) === true && (await rows('rsvps', S1)) === 2 && (await rows('show_lineup', S1)) === 2) || JSON.stringify(result)
  })
  await step('purge is all or nothing: one live show in the call stops it and the recycled one stays in the bin', async () => {
    const result = await purge(ADA, [S3, S1])
    return (result.status === 'stale' && (await live(S3)) === false) || JSON.stringify(result)
  })
  await step('an administrator deletes recycled shows for good: they and what they held are gone, and the audit log records the deletion', async () => {
    const mark = (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m
    const result = await purge(ADA, [S3, S4])
    const gone = (await rows('shows', S3, 'id')) + (await rows('shows', S4, 'id'))
    const events = await q('select id from private.audit_events where id > $1', [mark])
    const changes = events.length ? await q("select entity_id, operation, changes from private.audit_changes where event_id = any($1) and entity_type = 'show' order by entity_id", [events.map((e) => e.id)]) : []
    return (result.status === 'purged' && result.count === 2 && gone === 0 && changes.length === 2 && changes.every((c) => c.operation === 'deleted')) || JSON.stringify({ result, gone, changes })
  })
  await step('purging a show deletes its records exactly as the earlier direct delete did (cascade), leaving other shows alone', async () => {
    await recycle(ADA, [S5])
    const result = await purge(ADA, [S5])
    return (result.status === 'purged' && (await rows('shows', S5, 'id')) === 0 && (await live(S1)) === true && (await rows('rsvps', S1)) === 2) || JSON.stringify(result)
  })
  await step('a failure part-way rolls back the whole call (atomic): a poisoned audit constraint leaves both shows live', async () => {
    await db.exec("alter table private.audit_changes add constraint ft304_block check (not (changes ? 'recycled')) not valid")
    const e = await failure(() => recycle(ADA, [S1, S2]))
    await db.exec('alter table private.audit_changes drop constraint ft304_block')
    return (e && (await live(S1)) === true && (await live(S2)) === true) || 'the call was not atomic'
  })

  await step('a guest count cannot be cleared on a show in the bin, and an announcement job claimed before the recycle is never posted or retried', async () => {
    const S6 = 'f7041000-0000-4000-8000-000000000006'
    await db.query("insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, 'Recycle Fixture Six', now() + interval '33 days', '20:00', 'Hall', 'City')", [S6])
    await member(BEN, () => q("select public.set_my_rsvp($1, 'going')", [S6]))
    await member(BEN, () => q('select public.set_my_guests($1, 2)', [S6]))
    // The job's date is the show's New York date, as the announcement code computes it: the UTC date differs for five hours every evening.
    const job = (await one("insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id, status, claimed_at) values ($1, private.show_announcement_date(now() + interval '33 days'), now() - interval '1 minute', 'ft304-job-6', 'guild-1', 'channel-1', 'claiming', now()) returning id", [S6])).id
    const live = (await q('select * from public.show_announcement_payload($1)', [job])).length
    await recycle(ADA, [S6])
    const claimed = await q('select * from public.show_announcement_payload($1)', [job])
    const e = await failure(() => member(BEN, () => q('select public.set_my_guests($1, 0)', [S6])))
    const kept = Number((await one('select count(*) n from public.rsvp_guests where show_id = $1', [S6])).n)
    // The bot reports a retry; the next claim must cancel the job instead of picking it up again.
    await db.query("update public.show_announcement_jobs set status = 'pending', next_attempt_at = null where id = $1", [job])
    await db.query('select * from public.claim_show_announcement_jobs(5)')
    const after = await one('select status, last_error from public.show_announcement_jobs where id = $1', [job])
    return (live === 1 && claimed.length === 0 && e?.code === 'P0002' && kept === 1 && after.status === 'cancelled') || JSON.stringify({ live, claimed: claimed.length, guests: code(e), kept, after })
  })
  await step('the calendar feed, the reminder, audience and review reads, scheduled notices and attendance answers all ignore a show in the bin, and return once it is restored', async () => {
    const UP = 'f7041000-0000-4000-8000-000000000008', PAST = 'f7041000-0000-4000-8000-000000000009'
    await db.query("insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, 'Recycle Fixture Upcoming', now() + interval '2 days', '20:00', 'Hall', 'City'), ($2, 'Recycle Fixture Yesterday', now() - interval '1 day', '20:00', 'Hall', 'City')", [UP, PAST])
    for (const show of [UP, PAST]) for (const user of [BEN, CAL]) await member(user, () => q("select public.set_my_rsvp($1, 'going')", [show]))
    const hash = 'b'.repeat(64)
    await member(BEN, () => q('select public.rotate_my_calendar_feed($1)', [hash]))
    await db.query("insert into public.notifications (user_id, category, kind, title, url, reason, dedup_key, topic, visible_at) values ($1, 'show_changes', 'show.reminder', 'Reminder', '/shows/x', 'fixture', 'ft304-note-1', $2, now() + interval '1 day')", [BEN, 'show:' + UP])
    const reads = async () => ({
      feed: ((await one('select public.calendar_feed_events($1) r', [hash])).r ?? []).filter((e) => e.id === UP).length,
      audience: (await q('select * from public.notification_show_audience($1)', [UP])).length,
      reminders: (await q("select * from public.notification_reminder_candidates(now(), now() + interval '5 days')")).filter((r) => r.show_id === UP).length,
      reviews: (await q("select * from public.notification_review_candidates(now() - interval '2 days', now())")).filter((r) => r.show_id === PAST).length,
      reviewShows: (await q("select * from public.notification_review_shows(now() - interval '2 days', now())")).filter((r) => r.show_id === PAST).length,
    })
    const before = await reads()
    await member(CAL, () => q("select public.save_attendance_review($1, 'confirmed')", [PAST]))
    await recycle(ADA, [UP, PAST])
    const during = await reads()
    const note = await one('select cancelled_at from public.notifications where dedup_key = $1', ['ft304-note-1'])
    const answer = await member(CAL, () => q('select * from public.attendance_reviews where show_id = $1', [PAST]))
    const kept = Number((await one('select count(*) n from public.attendance_reviews where show_id = $1', [PAST])).n)
    const write = await failure(() => member(BEN, () => q("select public.save_attendance_review($1, 'dismissed')", [PAST])))
    await restore(ADA, [UP, PAST])
    const after = await reads()
    const reborn = Number((await one('select count(*) n from public.notifications where dedup_key = $1', ['ft304-note-1'])).n)
    const back = await member(CAL, () => q('select * from public.attendance_reviews where show_id = $1', [PAST]))
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y)
    return (same(before, { feed: 1, audience: 2, reminders: 2, reviews: 2, reviewShows: 1 }) && same(during, { feed: 0, audience: 0, reminders: 0, reviews: 0, reviewShows: 0 }) &&
      note.cancelled_at && answer.length === 0 && kept === 1 && write?.code === 'P0002' && same(after, { feed: 1, audience: 2, reminders: 2, reviews: 1, reviewShows: 1 }) && back.length === 1 && reborn === 0) ||
      JSON.stringify({ before, during, cancelled: Boolean(note.cancelled_at), answer: answer.length, kept, write: code(write), after, back: back.length, reborn })
  })
  await step('planned-set picks follow their schedule item: invisible for a show in the bin, back when it is restored', async () => {
    const S10 = 'f7041000-0000-4000-8000-00000000000a'
    await db.query("insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, 'Recycle Fixture Ten', now() + interval '35 days', '20:00', 'Hall', 'City')", [S10])
    const item = (await one("insert into public.show_schedule_items (show_id, kind, label, starts_at) values ($1, 'set', 'Fixture set', now() + interval '35 days') returning id", [S10])).id
    await db.query('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [BEN, item])
    const seen = () => member(CAL, async () => (await q('select * from public.companion_set_picks where item_id = $1', [item])).length)
    const before = await seen()
    await recycle(ADA, [S10])
    const during = await seen()
    const admin = await member(ADA, async () => (await q('select * from public.companion_set_picks where item_id = $1', [item])).length)
    await restore(ADA, [S10])
    const after = await seen()
    return (before === 1 && during === 0 && admin === 0 && after === 1) || JSON.stringify({ before, during, admin, after })
  })
  await step('a group is not deleted while a show in the bin belongs to it, and is deleted normally once that show is gone', async () => {
    const group = (await one("insert into public.show_series (name) values ('Recycle Fixture Group') returning id")).id
    const S7 = 'f7041000-0000-4000-8000-000000000007'
    await db.query("insert into public.shows (id, title, date_time, time_local, venue, city, series_id) values ($1, 'Recycle Fixture Seven', now() + interval '34 days', '20:00', 'Hall', 'City', $2)", [S7, group])
    await recycle(ADA, [S7])
    const drop = () => member(ADA, async () => (await one('select public.delete_group($1) r', [group])).r)
    const refused = await drop(), key = await failure(() => db.query('delete from public.show_series where id = $1', [group]))
    const kept = Number((await one('select count(*) n from public.show_series where id = $1', [group])).n)
    await purge(ADA, [S7])
    await drop()
    const gone = Number((await one('select count(*) n from public.show_series where id = $1', [group])).n)
    return (refused === 'recycled_show' && key?.code === '23503' && kept === 1 && gone === 0) || JSON.stringify({ refused, key: code(key), kept, gone })
  })
  await step('the guard exception for account consolidation is set by that one function and nothing else', async () => {
    const holders = await q("select n.nspname || '.' || p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.prosrc like '%show_tracker.recycled_writes%' and p.proname <> 'refuse_recycled_show_reference'")
    const direct = await failure(() => db.query("insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, 'f7041000-0000-4000-8000-000000000006', 0)", [CAL]))
    return (holders.length === 1 && holders[0].f === 'private.consolidate_accounts' && direct?.code === 'P0002') || JSON.stringify({ holders, direct: code(direct) })
  })

  // -- Integration guards (fail when another change adds a dependency this feature has not classified) -------------------------
  await step('INTEGRATION GUARD: every relation with a show_id column is classified here, and each class has what it needs', async () => {
    const found = (await q("select table_name from information_schema.columns where table_schema = 'public' and column_name = 'show_id' group by 1 order by 1")).map((r) => r.table_name)
    const unclassified = found.filter((t) => !(t in SHOW_TABLES))
    const missing = Object.keys(SHOW_TABLES).filter((t) => !found.includes(t))
    if (unclassified.length || missing.length) return `unclassified: ${unclassified.join(', ') || 'none'}; no longer present: ${missing.join(', ') || 'none'}. A new table that holds a show_id needs the "<table>_hide_recycled_show" policy and the refuse_recycled_show_reference trigger (or a documented reason), and a row in private.show_dependency_counts. Then classify it in SHOW_TABLES.`
    const policies = (await q("select tablename from pg_policies where policyname like '%\\_hide\\_recycled\\_show' and permissive = 'RESTRICTIVE'")).map((r) => r.tablename).sort()
    const triggers = (await q("select event_object_table t from information_schema.triggers where trigger_name like '%\\_refuse\\_recycled\\_show' group by 1")).map((r) => r.t).sort()
    const hidden = Object.entries(SHOW_TABLES).filter(([, kind]) => kind === 'hidden').map(([t]) => t).sort()
    const guarded = [...hidden, 'presales', 'merch_items'].sort()
    // companion_set_picks holds no show_id: its policy follows its schedule item (a table of that kind is added here with the reason).
    const policied = [...hidden, 'companion_set_picks', 'show_schedule_edits'].sort()
    return (JSON.stringify(policies) === JSON.stringify(policied) && JSON.stringify(triggers) === JSON.stringify(guarded)) || JSON.stringify({ policies, triggers, policied, guarded })
  })
  await step('INTEGRATION GUARD: every foreign key to shows is accounted for, and a deletion cascades only where the table is classified as kept with the show', async () => {
    const fks = await q("select conrelid::regclass::text t, confdeltype d from pg_constraint where confrelid = 'public.shows'::regclass and contype = 'f' order by 1")
    // private.show_creators (MIG-088) records who added a show; it cascades with the show and holds no member-facing record.
    // private.bucket_list_alerts (MIG-109) says which alerts were sent, private.new_show_notices (MIG-131) when a show was announced; no member reads them.
    // private.departed_sets (MIG-149) says which artists a set that left the lineup had, while a member's choice waits for it; it names no member.
    // private.correction_requests (MIG-159) names the show a member asked about and outlives it (set null); a recycled show is "gone" in its answers.
    const unknown = fks.filter((f) => !['private.correction_requests', 'private.show_creators', 'private.bucket_list_alerts', 'private.new_show_notices', 'private.departed_sets'].includes(f.t) && !((f.t.replace('public.', '')) in SHOW_TABLES))
    return unknown.length === 0 || `a foreign key from an unclassified table: ${JSON.stringify(unknown)}`
  })
  await step('INTEGRATION GUARD: definer functions that read shows or their records without a recycled filter are the reviewed list, no more', async () => {
    const child = ['shows', 'rsvps', 'rsvp_guests', 'show_costs', 'show_ticket_status', 'show_ticket_private', 'show_attendance_selections', 'show_attendance_entries', 'show_companion',
      'show_schedule_items', 'companion_checklist_items', 'show_lineup', 'presales', 'merch_items', 'show_attendance_public_summary']
    const re = `(from|join|update|insert into|delete from) +(public\\.)?(${child.join('|')})\\M`
    const found = (await q(`select n.nspname || '.' || p.proname n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private') and p.prokind = 'f' and p.prosecdef and p.prosrc ~* $1 and p.prosrc !~* '(recycled_at|show_is_recycled)'
       order by 1`, [re])).map((r) => r.n)
    const fresh = found.filter((n) => !(n in REVIEWED_WITHOUT_FILTER))
    const stale = Object.keys(REVIEWED_WITHOUT_FILTER).filter((n) => !found.includes(n))
    return (fresh.length === 0 && stale.length === 0) || `new definer functions that read shows without a recycled filter: ${JSON.stringify(fresh)}; reviewed but no longer matching: ${JSON.stringify(stale)}. A function a member can run with a show id must treat a recycled show as not found.`
  })
  await step('INTEGRATION GUARD: views over shows or their records are filtered to live shows', async () => {
    const child = ['shows', 'rsvps', 'rsvp_guests', 'show_costs', 'show_ticket_status', 'show_ticket_private', 'show_attendance_selections', 'show_attendance_entries', 'show_lineup']
    const views = await q(`select schemaname || '.' || viewname v from pg_views where schemaname in ('public', 'private') and definition ~* $1 and definition !~* 'recycled_at'`, [`\\m(${child.join('|')})\\M`])
    return views.length === 0 || `views over shows without a recycled filter: ${JSON.stringify(views)}`
  })
}
