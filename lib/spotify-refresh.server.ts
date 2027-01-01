import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ADMIN_TIME_ZONE } from '@/lib/admin-time'
import { getAlbum, getArtist, getSpotifyItem, SpotifyError } from '@/lib/spotify'
import type { SpotifyRelease } from '@/lib/types'

// FT-0414 (built on FT-0396, MIG-119): unified weekly Spotify metadata refresh in daily parts.
// Covers linked artists (pictures only; differing Spotify names are surfaced to admins without changing artist_name),
// releases (metadata & credits while preserving artist_id and Apple Music links), and Top Picks music_references
// (without touching kept_at). All scheduled and administrator actions share the same single-flight lease and
// Spotify wait window; no button bypasses a rate-limit or quota pause.

export const SPOTIFY_REFRESH_JOB = 'artist-pictures'
/** The run stops itself well inside the route's 60-second limit; unreached items remain due for the next run. */
const BUDGET_MS = 40_000
/** Polite pause between Spotify requests so member searches and Music Bot share the quota smoothly. */
const PAUSE_MS = 100
/** Three consecutive unexpected errors mean Spotify is not answering rather than one odd item. */
const FAILURES_IN_A_ROW = 3
const DATE = /^\d{4}(-\d{2}){0,2}$/
const RELEASE_TYPES = new Set(['album', 'single', 'compilation', 'ep'])
const ARTIST_IMAGE_PATTERN = /^https:\/\/i\.scdn\.co\/\S+$/i
const REFERENCE_IMAGE_PATTERN = /^https:\/\/i\.scdn\.co\/image\/[A-Za-z0-9]{1,200}$/
const ALBUM_URL_PATTERN = /^https:\/\/open\.spotify\.com\/album\/[A-Za-z0-9]{22}$/

type RefreshItem =
  | { kind: 'artist'; id: string; spotify_id: string; image_url: string | null; artist_name: string }
  | { kind: 'release'; id: string; spotify_id: string; name: string; release_type: string | null; release_date: string; total_tracks: number | null; image_url: string | null; artists: unknown }
  | { kind: 'reference'; id: string; spotify_id: string; ref_kind: 'artist' | 'track' | 'album'; artist_name: string; name: string | null; image_url: string | null }

export interface SpotifyRefreshRun {
  status: 'succeeded' | 'failed' | 'skipped' | 'busy' | 'disabled' | 'waiting'
  checked: number
  changed: number
  gone: number
  failed: number
  left: number
  requests: number
  pausedUntil?: string | null
  pauseReason?: 'rate_limited' | 'quota_exceeded' | null
  error?:
    | 'spotify_not_set_up'
    | 'spotify_busy'
    | 'spotify_quota_exceeded'
    | 'spotify_credentials'
    | 'spotify_not_answering'
    | 'database_error'
}

export interface SpotifyRefreshDeps {
  trigger: 'scheduled' | 'administrator'
  retryFailed?: boolean
  configured: boolean
  fetchArtist?: typeof getArtist
  fetchAlbum?: typeof getAlbum
  fetchItem?: typeof getSpotifyItem
  clock?: () => number
  pause?: (ms: number) => Promise<void>
}

interface BeginAnswer {
  status: 'disabled' | 'busy' | 'waiting' | 'started'
  run_id?: string
  items?: RefreshItem[]
  paused_until?: string | null
  pause_reason?: 'rate_limited' | 'quota_exceeded' | null
}

/** Whole seconds until the next 00:05 America/New_York (minimum 1h, maximum 48h), respecting any larger Retry-After. */
export function quotaWaitSeconds(nowMs: number, retryAfter?: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ADMIN_TIME_ZONE,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(nowMs))
  const num = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0')
  const hour = num('hour') % 24
  const minute = num('minute')
  const second = num('second')
  const elapsedToday = hour * 3600 + minute * 60 + second
  const untilNextDay = Math.max(3600, 24 * 3600 - elapsedToday + 300)
  return Math.min(48 * 3600, Math.max(untilNextDay, retryAfter ?? 0))
}

function normalizeReleaseDate(date: string): string | null {
  if (!DATE.test(date)) return null
  const normalized = `${date}-01-01`.slice(0, 10)
  return Number.isFinite(Date.parse(normalized)) ? normalized : null
}

function safeImage(url: unknown, pattern: RegExp): string | null {
  return typeof url === 'string' && pattern.test(url) ? url : null
}

function errorCodeOf(error: unknown): string {
  if (error instanceof SpotifyError) {
    if (error.kind === 'timeout') return 'spotify_timeout'
    if (error.kind === 'bad_response') return 'spotify_bad_response'
    if (error.status) return `spotify_${error.status}`
    return `spotify_${error.kind}`
  }
  return 'spotify_error'
}

export async function runSpotifyRefresh(db: SupabaseClient, deps: SpotifyRefreshDeps): Promise<SpotifyRefreshRun> {
  const {
    fetchArtist = getArtist,
    fetchAlbum = getAlbum,
    fetchItem = getSpotifyItem,
    clock = Date.now,
    pause = (ms) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }),
  } = deps

  const run: SpotifyRefreshRun = { status: 'succeeded', checked: 0, changed: 0, gone: 0, failed: 0, left: 0, requests: 0 }

  const begin = await db.rpc('spotify_refresh_begin', {
    p_trigger: deps.trigger,
    p_retry_failed: Boolean(deps.retryFailed),
  })
  if (begin.error) throw begin.error

  const started = begin.data as BeginAnswer | null
  if (!started) throw new Error('spotify_refresh_begin returned no payload')
  if (started.status === 'disabled') return { ...run, status: 'disabled' }
  if (started.status === 'busy') return { ...run, status: 'busy' }
  if (started.status === 'waiting') {
    return { ...run, status: 'waiting', pausedUntil: started.paused_until ?? null, pauseReason: started.pause_reason ?? null }
  }

  const runId = started.run_id!
  const stats = {
    artists_checked: 0,
    artists_changed: 0,
    releases_checked: 0,
    releases_changed: 0,
    references_checked: 0,
    references_changed: 0,
    gone_count: 0,
    failed_count: 0,
  }
  let pauseSeconds: number | null = null
  let pauseReason: 'rate_limited' | 'quota_exceeded' | null = null

  if (!deps.configured) {
    Object.assign(run, { status: 'skipped', error: 'spotify_not_set_up' })
  } else {
    try {
      const outcome = await processItems(db, started.items ?? [], run, stats, { fetchArtist, fetchAlbum, fetchItem, clock, pause })
      pauseSeconds = outcome.pauseSeconds
      pauseReason = outcome.pauseReason
    } catch {
      run.error = 'database_error'
    }
    if (run.error) run.status = 'failed'
  }

  if (pauseSeconds && pauseReason) {
    run.pausedUntil = new Date(clock() + pauseSeconds * 1000).toISOString()
    run.pauseReason = pauseReason
  }

  const { checked, changed, gone, failed, left, requests } = run
  const finished = await db.rpc('spotify_refresh_finish', {
    p_run_id: runId,
    p_status: run.status,
    p_summary: { checked, changed, gone, failed, left, requests },
    p_error: run.error ?? null,
    p_pause_seconds: pauseSeconds,
    p_pause_reason: pauseReason,
    p_requests: requests,
    p_stats: stats,
  })
  if (finished.error) throw finished.error
  return run
}

async function processItems(
  db: SupabaseClient,
  items: RefreshItem[],
  run: SpotifyRefreshRun,
  stats: Record<string, number>,
  deps: Required<Pick<SpotifyRefreshDeps, 'fetchArtist' | 'fetchAlbum' | 'fetchItem' | 'clock' | 'pause'>>,
): Promise<{ pauseSeconds: number | null; pauseReason: 'rate_limited' | 'quota_exceeded' | null }> {
  const { fetchArtist, fetchAlbum, fetchItem, clock, pause } = deps
  const end = clock() + BUDGET_MS
  run.left = items.length

  let inARow = 0
  for (const [index, item] of items.entries()) {
    if (index > 0) await pause(PAUSE_MS)
    const remaining = end - clock()
    if (remaining <= 0) return { pauseSeconds: null, pauseReason: null }

    const signal = AbortSignal.timeout(remaining)
    run.requests += 1

    try {
      const result = await refreshOne(db, item, signal, { fetchArtist, fetchAlbum, fetchItem })
      inARow = 0
      run.left -= 1
      run.checked += 1
      if (result === 'changed') run.changed += 1
      incrementStats(stats, item.kind, result === 'changed')
    } catch (error) {
      if (error instanceof SpotifyError) {
        if (error.status === 429) {
          if (error.quotaExceeded) {
            run.error = 'spotify_quota_exceeded'
            return { pauseSeconds: quotaWaitSeconds(clock(), error.retryAfter), pauseReason: 'quota_exceeded' }
          }
          run.error = 'spotify_busy'
          const wait = Math.max(60, Math.min(error.retryAfter ?? 300, 48 * 3600))
          return { pauseSeconds: wait, pauseReason: 'rate_limited' }
        }
        if (error.status === 401 || error.status === 403 || (error.kind === 'rejected' && error.status === undefined)) {
          run.error = 'spotify_credentials'
          return { pauseSeconds: null, pauseReason: null }
        }
        if (error.status === 404 || error.status === 400) {
          await recordOutcome(db, item, 'gone', 'not_found')
          inARow = 0
          run.left -= 1
          run.checked += 1
          run.gone += 1
          stats.gone_count += 1
          continue
        }
        if (clock() >= end) return { pauseSeconds: null, pauseReason: null }
        await recordOutcome(db, item, 'failed', errorCodeOf(error))
        run.left -= 1
        run.failed += 1
        stats.failed_count += 1
        if (++inARow >= FAILURES_IN_A_ROW) {
          run.error = 'spotify_not_answering'
          return { pauseSeconds: null, pauseReason: null }
        }
        continue
      }
      throw error
    }
  }

  return { pauseSeconds: null, pauseReason: null }
}

function incrementStats(stats: Record<string, number>, kind: RefreshItem['kind'], changed: boolean) {
  if (kind === 'artist') {
    stats.artists_checked += 1
    if (changed) stats.artists_changed += 1
  } else if (kind === 'release') {
    stats.releases_checked += 1
    if (changed) stats.releases_changed += 1
  } else {
    stats.references_checked += 1
    if (changed) stats.references_changed += 1
  }
}

async function refreshOne(
  db: SupabaseClient,
  item: RefreshItem,
  signal: AbortSignal,
  deps: Required<Pick<SpotifyRefreshDeps, 'fetchArtist' | 'fetchAlbum' | 'fetchItem'>>,
): Promise<string> {
  if (item.kind === 'artist') {
    const found = await deps.fetchArtist(item.spotify_id, signal)
    const image = safeImage(found.images?.[0]?.url, ARTIST_IMAGE_PATTERN)
    const res = await db.rpc('record_spotify_artist_refresh', {
      p_artist_id: item.id,
      p_spotify_id: item.spotify_id,
      p_expected_image: item.image_url,
      p_image: image,
      p_spotify_name: typeof found.name === 'string' ? found.name : null,
      p_outcome: 'ok',
      p_error_code: null,
    })
    if (res.error) throw res.error
    return String(res.data ?? 'unchanged')
  }

  if (item.kind === 'release') {
    const found: SpotifyRelease = await deps.fetchAlbum(item.spotify_id, signal)
    const date = normalizeReleaseDate(found.release_date)
    const releaseType = RELEASE_TYPES.has(found.album_type) ? found.album_type : null
    if (!date || !releaseType || !found.name?.trim()) {
      throw new SpotifyError({ kind: 'bad_response' }, 'catalog')
    }
    const image = safeImage(found.images?.[0]?.url, ARTIST_IMAGE_PATTERN)
    const spotifyUrl = safeImage(found.external_urls?.spotify, ALBUM_URL_PATTERN)
    const credits = Array.isArray(found.artists) ? found.artists : null
    const res = await db.rpc('record_spotify_release_refresh', {
      p_release_id: item.id,
      p_spotify_id: item.spotify_id,
      p_name: found.name,
      p_release_type: releaseType,
      p_release_date: date,
      p_total_tracks: typeof found.total_tracks === 'number' && found.total_tracks > 0 ? found.total_tracks : null,
      p_image: image,
      p_spotify_url: spotifyUrl,
      p_artists: credits,
      p_outcome: 'ok',
      p_error_code: null,
    })
    if (res.error) throw res.error
    return String(res.data ?? 'unchanged')
  }

  if (item.ref_kind === 'artist') {
    const found = await deps.fetchArtist(item.spotify_id, signal)
    if (!found.name?.trim()) throw new SpotifyError({ kind: 'bad_response' }, 'catalog')
    const image = safeImage(found.images?.[0]?.url, REFERENCE_IMAGE_PATTERN)
    const res = await db.rpc('record_spotify_reference_refresh', {
      p_reference_id: item.id,
      p_spotify_id: item.spotify_id,
      p_name: found.name,
      p_artists: null,
      p_image: image,
      p_outcome: 'ok',
      p_error_code: null,
    })
    if (res.error) throw res.error
    return String(res.data ?? 'unchanged')
  }

  const found = await deps.fetchItem(item.ref_kind, item.spotify_id, signal)
  const artists = (found.artists ?? []).map((a) => a?.name).filter(Boolean).join(', ')
  if (!found.name?.trim() || !artists) throw new SpotifyError({ kind: 'bad_response' }, 'catalog')
  const image = safeImage(found.images?.[0]?.url, REFERENCE_IMAGE_PATTERN)
  const res = await db.rpc('record_spotify_reference_refresh', {
    p_reference_id: item.id,
    p_spotify_id: item.spotify_id,
    p_name: found.name,
    p_artists: artists,
    p_image: image,
    p_outcome: 'ok',
    p_error_code: null,
  })
  if (res.error) throw res.error
  return String(res.data ?? 'unchanged')
}

async function recordOutcome(db: SupabaseClient, item: RefreshItem, outcome: 'gone' | 'failed', errorCode: string): Promise<void> {
  if (item.kind === 'artist') {
    const res = await db.rpc('record_spotify_artist_refresh', {
      p_artist_id: item.id,
      p_spotify_id: item.spotify_id,
      p_expected_image: item.image_url,
      p_image: null,
      p_spotify_name: null,
      p_outcome: outcome,
      p_error_code: errorCode,
    })
    if (res.error) throw res.error
    return
  }
  if (item.kind === 'release') {
    const res = await db.rpc('record_spotify_release_refresh', {
      p_release_id: item.id,
      p_spotify_id: item.spotify_id,
      p_name: null,
      p_release_type: null,
      p_release_date: null,
      p_total_tracks: null,
      p_image: null,
      p_spotify_url: null,
      p_artists: null,
      p_outcome: outcome,
      p_error_code: errorCode,
    })
    if (res.error) throw res.error
    return
  }
  const res = await db.rpc('record_spotify_reference_refresh', {
    p_reference_id: item.id,
    p_spotify_id: item.spotify_id,
    p_name: null,
    p_artists: null,
    p_image: null,
    p_outcome: outcome,
    p_error_code: errorCode,
  })
  if (res.error) throw res.error
}
