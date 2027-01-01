import { dbSession } from '../../helpers/database/db-session.mjs'

// Unified Spotify metadata refresh (FT-0414, DEC-1083): privileges, switch starting off,
// wait window enforcement, artist/release/reference updates without touching uploaded pictures,
// artist_name, Apple Music links or music_references.kept_at, audit-log and badge-epoch hygiene,
// Discord re-announcement suppression on old release date corrections, and Music Bot handoff.
// Synthetic data only.

const id = (n) => `98000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(0xad), MEMBER = id(1), SUSPENDED = id(2)
const UPLOAD = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/artists/custom.jpg'
const IMG_OLD = 'https://i.scdn.co/image/ab6761610000e5eb000000000000000000000001'
const IMG_NEW = 'https://i.scdn.co/image/ab6761610000e5eb000000000000000000000002'
const sp = (c) => c.repeat(22)

export async function spotifyRefreshChecks(db, ok) {
  const { q, one, as, member, server, failure } = dbSession(db)
  const step = async (title, fn) => {
    try {
      const r = await fn()
      ok(title, r === true, r === true ? undefined : JSON.stringify(r))
    } catch (e) {
      await db.exec('rollback; reset role').catch(() => {})
      ok(title, false, e instanceof Error ? e.message : String(e))
    }
  }

  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, name] of [[ADMIN, 'Ada Admin'], [MEMBER, 'Mia Member'], [SUSPENDED, 'Sal Admin']]) {
    await db.query(
      `insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
       values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, `${name.toLowerCase().replace(' ', '.')}@example.test`, JSON.stringify({ display_name: name })],
    )
  }
  await db.query('insert into public.app_admins (user_id) values ($1), ($2)', [ADMIN, SUSPENDED])
  await db.query("update auth.users set banned_until = now() + interval '1 year' where id = $1", [SUSPENDED])

  const linked = (await one(
    `insert into public.artists (artist_name, spotify_id, spotify_url, image_url, is_active)
     values ('Linked Act', $1, $2, $3, true) returning id`,
    [sp('a'), `https://open.spotify.com/artist/${sp('a')}`, IMG_OLD],
  )).id
  const uploaded = (await one(
    `insert into public.artists (artist_name, spotify_id, spotify_url, image_url, is_active)
     values ('Uploaded Act', $1, $2, $3, true) returning id`,
    [sp('b'), `https://open.spotify.com/artist/${sp('b')}`, UPLOAD],
  )).id
  const unlinked = (await one(
    `insert into public.artists (artist_name, spotify_id, image_url, is_active)
     values ('Local Only Act', null, null, false) returning id`,
  )).id

  const oldDate = '2025-05-01'
  const release = (await one(
    `insert into public.releases (artist_id, spotify_id, name, release_type, release_date, total_tracks, spotify_url, image_url, artists, apple_music_id, apple_music_url, apple_music_kind, created_at)
     values ($1, $2, 'Old Title', 'single', $3, 1, $4, $5, $6::jsonb, '123456789', 'https://music.apple.com/us/album/old-title/123456789', 'album', now() - interval '30 days')
     returning id`,
    [linked, sp('c'), oldDate, `https://open.spotify.com/album/${sp('c')}`, IMG_OLD, JSON.stringify([{ id: sp('a'), name: 'Linked Act' }])],
  )).id
  const botRelease = (await one(
    `insert into public.releases (artist_id, spotify_id, name, release_type, release_date, total_tracks, spotify_url, image_url, artists, created_at)
     values ($1, $2, 'Bot Release', 'album', $3, 10, $4, $5, $6::jsonb, now() - interval '30 days')
     returning id`,
    [linked, sp('d'), oldDate, `https://open.spotify.com/album/${sp('d')}`, IMG_OLD, JSON.stringify([{ id: sp('a'), name: 'Linked Act' }])],
  )).id

  const keptBefore = '2026-12-01T00:00:00Z'
  const refTrack = (await one(
    `insert into public.music_references (kind, spotify_id, name, artists, image_url, kept_at)
     values ('track', $1, 'Old Pick', 'Old Artist', $2, $3) returning id`,
    [sp('e'), IMG_OLD, keptBefore],
  )).id

  const begin = (trigger = 'scheduled', retry = false) => server(() => one('select public.spotify_refresh_begin($1, $2) r', [trigger, retry])).then((x) => x.r)
  const finish = (runId, status = 'succeeded', summary = {}, error = null, pauseSecs = null, pauseReason = null, reqs = 0, stats = {}) =>
    server(() => one('select public.spotify_refresh_finish($1, $2, $3, $4, $5, $6, $7, $8) r', [runId, status, summary, error, pauseSecs, pauseReason, reqs, stats])).then((x) => x.r)

  await step('private tables are locked down and only full administrators or service_role run their respective functions', async () => {
    const tables = ['spotify_refresh_settings', 'spotify_refresh_artist_state', 'spotify_refresh_release_checks', 'spotify_refresh_reference_checks', 'spotify_refresh_daily_stats']
    for (const role of ['anon', 'authenticated', 'service_role']) {
      for (const table of tables) {
        if ((await one('select has_table_privilege($1, $2, $3) r', [role, `private.${table}`, 'select,insert,update,delete'])).r) {
          return `${role} has privilege on ${table}`
        }
      }
    }
    for (const who of [MEMBER, SUSPENDED, null]) {
      for (const sql of ['select public.admin_spotify_refresh_status()', 'select public.set_spotify_refresh_enabled(true)', 'select public.admin_spotify_refresh_daily_totals(30)']) {
        const e = await failure(() => as('authenticated', who, () => q(sql)))
        if (e?.code !== '42501') return { who, sql, e }
      }
    }
    for (const [role, user] of [['authenticated', MEMBER], ['anon', null]]) {
      const e = await failure(() => as(role, user, () => q("select public.spotify_refresh_begin('scheduled', false)")))
      if (e?.code !== '42501') return { role, e }
    }
    return true
  })

  await step('starts disabled pending DR-543 review; scheduled begin returns disabled and creates no job_runs row', async () => {
    const b = await begin('scheduled', false)
    const runs = (await one("select count(*)::int n from public.job_runs where job = 'artist-pictures'")).n
    const status = (await member(ADMIN, () => one('select public.admin_spotify_refresh_status() r'))).r
    return b.status === 'disabled' && runs === 0 && status.enabled === false
  })

  await step('before the owner approved the refresh no run starts, by hand neither, and it cannot be turned on', async () => {
    const byHand = await begin('administrator', false), retry = await begin('administrator', true)
    const on = await failure(() => member(ADMIN, () => q('select public.set_spotify_refresh_enabled(true)')))
    const off = (await member(ADMIN, () => one('select public.set_spotify_refresh_enabled(false) r'))).r
    await db.query('update private.spotify_refresh_settings set enabled = true') // as if set past the function
    const scheduled = await begin('scheduled', false)
    await db.query('update private.spotify_refresh_settings set enabled = false')
    const runs = (await one("select count(*)::int n from public.job_runs where job = 'artist-pictures'")).n
    const status = (await member(ADMIN, () => one('select public.admin_spotify_refresh_status() r'))).r
    // What the activation script does, run by the owner; nothing an application role may call sets it.
    await db.query('update private.spotify_refresh_settings set approved_at = now() where id')
    const after = (await member(ADMIN, () => one('select public.admin_spotify_refresh_status() r'))).r
    return byHand.status === 'not_approved' && retry.status === 'not_approved' && scheduled.status === 'not_approved' && !byHand.items
      && on?.code === '55000' && on.message === 'spotify_refresh_not_approved' && off.status === 'unchanged' && runs === 0
      && status.approved === false && after.approved === true
      || { byHand, retry, scheduled, on, off, runs, status: status.approved, after: after.approved }
  })

  await step('set_spotify_refresh_enabled toggles switch and records an audit event', async () => {
    const on = (await member(ADMIN, () => one('select public.set_spotify_refresh_enabled(true) r'))).r
    const same = (await member(ADMIN, () => one('select public.set_spotify_refresh_enabled(true) r'))).r
    const off = (await member(ADMIN, () => one('select public.set_spotify_refresh_enabled(false) r'))).r
    const logged = (await one("select count(*)::int n from private.audit_changes where entity_type = 'feature_setting' and changes ? 'spotify_refresh'")).n
    return on.status === 'updated' && on.enabled === true && same.status === 'unchanged' && off.status === 'updated' && off.enabled === false && logged === 2
  })

  await step('Music Bot handoff marks releases fresh so spotify_refresh_begin skips them and counts taken_from_bot once', async () => {
    const count1 = (await server(() => one('select public.bot_mark_spotify_releases_read($1::text[]) r', [[sp('d'), sp('d')]]))).r
    const count2 = (await server(() => one('select public.bot_mark_spotify_releases_read($1::text[]) r', [[sp('d')]]))).r
    const stats = await one('select taken_from_bot from private.spotify_refresh_daily_stats limit 1')
    const started = await begin('administrator', false)
    const hasBotRelease = started.items.some((item) => item.id === botRelease)
    await finish(started.run_id, 'succeeded', { checked: 0 })
    return count1 === 1 && count2 === 1 && stats.taken_from_bot === 1 && !hasBotRelease
  })

  await step('administrator run claims items, rejects concurrent run as busy, updates artist picture without audit copy or needless badge epoch bump', async () => {
    const started = await begin('administrator', false)
    const busy = await begin('administrator', false)
    if (started.status !== 'started' || busy.status !== 'busy') return { started, busy }
    if (started.items.some((item) => item.id === unlinked)) return 'unlinked artist should not be due'

    const epochBefore = (await one('select epoch from private.badge_input_epoch where singleton')).epoch
    // Unchanged picture + matching name -> does not bump badge_input_epoch or write audit_changes.
    const unchanged = (await server(() => one(
      'select public.record_spotify_artist_refresh($1, $2, $3, $4, $5, $6, null) r',
      [uploaded, sp('b'), UPLOAD, IMG_NEW, 'Uploaded Act', 'ok'],
    ))).r
    const epochAfterNoop = (await one('select epoch from private.badge_input_epoch where singleton')).epoch
    const uploadedRow = await one('select image_url, artist_name from public.artists where id = $1', [uploaded])

    // Changed picture + differing Spotify name -> updates picture ONLY, leaves artist_name, skips audit log, records mismatch.
    const changed = (await server(() => one(
      'select public.record_spotify_artist_refresh($1, $2, $3, $4, $5, $6, null) r',
      [linked, sp('a'), IMG_OLD, IMG_NEW, 'Linked Act (New Name)', 'ok'],
    ))).r
    const linkedRow = await one('select image_url, artist_name from public.artists where id = $1', [linked])
    const auditImages = (await one("select count(*)::int n from private.audit_changes where entity_id = $1 and operation = 'updated' and changes ? 'image_url'", [linked])).n
    await finish(started.run_id, 'succeeded', { checked: 2, changed: 1 }, null, null, null, 2, { artists_checked: 2, artists_changed: 1 })
    return unchanged === 'unchanged' && epochAfterNoop === epochBefore && uploadedRow.image_url === UPLOAD
      && changed === 'changed' && linkedRow.image_url === IMG_NEW && linkedRow.artist_name === 'Linked Act'
      && auditImages === 0
  })

  await step('release refresh preserves artist_id and Apple Music link, and suppresses Discord announcement when an old date moves to today', async () => {
    await server(() => q("select public.admin_set_discord_server('111111111111111111', 'America/New_York')"))
      .catch(async () => {
        // Admin function requires an authenticated admin session.
        await member(ADMIN, () => q("select public.admin_set_discord_server('111111111111111111', 'America/New_York')"))
      })
    const today = (await one("select to_char((now() at time zone 'America/New_York')::date, 'YYYY-MM-DD') d")).d
    await member(ADMIN, () => q("select public.admin_set_discord_destination('releases', '523456789012345678', null, $1::date, null)", [today]))
    const r = (await server(() => one(
      'select public.record_spotify_release_refresh($1, $2, $3, $4, $5::date, $6, $7, $8, $9::jsonb, $10, null) r',
      [release, sp('c'), 'Corrected Title', 'ep', today, 4, IMG_NEW, `https://open.spotify.com/album/${sp('c')}`, JSON.stringify([{ id: sp('a'), name: 'Linked Act' }]), 'ok'],
    ))).r
    const row = await one('select name, release_type, release_date::text, total_tracks, artist_id, apple_music_id from public.releases where id = $1', [release])
    const claimed = await server(() => q('select * from public.claim_release_announcements(10)'))
    const announced = claimed.some((c) => c.release_spotify_id === sp('c'))
    return r === 'changed' && row.name === 'Corrected Title' && row.release_type === 'ep' && row.release_date === today
      && row.total_tracks === 4 && row.artist_id === linked && row.apple_music_id === '123456789' && !announced
  })

  await step('Top Picks reference refresh updates metadata without changing kept_at', async () => {
    const r = (await server(() => one(
      'select public.record_spotify_reference_refresh($1, $2, $3, $4, $5, $6, null) r',
      [refTrack, sp('e'), 'New Pick Title', 'New Artist', IMG_NEW, 'ok'],
    ))).r
    const row = await one('select name, artists, image_url, kept_at from public.music_references where id = $1', [refTrack])
    return r === 'changed' && row.name === 'New Pick Title' && row.artists === 'New Artist' && row.image_url === IMG_NEW
      && new Date(row.kept_at).toISOString() === new Date(keptBefore).toISOString()
  })

  await step('failed item stays retryable; wait window blocks scheduled, manual run and retry alike', async () => {
    const f = (await server(() => one(
      'select public.record_spotify_reference_refresh($1, $2, null, null, null, $3, $4) r',
      [refTrack, sp('e'), 'failed', 'spotify_error'],
    ))).r
    const retryRun = await begin('administrator', true)
    const hasFailed = retryRun.items.some((item) => item.id === refTrack && item.kind === 'reference')
    await finish(retryRun.run_id, 'failed', { failed: 1 }, 'spotify_quota_exceeded', 259200, 'quota_exceeded', 1, { failed_count: 1 })
    const duplicate = await finish(retryRun.run_id, 'failed', { failed: 1 }, 'spotify_quota_exceeded', 259200, 'quota_exceeded', 1, { failed_count: 1 })
    const pause = await one("select paused_until > now() + interval '71 hours' as respects_provider from private.spotify_refresh_settings")
    const blockedScheduled = await begin('scheduled', false)
    const blockedManual = await begin('administrator', false)
    const blockedRetry = await begin('administrator', true)
    const status = (await member(ADMIN, () => one('select public.admin_spotify_refresh_status() r'))).r
    const totals = (await member(ADMIN, () => one('select public.admin_spotify_refresh_daily_totals(30) r'))).r
    return f === 'failed' && hasFailed
      && blockedScheduled.status === 'disabled'
      && duplicate === false && pause.respects_provider === true
      && blockedManual.status === 'waiting' && blockedManual.pause_reason === 'quota_exceeded'
      && blockedRetry.status === 'waiting' && blockedRetry.pause_reason === 'quota_exceeded'
      && status.coverage.artists.name_mismatches === 1 && status.name_mismatches[0].spotify_name === 'Linked Act (New Name)'
      && status.coverage.references.failed === 1 && totals.requests === 3
  })
  // ---- The queue, over several days ----------------------------------------------------------------------------------

  const clearDue = async () => {
    await db.query("update private.spotify_refresh_settings set paused_until = null, pause_reason = null, paused_at = null")
    await db.exec('delete from private.artist_picture_checks; delete from private.spotify_refresh_artist_state')
  }
  /** A day passes: every time the queue goes by moves back. */
  const nextDay = () => db.exec(`
    update private.artist_picture_checks set checked_at = checked_at - interval '1 day';
    update private.spotify_refresh_artist_state set failed_at = failed_at - interval '1 day';
    update private.spotify_refresh_release_checks set checked_at = checked_at - interval '1 day', failed_at = failed_at - interval '1 day';
    update private.spotify_refresh_reference_checks set checked_at = checked_at - interval '1 day', failed_at = failed_at - interval '1 day'`)

  await step('items that fail every time never keep the others from their turn, and each is tried at most once a day', async () => {
    await clearDue()
    await db.query(`insert into public.artists (artist_name, spotify_id, is_active)
      select 'Queue Act ' || n, 'Q' || lpad(n::text, 21, '0'), false from generate_series(1, 70) n`)
    const queued = (await q("select id, spotify_id from public.artists where artist_name like 'Queue Act %' order by id"))
    const broken = new Set(queued.slice(0, 3).map((row) => row.id)) // the first in the queue
    const checked = new Set(), tries = new Map()
    for (let day = 0; day < 8; day++) {
      const started = await begin('administrator', false)
      if (started.status !== 'started') return started
      const today = new Set()
      let inARow = 0, done = 0
      for (const item of started.items.filter((entry) => entry.kind === 'artist')) {
        const fails = broken.has(item.id)
        if (fails) { tries.set(item.id, (tries.get(item.id) ?? 0) + 1); today.add(item.id) }
        await server(() => q('select public.record_spotify_artist_refresh($1, $2, $3, null, null, $4, $5)', [item.id, item.spotify_id, item.image_url, fails ? 'failed' : 'ok', fails ? 'spotify_503' : null]))
        if (fails) { if (++inARow === 3) break } else { inARow = 0; checked.add(item.id) }
        if (++done === 12) break // the time of one run
      }
      // A second part on the same day does not ask for the failed ones again.
      await finish(started.run_id, 'succeeded', {})
      const again = await begin('administrator', false)
      if (again.items.some((item) => today.has(item.id))) return 'a failed item was due again on the same day'
      await finish(again.run_id, 'succeeded', {})
      await nextDay()
    }
    const missing = queued.filter((row) => !broken.has(row.id) && !checked.has(row.id)).length
    const failed = (await member(ADMIN, () => one('select public.admin_spotify_refresh_status() r'))).r.coverage.artists.failed
    return missing === 0 && [...tries.values()].every((n) => n >= 2 && n <= 8) && failed === 3 || { missing, tries: [...tries.values()], failed }
  })

  await step('releases and references wait their turn after a failure in the same way', async () => {
    const due = async () => {
      const started = await begin('administrator', false)
      await finish(started.run_id, 'succeeded', {})
      return started.items.map((item) => item.id)
    }
    await db.exec(`update private.spotify_refresh_release_checks set checked_at = now() - interval '30 days';
      update private.spotify_refresh_reference_checks set checked_at = now() - interval '30 days', status = 'ok', failed_at = null`)
    const other = (await one(`insert into public.music_references (kind, spotify_id, name, artists) values ('track', $1, 'Newer Pick', 'Artist') returning id`, [sp('f')])).id
    await db.query("insert into private.spotify_refresh_reference_checks (reference_id, checked_at) values ($1, now() - interval '8 days')", [other])
    const before = await due()
    await server(() => q("select public.record_spotify_release_refresh($1, $2, null, null, null, null, null, null, null, 'failed', 'write_refused_22008')", [release, sp('c')]))
    await server(() => q("select public.record_spotify_reference_refresh($1, $2, null, null, null, 'failed', 'spotify_timeout')", [refTrack, sp('e')]))
    const sameDay = await due()
    await nextDay()
    const nextDue = await due()
    const placed = (list, id) => list.indexOf(id)
    return before.includes(release) && placed(before, refTrack) < placed(before, other)
      && !sameDay.includes(release) && !sameDay.includes(refTrack) && sameDay.includes(other)
      && nextDue.includes(release) && placed(nextDue, refTrack) > placed(nextDue, other)
      || { before, sameDay, nextDue, release, refTrack, other }
  })

  await step('an old release corrected to a day still to come is announced then; one corrected to a day already here stays quiet', async () => {
    const day = async (offset) => (await one("select to_char((now() at time zone 'America/New_York')::date + $1::int, 'YYYY-MM-DD') d", [offset])).d
    const move = (to) => server(() => q("select public.record_spotify_release_refresh($1, $2, 'Bot Release', 'album', $3::date, 10, null, null, null, 'ok')", [botRelease, sp('d'), to]))
    const quiet = async () => (await one('select suppress_announcement s from private.spotify_refresh_release_checks where release_id = $1', [botRelease])).s
    const seen = []
    for (const offset of [-1, 20]) { await move(await day(offset)); seen.push(await quiet()) }
    await db.query("update public.releases set release_date = '2025-01-01' where id = $1", [botRelease])
    for (const offset of [30, 0, -10]) { await move(await day(offset)); seen.push(await quiet()) }
    return JSON.stringify(seen) === '[true,false,false,false,false]' || seen
  })

  await step('a usual wait holds; one far beyond the usual limits can be ended after seven days, by a full administrator, and is logged', async () => {
    const wait = (days, began) => db.query("update private.spotify_refresh_settings set pause_reason = 'rate_limited', paused_at = now() - $2::interval, paused_until = now() - $2::interval + $1::interval", [`${days} days`, `${began} days`])
    const end = (who = ADMIN) => member(who, () => one('select public.end_spotify_refresh_wait() r')).then((x) => x.r.status)
    const held = async (days, began) => { await wait(days, began); return (await failure(() => end()))?.message }
    await clearDue()
    const none = await end()
    const started = await begin('administrator', false)
    await finish(started.run_id, 'failed', {}, 'spotify_busy', 2147483647, 'rate_limited', 1)
    const kept = await one("select paused_at > now() - interval '1 minute' as began, paused_until > now() + interval '60 years' as whole from private.spotify_refresh_settings")
    const answers = [await held(6, 5), await held(7, 6.9), await held(24000, 6)]
    await wait(24000, 7.1)
    const refused = [(await failure(() => end(MEMBER)))?.code, (await failure(() => end(SUSPENDED)))?.code, (await failure(() => server(() => q('select public.end_spotify_refresh_wait()'))))?.code]
    const status = (await member(ADMIN, () => one('select public.admin_spotify_refresh_status() r'))).r
    const ended = await end()
    const logged = (await one("select count(*)::int n from private.audit_changes where entity_type = 'feature_setting' and changes ? 'spotify_wait'")).n
    const next = await begin('administrator', false)
    await finish(next.run_id, 'succeeded', {})
    return none === 'no_wait' && kept.began && kept.whole && answers.every((message) => message === 'spotify_wait_holds') && refused.every((c) => c === '42501')
      && status.paused_at !== null && ended === 'ended' && logged === 1 && next.status === 'started'
      || { none, kept, answers, refused, ended, logged, next: next.status }
  })
}
