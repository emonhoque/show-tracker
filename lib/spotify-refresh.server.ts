import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { ADMIN_TIME_ZONE } from '@/lib/admin-time'
import { shiftDay } from '@/lib/show-calendar'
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
/** So many requests in a row without an answer mean that Spotify is not answering, not that one item is odd. */
const FAILURES_IN_A_ROW = 3
/** More failed items than this in one run are no longer single odd ones, whatever the reason: the quota is not spent on the rest. */
const MAX_FAILED = 20
/** SQLSTATE of a write that was refused because of this row: its data (22), a rule about it (23), or another writer at the same moment. */
const ABOUT_THIS_ROW = /^(?:22|23|40)|^55P03$/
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
  status: 'succeeded' | 'failed' | 'skipped' | 'busy' | 'disabled' | 'not_approved' | 'waiting'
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
    | 'too_many_failures'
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
  status: 'disabled' | 'not_approved' | 'busy' | 'waiting' | 'started'
  run_id?: string
  items?: RefreshItem[]
  paused_until?: string | null
  pause_reason?: 'rate_limited' | 'quota_exceeded' | null
}

/** Whole seconds until the next 00:05 America/New_York, with a one-hour minimum and any longer Retry-After. */
export function quotaWaitSeconds(nowMs: number, retryAfter?: number): number {
  const today = formatInTimeZone(nowMs, ADMIN_TIME_ZONE, 'yyyy-MM-dd')
  const next = fromZonedTime(`${shiftDay(today, 1)}T00:05:00`, ADMIN_TIME_ZONE).getTime()
  return Math.max(3600, Math.ceil((next - nowMs) / 1000), providerWaitSeconds(retryAfter ?? 0))
}

function providerWaitSeconds(seconds: number): number {
  // The database takes a PostgreSQL integer. Honour provider waits throughout its supported range.
  return Math.min(seconds, 2_147_483_647)
}

function normalizeReleaseDate(date: string): string | null {
  if (!DATE.test(date)) return null
  const normalized = `${date}-01-01`.slice(0, 10)
  // A day the calendar has (not 30 February) in a year it has: Spotify gives 0000 for some releases, which no database takes.
  const day = new Date(`${normalized}T00:00:00Z`)
  return normalized >= '0001' && Number.isFinite(day.getTime()) && day.toISOString().startsWith(normalized) ? normalized : null
}

function safeImage(url: unknown, pattern: RegExp): string | null {
  return typeof url === 'string' && pattern.test(url) ? url : null
}

/** The SQLSTATE when the database refused this row and nothing else is wrong with it; null for everything that concerns more than one item. */
function refusedRow(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) && ABOUT_THIS_ROW.test(code) ? code : null
}

function errorCodeOf(error: unknown): string {
  const refused = refusedRow(error)
  if (refused) return `write_refused_${refused.toLowerCase()}`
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
  if (started.status === 'disabled' || started.status === 'not_approved' || started.status === 'busy') return { ...run, status: started.status }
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
    } catch (error) {
      console.error('Spotify refresh stopped by the database:', (error as { code?: string } | null)?.code ?? 'unexpected')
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
  const over = { pauseSeconds: null, pauseReason: null }
  run.left = items.length

  // Requests in a row that got no answer, and items whose write the database refused.
  let unanswered = 0, refused = 0
  for (const [index, item] of items.entries()) {
    if (index > 0) await pause(PAUSE_MS)
    const remaining = end - clock()
    if (remaining <= 0) break

    const signal = AbortSignal.timeout(remaining)
    run.requests += 1

    try {
      const result = await refreshOne(db, item, signal, { fetchArtist, fetchAlbum, fetchItem })
      unanswered = 0
      run.left -= 1
      run.checked += 1
      if (result === 'changed') run.changed += 1
      incrementStats(stats, item.kind, result === 'changed')
    } catch (error) {
      if (error instanceof SpotifyError) {
        // From the catalog or from the address that gives the access token: Spotify asks to wait either way.
        if (error.kind === 'rate_limited') {
          if (error.quotaExceeded) {
            run.error = 'spotify_quota_exceeded'
            return { pauseSeconds: quotaWaitSeconds(clock(), error.retryAfter), pauseReason: 'quota_exceeded' }
          }
          run.error = 'spotify_busy'
          const wait = Math.max(60, providerWaitSeconds(error.retryAfter ?? 300))
          return { pauseSeconds: wait, pauseReason: 'rate_limited' }
        }
        if (error.status === 401 || error.status === 403 || (error.kind === 'rejected' && error.status === undefined)) {
          run.error = 'spotify_credentials'
          return over
        }
        if (error.status === 404 || error.status === 400) {
          unanswered = 0
          if (!await recordOutcome(db, item, 'gone', 'not_found')) continue
          run.left -= 1
          run.checked += 1
          run.gone += 1
          stats.gone_count += 1
          continue
        }
        if (clock() >= end) break
        unanswered = error.kind === 'timeout' || error.kind === 'unavailable' ? unanswered + 1 : 0
        // Without an access token nothing was asked about this item: it stays as it is and keeps its place.
        if (error.asked === 'token') {
          if (unanswered >= FAILURES_IN_A_ROW) break
          continue
        }
      } else if (refusedRow(error)) {
        unanswered = 0
        refused += 1
        console.error('Spotify refresh: the database refused one item:', item.kind, refusedRow(error))
      } else {
        throw error
      }
      await recordOutcome(db, item, 'failed', errorCodeOf(error))
      run.left -= 1
      run.failed += 1
      stats.failed_count += 1
      if (unanswered >= FAILURES_IN_A_ROW || run.failed >= MAX_FAILED) break
    }
  }

  if (unanswered >= FAILURES_IN_A_ROW) run.error = 'spotify_not_answering'
  // One refused item is that item's matter as long as the database takes others. If it took none, the fault is not in the items.
  else if (refused > 0 && run.checked === 0) run.error = 'database_error'
  else if (run.failed >= MAX_FAILED) run.error = 'too_many_failures'
  return over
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

/** Notes that an item failed or is gone. False when the database refused just that, as for a release deleted this moment: the run goes on. */
async function recordOutcome(db: SupabaseClient, item: RefreshItem, outcome: 'gone' | 'failed', errorCode: string): Promise<boolean> {
  const about = { p_spotify_id: item.spotify_id, p_outcome: outcome, p_error_code: errorCode, p_image: null }
  const { error } = item.kind === 'artist'
    ? await db.rpc('record_spotify_artist_refresh', { p_artist_id: item.id, p_expected_image: item.image_url, p_spotify_name: null, ...about })
    : item.kind === 'release'
      ? await db.rpc('record_spotify_release_refresh', {
        p_release_id: item.id, p_name: null, p_release_type: null, p_release_date: null, p_total_tracks: null, p_spotify_url: null, p_artists: null, ...about,
      })
      : await db.rpc('record_spotify_reference_refresh', { p_reference_id: item.id, p_name: null, p_artists: null, ...about })
  if (!error) return true
  if (refusedRow(error)) return false
  throw error
}
