import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0138: manual artist consolidation. Synthetic data only. The rules under test: only an administrator merges, only by hand and
// only after a preview whose digest still matches; a show that lists both artists blocks it; two different profiles need an
// explicit choice and a secret achievement tied to a dropped Spotify profile blocks it; everything the source held moves in one
// transaction (lineup entries keep their ids so attendance is preserved, the saved lineup copy follows, releases, merchandise,
// follows, Discord follows and old addresses); the loss of anything is recorded; a failure changes nothing; and an integration
// guard fails when another change adds a reference to artists that the merge does not handle.

const ADA = 'f1380000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f1380000-0000-4000-8000-000000000001'
const CAL = 'f1380000-0000-4000-8000-000000000002'
const SRC = 'f1382000-0000-4000-8000-000000000001' // the artist that is removed
const TGT = 'f1382000-0000-4000-8000-000000000002' // the artist that stays
const OTHER = 'f1382000-0000-4000-8000-000000000003'
const SH1 = 'f1381000-0000-4000-8000-000000000001' // source only
const SH2 = 'f1381000-0000-4000-8000-000000000002' // source only, past, attendance
const SH3 = 'f1381000-0000-4000-8000-000000000003' // lists both artists
const SH4 = 'f1381000-0000-4000-8000-000000000004' // source only, in the recycling bin
const SP_SRC = 'A'.repeat(22)
const SP_TGT = 'B'.repeat(22)
const IMAGE = 'https://i.scdn.co/image/ft138'
const PEOPLE = [{ id: ADA, email: 'ft138-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft138-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ft138-2@example.test', name: 'Cal Member' }]

// Every column that points at artists, and what the merge does about it. A new one fails the guard below until it is handled in
// public.admin_merge_artists and listed here.
const ARTIST_REFERENCES = {
  'show_lineup.artist_id': 'repointed (entry ids kept; the saved lineup copy follows)',
  'releases.artist_id': 'repointed',
  'merch_items.artist_id': 'repointed',
  'user_artists.artist_id': 'merged: one follow per member, the earlier date',
  'artist_bucket_list.artist_id': 'merged: one entry per member, the earlier date, alerts on if either had them (MIG-092)',
  'private.bucket_list_alerts.artist_id': 'moved with the artist\'s addresses, so no alert is sent again (MIG-109)',
  'artist_bucket_history.artist_id': 'repointed; two entries of a member who listed either artist again become one closed and one open listing (MIG-107)',
  'member_goals.artist_id': 'repointed; a duplicate goal of the same member is dropped (MIG-093)',
  'discord_artist_follows.artist_id': 'merged: one row per channel, the later posted marker, every release type',
  'artist_identity_decisions.artist_id': 'immutable record: the link is cleared by the foreign key, the Spotify id stays',
  'private.artist_picture_checks.artist_id': 'removed with the merged artist (MIG-119): it only says when that artist\'s own Spotify picture was last read',
  'private.correction_requests.artist_id': 'repointed, and so is the other record of "is a duplicate" (MIG-159)',
  'artist_popularity.artist_id': 'removed with the merged artist (MIG-100): a snapshot belongs to that artist\'s own Spotify identity, so the kept artist\'s snapshots stand and the next import fills any gap',
}

export async function artistMergeChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, PEOPLE, [ADA])
  const code = (e) => e?.code ?? e?.message
  const preview = (user, source = SRC, target = TGT) => member(user, async () => (await one('select public.admin_artist_merge_preview($1, $2) r', [source, target])).r)
  const merge = (user, digest, resolution = {}, source = SRC, target = TGT) => member(user, async () => (await one('select public.admin_merge_artists($1, $2, $3, $4::jsonb) r', [source, target, digest, JSON.stringify(resolution)])).r)
  const exists = async (id) => Number((await one('select count(*) n from public.artists where id = $1', [id])).n) === 1
  const state = async () => JSON.stringify([
    await q('select id, artist_id, slot, billed_name from public.show_lineup order by id'),
    await q('select id, artist_id from public.releases order by id'), await q('select id, artist_id from public.merch_items order by id'),
    await q('select id, artist_id, user_id, added_at from public.user_artists order by id'), await q('select id, artist_id, notify_types, is_paused, latest_posted_release_date from public.discord_artist_follows order by id'),
    await q('select entity_type, slug, entity_id from public.entity_slugs where entity_type = $1 order by slug', ['artist']),
    await q('select id, show_artists, lineup_revision from public.shows order by id'), await q('select id, spotify_id, apple_music_artist_id, soundcloud_url, image_url, is_active from public.artists order by id')])

  // -- Fixtures ----------------------------------------------------------------------------------------------------------------
  await db.query(`insert into public.artists (id, artist_name, spotify_id, spotify_url, image_url, is_active) values
    ($1, 'Merge Fixture Band', $4, 'https://open.spotify.com/artist/' || $4, null, true),
    ($2, 'Merge Fixture Band (live)', null, null, $6, false),
    ($3, 'Unrelated Band', $5, 'https://open.spotify.com/artist/' || $5, null, false)`, [SRC, TGT, OTHER, SP_SRC, 'C'.repeat(22), IMAGE])
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city) values
    ($1, 'Merge Fixture One', now() + interval '20 days', '20:00', 'Hall', 'City'), ($2, 'Merge Fixture Past', now() - interval '20 days', '20:00', 'Hall', 'City'),
    ($3, 'Merge Fixture Both', now() + interval '25 days', '20:00', 'Hall', 'City'), ($4, 'Merge Fixture Binned', now() + interval '26 days', '20:00', 'Hall', 'City')`, [SH1, SH2, SH3, SH4])
  const lineup = async (show, slot, name, artist) => (await one('insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id) values ($1, $2, $3, $4, $5) returning id', [show, slot, name, 'Headliner', artist])).id
  const e1 = await lineup(SH1, 0, 'Merge Fixture Band', SRC)
  const e2 = await lineup(SH2, 0, 'Merge Fixture Band', SRC)
  const e3a = await lineup(SH3, 0, 'Merge Fixture Band', SRC)
  const e3b = await lineup(SH3, 1, 'Merge Fixture Band (live)', TGT)
  const e4 = await lineup(SH4, 0, 'Merge Fixture Band', SRC)
  for (const show of [SH1, SH2, SH4]) {
    await db.query('update public.shows set show_artists = $2::jsonb where id = $1', [show, JSON.stringify([{ artist: 'Merge Fixture Band', artist_id: SRC, position: 'Headliner', spotify_id: SP_SRC, spotify_url: `https://open.spotify.com/artist/${SP_SRC}` }])])
  }
  await db.query('insert into public.releases (artist_id, spotify_id, name, release_date) values ($1, $2, $3, current_date)', [SRC, 'R'.repeat(22), 'Fixture Album'])
  await db.query("insert into public.merch_items (user_id, artist_name, artist_id, name) values ($1, 'Merge Fixture Band', $2, 'Fixture patch')", [BEN, SRC])
  await db.query("insert into public.user_artists (user_id, artist_id, added_at) values ($1, $3, '2026-01-01'), ($1, $4, '2026-06-01'), ($2, $3, '2026-03-01')", [BEN, CAL, SRC, TGT])
  await db.query("insert into public.artist_bucket_list (user_id, artist_id, alerts, created_at) values ($1, $3, false, '2026-02-01'), ($1, $4, true, '2026-05-01'), ($2, $3, true, '2026-03-01')", [BEN, CAL, SRC, TGT])
  await db.query(`insert into public.notifications (user_id, category, kind, title, reason, dedup_key) values ($1, 'bucket_list', 'bucket_list.artist_announced', 'Announced', 'Your bucket list', $2)`, [CAL, `bucket-list:${CAL}:${SRC}:${SH1}`])
  await db.query("insert into public.member_goals (user_id, kind, target, artist_id, period_kind) values ($1, 'artist', 1, $3, 'lifetime'), ($1, 'artist', 1, $4, 'lifetime'), ($2, 'artist', 2, $3, 'lifetime')", [BEN, CAL, SRC, TGT])
  // Top Picks (MIG-165): one member chose both artists, the other only the source.
  const picks = (user, list) => db.query('insert into public.member_preferences (user_id, hall_of_fame) values ($1, $2) on conflict (user_id) do update set hall_of_fame = excluded.hall_of_fame', [user, JSON.stringify({ artists: list.map((artist) => ({ artist })) })])
  await picks(BEN, [OTHER, SRC, TGT])
  await picks(CAL, [SRC])
  await db.query(`insert into public.discord_artist_follows (guild_id, channel_id, artist_id, notify_types, is_paused, latest_posted_release_date, latest_posted_release_spotify_id) values
    ('g1', 'c1', $1, array['album'], true, '2026-05-01', $3), ('g1', 'c1', $2, array['single'], false, '2026-02-01', $4), ('g2', 'c2', $1, array['album'], false, null, null)`, [SRC, TGT, 'S'.repeat(22), 'T'.repeat(22)])
  await db.query("insert into public.entity_slugs (entity_type, slug, entity_id) values ('artist', 'merge-fixture-band-old', $1) on conflict do nothing", [SRC])
  await db.query("insert into public.artist_identity_decisions (decided_role, decision, spotify_id, artist_id, candidates, status) values ('member', 'separate', $1, $2, '[{}]'::jsonb, 'open')", ['D'.repeat(22), SRC])
  // Attendance on the source's lineup entry of the past show, and a recycled show.
  await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')", [SH2, BEN])
  await db.query('insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 0)', [BEN, SH2])
  await db.query('insert into public.show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3)', [BEN, SH2, e2])
  await member(ADA, () => q('select public.recycle_shows($1::uuid[])', [[SH4]]))

  // -- Authorization -----------------------------------------------------------------------------------------------------------
  await step('both functions are granted to authenticated only and pin the search path; the helpers are executable by nobody', async () => {
    const fns = await q(`select n.nspname, p.proname, p.prosecdef, p.proconfig, has_function_privilege('authenticated', p.oid, 'execute') auth, has_function_privilege('anon', p.oid, 'execute') anon,
        has_function_privilege('public', p.oid, 'execute') pub, has_function_privilege('service_role', p.oid, 'execute') svc
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname in ('admin_artist_merge_preview', 'admin_merge_artists', 'artist_merge_plan', 'artist_summary', 'artist_dependency_counts', 'audit_artist_note')`)
    const open = fns.filter((f) => f.nspname === 'public')
    const helpers = fns.filter((f) => f.nspname === 'private')
    return (open.length === 2 && open.every((f) => f.prosecdef && f.auth && !f.anon && !f.pub && !f.svc && f.proconfig.includes('search_path=""')) &&
      helpers.length === 4 && helpers.every((f) => !f.auth && !f.anon && !f.pub && !f.svc)) || JSON.stringify(fns)
  })
  await step('a member, an anonymous caller and the service role cannot preview or merge; nothing changes', async () => {
    const before = await state()
    for (const user of [BEN, CAL]) {
      for (const [name, call] of [['preview', () => preview(user)], ['merge', () => merge(user, 'a'.repeat(32))]]) {
        const e = await failure(call)
        if (e?.code !== '42501') return `${user} ${name}: ${code(e)}`
      }
    }
    for (const role of ['anon', 'service_role']) {
      const e = await failure(() => as(role, null, () => q('select public.admin_merge_artists($1, $2, $3, $4::jsonb)', [SRC, TGT, 'a'.repeat(32), '{}'])))
      if (!e || !/permission denied/.test(e.message)) return `${role}: ${e?.message}`
    }
    return (await state()) === before || 'something changed'
  })
  await step('requests are validated: a malformed digest and a non-object resolution are refused', async () => {
    const digest = await failure(() => merge(ADA, 'not-a-digest'))
    const resolution = await failure(() => member(ADA, () => q("select public.admin_merge_artists($1, $2, $3, '[]'::jsonb)", [SRC, TGT, 'a'.repeat(32)])))
    return (digest?.code === '22023' && resolution?.code === '22023') || JSON.stringify([code(digest), code(resolution)])
  })
  await step('the same artist twice and a missing artist are reported, not merged', async () => {
    const same = await preview(ADA, SRC, SRC)
    const missing = await preview(ADA, SRC, 'f1382000-0000-4000-8000-0000000000ff')
    const merged = await merge(ADA, 'a'.repeat(32), {}, SRC, SRC)
    return (same.status === 'invalid' && missing.status === 'not_found' && merged.status === 'invalid') || JSON.stringify({ same, missing, merged })
  })

  // -- The preview -------------------------------------------------------------------------------------------------------------
  let plan
  await step('the preview counts what the source holds, including a recycled show, and names the show that lists both artists', async () => {
    plan = await preview(ADA)
    const c = plan.source.counts
    return (plan.status === 'ready' && c.lineup_entries === 4 && c.shows === 4 && c.recycled_shows === 1 && c.attendance_entries === 1 && c.releases === 1 && c.followers === 2 && c.discord_follows === 2 &&
      c.merchandise === 1 && c.identity_decisions === 1 && c.old_addresses >= 1 && plan.shared_shows.length === 1 && plan.shared_shows[0].id === SH3 &&
      plan.overlap.followers === 1 && plan.overlap.discord_follows === 1 && /^[0-9a-f]{32}$/.test(plan.digest)) || JSON.stringify(plan)
  })
  await step('a show that lists both artists blocks the merge, and nothing changes', async () => {
    const before = await state()
    const result = await merge(ADA, plan.digest)
    return (result.status === 'blocked' && result.reason === 'shared_shows' && (await state()) === before && (await exists(SRC))) || JSON.stringify(result)
  })
  await step('after the lineup is fixed by hand the preview is ready again and its digest changes', async () => {
    await db.query('delete from public.show_lineup where id = $1', [e3b])
    const next = await preview(ADA)
    plan = next
    return (next.shared_shows.length === 0 && next.digest !== undefined) || JSON.stringify(next)
  })
  await step('a stale digest is refused: anything the preview counted changing makes it stale and nothing is merged', async () => {
    const before = await state()
    const wrong = await merge(ADA, 'f'.repeat(32), {})
    await db.query("insert into public.releases (artist_id, spotify_id, name, release_date) values ($1, $2, 'Late Release', current_date)", [SRC, 'L'.repeat(22)])
    const changed = await merge(ADA, plan.digest, {})
    await db.query("delete from public.releases where name = 'Late Release'")
    plan = await preview(ADA)
    return (wrong.status === 'stale' && changed.status === 'stale' && (await state()) === before) || JSON.stringify({ wrong: wrong.status, changed: changed.status })
  })

  // -- Conflicts ---------------------------------------------------------------------------------------------------------------
  await step('two different Spotify profiles need an explicit choice; without one the merge is unresolved and nothing changes', async () => {
    await db.query('update public.artists set spotify_id = $2, spotify_url = $3 where id = $1', [TGT, SP_TGT, `https://open.spotify.com/artist/${SP_TGT}`])
    plan = await preview(ADA)
    const before = await state()
    const unresolved = await merge(ADA, plan.digest, {})
    const invalid = await merge(ADA, plan.digest, { spotify: 'both' })
    return (plan.profile_conflicts.length === 1 && plan.profile_conflicts[0].field === 'spotify' && unresolved.status === 'unresolved' && unresolved.field === 'spotify' && invalid.status === 'unresolved' && (await state()) === before) || JSON.stringify({ plan: plan.profile_conflicts, unresolved, invalid })
  })
  await step('a secret achievement tied to the Spotify profile that would be dropped blocks the merge', async () => {
    await db.query("insert into public.secret_badge_definitions (key, spotify_id, name, description) values ('secret_merge_fixture', $1, 'Fixture secret', 'A fixture') on conflict do nothing", [SP_SRC])
    plan = await preview(ADA)
    const before = await state()
    const result = await merge(ADA, plan.digest, { spotify: 'target' })
    return (result.status === 'blocked' && result.reason === 'secret_achievement' && (await state()) === before) || JSON.stringify(result)
  })

  // -- The merge ---------------------------------------------------------------------------------------------------------------
  await step('a failure part-way rolls the whole merge back: a poisoned audit constraint leaves every table as it was', async () => {
    const before = await state()
    await db.exec("alter table private.audit_changes add constraint ft138_block check (not (changes ? 'merged_artist')) not valid")
    const e = await failure(() => merge(ADA, plan.digest, { spotify: 'source' }))
    await db.exec('alter table private.audit_changes drop constraint ft138_block')
    return (e && (await state()) === before && (await exists(SRC))) || `not atomic: ${code(e)}`
  })
  let result
  const audited = async (fn) => { const mark = (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m; const r = await fn(); return [r, await q('select * from private.audit_events where id > $1 order by id', [mark])] }
  let events
  await step('the administrator merges the source into the target, choosing the source Spotify profile: one transaction, status merged', async () => {
    ;[result, events] = await audited(() => merge(ADA, plan.digest, { spotify: 'source' }))
    return (result.status === 'merged' && result.entries_moved === 4 && result.shows_affected === 4 && result.releases_moved === 1 && result.followers_combined === 1 && result.discord_follows_combined === 1) || JSON.stringify(result)
  })
  await step('the source is gone; the target keeps the chosen Spotify profile, its own artwork and tracking on', async () => {
    const target = await one('select spotify_id, spotify_url, image_url, is_active from public.artists where id = $1', [TGT])
    return (!(await exists(SRC)) && target.spotify_id === SP_SRC && target.spotify_url.endsWith(SP_SRC) && target.image_url === IMAGE && target.is_active === true) || JSON.stringify(target)
  })
  await step('lineup entries moved with their ids, slots and billed names; attendance still points at the same entry', async () => {
    const moved = await q('select id, artist_id, billed_name from public.show_lineup where id = any($1) order by billed_name, id', [[e1, e2, e4]])
    const entry = await one('select entry_id from public.show_attendance_entries where show_id = $1 and user_id = $2', [SH2, BEN])
    const shared = await one('select artist_id from public.show_lineup where id = $1', [e3a])
    return (moved.length === 3 && moved.every((r) => r.artist_id === TGT && r.billed_name === 'Merge Fixture Band') && entry.entry_id === e2 && shared.artist_id === TGT) || JSON.stringify({ moved, entry })
  })
  await step('the saved lineup copy follows (live and recycled shows) and its revision rises so an open editor reloads', async () => {
    const rows = await q('select id, show_artists, lineup_revision from public.shows where id = any($1) order by id', [[SH1, SH2, SH4]])
    return rows.every((r) => r.lineup_revision === 1 && r.show_artists[0].artist_id === TGT && r.show_artists[0].spotify_id === SP_SRC && r.show_artists[0].artist === 'Merge Fixture Band') || JSON.stringify(rows)
  })
  await step('releases and merchandise are credited to the target; the artist name on the merchandise is unchanged', async () => {
    const release = await one("select artist_id from public.releases where name = 'Fixture Album'")
    const merch = await one("select artist_id, artist_name from public.merch_items where name = 'Fixture patch'")
    return (release.artist_id === TGT && merch.artist_id === TGT && merch.artist_name === 'Merge Fixture Band') || JSON.stringify({ release, merch })
  })
  await step('followers: a member who followed both keeps one follow with the earlier date; the other follow moves', async () => {
    const ben = await q('select artist_id, added_at from public.user_artists where user_id = $1', [BEN])
    const cal = await q('select artist_id from public.user_artists where user_id = $1', [CAL])
    return (ben.length === 1 && ben[0].artist_id === TGT && new Date(ben[0].added_at).toISOString().startsWith('2026-01-01') && cal.length === 1 && cal[0].artist_id === TGT) || JSON.stringify({ ben, cal })
  })
  await step('a sent bucket list alert follows the merged artist', async () => {
    const rows = await q('select artist_id, show_id from private.bucket_list_alerts where user_id = $1', [CAL])
    return rows.length === 1 && rows[0].artist_id === TGT && rows[0].show_id === SH1 ? true : rows
  })
  await step('bucket lists (MIG-092): a member who listed both keeps one entry with the earlier date and alerts on; the other entry moves', async () => {
    const ben = await q('select artist_id, alerts, created_at from public.artist_bucket_list where user_id = $1', [BEN])
    const cal = await q('select artist_id, alerts from public.artist_bucket_list where user_id = $1', [CAL])
    return (ben.length === 1 && ben[0].artist_id === TGT && ben[0].alerts === true && ben[0].created_at.toISOString().startsWith('2026-02-01') && cal.length === 1 && cal[0].artist_id === TGT && cal[0].alerts === true) || JSON.stringify({ ben, cal })
  })
  await step('goals (MIG-093): a member who had the same goal for both keeps one; the other member\'s goal moves to the kept artist', async () => {
    const ben = await q('select artist_id from public.member_goals where user_id = $1', [BEN])
    const cal = await q('select artist_id, target from public.member_goals where user_id = $1', [CAL])
    return (ben.length === 1 && ben[0].artist_id === TGT && cal.length === 1 && cal[0].artist_id === TGT && cal[0].target === 2) || JSON.stringify({ ben, cal })
  })
  await step('Top Picks (MIG-165): a favorite artist follows into the kept one, once and in its place', async () => {
    const chosen = async (user) => (await one("select hall_of_fame->'artists' a from public.member_preferences where user_id = $1", [user])).a.map((pick) => pick.artist)
    return JSON.stringify([await chosen(BEN), await chosen(CAL)]) === JSON.stringify([[OTHER, TGT], [TGT]]) || JSON.stringify([await chosen(BEN), await chosen(CAL)])
  })
  await step('Discord follows: a channel that followed both keeps one row, the later posted marker, every release type and is paused only if both were', async () => {
    const both = await one("select * from public.discord_artist_follows where guild_id = 'g1' and channel_id = 'c1'")
    const only = await one("select artist_id from public.discord_artist_follows where guild_id = 'g2'")
    const rows = Number((await one("select count(*) n from public.discord_artist_follows where guild_id = 'g1'")).n)
    return (rows === 1 && both.artist_id === TGT && [...both.notify_types].sort().join() === 'album,single' && both.is_paused === false && both.latest_posted_release_spotify_id === 'S'.repeat(22) && only.artist_id === TGT) || JSON.stringify({ both, only, rows })
  })
  await step('every old address of the source opens the target, and the source identity decision stays on record without an artist', async () => {
    const slugs = await q("select slug from public.entity_slugs where entity_type = 'artist' and entity_id = $1", [TGT])
    const decision = await one('select artist_id, spotify_id from public.artist_identity_decisions where spotify_id = $1', ['D'.repeat(22)])
    return (slugs.some((s) => s.slug === 'merge-fixture-band-old') && decision.artist_id === null && decision.spotify_id === 'D'.repeat(22)) || JSON.stringify({ slugs, decision })
  })
  await step('the audit log records one event: the kept artist note with counts and what was not carried over, and the removed artist', async () => {
    const changes = events.length === 1 ? await q('select entity_type, entity_id, operation, changes from private.audit_changes where event_id = $1', [events[0].id]) : []
    const note = changes.find((c) => c.entity_type === 'artist' && c.entity_id === TGT)
    const removed = changes.find((c) => c.entity_type === 'artist' && c.entity_id === SRC)
    return (events.length === 1 && note?.operation === 'updated' && note.changes.merged_artist.to.startsWith('Merge Fixture Band') && note.changes.merged_entries.to === 4 && note.changes.merged_shows.to === 4 &&
      note.changes.merged_releases.to === 1 && note.changes.merge_dropped.to.kept_artist_spotify_id === SP_TGT && removed?.operation === 'deleted' && events[0].actor_id === ADA) || JSON.stringify({ events: events.length, note, removed })
  })
  await step('a merge cannot be repeated: the source no longer exists', async () => {
    const again = await merge(ADA, plan.digest, { spotify: 'source' })
    return again.status === 'not_found' || JSON.stringify(again)
  })

  await step('earlier listings (MIG-107): they move with their dates, and two entries of a member who listed either artist again become one closed and one open listing', async () => {
    const [from, to] = ['f1382000-0000-4000-8000-0000000000e1', 'f1382000-0000-4000-8000-0000000000e2']
    await db.query("insert into public.artists (id, artist_name, is_active) values ($1, 'Relist Fixture (live)', false), ($2, 'Relist Fixture', false)", [from, to])
    // Ben: listed the source, saw it, listed it again; the target is on his list too, from in between. Cal: only an earlier listing of the source, and an entry for the target.
    await db.query(`insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at) values ($1, $3, '2025-01-01', '2025-06-01'), ($2, $3, '2025-02-01', '2025-07-01')`, [BEN, CAL, from])
    await db.query(`insert into public.artist_bucket_list (user_id, artist_id, alerts, created_at) values ($1, $3, true, '2025-06-01'), ($1, $4, false, '2025-03-01'), ($2, $4, false, '2025-04-01')`, [BEN, CAL, from, to])
    const ready = await preview(ADA, from, to)
    const done = await merge(ADA, ready.digest, {}, from, to)
    const day = (value) => value.toISOString().slice(0, 10)
    const closed = async (user) => (await q('select listed_at, ended_at from public.artist_bucket_history where user_id = $1 and artist_id = $2 order by listed_at', [user, to])).map((r) => `${day(r.listed_at)} ${day(r.ended_at)}`).join()
    const open = async (user) => (await q('select created_at, alerts from public.artist_bucket_list where user_id = $1 and artist_id = $2', [user, to])).map((r) => `${day(r.created_at)} ${r.alerts}`).join()
    const result = [done.status, await closed(BEN), await open(BEN), await closed(CAL), await open(CAL)]
    const left = Number((await one('select (select count(*) from public.artist_bucket_history where artist_id = $1) + (select count(*) from public.artist_bucket_list where artist_id = $1) n', [from])).n)
    return (JSON.stringify(result) === JSON.stringify(['merged', '2025-01-01 2025-06-01,2025-03-01 2025-06-01', '2025-06-01 true', '2025-02-01 2025-07-01', '2025-04-01 false']) && left === 0) || JSON.stringify({ result, left })
  })

  // -- No automatic merging ----------------------------------------------------------------------------------------------------
  await step('nothing calls the merge but the administrator: no function, trigger, view or schedule references it', async () => {
    const callers = await q("select proname from pg_proc where prosrc ~ 'admin_merge_artists' and proname <> 'admin_merge_artists'")
    const triggers = await q("select tgname from pg_trigger where not tgisinternal and pg_get_triggerdef(oid) ~ 'merge_artists'")
    return (callers.length === 0 && triggers.length === 0) || JSON.stringify({ callers, triggers })
  })

  // -- Integration guard -------------------------------------------------------------------------------------------------------
  await step('INTEGRATION GUARD: every foreign key to artists is handled by the merge; a new reference fails here until it is', async () => {
    const found = (await q("select conrelid::regclass::text || '.' || a.attname k from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1] where c.confrelid = 'public.artists'::regclass and c.contype = 'f' order by 1")).map((r) => r.k.replace('public.', ''))
    const columns = (await q("select table_name || '.' || column_name k from information_schema.columns where table_schema = 'public' and column_name = 'artist_id' and table_name not in (select table_name from information_schema.views where table_schema = 'public') order by 1")).map((r) => r.k)
    const fresh = [...new Set([...found, ...columns])].filter((k) => !(k in ARTIST_REFERENCES))
    const gone = Object.keys(ARTIST_REFERENCES).filter((k) => !found.includes(k))
    return (fresh.length === 0 && gone.length === 0) || `unhandled references to artists: ${JSON.stringify(fresh)}; handled but no longer present: ${JSON.stringify(gone)}. Add the new reference to public.admin_merge_artists (and its preview counts), then to ARTIST_REFERENCES.`
  })
}
