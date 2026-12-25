import { dbSession } from '../../helpers/database/db-session.mjs'
// Apple Music release links inside the canonical database suite (MIG-051): optional Apple Music links on releases, the
// private matching state, the worker functions (service role), the administrator functions and their audit records, and the
// shared request budget with its background share. All data is synthetic. Time is controlled by moving stored due times.

const ADMIN = 'a2100000-0000-4000-8000-0000000000ad'
const MEMBER = 'a2100000-0000-4000-8000-0000000000b1'
const SP_ART = 'AAAAAAAAAAAAAAAAAAAA21'
const ALBUM = (id, slug = 'example-album') => `https://music.apple.com/us/album/${slug}/${id}`
const SONG = (album, track) => `https://music.apple.com/us/album/example-single/${album}?i=${track}`

function helpers(db) {
  const { q, one, as, failure } = dbSession(db)
  return {
    q, one, as, failure,
    admin: (fn) => as('authenticated', ADMIN, fn),
    member: (fn) => as('authenticated', MEMBER, fn),
    service: (fn) => as('service_role', null, fn),
  }
}

async function seedPeople(db) {
  const make = async (id, email, token, name) => {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [email, token])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, email, JSON.stringify({ invite_token: token, display_name: name })])
  }
  await make(ADMIN, 'm21admin@example.test', 'm21a', 'Ada Admin')
  await make(MEMBER, 'm21member@example.test', 'm21m', 'Mia Member')
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])
}

let spotifySeq = 0
const spotifyId = () => `R${String(++spotifySeq).padStart(21, '0')}`

export async function appleMusicReleaseChecks(db, ok) {
  const { q, one, as, failure, admin, member, service } = helpers(db)
  await seedPeople(db)

  const artist = (await one("insert into artists(artist_name, is_active, spotify_id, spotify_url, apple_music_artist_id, apple_music_url) values ('Example Act', true, $1, $2, '5000001', 'https://music.apple.com/us/artist/example-act/5000001') returning id",
    [SP_ART, `https://open.spotify.com/artist/${SP_ART}`])).id
  const release = async (name, { type = 'single', date = '2026-11-20', tracks = 1, created = null } = {}) => (await one(
    `insert into releases(artist_id, spotify_id, name, release_type, release_date, spotify_url, total_tracks, artists, created_at)
     values ($1, $2, $3, $4, $5, 'https://open.spotify.com/album/x', $6, $7, coalesce($8::timestamptz, now())) returning id`,
    [artist, spotifyId(), name, type, date, tracks, JSON.stringify([{ id: SP_ART, name: 'Example Act' }]), created])).id
  const r1 = await release('First Song')
  const r2 = await release('Second Album', { type: 'album', tracks: 10, date: '2025-05-01', created: '2025-05-02' })
  const r3 = await release('Third Song', { created: '2025-06-01' })
  const r4 = await release('Fourth Song', { created: '2025-07-01' })

  // -- Shape and defaults ------------------------------------------------------------------------------------------------------
  const cols = await q("select column_name, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'releases' and column_name like 'apple_music%' order by 1")
  ok('MIG-051: apple_music_id, apple_music_kind and apple_music_url exist on releases and are optional', JSON.stringify(cols) === JSON.stringify([
    { column_name: 'apple_music_id', is_nullable: 'YES' }, { column_name: 'apple_music_kind', is_nullable: 'YES' }, { column_name: 'apple_music_url', is_nullable: 'YES' }]))
  ok('a stored release starts unlinked and never searched', (await one('select count(*)::int c from releases where apple_music_id is not null')).c === 0
    && (await one('select count(*)::int c from private.release_apple_music')).c === 0)
  ok('automatic matching is off after the migration (applying it starts nothing)', (await one('select enabled from private.apple_music_release_matching')).enabled === false)

  // -- Constraints (the trusted server's direct writes are checked too) -----------------------------------------------------
  const bad = async (label, id, url, kind) => {
    const e = await failure(() => service(() => q('update releases set apple_music_id = $2, apple_music_url = $3, apple_music_kind = $4 where id = $1', [r1, id, url, kind])))
    ok(`the database refuses ${label}`, e?.code === '23514', e?.message)
  }
  await bad('an id without a URL and kind', '1000001', null, null)
  await bad('an album URL that ends with another id', '1000001', ALBUM('1000002'), 'album')
  await bad('a song link stored as an album', '2000001', SONG('1000001', '2000001'), 'album')
  await bad('an album link stored as a song', '1000001', ALBUM('1000001'), 'song')
  await bad('an artist profile link', '5000001', 'https://music.apple.com/us/artist/example-act/5000001', 'album')
  await bad('another host', '1000001', 'https://example.com/us/album/x/1000001', 'album')
  await bad('an unknown kind', '1000001', ALBUM('1000001'), 'playlist')
  const songOk = await failure(() => service(() => q('update releases set apple_music_id = $2, apple_music_url = $3, apple_music_kind = $4 where id = $1', [r4, '2000001', SONG('1000001', '2000001'), 'song'])))
  ok('a song link (album link with ?i=<song>) is accepted for kind song', songOk === null, songOk?.message)
  await service(() => q('update releases set apple_music_id = null, apple_music_url = null, apple_music_kind = null where id = $1', [r4]))
  const sameTwice = await failure(() => service(() => q("update releases set apple_music_id = '1000009', apple_music_url = $2, apple_music_kind = 'album' where id = any($1)", [[r3, r4], ALBUM('1000009')])))
  ok('one Apple Music release may belong to two Show Tracker releases (no uniqueness)', sameTwice === null, sameTwice?.message)
  await service(() => q('update releases set apple_music_id = null, apple_music_url = null, apple_music_kind = null where id = any($1)', [[r3, r4]]))

  // -- Authorization -------------------------------------------------------------------------------------------------------------
  const memberDirect = await failure(() => member(() => q("update releases set apple_music_id = '1000001', apple_music_url = $2, apple_music_kind = 'album' where id = $1", [r1, ALBUM('1000001')])))
  ok('a member cannot write a release Apple Music link directly (no write privilege on releases)', memberDirect?.code === '42501', memberDirect?.message)
  for (const [label, sql, params] of [
    ['set_release_apple_music', 'select public.set_release_apple_music($1, $2, $3, $4, null)', [r1, '1000001', ALBUM('1000001'), 'album']],
    ['set_release_apple_music_search', 'select public.set_release_apple_music_search($1, true)', [r1]],
    ['set_apple_music_release_matching', 'select public.set_apple_music_release_matching(true)', []],
    ['admin_release_apple_music', "select public.admin_release_apple_music('{}')", []],
    ['admin_apple_music_release_status', 'select public.admin_apple_music_release_status()', []],
    ['retry_failed_release_apple_music', 'select public.retry_failed_release_apple_music()', []],
  ]) {
    const e = await failure(() => member(() => q(sql, params)))
    ok(`a member cannot call ${label} (administrator check inside, 42501)`, e?.code === '42501', e?.message)
    for (const role of ['anon', 'service_role']) {
      const denied = await failure(() => as(role, null, () => q(sql, params)))
      ok(`${role} cannot call ${label} (no execute privilege)`, denied?.code === '42501', denied?.message)
    }
  }
  for (const [label, sql] of [
    ['apple_music_release_worker_begin', "select public.apple_music_release_worker_begin('administrator', 5, 60)"],
    ['apple_music_release_worker_record', `select public.apple_music_release_worker_record(1, '${r1}', gen_random_uuid(), 'unmatched')`],
    ['apple_music_release_worker_finish', "select public.apple_music_release_worker_finish(1, '[]', 0, 'done')"],
    ['claim_apple_music_worker_request', "select public.claim_apple_music_worker_request('background')"],
  ]) {
    for (const [who, run] of [['an administrator', admin], ['a member', member], ['anon', (fn) => as('anon', null, fn)]]) {
      const denied = await failure(() => run(() => q(sql)))
      ok(`${who} cannot call ${label} (service role only)`, denied?.code === '42501', denied?.message)
    }
  }
  const privateRead = await failure(() => member(() => q('select * from private.release_apple_music')))
  ok('a member cannot read the private matching state', privateRead !== null)
  const serviceAdminClaim = await failure(() => service(() => q("select public.claim_apple_music_request('interactive')")))
  ok('the service role still cannot use the administrator budget door (MAINT-20 boundary kept)', serviceAdminClaim?.code === '42501', serviceAdminClaim?.message)
  const workerBulk = await failure(() => service(() => q("select public.claim_apple_music_worker_request('interactive')")))
  ok('the worker door accepts only background and penalty claims', workerBulk?.code === '22023', workerBulk?.message)

  // -- Manual links (administrator) -------------------------------------------------------------------------------------------
  const setLink = (rel, id, url, kind, expected = null, disable = false) =>
    admin(async () => (await one('select public.set_release_apple_music($1, $2, $3, $4, $5, $6) r', [rel, id, url, kind, expected, disable])).r)
  const auditBefore = (await one("select count(*)::int c from private.audit_changes where entity_type = 'release'")).c
  const linked = await setLink(r2, '1000002', ALBUM('1000002'), 'album')
  const state2 = await one('select link_method, search_disabled from private.release_apple_music where release_id = $1', [r2])
  ok('an administrator links a release manually (status linked, method manual)', linked.status === 'linked' && linked.apple_music_id === '1000002' && state2.link_method === 'manual', JSON.stringify(linked))
  const audit = await one("select c.changes, c.entity_label, e.actor_id from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'release' order by c.id desc limit 1")
  ok('the manual link is in the audit log as a release change by the administrator', audit.actor_id === ADMIN && audit.entity_label === 'Second Album'
    && audit.changes.apple_music_url?.to === ALBUM('1000002') && (await one("select count(*)::int c from private.audit_changes where entity_type = 'release'")).c === auditBefore + 1, JSON.stringify(audit))
  ok('a stale administrator (expected id no longer current) changes nothing', (await setLink(r2, '1000003', ALBUM('1000003'), 'album', null)).status === 'stale'
    && (await one('select apple_music_id from releases where id = $1', [r2])).apple_music_id === '1000002')
  ok('an invalid link is refused and the existing link is kept', (await setLink(r2, '1000003', ALBUM('9999999'), 'album', '1000002')).status === 'invalid'
    && (await one('select apple_music_id from releases where id = $1', [r2])).apple_music_id === '1000002')
  ok('changing a manual link works with the expected id', (await setLink(r2, '1000004', ALBUM('1000004'), 'album', '1000002')).status === 'linked')
  const spotifyBefore = await one('select spotify_id, name, image_url, release_type, release_date, total_tracks, artists, artist_id from releases where id = $1', [r2])

  // The Spotify refresh path rewrites metadata of an existing row (upsert on spotify_id without the Apple columns).
  await service(() => q("insert into releases(spotify_id, artist_id, name, release_type, release_date, total_tracks) select spotify_id, artist_id, 'Second Album (renamed by Spotify)', release_type, release_date, total_tracks from releases where id = $1 on conflict (spotify_id) do update set name = excluded.name", [r2]))
  ok('a Spotify metadata refresh of an existing release keeps its Apple Music link',
    (await one('select apple_music_id, name from releases where id = $1', [r2])).apple_music_id === '1000004')
  await service(() => q('update releases set name = $2 where id = $1', [r2, spotifyBefore.name]))
  ok('linking never changes the Spotify identity, metadata, artwork or artist association',
    JSON.stringify(await one('select spotify_id, name, image_url, release_type, release_date, total_tracks, artists, artist_id from releases where id = $1', [r2])) === JSON.stringify(spotifyBefore))

  const memberRead = await member(() => one('select apple_music_url, apple_music_kind from releases where id = $1', [r2]))
  ok('a member reads the Apple Music link of a release', memberRead.apple_music_url === ALBUM('1000004') && memberRead.apple_music_kind === 'album')
  const feed = await member(() => q("select id, apple_music_url from public.release_feed('2000-01-01') where id = $1", [r2]))
  ok('the Music feed (release_feed) carries the Apple Music link to members', feed[0]?.apple_music_url === ALBUM('1000004'))
  const artistReleases = await member(() => q("select id, apple_music_url from public.artist_releases($1, '2000-01-01') where id = $2", [artist, r2]))
  ok('artist pages (artist_releases) carry the Apple Music link to members', artistReleases[0]?.apple_music_url === ALBUM('1000004'))

  // -- Switch --------------------------------------------------------------------------------------------------------------------
  const scheduledOff = await service(async () => (await one("select public.apple_music_release_worker_begin('scheduled', 10, 120) r")).r)
  ok('a scheduled run does nothing while automatic matching is off', scheduledOff.status === 'disabled')
  // MIG-083: the scheduler's calls are visible even while the switch is off, and no run is recorded for them.
  const heartbeat = async () => (await one('select scheduler_called_at from private.apple_music_release_matching')).scheduler_called_at
  const firstCall = await heartbeat()
  ok('MIG-083: a scheduled call is recorded while automatic matching is off, without a run record', firstCall !== null
    && (await one('select count(*)::int c from private.apple_music_release_runs')).c === 0)
  const offStatus = await admin(async () => (await one('select public.admin_apple_music_release_status() r')).r)
  ok('MIG-083: the matching status reports the scheduler call and no scheduled run yet', offStatus.scheduler_called_at !== null && offStatus.last_scheduled_run === null, JSON.stringify(offStatus))
  ok('an administrator turns automatic matching on', (await admin(async () => (await one('select public.set_apple_music_release_matching(true) r')).r)).status === 'updated'
    && (await one('select enabled from private.apple_music_release_matching')).enabled === true)
  ok('turning the switch is recorded in the audit log', (await one("select count(*)::int c from private.audit_changes where entity_type = 'release_matching'")).c === 1)

  // -- The worker --------------------------------------------------------------------------------------------------------------
  const begin = (trigger = 'scheduled', limit = 10, lease = 120) => service(async () => (await one('select public.apple_music_release_worker_begin($1, $2, $3) r', [trigger, limit, lease])).r)
  const record = (run, rel, claim, outcome, id = null, url = null, kind = null) =>
    service(async () => (await one('select public.apple_music_release_worker_record($1, $2, $3, $4, $5, $6, $7) r', [run, rel, claim, outcome, id, url, kind])).r)
  const finish = (run, unprocessed = [], requests = 0, stop = 'done') =>
    service(async () => (await one('select public.apple_music_release_worker_finish($1, $2, $3, $4) r', [run, JSON.stringify(unprocessed), requests, stop])).r)

  await admin(() => q('select public.set_release_apple_music_search($1, true)', [r4]))
  const run1 = await begin()
  const ids1 = run1.items.map((item) => item.release_id)
  ok('a run claims due releases: never searched, unlinked, searchable (linked and "Don\'t search" releases are skipped)',
    run1.status === 'started' && ids1.length === 2 && ids1.includes(r1) && ids1.includes(r3) && !ids1.includes(r2) && !ids1.includes(r4), JSON.stringify(ids1))
  ok('a release discovered in the last week is searched before older backlog', ids1[0] === r1, JSON.stringify(ids1))
  ok('each claimed item carries the Spotify metadata and the linked Apple artist ids', run1.items.every((item) => item.name && item.release_date && Array.isArray(item.apple_artists) && item.apple_artists.includes('5000001')))
  ok('a second run while the first holds the lease is refused as busy (no overlapping workers)', (await begin()).status === 'busy')

  const item1 = run1.items.find((i) => i.release_id === r1)
  const item3 = run1.items.find((i) => i.release_id === r3)
  // An administrator links r3 by hand while the worker is still searching it: the stale result must not win.
  await setLink(r3, '1000033', ALBUM('1000033'), 'album')
  ok('a stale worker result never overwrites a manual link made meanwhile', (await record(run1.run, r3, item3.claim, 'matched', '1000099', ALBUM('1000099'), 'album')) === 'stale'
    && (await one('select apple_music_id from releases where id = $1', [r3])).apple_music_id === '1000033'
    && (await one('select link_method from private.release_apple_music where release_id = $1', [r3])).link_method === 'manual')
  ok('a reliable automatic match is stored (method automatic) without administrator approval',
    (await record(run1.run, r1, item1.claim, 'matched', '2000002', SONG('1000005', '2000002'), 'song')) === 'linked'
    && (await one('select link_method, search_outcome from private.release_apple_music where release_id = $1', [r1])).link_method === 'automatic')
  ok('the same claim cannot be used twice', (await record(run1.run, r1, item1.claim, 'unmatched')) === 'stale')
  const fin1 = await finish(run1.run, [], 3, 'done')
  ok('finishing records the run summary and frees the lease', fin1.linked === 1 && fin1.stale === 2 && fin1.requests === 3 && fin1.stop_reason === 'done'
    && (await one('select worker_until from private.apple_music_release_matching')).worker_until === null, JSON.stringify(fin1))
  ok('linked releases are not searched again', (await begin()).items.length === 0)
  await finish((await one('select max(id)::int id from private.apple_music_release_runs')).id)

  // Unmatched releases come back (MIG-115: sooner while they are new); failures back off; nothing becomes permanently ineligible.
  const r5 = await release('Fifth Song')
  const run2 = await begin()
  const item5 = run2.items.find((i) => i.release_id === r5)
  ok('a newly discovered release becomes due automatically', item5 !== undefined)
  await record(run2.run, r5, item5.claim, 'unmatched')
  await finish(run2.run)
  const next5 = await one("select extract(epoch from next_search_at - searched_at)::int s, search_outcome from private.release_apple_music where release_id = $1", [r5])
  ok('MIG-115: a release stored just now that has no match is searched again after 1 hour', next5.s === 3600 && next5.search_outcome === 'unmatched', JSON.stringify(next5))
  const run3 = await begin()
  ok('an unmatched release is not searched again before it is due, however many runs happen', !run3.items.some((i) => i.release_id === r5))
  await finish(run3.run)
  await q("update private.release_apple_music set next_search_at = now() - interval '1 minute' where release_id = $1", [r5])
  const run4 = await begin()
  const item5b = run4.items.find((i) => i.release_id === r5)
  ok('once due again (controlled time), a previously unmatched release is searched again', item5b !== undefined)
  await record(run4.run, r5, item5b.claim, 'failed')
  await finish(run4.run, [], 1, 'rate_limited')
  const f1 = await one("select extract(epoch from next_search_at - searched_at)::int s, failures from private.release_apple_music where release_id = $1", [r5])
  await q("update private.release_apple_music set next_search_at = now() - interval '1 minute' where release_id = $1", [r5])
  const run5 = await begin()
  await record(run5.run, r5, run5.items.find((i) => i.release_id === r5).claim, 'failed')
  await finish(run5.run)
  const f2 = await one("select extract(epoch from next_search_at - searched_at)::int s, failures from private.release_apple_music where release_id = $1", [r5])
  ok('failed searches back off (15 then 30 minutes) and stay eligible', f1.s === 900 && f1.failures === 1 && f2.s === 1800 && f2.failures === 2, JSON.stringify([f1, f2]))
  await q("update private.release_apple_music set failures = 9 where release_id = $1", [r5])
  await q("update private.release_apple_music set next_search_at = now() - interval '1 minute' where release_id = $1", [r5])
  const run6 = await begin()
  await record(run6.run, r5, run6.items.find((i) => i.release_id === r5).claim, 'failed')
  await finish(run6.run)
  ok('repeated failures are capped at a 6-hour retry, never abandoned', (await one("select extract(epoch from next_search_at - searched_at)::int s from private.release_apple_music where release_id = $1", [r5])).s === 6 * 3600)
  const retried = (await admin(() => one('select public.retry_failed_release_apple_music() n'))).n
  const afterRetry = await one('select next_search_at, search_outcome, failures from private.release_apple_music where release_id = $1', [r5])
  ok('"Retry failed searches now" makes the failed release due without touching its outcome', retried === 1 && afterRetry.next_search_at === null
    && afterRetry.search_outcome === 'failed' && afterRetry.failures === 10, JSON.stringify({ retried, afterRetry }))
  ok('a second retry finds nothing left to retry', (await admin(() => one('select public.retry_failed_release_apple_music() n'))).n === 0)

  // MIG-115 (DR-017, DEC-903): in the first two days after a release was stored, searches follow after 1 and 6 hours.
  const search = async (rel, outcome) => {
    await q("update private.release_apple_music set next_search_at = next_search_at - (next_search_at - now()) - interval '1 second', searched_at = searched_at - (next_search_at - now()) - interval '1 second' where release_id = $1 and next_search_at > now()", [rel])
    const run = await begin('scheduled', 100)
    const claimed = run.items.find((i) => i.release_id === rel)
    const result = await record(run.run, rel, claimed.claim, outcome)
    await finish(run.run, run.items.filter((i) => i.release_id !== rel).map((i) => ({ release_id: i.release_id, claim: i.claim })))
    const { s } = await one('select extract(epoch from next_search_at - searched_at)::int s from private.release_apple_music where release_id = $1', [rel])
    return result === 'recorded' ? s / 3600 : result
  }
  const age = (rel, interval) => q('update releases set created_at = now() - $2::interval where id = $1', [rel, interval])
  const early = await release('Early Song', { date: '2019-01-01' })
  const steps = [await search(early, 'unmatched'), await search(early, 'ambiguous'), await search(early, 'unmatched'), await search(early, 'unmatched')]
  ok('MIG-115: a new release without a match is searched again after 1 hour, 5 hours later, then every 23 hours (by when it was stored, not its release date)',
    JSON.stringify(steps) === '[1,5,23,23]', JSON.stringify(steps))
  const late = await release('Late Song', { created: new Date(Date.now() - 47 * 3_600_000).toISOString() })
  const lateSteps = [await search(late, 'ambiguous')]
  await age(late, '49 hours')
  lateSteps.push(await search(late, 'ambiguous'))
  ok('MIG-115: the early searches end two days after the release was stored', JSON.stringify(lateSteps) === '[1,23]', JSON.stringify(lateSteps))
  const old = await release('Old Song', { date: '2026-12-01', created: '2026-01-01' })
  const oldSteps = [await search(old, 'unmatched'), await search(old, 'ambiguous')]
  ok('MIG-115: a release stored earlier is searched every 23 hours, also the first time', JSON.stringify(oldSteps) === '[23,23]', JSON.stringify(oldSteps))
  const flaky = await release('Flaky Song')
  const flakySteps = [await search(flaky, 'failed'), await search(flaky, 'unmatched'), await search(flaky, 'failed'), await search(flaky, 'unmatched'), await search(flaky, 'unmatched')]
  ok('MIG-115: a failed search keeps its own wait, and the early searches follow the next answer', JSON.stringify(flakySteps) === '[0.25,1,0.25,1,5]', JSON.stringify(flakySteps))
  const plan = await one("select has_function_privilege('service_role', oid, 'execute') service, has_function_privilege('authenticated', oid, 'execute') member, has_function_privilege('anon', oid, 'execute') visitor from pg_proc where proname = 'apple_music_release_worker_record'")
  ok('MIG-115: only the service role records a result', plan.service === true && plan.member === false && plan.visitor === false, JSON.stringify(plan))
  await q('delete from releases where id = any($1)', [[early, late, old, flaky]])

  // "Don't search" during a run, interrupted runs and unprocessed claims.
  await q("update private.release_apple_music set next_search_at = null where release_id = $1", [r5])
  const run7 = await begin()
  const item5c = run7.items.find((i) => i.release_id === r5)
  await admin(() => q('select public.set_release_apple_music_search($1, true)', [r5]))
  ok('a release set to "Don\'t search" while a search runs cannot be linked by that search', (await record(run7.run, r5, item5c.claim, 'matched', '1000055', ALBUM('1000055'), 'album')) === 'stale'
    && (await one('select apple_music_id from releases where id = $1', [r5])).apple_music_id === null)
  await finish(run7.run)
  ok('"Don\'t search" persists and the audit log records it', (await one('select search_disabled from private.release_apple_music where release_id = $1', [r5])).search_disabled === true
    && (await one("select count(*)::int c from private.audit_changes where entity_type = 'release' and changes ? 'apple_music_search'")).c >= 2)
  const r6 = await release('Sixth Song')
  const run8 = await begin('scheduled', 10, 30)
  ok('an interrupted run (lease not given back) blocks others only until its lease ends', (await begin()).status === 'busy')
  await q("update private.apple_music_release_matching set worker_until = now() - interval '1 second'")
  await q("update private.release_apple_music set claimed_until = now() - interval '1 second' where release_id = $1", [r6])
  const run9 = await begin()
  ok('after an interrupted run its releases are claimed again (work resumes, nothing lost)', run9.items.some((i) => i.release_id === r6))
  ok('a result from the interrupted run is refused once the release was claimed again', (await record(run8.run, r6, run8.items.find((i) => i.release_id === r6).claim, 'unmatched')) === 'stale')
  const item6 = run9.items.find((i) => i.release_id === r6)
  const fin9 = await finish(run9.run, [{ release_id: r6, claim: item6.claim }], 0, 'budget')
  ok('unprocessed claims are released at the end of a run without recording an outcome', fin9.released === 1
    && (await one('select claim_token, search_outcome from private.release_apple_music where release_id = $1', [r6])).claim_token === null
    && (await one('select search_outcome from private.release_apple_music where release_id = $1', [r6])).search_outcome === null)

  // Re-enabling and unlinking.
  await admin(() => q('select public.set_release_apple_music_search($1, false)', [r5]))
  ok('re-enabling automatic search makes the release due again', (await one('select next_search_at, search_disabled from private.release_apple_music where release_id = $1', [r5])).search_disabled === false
    && (await one("select (r ->> 'due')::int due from (select private.release_apple_music_counts(now()) r) x")).due >= 1)
  const unlinkAllow = await setLink(r1, null, null, null, '2000002', false)
  const s1 = await one('select link_method, search_disabled, next_search_at from private.release_apple_music where release_id = $1', [r1])
  ok('"Unlink and allow automatic matching again" removes the link and makes the release due', unlinkAllow.status === 'unlinked' && s1.search_disabled === false && s1.next_search_at === null && s1.link_method === null)
  const unlinkStop = await setLink(r3, null, null, null, '1000033', true)
  ok('"Unlink and don\'t search" removes the link and excludes the release from automatic searches', unlinkStop.status === 'unlinked'
    && (await one('select search_disabled from private.release_apple_music where release_id = $1', [r3])).search_disabled === true)
  const run10 = await begin()
  ok('the next run includes the re-allowed release and skips the excluded one', run10.items.some((i) => i.release_id === r1) && !run10.items.some((i) => i.release_id === r3))
  await finish(run10.run, run10.items.map((i) => ({ release_id: i.release_id, claim: i.claim })))
  ok('a manual link is allowed while "Don\'t search" is on', (await setLink(r3, '1000034', ALBUM('1000034'), 'album')).status === 'linked')

  // A scheduled run respects the switch; an administrator's run is a deliberate action.
  await admin(() => q('select public.set_apple_music_release_matching(false)'))
  ok('turning automatic matching off stops scheduled runs; links already made stay', (await begin()).status === 'disabled'
    && (await one('select count(*)::int c from releases where apple_music_id is not null')).c >= 2)
  const beforeAdmin = await heartbeat()
  const adminRun = await begin('administrator')
  ok('an administrator\'s run still works while the switch is off', adminRun.status === 'started')
  ok('MIG-083: an administrator\'s run is not counted as a scheduler call', String(await heartbeat()) === String(beforeAdmin))
  ok('MIG-083: a scheduled call while a run holds the lease is still recorded as a call', (await begin()).status === 'disabled' && new Date(await heartbeat()) > new Date(beforeAdmin))
  await finish(adminRun.run, adminRun.items.map((i) => ({ release_id: i.release_id, claim: i.claim })))

  // -- Directory and status -------------------------------------------------------------------------------------------------------
  const dir = (filter) => admin(async () => (await one('select public.admin_release_apple_music($1) r', [JSON.stringify(filter)])).r)
  const all = await dir({})
  ok('the directory counts every release and each status', all.total === 6 && all.counts.all === 6 && all.counts.linked === 2 && all.counts.manual === 2
    && all.counts.disabled === 2, JSON.stringify(all.counts))
  const byStatus = async (status) => (await dir({ status })).releases.map((r) => r.id)
  ok('the directory filters by status (manual, not searched, Don\'t search)', (await byStatus('manual')).length === 2 && (await byStatus('disabled')).length === 2
    && (await byStatus('not_searched')).includes(r6), JSON.stringify(await byStatus('not_searched')))
  ok('the directory searches titles and credited artists', (await dir({ search: 'fifth' })).total === 1 && (await dir({ search: 'example act' })).total === 6)
  const paged = await dir({ limit: 2, offset: 2, sort: 'title' })
  ok('the directory pages and sorts in the database', paged.releases.length === 2 && paged.total === 6 && paged.releases[0].name === 'Fourth Song', JSON.stringify(paged.releases.map((r) => r.name)))
  ok('the directory row carries status, method and the last search', ['manual', 'automatic', 'disabled', 'failed', 'unmatched', 'not_searched'].includes(all.releases[0].status) && 'searched_at' in all.releases[0])
  const single = await dir({ release_id: r2 })
  ok('the directory can answer for one release (the row read back after a change)', single.total === 1 && single.releases[0].id === r2 && single.counts.all === 6)
  const badFilter = await failure(() => dir({ status: 'everything' }))
  ok('an unknown directory filter is refused', badFilter?.code === '22023', badFilter?.message)
  const status = await admin(async () => (await one('select public.admin_apple_music_release_status() r')).r)
  ok('the matching status reports the switch, counts and recent runs', status.enabled === false && status.counts.all === 6 && status.runs.length > 0 && status.running === false)
  ok('MIG-083: the matching status names the newest scheduled run even when an administrator ran after it', status.runs[0].trigger === 'administrator'
    && status.last_scheduled_run?.trigger === 'scheduled' && typeof status.scheduler_called_at === 'string', JSON.stringify(status.last_scheduled_run))

  // -- The shared request budget ---------------------------------------------------------------------------------------------
  await q('delete from private.apple_music_requests')
  const claim = (who, kind) => who(async () => (await one(`select public.${who === service ? 'claim_apple_music_worker_request' : 'claim_apple_music_request'}($1) w`, [kind])).w)
  const bg = []
  for (let i = 0; i < 9; i++) bg.push(await claim(service, 'background'))
  ok('the background worker gets at most 8 requests a minute', bg.slice(0, 8).every((w) => w === 0) && bg[8] > 0, JSON.stringify(bg))
  const bulk = []
  for (let i = 0; i < 5; i++) bulk.push(await claim(admin, 'bulk'))
  ok('bulk artist matching and the worker together get at most 12 a minute', bulk.slice(0, 4).every((w) => w === 0) && bulk[4] > 0, JSON.stringify(bulk))
  const inter = []
  for (let i = 0; i < 4; i++) inter.push(await claim(admin, 'interactive'))
  ok('interactive administrator searches keep 3 requests a minute while the worker and bulk matching run (15 in total)', inter.slice(0, 3).every((w) => w === 0) && inter[3] > 0, JSON.stringify(inter))
  await q('delete from private.apple_music_requests')
  ok('an Apple 429 reported by the worker closes the budget for everyone for a minute', (await claim(service, 'penalty')) === 60 && (await claim(admin, 'interactive')) > 0)
  await q('delete from private.apple_music_requests')

  // -- Deletion -----------------------------------------------------------------------------------------------------------------
  await service(() => q('delete from releases where id = $1', [r6]))
  ok('deleting a release removes its matching state with it', (await one('select count(*)::int c from private.release_apple_music where release_id = $1', [r6])).c === 0)
}

export async function appleMusicReleaseUpgradeChecks(db, ok, apply) {
  const { q, one, failure } = helpers(db)
  const a = (await one("insert into artists(artist_name, is_active) values ('Existing Act', false) returning id")).id
  await db.query("insert into releases(artist_id, spotify_id, name, release_type, release_date, total_tracks, artists) values ($1, 'UPGRADE00000000000001', 'Existing Single', 'single', '2026-01-01', 1, '[]'), ($1, 'UPGRADE00000000000002', 'Existing Album', 'album', '2025-01-01', 9, '[]')", [a])
  const before = JSON.stringify(await q('select * from releases order by id'))
  await apply()
  const after = JSON.stringify(await q('select id, artist_id, spotify_id, name, release_type, release_date, spotify_url, image_url, total_tracks, external_urls, created_at, artists from releases order by id'))
  ok('MIG-051 upgrade: every existing release is unchanged', before === after)
  ok('MIG-051 upgrade: every existing release is unlinked and never searched (eligible for the first backfill)',
    (await one('select count(*)::int c from releases where apple_music_id is not null or apple_music_url is not null or apple_music_kind is not null')).c === 0
    && (await one('select count(*)::int c from private.release_apple_music')).c === 0)
  ok('MIG-051 upgrade: automatic matching starts off and no run is recorded', (await one('select enabled from private.apple_music_release_matching')).enabled === false
    && (await one('select count(*)::int c from private.apple_music_release_runs')).c === 0)
  const rerun = await failure(() => apply())
  ok('MIG-051 upgrade: a second application is refused (the migration never re-runs)', rerun !== null)
}
