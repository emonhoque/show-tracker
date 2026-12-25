// WS-H (FT-0355): one resumable batch of the popularity import. Pure over its dependencies, so the limits are testable.
// Every request is claimed (counted) before it is sent, so a failure or a retry uses the budget too. The batch stops on
// the first sign of trouble: no claim left, a rate-limit answer, a provider that reports almost nothing left, or an error.
// Nothing is written for an error or a rate limit, so the last good snapshot stays. Interrupting loses nothing: each
// result is recorded as soon as it arrives and the next batch continues with the artists still without one.
import { SONGSTATS_SPACING_MS, type PopularityValues, type SongstatsOutcome } from './songstats'

export type BatchStop = 'finished' | 'budget' | 'rate_limited' | 'provider_low' | 'error' | 'limit'

export interface BatchDeps {
  year: number
  /** Most requests this batch may send. */
  limit: number
  next(limit: number): Promise<Array<{ artist_id: string; spotify_id: string }>>
  /** Counts one attempt. Returns false when the period's cap is spent. */
  claim(): Promise<boolean>
  fetchOne(spotifyId: string): Promise<SongstatsOutcome>
  record(artistId: string, spotifyId: string, values: PopularityValues | null): Promise<void>
  sleep(ms: number): Promise<void>
}

export interface BatchResult { requested: number; recorded: number; unknown: number; stop: BatchStop }

/** The provider is asked to stop short of its own allowance, so a miscount can never become a paid request. */
const PROVIDER_FLOOR = 1

export async function runPopularityBatch(deps: BatchDeps): Promise<BatchResult> {
  const result: BatchResult = { requested: 0, recorded: 0, unknown: 0, stop: 'finished' }
  const artists = await deps.next(deps.limit)
  if (artists.length === 0) return result
  for (const artist of artists) {
    if (result.requested >= deps.limit) { result.stop = 'limit'; return result }
    if (!(await deps.claim())) { result.stop = 'budget'; return result }
    if (result.requested > 0) await deps.sleep(SONGSTATS_SPACING_MS)
    result.requested++
    const outcome = await deps.fetchOne(artist.spotify_id)
    if (outcome.kind === 'rate_limited') { result.stop = 'rate_limited'; return result }
    if (outcome.kind === 'error') { result.stop = 'error'; return result }
    if (outcome.kind === 'ok') {
      await deps.record(artist.artist_id, artist.spotify_id, outcome.values)
      result.recorded++
    } else {
      await deps.record(artist.artist_id, artist.spotify_id, null)
      result.unknown++
    }
    if (outcome.remaining !== null && outcome.remaining <= PROVIDER_FLOOR) { result.stop = 'provider_low'; return result }
  }
  result.stop = artists.length >= deps.limit ? 'limit' : 'finished'
  return result
}
