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
}
