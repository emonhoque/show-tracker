// WS-H (FT-0355): the one place that talks to Songstats. A Spotify artist id is sent as it is, so the provider resolves the
// identity and a name is never searched. Only the six stored figures are read from the answer; the rest is dropped.
// A figure the provider did not return is null (unknown), never zero. The key is passed in and is never part of a result.

import { answerOfStatus, serviceAnswered } from '@/lib/admin-alerts/services.server'

export interface PopularityValues {
  spotify_listeners: number | null
  spotify_followers: number | null
  tracklist_unique_support: number | null
  tracklist_total_support: number | null
  beatport_dj_charts: number | null
  traxsource_dj_charts: number | null
}

export type SongstatsOutcome =
  | { kind: 'ok'; values: PopularityValues; remaining: number | null }
  | { kind: 'unknown'; remaining: number | null }
  | { kind: 'rate_limited' }
  | { kind: 'error' }

export const SONGSTATS_HOST = 'songstats.p.rapidapi.com'
/** The provider's limit is one request a second; the import waits longer between two. */
export const SONGSTATS_SPACING_MS = 1500

/** Reject empty and placeholder values before a provider batch claims its first request. */
export function configuredSongstatsKey(value: string | undefined): string | null {
  const key = value?.trim()
  if (!key || /[\s<>{}]/.test(key) || /^(?:your[-_].*|example|placeholder|replace[-_]?me)$/i.test(key)) return null
  return key
}

const whole = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null

function source(stats: unknown, name: string): Record<string, unknown> | null {
  if (!Array.isArray(stats)) return null
  const hit = stats.find((entry) => entry && typeof entry === 'object' && (entry as { source?: unknown }).source === name)
  const data = hit && (hit as { data?: unknown }).data
  return data && typeof data === 'object' ? data as Record<string, unknown> : null
}

/** Pure: the six stored figures from a statistics answer. Null when the answer holds none of them. */
export function parseSongstatsStats(body: unknown): PopularityValues | null {
  const stats = body && typeof body === 'object' ? (body as { stats?: unknown }).stats : null
  const spotify = source(stats, 'spotify')
  const tracklist = source(stats, 'tracklist')
  const beatport = source(stats, 'beatport')
  const traxsource = source(stats, 'traxsource')
  const values: PopularityValues = {
    spotify_listeners: whole(spotify?.monthly_listeners_current),
    spotify_followers: whole(spotify?.followers_total),
    tracklist_unique_support: whole(tracklist?.unique_support_total),
    tracklist_total_support: whole(tracklist?.total_support_total),
    beatport_dj_charts: whole(beatport?.dj_charts_total),
    traxsource_dj_charts: whole(traxsource?.dj_charts_total),
  }
  return Object.values(values).some((value) => value !== null) ? values : null
}

export async function fetchSongstatsPopularity(
  spotifyId: string, key: string, fetchImpl: typeof fetch = fetch,
): Promise<SongstatsOutcome> {
  try {
    const response = await fetchImpl(
      `https://${SONGSTATS_HOST}/artists/stats?spotify_artist_id=${encodeURIComponent(spotifyId)}`,
      { headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': SONGSTATS_HOST }, cache: 'no-store', signal: AbortSignal.timeout(8000) },
    )
    serviceAnswered('songstats', answerOfStatus(response.status))
    if (response.status === 429) return { kind: 'rate_limited' }
    const header = Number(response.headers.get('x-ratelimit-requests-remaining'))
    const remaining = response.headers.get('x-ratelimit-requests-remaining') !== null && Number.isFinite(header) ? header : null
    if (response.status === 404) return { kind: 'unknown', remaining }
    if (!response.ok) return { kind: 'error' }
    const body = await response.json().catch(() => null) as { stats?: unknown } | null
    // An answer that cannot be read is a failure. "Unknown" is only for an artist the provider answers about and has no figures for.
    if (!Array.isArray(body?.stats)) return { kind: 'error' }
    const values = parseSongstatsStats(body)
    return values ? { kind: 'ok', values, remaining } : { kind: 'unknown', remaining }
  } catch (error) {
    serviceAnswered('songstats', (error as Error)?.name === 'TimeoutError' ? 'timeout' : 'unavailable')
    return { kind: 'error' }
  }
}
