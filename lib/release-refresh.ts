import type { SupabaseClient } from '@supabase/supabase-js'
import { mapSpotifyReleaseToRelease } from '@/lib/spotify'
import type { SpotifyRelease } from '@/lib/types'

/** Spotify dates a release by its day, its month or only its year; the catalog stores a day, the first one of what is known. */
const DATE = /^\d{4}(-\d{2}){0,2}$/
const wholeDate = (date: string) => `${date}-01-01`.slice(0, 10)

/** Whether an entry has what the catalog cannot do without. One incomplete entry must not keep the others of its artist from being stored. */
const isStorable = (release: SpotifyRelease) => typeof release.name === 'string' && release.name.trim() !== ''
  && typeof release.release_date === 'string' && DATE.test(release.release_date) && Number.isFinite(Date.parse(wholeDate(release.release_date)))
  && typeof release.external_urls?.spotify === 'string'

/**
 * Stores an artist's Spotify releases: one canonical row per Spotify release (releases_spotify_id_key).
 *
 * A release not stored yet is inserted with `artist_id` = the artist whose refresh found it. A release already stored
 * (a collaboration another credited artist's refresh found first) keeps its `artist_id`: only its Spotify metadata
 * and credits are updated, so the association never depends on the order artists are refreshed in (MAINT-15 part D).
 * Credited artists are associated through the stored credits' Spotify IDs (MIG-041), not through `artist_id`.
 *
 * Returns the number of releases newly stored, or the database error.
 */
export async function storeArtistReleases(
  db: SupabaseClient,
  artistId: string,
  releases: readonly SpotifyRelease[],
): Promise<{ inserted: number; error: { message: string } | null }> {
  const usable = releases.filter(isStorable)
  if (usable.length < releases.length) console.warn(`${releases.length - usable.length} releases of one artist came without a name, date or address and were left out`)
  if (usable.length === 0) return { inserted: 0, error: null }
  const rows = usable.map((release) => mapSpotifyReleaseToRelease({ ...release, release_date: wholeDate(release.release_date) }, artistId))
  // Insert what is new; an existing row (concurrent refresh included) is left untouched by this statement.
  const { data: inserted, error: insertError } = await db
    .from('releases')
    .upsert(rows, { onConflict: 'spotify_id', ignoreDuplicates: true })
    .select('spotify_id')
  if (insertError) return { inserted: 0, error: insertError }

  const insertedIds = new Set((inserted ?? []).map((row: { spotify_id: string }) => row.spotify_id))
  const existing = rows.filter((row) => !insertedIds.has(row.spotify_id))
    .map((row) => {
      const metadata: Partial<typeof row> = { ...row }
      delete metadata.artist_id
      return metadata
    })
  // An answer without a picture says nothing about the stored one, so it stays. One statement writes the same columns for all of its rows.
  const bare = existing.filter((row) => !row.image_url)
  for (const row of bare) delete row.image_url
  for (const group of [existing.filter((row) => row.image_url), bare]) {
    if (group.length === 0) continue
    const { error: updateError } = await db
      .from('releases')
      .upsert(group, { onConflict: 'spotify_id', ignoreDuplicates: false })
      .select('spotify_id')
    if (updateError) return { inserted: insertedIds.size, error: updateError }
  }
  // Mark these releases fresh for FT-0414 so the weekly refresh does not re-fetch what a member just refreshed.
  if (typeof db.rpc === 'function') {
    const marked = await db.rpc('mark_spotify_releases_checked', {
      p_spotify_ids: usable.map((release) => release.id),
      p_source: 'manual',
    })
    if (marked?.error) console.warn('Could not mark refreshed releases as checked:', marked.error.message)
  }
  return { inserted: insertedIds.size, error: null }
}

/** A tracked artist is read from Spotify at most once in this window, however many members ask (FT-0151, DR-134). */
export const REFRESH_COOLDOWN_SECONDS = 10 * 60

/** A list of ids travels in the request address, so a claim over many artists is made in batches of this size. */
const CLAIM_BATCH = 100

export interface RefreshClaimArtist {
  id: string
  last_checked: string | null
  created_at?: string | null
}

/** Nothing has refreshed this artist yet: the check time still holds the insert default, the same as `created_at`. */
const neverRefreshed = (artist: RefreshClaimArtist) => artist.last_checked === null || artist.last_checked === artist.created_at

/** Whole seconds until the artist may be refreshed again; 0 when it may be now. */
export function refreshWaitSeconds(artist: RefreshClaimArtist, now = Date.now()): number {
  if (neverRefreshed(artist)) return 0
  return Math.max(0, Math.ceil(REFRESH_COOLDOWN_SECONDS - (now - Date.parse(artist.last_checked as string)) / 1000))
}

/**
 * Takes the artists this request may refresh by moving `last_checked` forward, only where it is still older than the
 * cooldown (or still the value read, for an artist never refreshed). The database applies each condition to the row it
 * locks, so two requests, on the same server or not, never both take an artist: that is the single-flight guard, and the
 * stamp it leaves is the cooldown. `releaseClaim` puts the old time back when the refresh of an artist fails.
 */
export async function claimRefresh<T extends RefreshClaimArtist>(
  db: SupabaseClient,
  artists: readonly T[],
  now = new Date(),
): Promise<{ claimed: T[]; stamp: string; error: { message: string } | null }> {
  const stamp = now.toISOString()
  const cutoff = new Date(now.getTime() - REFRESH_COOLDOWN_SECONDS * 1000).toISOString()
  const due = artists.filter((artist) => refreshWaitSeconds(artist, now.getTime()) === 0)
  if (due.length === 0) return { claimed: [], stamp, error: null }

  const taken = new Set<string>()
  // A claim that fails part way gives back what it had taken: nothing will refresh those artists.
  const fail = async (error: { message: string }) => {
    for (const artist of due) if (taken.has(artist.id)) await releaseClaim(db, artist, stamp)
    return { claimed: [] as T[], stamp, error }
  }

  // Only the artists handed in, and of those only the ones past the cooldown: an artist outside this request is never
  // stamped, because nothing here would read it. One statement per batch, so a second request finds nothing to take.
  for (let start = 0; start < due.length; start += CLAIM_BATCH) {
    const ids = due.slice(start, start + CLAIM_BATCH).map((artist) => artist.id)
    const { data, error } = await db.from('artists').update({ last_checked: stamp }).eq('is_active', true)
      .or(`last_checked.is.null,last_checked.lt.${cutoff}`).in('id', ids).select('id')
    if (error) return fail(error)
    for (const row of (data ?? []) as { id: string }[]) taken.add(row.id)
  }

  // A just-added artist is inside the window by its insert default; compare and set, one by one.
  for (const artist of due) {
    if (taken.has(artist.id) || artist.last_checked === null || artist.last_checked !== artist.created_at) continue
    const { data: row, error: claimError } = await db.from('artists').update({ last_checked: stamp })
      .eq('id', artist.id).eq('last_checked', artist.last_checked).select('id')
    if (claimError) return fail(claimError)
    if (row && row.length > 0) taken.add(artist.id)
  }
  return { claimed: due.filter((artist) => taken.has(artist.id)), stamp, error: null }
}

/** Gives an artist back after a failed refresh: the earlier check time returns, unless something newer has written it. */
export async function releaseClaim(db: SupabaseClient, artist: RefreshClaimArtist, stamp: string): Promise<void> {
  const { error } = await db.from('artists').update({ last_checked: artist.last_checked })
    .eq('id', artist.id).eq('last_checked', stamp)
  if (error) console.error('Error releasing a release refresh claim:', error.message)
}
