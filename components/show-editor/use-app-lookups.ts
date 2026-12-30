'use client'

import { useMemo, type ReactNode } from 'react'
import { useArtistIdentityChoice } from '@/components/ArtistIdentityChoice'
import type { ArtistOption, NewVenue, ShowEditorLookups, SpotifyOption, VenueOption } from '@/components/show-editor/lookups'
import type { ArtistIdentity, VenueIdentity } from '@/lib/entities'
import type { VenueChoice } from '@/lib/show-editor/draft'
import { fetchNew } from '@/lib/create-once'

const linked = (venue: VenueIdentity): VenueChoice => ({
  kind: 'linked', id: venue.id, name: venue.name, city: venue.city, address: venue.address ?? null, region: venue.region ?? null, country: venue.country ?? null, time_zone: venue.time_zone ?? null,
})

async function answer<T>(response: Response, failed: string): Promise<T> {
  const body = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) throw new Error(body.error || failed)
  return body
}

/** The lookups of Add Show and Edit Show: this application's own artists and venues, and Spotify. A new artist or venue exists at once. */
export function useAppLookups(): { lookups: ShowEditorLookups; dialog: ReactNode } {
  const { submit, dialog } = useArtistIdentityChoice()
  const lookups = useMemo<ShowEditorLookups>(() => ({
    searchArtists: async (query, signal) =>
      (await answer<{ artists?: ArtistOption[] }>(await fetch(`/api/artists/identities?q=${encodeURIComponent(query)}`, { signal }), 'Could not search artists.')).artists ?? [],
    searchSpotify: async (query) => {
      const { artists } = await answer<{ artists?: Array<{ id: string; name: string; images?: Array<{ url: string }> }> }>(await fetch(`/api/artists/search?q=${encodeURIComponent(query)}`), 'Spotify search failed.')
      return (artists ?? []).map((artist): SpotifyOption => ({ id: artist.id, name: artist.name, image: artist.images?.[0]?.url ?? null }))
    },
    createArtist: async ({ name, note, spotify_id }) => {
      const response = await submit('/api/artists/identities', { artist_name: name, ...(note ? { disambiguation: note } : {}), ...(spotify_id ? { spotify_id } : {}) })
      if (!response) return null
      const { artist } = await answer<{ artist?: ArtistIdentity }>(response, 'Could not create the artist.')
      if (!artist) throw new Error('Could not create the artist.')
      return artist
    },
    searchVenues: async (query, signal) =>
      ((await answer<{ venues?: Array<VenueIdentity & { show_count?: number; matched_alias?: string }> }>(await fetch(`/api/venues?q=${encodeURIComponent(query)}`, { signal }), 'Could not search venues.')).venues ?? [])
        .map((venue): VenueOption => ({ ...linked(venue), shows: venue.show_count, alias: venue.matched_alias })),
    readVenue: async (id, signal) => {
      const { venue } = await answer<{ venue?: VenueIdentity }>(await fetch(`/api/venues/${id}`, { signal }), 'Could not load the venue.')
      return venue ? linked(venue) : null
    },
    createVenue: async (venue: NewVenue) => {
      const body = { name: venue.name, city: venue.city, address: venue.address || null, region: venue.region || null, country: venue.country || null, time_zone: venue.time_zone || null }
      const made = await answer<{ venue?: VenueIdentity }>(await fetchNew('/api/venues', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), 'Could not add the venue.')
      if (!made.venue) throw new Error('Could not add the venue.')
      return linked(made.venue)
    },
  }), [submit])
  return { lookups, dialog }
}
