import { dbSession } from '../../helpers/database/db-session.mjs'
// Show and Venue Management inside the canonical database suite (MIG-052): venue aliases and their ambiguity rules, the
// duplicate suggestions, controlled venue consolidation (stale preview, atomic rollback, slug history, audit), the Show
// and Venue Management directories and the Data Management overview. All data is synthetic.

const ADMIN = 'a2200000-0000-4000-8000-0000000000ad'
const MEMBER = 'a2200000-0000-4000-8000-0000000000b1'

function helpers(db) {
  const { q, one, as, failure } = dbSession(db)
  return {
    q, one, as, failure,
    admin: (fn) => as('authenticated', ADMIN, fn),
    member: (fn) => as('authenticated', MEMBER, fn),
  }
}

async function seedPeople(db) {
  const make = async (id, email, token, name) => {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [email, token])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, email, JSON.stringify({ invite_token: token, display_name: name })])
  }
  await make(ADMIN, 'm22admin@example.test', 'm22a', 'Ada Admin')
  await make(MEMBER, 'm22member@example.test', 'm22m', 'Mia Member')
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])
}

export async function showAndVenueManagementChecks(db, ok) {
  const { q, one, as, failure, admin, member } = helpers(db)
  await seedPeople(db)

  const venue = async (name, city, address = null) => (await one('insert into venues(name, city, address) values ($1, $2, $3) returning id', [name, city, address])).id
  const lantern = await venue('The Lanternworks', 'Cambridge')
  const lantern2 = await venue('Lanternworks', 'Cambridge')
  const lanternBoston = await venue('The Lanternworks', 'Boston')
  const meridian = await venue('Meridian', 'Boston')
  const meridianBoston = await venue('Meridian Boston', 'Boston')
  const harborview = await venue('Harborview Rock Club', 'Boston', '12 Harbor Way')
  const harborview2 = await venue('Harborview', 'Boston', '12 Harbor Way.')
  const empty = await venue('Empty Room', 'Somerville')

  const artist = async (name, extra = {}) => (await one('insert into artists(artist_name, spotify_id, is_active) values ($1, $2, $3) returning id',
    [name, extra.spotify ?? null, extra.tracked ?? false])).id
  const daily = await artist('Morning Loaf', { spotify: 'MORNINGLOAF00000000001', tracked: true })
  const stellan = await artist('Stellan')
  const dup1 = await artist('Same Name')
  await artist('Same  name') // the second record of a same-name pair
  const unused = await artist('Nobody Booked')

  const group = (await one("insert into show_series(name, type) values ('Vanishing Point Tour', 'tour') returning id")).id
  const emptyGroup = (await one("insert into show_series(name, type) values ('Empty Group', 'other') returning id")).id

  const show = async (title, date, venueId, venueText, city, { poster = null, series = null, time = '20:00' } = {}) => (await one(
    `insert into shows(title, date_time, time_local, venue, city, venue_id, poster_url, series_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`, [title, date, time, venueText, city, venueId, poster, series])).id
  const lineup = async (showId, entries) => {
    for (const [slot, [name, billing, artistId]] of entries.entries()) {
      await q('insert into show_lineup(show_id, slot, billed_name, billing, artist_id) values ($1, $2, $3, $4, $5)', [showId, slot, name, billing, artistId])
    }
    await q('update shows set show_artists = $2 where id = $1', [showId, JSON.stringify(entries.map(([artist, position]) => ({ artist, position })))])
  }
  const s1 = await show('Morning Loaf: Vanishing Point Tour', '2025-03-01T01:00:00Z', lantern, 'The Lanternworks', 'Cambridge',
    { poster: 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/a.jpg', series: group })
  await lineup(s1, [['Morning Loaf', 'Headliner', daily], ['Stellan', 'Support', stellan], ['Motive Nine', 'Support', null]])
  const s2 = await show('Spring Night', '2099-04-01T00:00:00Z', lantern2, 'Lanternworks', 'Cambridge')
  const s3 = await show('Meridian Party', '2024-06-01T00:00:00Z', meridian, 'Meridian', 'Boston', { time: '8pm' })
  await lineup(s3, [['Same Name', 'Support', dup1]])
  const s4 = await show('Mystery Show', '2099-05-01T00:00:00Z', null, 'TBA', 'Boston')
  const s5 = await show('Lost Venue Show', '2023-05-01T00:00:00Z', null, 'Somewhere Hall', 'Boston')
  const s6 = await show('Meridian Boston Night', '2026-01-10T00:00:00Z', meridianBoston, 'Meridian Boston', 'Boston')
  const s7 = await show('Harborview Night', '2023-07-01T00:00:00Z', harborview2, 'Harborview', 'Boston')
  void s4; void s6; void s7

  // -- Authorization -------------------------------------------------------------------------------------------------------------
  for (const [label, sql, params] of [
    ['admin_show_directory', "select public.admin_show_directory('{}')", []],
    ['admin_venue_directory', "select public.admin_venue_directory('{}')", []],
    ['admin_venue_duplicates', 'select public.admin_venue_duplicates()', []],
    ['admin_data_overview', 'select public.admin_data_overview()', []],
    ['add_venue_alias', "select public.add_venue_alias($1, 'Lant')", [lantern]],
    ['remove_venue_alias', "select public.remove_venue_alias($1, 'Lant')", [lantern]],
    ['merge_venues', 'select public.merge_venues($1, $2, 1)', [lantern2, lantern]],
  ]) {
    const e = await failure(() => member(() => q(sql, params)))
    ok(`MIG-052: a member cannot call ${label} (administrator check inside, 42501)`, e?.code === '42501', e?.message)
    for (const role of ['anon', 'service_role']) {
      const denied = await failure(() => as(role, null, () => q(sql, params)))
      ok(`MIG-052: ${role} cannot call ${label} (no execute privilege)`, denied?.code === '42501', denied?.message)
    }
  }
  const direct = await failure(() => admin(() => q("insert into venue_aliases(venue_id, alias, alias_key) values ($1, 'Direct', 'direct')", [lantern])))
  ok('MIG-052: nobody writes venue_aliases directly, not even an administrator (only the checked functions)', direct?.code === '42501', direct?.message)
  const directDelete = await failure(() => admin(() => q('delete from venue_aliases')))
  ok('MIG-052: no API role may delete venue aliases directly', directDelete?.code === '42501', directDelete?.message)
  const anonRead = await failure(() => as('anon', null, () => q('select * from venue_aliases')))
  ok('MIG-052: a visitor cannot read venue aliases', anonRead?.code === '42501', anonRead?.message)

  // -- Aliases -------------------------------------------------------------------------------------------------------------------
  const add = (id, alias) => admin(async () => (await one('select public.add_venue_alias($1, $2) r', [id, alias])).r)
  const remove = (id, alias) => admin(async () => (await one('select public.remove_venue_alias($1, $2) r', [id, alias])).r)
  const added = await add(lantern, '  The   Lant ')
  ok('an administrator adds an alias (whitespace tidied)', added.status === 'added' && JSON.stringify(added.aliases) === '["The Lant"]', JSON.stringify(added))
  ok('the same alias again changes nothing', (await add(lantern, 'the lant')).status === 'unchanged')
  ok('the venue\'s own name is refused as an alias', (await add(lantern, 'THE LANTERNWORKS')).status === 'same_as_name')
  const ambiguous = await add(lantern2, 'The Lant')
  ok('an alias another venue in the same city already answers to is refused as ambiguous', ambiguous.status === 'ambiguous' && ambiguous.conflict?.id === lantern, JSON.stringify(ambiguous))
  const otherCity = await add(lanternBoston, 'The Lant')
  ok('the same alias for a venue in another city is allowed (different places stay distinct)', otherCity.status === 'added', JSON.stringify(otherCity))
  const nameClash = await add(meridian, 'Meridian Boston')
  ok('an alias equal to another same-city venue\'s name is refused as ambiguous', nameClash.status === 'ambiguous' && nameClash.conflict?.id === meridianBoston, JSON.stringify(nameClash))
  const tooLong = await failure(() => add(lantern, 'x'.repeat(201)))
  ok('an alias over 200 characters is refused', tooLong?.code === '22023', tooLong?.message)
  const blank = await failure(() => add(lantern, '   '))
  ok('an empty alias is refused', blank?.code === '22023', blank?.message)
  ok('an alias for a missing venue answers not_found', (await add('00000000-0000-4000-8000-000000000000', 'Ghost')).status === 'not_found')
  await add(lantern2, 'Lanternworks Cambridge')
  ok('members read aliases (the show editor searches them)', (await member(() => q('select alias from venue_aliases where venue_id = $1', [lantern]))).length === 1)
  const auditAlias = await one("select c.changes from private.audit_changes c where c.entity_type = 'venue' and c.entity_id = $1 and c.changes ? 'aliases' order by c.id desc limit 1", [lantern])
  ok('adding an alias is audited as a venue change with the before and after lists',
    JSON.stringify(auditAlias?.changes?.aliases?.from) === '[]' && JSON.stringify(auditAlias?.changes?.aliases?.to) === '["The Lant"]', JSON.stringify(auditAlias))
  const auditActor = await one("select e.actor_kind, e.actor_id, e.actor_is_admin from private.audit_events e join private.audit_changes c on c.event_id = e.id where c.entity_id = $1 and c.changes ? 'aliases' order by e.id desc limit 1", [lantern])
  ok('the alias audit names the administrator', auditActor?.actor_id === ADMIN && auditActor.actor_is_admin === true, JSON.stringify(auditActor))
  await add(meridian, 'Meridian Nightclub')
  ok('removing an alias works and is audited', (await remove(meridian, 'meridian nightclub')).status === 'removed'
    && (await one("select count(*)::int c from private.audit_changes where entity_id = $1 and changes ? 'aliases'", [meridian])).c === 2)
  ok('removing it again changes nothing', (await remove(meridian, 'Meridian Nightclub')).status === 'unchanged')

  // -- Duplicate suggestions -----------------------------------------------------------------------------------------------------
  const dups = await admin(async () => (await one('select public.admin_venue_duplicates() r')).r)
  const pair = (x, y) => dups.pairs.find((p) => (p.a.id === x && p.b.id === y) || (p.a.id === y && p.b.id === x))
  ok('"The Lanternworks" and "Lanternworks" in the same city are suggested as duplicates (same name)', pair(lantern, lantern2)?.reasons.includes('same_name'), JSON.stringify(dups.pairs.map((p) => [p.a.name, p.a.city, p.b.name, p.b.city, p.reasons])))
  ok('"Meridian" and "Meridian Boston" in Boston are suggested (similar name)', pair(meridian, meridianBoston)?.reasons.includes('similar_name'))
  ok('two venues at the same address in the same city are suggested (same address)', pair(harborview, harborview2)?.reasons.includes('same_address'))
  ok('venues with the same name in different cities are never suggested', !pair(lantern, lanternBoston) && !pair(lantern2, lanternBoston))
  ok('a duplicate suggestion carries both venues\' show counts and aliases', typeof pair(lantern, lantern2)?.a.show_count === 'number' && Array.isArray(pair(lantern, lantern2)?.a.aliases))

  // -- Show directory ------------------------------------------------------------------------------------------------------------
  const shows = (p) => admin(async () => (await one('select public.admin_show_directory($1) r', [JSON.stringify(p)])).r)
  const all = await shows({})
  ok('the show directory lists every show with a total', all.total === 7 && all.shows.length === 7, JSON.stringify(all.total))
  ok('newest first by default', all.shows[0].date_time >= all.shows[1].date_time)
  const byArtist = await shows({ q: 'stellan' })
  ok('search finds a show by a lineup artist', byArtist.total === 1 && byArtist.shows[0].id === s1)
  ok('search finds a show by its venue alias', (await shows({ q: 'the lant' })).shows.some((s) => s.id === s1))
  ok('search finds a show by its group name', (await shows({ q: 'vanishing' })).total === 1)
  ok('search treats % and _ literally', (await shows({ q: '%' })).total === 0 && (await shows({ q: '_' })).total === 0)
  const upcoming = await shows({ when: 'upcoming' })
  ok('the upcoming filter', upcoming.shows.every((s) => s.upcoming) && upcoming.total === 2)
  ok('the past filter', (await shows({ when: 'past' })).total === 5)
  ok('the year filter uses the Eastern calendar year', (await shows({ year: 2025 })).total === 1 && (await shows({ year: 2025 })).shows[0].id === s1)
  ok('the venue filter', (await shows({ venue_id: meridian })).total === 1)
  ok('the artist filter', (await shows({ artist_id: daily })).total === 1)
  ok('the group filter', (await shows({ group_id: group })).total === 1)
  ok('completeness: no lineup', (await shows({ flag: 'no_lineup' })).total === 5)
  ok('completeness: no headliner (a lineup without one)', (await shows({ flag: 'no_headliner' })).shows.map((s) => s.id).join() === s3)
  ok('completeness: unlinked lineup names', (await shows({ flag: 'unlinked' })).shows.map((s) => s.id).join() === s1)
  ok('completeness: no venue identity, placeholders left out as in the count that opens it', (await shows({ flag: 'no_venue' })).shows.map((s) => s.id).join() === s5)
  ok('placeholder venues have a filter of their own that an administrator may use', (await shows({ flag: 'placeholder' })).shows.map((s) => s.id).join() === s4)
  ok('completeness: no poster', (await shows({ flag: 'no_poster' })).total === 6)
  ok('completeness: irregular time', (await shows({ flag: 'time' })).shows.map((s) => s.id).join() === s3)
  // Shows nobody answered: every answer counts, also "Not going" and a name from before accounts; "over a year ago" leaves out newer and upcoming ones.
  const flagged = async (flag) => (await shows({ flag })).shows.map((s) => s.id)
  const [everyone, yearOld] = [await flagged('no_rsvp'), await flagged('no_rsvp_year')]
  ok('no RSVPs: every show without an answer, upcoming ones included', everyone.length === 7 && everyone.includes(s2), JSON.stringify(everyone))
  const overAYear = (await q("select id from shows where date_time < now() - interval '1 year'")).map((row) => row.id)
  ok('no RSVPs, over a year ago: only shows more than a year past', overAYear.length > 0 && yearOld.length === overAYear.length && overAYear.every((id) => yearOld.includes(id)) && !yearOld.includes(s2), JSON.stringify(yearOld))
  await q("insert into rsvps(show_id, user_id, status) values ($1, $2, 'not_going')", [s3, MEMBER])
  await q("insert into rsvps(show_id, name, status) values ($1, 'old name', 'going')", [s5])
  const [left, leftOld] = [await flagged('no_rsvp'), await flagged('no_rsvp_year')]
  ok('one answer of any kind takes a show off both lists', left.length === 5 && ![...left, ...leftOld].some((id) => id === s3 || id === s5), JSON.stringify(left))
  await q('delete from rsvps where show_id = any($1)', [[s3, s5]])
  const first = all.shows.find((s) => s.id === s1)
  ok('a row carries lineup (billing order), group, venue identity and counts', first.lineup.map((e) => e.name).join() === 'Morning Loaf,Stellan,Motive Nine'
    && first.lineup[0].billing === 'Headliner' && first.group?.name === 'Vanishing Point Tour' && first.venue_identity?.id === lantern
    && first.lineup_count === 3 && first.headliner_count === 1 && first.unlinked_count === 1)
  const titleSort = await shows({ sort: 'title' })
  ok('sort by title', titleSort.shows.map((s) => s.title).join('|') === [...titleSort.shows.map((s) => s.title)].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).join('|'))
  const page2 = await shows({ limit: 3, offset: 3 })
  ok('paging returns the requested slice and the full total', page2.shows.length === 3 && page2.total === 7 && page2.shows[0].id === all.shows[3].id)
  ok('the limit is capped at 100', (await shows({ limit: 5000 })).limit === 100)
  ok('the year list is offered for filtering', JSON.stringify(all.years.slice(-1)) === '[2023]')
  const badSort = await failure(() => shows({ sort: 'drop table' }))
  ok('an unknown sort is refused', badSort?.code === '22023', badSort?.message)
  // MIG-153: the shows the application names, still searched, filtered and paged here.
  const named = await shows({ flag: 'listed', ids: [s1, s2, s3] })
  ok('a list of named shows holds those shows and no other', named.total === 3 && named.shows.map((s) => s.id).sort().join() === [s1, s2, s3].sort().join())
  ok('search and paging work inside the named shows', (await shows({ flag: 'listed', ids: [s1, s2], q: 'stellan' })).total === 1 && (await shows({ flag: 'listed', ids: [s1, s2, s3], limit: 1, offset: 1 })).shows.length === 1)
  ok('an empty list is empty, not everything', (await shows({ flag: 'listed', ids: [] })).total === 0)
  const [noIds, stray, badIds] = [await failure(() => shows({ flag: 'listed' })), await failure(() => shows({ ids: [s1] })), await failure(() => shows({ flag: 'listed', ids: ['x'] }))]
  ok('the named list needs its ids, ids need the list, and a malformed id is refused', [noIds, stray, badIds].every((error) => error?.code === '22023'), JSON.stringify([noIds?.code, stray?.code, badIds?.code]))
  const badId = await failure(() => shows({ venue_id: 'not-a-uuid' }))
  ok('a malformed filter id is refused', badId?.code === '22023', badId?.message)

  // -- Venue directory -----------------------------------------------------------------------------------------------------------
  const venues = (p) => admin(async () => (await one('select public.admin_venue_directory($1) r', [JSON.stringify(p)])).r)
  const vAll = await venues({ limit: 100 })
  ok('the venue directory lists every venue with counts', vAll.total === 8 && vAll.venues.find((v) => v.id === lantern).show_count === 1)
  ok('upcoming and past counts', vAll.venues.find((v) => v.id === lantern2).upcoming_count === 1 && vAll.venues.find((v) => v.id === lantern2).past_count === 0)
  ok('search covers aliases', (await venues({ q: 'lant' })).venues.some((v) => v.id === lanternBoston))
  ok('filter: unused venues', (await venues({ filter: 'unused' })).venues.map((v) => v.id).sort().join() === [empty, harborview, lanternBoston].sort().join())
  ok('filter: possible duplicates', (await venues({ filter: 'duplicates' })).venues.every((v) => v.possible_duplicate) && (await venues({ filter: 'duplicates' })).total === 6)
  ok('filter: with aliases', (await venues({ filter: 'aliases' })).total === 3)
  ok('sort by show count', (await venues({ sort: 'shows' })).venues[0].show_count >= 1)

  // -- Overview ------------------------------------------------------------------------------------------------------------------
  const overview = await admin(async () => (await one('select public.admin_data_overview() r')).r)
  const checks = overview.checks
  ok('the overview counts shows, venues and groups', overview.counts.shows === 7 && overview.counts.venues === 8 && overview.counts.groups === 2)
  ok('the overview counts member accounts and achievement records as totals only', overview.counts.member_accounts === 2 && typeof overview.counts.achievement_records === 'number')
  ok('possible duplicate artists are found by loose name (never merged)', checks.artist_duplicates.count === 1 && checks.artist_duplicates.samples[0].artists.length === 2)
  ok('venue duplicate suggestions are counted', checks.venue_duplicates.count === 3)
  ok('shows without a venue identity exclude placeholder text', checks.shows_without_venue.count === 1 && checks.shows_without_venue.samples[0].id === s5
    && checks.shows_placeholder_venue.count === 1)
  ok('shows without a lineup, without a headliner, unlinked names', checks.shows_without_lineup.count === 5 && checks.shows_without_headliner.count === 1 && checks.lineup_unlinked.count === 1)
  ok('the lineup mirror check finds no mismatch when the lineup and its copy agree', checks.lineup_mirror_mismatch.count === 0)
  await q("update shows set show_artists = '[]' where id = $1", [s3])
  ok('the lineup mirror check reports a show whose stored copy disagrees', (await admin(async () => (await one('select public.admin_data_overview() r')).r)).checks.lineup_mirror_mismatch.count === 1)
  await q('update shows set show_artists = $2 where id = $1', [s3, JSON.stringify([{ artist: 'Same Name', position: 'Support' }])])
  ok('irregular times, unused venues, empty groups and unused artists', checks.show_time_irregular.count === 1 && checks.unused_venues.count === 3
    && checks.empty_groups.count === 1 && checks.empty_groups.samples[0].id === emptyGroup && checks.unused_artists.samples.some((a) => a.id === unused)
    && !checks.unused_artists.samples.some((a) => a.id === daily))
  const text = JSON.stringify(overview)
  ok('the overview names no member: no email, display name or account id', !/example\.test|Ada Admin|Mia Member/.test(text) && !text.includes(ADMIN) && !text.includes(MEMBER))
  ok('samples are bounded to ten per check', Object.values(checks).every((c) => c.samples.length <= 10))
  ok('the overview is timestamped', typeof overview.generated_at === 'string')
  // FT-0358 (MIG-104): one platform of the three is enough, and the count is the one Artist Management's two filters give.
  const streaming = async () => (await admin(async () => (await one('select public.admin_data_overview() r')).r)).checks.artists_without_streaming.count
  const none = checks.artists_without_streaming.count
  ok('artists in a lineup with no streaming link at all are counted as optional information', none === 2)
  ok('the Spotify-only check is gone', checks.artists_without_spotify === undefined)
  const bare = await one(`select a.id from public.artists a where a.spotify_id is null and a.apple_music_artist_id is null and a.soundcloud_url is null
    and exists (select 1 from public.show_lineup l join public.shows s on s.id = l.show_id where l.artist_id = a.id and s.recycled_at is null) limit 1`)
  for (let bits = 0; bits < 8; bits++) {
    await db.query('update public.artists set spotify_id = $2, apple_music_artist_id = $3, apple_music_url = $4, soundcloud_url = $5 where id = $1',
      [bare.id, bits & 1 ? '0000000000000000000009' : null, bits & 2 ? '990099' : null, bits & 2 ? 'https://music.apple.com/us/artist/x/990099' : null, bits & 4 ? 'https://soundcloud.com/streaming-check' : null])
    ok(`streaming link combination ${bits} of 8`, await streaming() === (bits === 0 ? none : none - 1))
  }
  await db.query('update public.artists set spotify_id = null, apple_music_artist_id = null, apple_music_url = null, soundcloud_url = null where id = $1', [bare.id])

  // -- Data quality (MIG-142) ----------------------------------------------------------------------------------------------------
  const review = async () => (await admin(async () => (await one('select public.admin_data_overview() r')).r)).checks
  // Each check on its own savepoint: nothing here is left behind for the checks below.
  const during = async (change, check) => { await q('begin'); try { await change(); await check() } finally { await q('rollback') } }
  const listed = async (flag) => (await shows({ flag })).shows.map((s) => s.id).sort().join()
  const plain = await review()
  ok('venues without a time zone, a location or an address are counted apart', plain.venues_without_time_zone.count === 8 && plain.venues_without_location.count === 8 && plain.venues_without_address.count === 6,
    JSON.stringify([plain.venues_without_time_zone.count, plain.venues_without_location.count, plain.venues_without_address.count]))
  ok('the venues most shows depend on come first', plain.venues_without_time_zone.samples.length === 8 && plain.venues_without_time_zone.samples.at(-1).id !== lantern)
  await during(async () => {
    await q("update venues set country = 'FR' where id = $1", [empty])
    await q("update venues set country = 'US' where id = $1", [meridian])
    await q("update venues set country = 'US', region = 'MA', address = '1 Way' where id = $1", [lantern])
    await q("insert into venues(name, city) values ('TBA', 'Boston')")
  }, async () => {
    const now = await review()
    ok('a location needs a state in the United States and only a country elsewhere; a placeholder lacks nothing', now.venues_without_location.count === 6 && now.venues_without_address.count === 5 && now.venues_without_time_zone.count === 8,
      JSON.stringify([now.venues_without_location.count, now.venues_without_address.count, now.venues_without_time_zone.count]))
  })
  // MIG-146: a show in the recycling bin is hidden in the lists, so what only such a show uses is counted as unused, as the lists count it.
  await during(async () => {
    await q('update shows set venue_id = $2, series_id = $3 where id = $1', [s5, empty, emptyGroup])
    await q("insert into show_lineup(show_id, slot, billing, billed_name, artist_id) values ($1, 90, 'Support', 'Bin', $2)", [s5, unused])
    await q('update shows set recycled_at = now() where id = $1', [s5])
  }, async () => {
    const now = await review()
    const groups = await admin(async () => (await q('select g.id from show_series g where not exists (select 1 from shows s where s.series_id = g.id)')).length)
    ok('what only a show in the recycling bin uses counts as unused, as in the lists the links open',
      now.unused_venues.count === (await venues({ filter: 'unused' })).total && now.unused_venues.samples.some((v) => v.id === empty)
      && now.empty_groups.count === groups && now.empty_groups.samples.some((g) => g.id === emptyGroup) && now.unused_artists.samples.some((a) => a.id === unused),
      JSON.stringify([now.unused_venues.count, now.empty_groups.count, groups]))
  })
  // The start times of the fixtures: s1 was written 20:00 and starts 01:00Z, which is 8 PM in New York in winter.
  const clocks = plain.show_clock_mismatch.count
  ok('a written time that is the stored start on New York\'s clock is no mismatch, and text that is no time is another check', !(await listed('clock')).includes(s1) && !(await listed('clock')).includes(s3) && plain.show_time_irregular.count === 1)
  ok('the count and the filter it opens agree', (await shows({ flag: 'clock' })).total === clocks)
  await during(async () => {
    // Its zone is set around the correction (the owner of the table may), so the stored start is 7 PM there.
    await q('alter table venues disable trigger user')
    await q("update venues set time_zone = 'America/Chicago' where id = $1", [lantern])
  }, async () => {
    const now = await review()
    const sample = now.show_clock_mismatch.samples.find((one) => one.id === s1)
    ok('the venue\'s own clock decides: 8 PM written, 7 PM stored', now.show_clock_mismatch.count === clocks + 1 && sample?.time_local === '20:00' && sample.time_zone === 'America/Chicago', JSON.stringify(sample))
    ok('Show Management marks the row', (await shows({ flag: 'clock' })).shows.find((one) => one.id === s1)?.clock_differs === true && (await shows({ q: 'Lost Venue' })).shows[0].clock_differs !== undefined)
    ok('a venue with a zone is no longer missing one', now.venues_without_time_zone.count === 7)
  })
  await during(async () => { await q('alter table venues disable trigger user'); await q("update venues set time_zone = 'EST' where id = $1", [meridian]) }, async () => {
    const now = await review()
    ok('a zone the application cannot read is an issue of its own, and its shows are read as Eastern', now.venues_unknown_time_zone.count === 1 && now.venues_unknown_time_zone.samples[0].time_zone === 'EST' && now.show_clock_mismatch.count === clocks)
  })
  ok('every fixture show names the venue it is linked to', plain.shows_venue_differs.count === 0 && (await listed('venue_differs')) === '')
  await during(async () => {
    await q("update shows set venue = 'Old Lantern' where id = $1", [s1])
    await q("update shows set city = 'Boston, MA' where id = $1", [s6])
    await q("update shows set city = 'Chicago' where id = $1", [s7])
  }, async () => {
    const now = await review()
    ok('another name or another city is reported with the venue it is linked to; "Boston, MA" is Boston', now.shows_venue_differs.count === 2 && (await listed('venue_differs')) === [s1, s7].sort().join()
      && now.shows_venue_differs.samples.find((one) => one.id === s1).linked.name === 'The Lanternworks', JSON.stringify(now.shows_venue_differs))
    await q("insert into venue_aliases(venue_id, alias, alias_key) values ($1, 'The Old Lantern', 'old lantern')", [lantern])
    ok('once the old name is another name of the venue, it fits', (await listed('venue_differs')) === s7)
  })
  // The check of Import & Export must list whatever this one reports (lib/data-transfer/venue-names.ts).
  const cities = ['Boston', 'Boston, MA', 'Boston MA', 'Boston, Massachusetts', 'boston', 'Cambridge', 'Cambridge, MA', 'Las Vegas, NV', 'Las Vegas, Nevada', 'Las Vegas', 'Portland, ME', 'Portland, OR', 'Paris', 'Paris, France', 'Montréal, QC', 'Montreal', '']
  const { sameCity } = await import('../../../lib/entity-names.ts')
  const pairs = cities.flatMap((a) => cities.map((b) => [a, b]))
  const judged = (await q('select a, b, private.same_city_text(a, b) same from unnest($1::text[], $2::text[]) x(a, b)', [pairs.map(([a]) => a), pairs.map(([, b]) => b)]))
  ok('two city texts this check calls different are different for "Check venue names" too', judged.length === pairs.length && judged.every(({ a, b, same }) => same || !sameCity(a, b)), JSON.stringify(judged.filter(({ a, b, same }) => !same && sameCity(a, b))))
  ok('another state or another town is still another city', ['Portland, ME|Portland, OR', 'Boston|Cambridge', 'Las Vegas, NV|Boston, MA'].every((pair) => judged.some(({ a, b, same }) => `${a}|${b}` === pair && !same)))
  ok('an unlinked show whose venue has no record is not called linkable', plain.shows_without_venue.related === 0 && (await listed('venue_known')) === '')
  await during(async () => { await q("update shows set venue = 'the lant', city = 'Cambridge' where id = $1", [s5]) }, async () => {
    ok('one that writes a venue\'s other name is', (await review()).shows_without_venue.related === 1 && (await listed('venue_known')) === s5)
  })
  ok('unlinked names are counted with the shows they stand on', plain.lineup_unlinked.count === 1 && plain.lineup_unlinked.related === 1)
  const mark = async (spotify, apple, soundcloud) => { await q('update artists set spotify_absent = $2, apple_music_absent = $3, soundcloud_absent = $4 where id = $1', [bare.id, spotify, apple, soundcloud]); const now = await review(); return [now.artists_without_streaming.count, now.artists_marked_unavailable.count] }
  ok('an artist marked on two platforms is still open; marked on all three it is information, not a gap', JSON.stringify([await mark(false, true, true), await mark(true, true, false), await mark(true, true, true)]) === JSON.stringify([[none, 0], [none, 0], [none - 1, 1]]))
  await mark(false, false, false)
  for (const fn of ['show_clock_differs(timestamptz, text, text)', 'linkable_shows()', 'venue_text_differs(uuid, text, text)', 'same_city_text(text, text)']) {
    const may = await one("select has_function_privilege('anon', 'private.' || $1, 'execute') a, has_function_privilege('service_role', 'private.' || $1, 'execute') s, (select prosecdef from pg_proc where oid = ('private.' || $1)::regprocedure) d", [fn])
    ok(`private.${fn} runs as its caller and is not for visitors or the service role`, !may.a && !may.s && !may.d)
  }

  // -- Consolidation -------------------------------------------------------------------------------------------------------------
  const merge = (source, target, expected) => admin(async () => (await one('select public.merge_venues($1, $2, $3) r', [source, target, expected])).r)
  ok('merging a venue into itself is refused', (await merge(lantern, lantern, 0)).status === 'invalid')
  ok('merging a missing venue answers not_found', (await merge('00000000-0000-4000-8000-000000000000', lantern, 0)).status === 'not_found')
  const before = JSON.stringify(await q('select id, venue_id from shows order by id'))
  const stale = await merge(lantern2, lantern, 5)
  ok('a stale preview (the show count changed) is refused and changes nothing', stale.status === 'stale' && stale.show_count === 1
    && JSON.stringify(await q('select id, venue_id from shows order by id')) === before)

  // A failure part-way rolls everything back: a temporary dependent row makes the final delete fail.
  await q('create table public.mig052_blocker (venue_id uuid references public.venues (id) on delete restrict)')
  await q('insert into public.mig052_blocker values ($1)', [lantern2])
  const blocked = await failure(() => merge(lantern2, lantern, 1))
  ok('a merge that fails part-way changes nothing (shows, aliases, slugs stay as they were)', blocked !== null
    && JSON.stringify(await q('select id, venue_id from shows order by id')) === before
    && (await one('select count(*)::int c from venue_aliases where venue_id = $1', [lantern2])).c === 1
    && (await one("select count(*)::int c from entity_slugs where entity_type = 'venue' and entity_id = $1", [lantern2])).c >= 1, blocked?.message)
  await q('drop table public.mig052_blocker')

  const sourceSlugs = (await q("select slug from entity_slugs where entity_type = 'venue' and entity_id = $1", [lantern2])).map((r) => r.slug)
  const showText = await one('select venue, city from shows where id = $1', [s2])
  const merged = await merge(lantern2, lantern, 1)
  ok('a confirmed merge moves the shows and reports the outcome', merged.status === 'merged' && merged.shows_moved === 1, JSON.stringify(merged))
  ok('the moved show points at the destination and keeps its own venue and city text', (await one('select venue_id from shows where id = $1', [s2])).venue_id === lantern
    && JSON.stringify(await one('select venue, city from shows where id = $1', [s2])) === JSON.stringify(showText))
  ok('the source venue is gone', (await one('select count(*)::int c from venues where id = $1', [lantern2])).c === 0)
  ok('the source\'s aliases and its name become aliases of the destination', JSON.stringify(merged.aliases) === '["Lanternworks","Lanternworks Cambridge","The Lant"]'
    && merged.name_kept_as_alias === true && merged.aliases_moved === 1 && merged.aliases_dropped.length === 0, JSON.stringify(merged))
  ok('every old slug of the source now opens the destination', sourceSlugs.length > 0
    && (await q("select entity_id from entity_slugs where entity_type = 'venue' and slug = any($1)", [sourceSlugs])).every((r) => r.entity_id === lantern))
  const resolved = await member(async () => (await one('select public.resolve_entity_slug($1, $2) r', ['venue', sourceSlugs[0]])).r)
  ok('a member following an old link of the merged venue reaches the destination', resolved === lantern)
  const event = await one(`select e.id, e.actor_id from private.audit_events e join private.audit_changes c on c.event_id = e.id
    where c.entity_id = $1 and c.changes ? 'merged_venue' order by e.id desc limit 1`, [lantern])
  const changes = await q('select entity_type, entity_id, operation from private.audit_changes where event_id = $1 order by id', [event?.id])
  ok('the merge is one audit event by the administrator: the show move, the merge note and the deletion', event?.actor_id === ADMIN
    && changes.some((c) => c.entity_type === 'show' && c.entity_id === s2 && c.operation === 'updated')
    && changes.some((c) => c.entity_type === 'venue' && c.entity_id === lantern2 && c.operation === 'deleted')
    && changes.some((c) => c.entity_type === 'venue' && c.entity_id === lantern && c.operation === 'updated'), JSON.stringify(changes))
  ok('venues in different cities with the same name remain distinct after a merge', (await one('select count(*)::int c from venues where id = $1', [lanternBoston])).c === 1)
}

export async function showAndVenueManagementUpgradeChecks(db, ok, apply) {
  const { q, failure } = helpers(db)
  const v = (await db.query("insert into venues(name, city) values ('Existing Hall', 'Boston') returning id")).rows[0].id
  await db.query("insert into shows(title, date_time, time_local, venue, city, venue_id) values ('Existing Show', '2025-01-01T00:00:00Z', '20:00', 'Existing Hall', 'Boston', $1)", [v])
  const snapshot = async () => JSON.stringify([await q('select * from venues order by id'), await q('select * from shows order by id')])
  const before = await snapshot()
  await apply()
  ok('MIG-052 upgrade: every existing venue and show is unchanged', before === (await snapshot()))
  ok('MIG-052 upgrade: no alias exists after the migration', (await q('select count(*)::int c from venue_aliases'))[0].c === 0)
  const rerun = await failure(() => apply())
  ok('MIG-052 upgrade: a second application is refused (the migration never re-runs)', rerun !== null)
}
