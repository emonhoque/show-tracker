'use client'

import { useState } from 'react'
import type { ArtistOption, ShowEditorLookups, VenueOption } from '@/components/show-editor/lookups'
import type { ArtistIdentity, VenueIdentity } from '@/lib/entities'
import { emptyNotes, newVenueChoice, nextRef, packageId, packageMatches, venueFields, type EditNotes } from '@/lib/show-import/editor-draft'
import type { ReviewContext } from '@/lib/show-import/review'
import { spotifyChoiceConflict } from '@/lib/show-import/review'
import type { SpotifyCandidate, SuggestionQueue } from '@/lib/spotify-suggestions'

const read = async <T,>(url: string, signal: AbortSignal | undefined, failed: string): Promise<T> => {
  const response = await fetch(url, { signal, cache: 'no-store' })
  const body = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) throw new Error(body.error || failed)
  return body
}

/**
 * The lookups of the import review. They search Show Tracker and Spotify like those of Add Show, and also the new venues and artists of the
 * package; but a new venue or artist is only noted. It exists in `notes` until the review is saved, and in Show Tracker once the import is.
 */
export function createReviewLookups(context: () => ReviewContext, queue: SuggestionQueue): { lookups: ShowEditorLookups; notes: EditNotes } {
  const notes = emptyNotes()
  const seen = new Map<string, SpotifyCandidate>()
  const artist = (rest: Partial<ArtistIdentity> & Pick<ArtistIdentity, 'id' | 'artist_name'>): ArtistOption => ({
    disambiguation: null, spotify_id: null, spotify_url: null, apple_music_artist_id: null, apple_music_url: null, soundcloud_url: null, image_url: null, is_active: null, ...rest,
  })
  const lookups: ShowEditorLookups = {
    searchArtists: async (query, signal) => {
      const { manifest, entities } = context()
      const { artists = [] } = await read<{ artists?: ArtistOption[] }>(`/api/artists/identities?q=${encodeURIComponent(query)}`, signal, 'Could not search artists.')
      for (const { id, artist_name, disambiguation, spotify_id, image_url, apple_music_url, soundcloud_url, apple_music_absent, soundcloud_absent } of artists) {
        notes.knownArtists.set(id, { id, artist_name, disambiguation, spotify_id, slug: null, image_url, apple_music_url, soundcloud_url, apple_music_absent, soundcloud_absent })
      }
      const own = packageMatches({ manifest, entities }, 'artist', query).map((ref) => artist({ id: packageId(ref), artist_name: manifest.artists.find((entry) => entry.ref === ref)!.name, disambiguation: 'new in this package' }))
      return [...own, ...artists]
    },
    searchSpotify: async (query) => {
      const answer = await queue.search(query)
      if (answer.status !== 'ready') throw new Error(answer.status === 'failed' && answer.reason === 'rate-limited' ? `Spotify is busy. Try again in ${queue.secondsUntilResume()} seconds.` : 'Spotify cannot be searched right now.')
      for (const candidate of answer.candidates) seen.set(candidate.id, candidate)
      return answer.candidates.map(({ id, name, image_url }) => ({ id, name, image: image_url }))
    },
    createArtist: async ({ name, note, spotify_id }) => {
      const { manifest, entities } = context()
      const profile = spotify_id ? seen.get(spotify_id) : undefined
      if (profile?.show_tracker) {
        const { id, artist_name } = profile.show_tracker
        notes.knownArtists.set(id, { id, artist_name, disambiguation: null, spotify_id, slug: null, image_url: profile.image_url })
        return { id, artist_name, spotify_id, image_url: profile.image_url }
      }
      // One profile is one artist, also inside the package.
      const twin = spotify_id && (spotifyChoiceConflict(manifest, entities, '', spotify_id) ?? [...notes.artists.values()].find((entry) => entry.spotify?.id === spotify_id)?.ref)
      const ref = twin || nextRef(manifest.artists, notes.artists)
      if (!twin) notes.artists.set(ref, { ref, name, note, spotify: spotify_id ? { id: spotify_id, name, image: profile?.image_url ?? null } : null })
      return { id: packageId(ref), artist_name: name, spotify_id, image_url: profile?.image_url ?? null }
    },
    searchVenues: async (query, signal) => {
      const { manifest, entities } = context()
      const { venues = [] } = await read<{ venues?: Array<VenueIdentity & { slug?: string | null; show_count?: number; matched_alias?: string }> }>(`/api/venues?q=${encodeURIComponent(query)}`, signal, 'Could not search venues.')
      for (const { id, name, city, address, slug, region, country, time_zone } of venues) notes.knownVenues.set(id, { id, name, city, address, slug: slug ?? null, region: region ?? null, country: country ?? null, time_zone: time_zone ?? null })
      const own = packageMatches({ manifest, entities }, 'venue', query).map((ref): VenueOption => ({ ...newVenueChoice(ref, venueFields(manifest, ref)), alias: undefined }))
      return [...own, ...venues.map((venue): VenueOption => ({ kind: 'linked', id: venue.id, name: venue.name, city: venue.city, address: venue.address ?? null, region: venue.region ?? null,
        country: venue.country ?? null, time_zone: venue.time_zone ?? null, shows: venue.show_count, alias: venue.matched_alias }))]
    },
    // Every venue the review opens a show with is known in full.
    readVenue: async () => null,
    createVenue: async (venue) => {
      const ref = nextRef(context().manifest.venues, notes.venues)
      notes.venues.set(ref, venue)
      return newVenueChoice(ref, venue)
    },
  }
  return { lookups, notes }
}

/** One set of lookups for as long as a form or a row is open: what it noted is dropped with it. */
export function useReviewLookups(ctx: ReviewContext, queue: SuggestionQueue) {
  const [own] = useState(() => {
    const latest = { ctx }
    return { latest, ...createReviewLookups(() => latest.ctx, queue) }
  })
  // The review does not change while a form is open, except by the form itself.
  return own
}
