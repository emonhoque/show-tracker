import type { ArtistIdentity } from '@/lib/entities'
import type { VenueChoice } from '@/lib/show-editor/draft'

export type ArtistOption = ArtistIdentity & { lineup_count?: number }
export interface SpotifyOption { id: string; name: string; image: string | null }
export type VenueOption = VenueChoice & { shows?: number; alias?: string }
/** What a new venue is made of. */
export interface NewVenue { name: string; city: string; region: string; country: string; time_zone: string; address: string }
/** An artist the form can put in the lineup. Without an `id` it is one the import adds later. */
export type ChosenArtist = Pick<ArtistIdentity, 'artist_name'> & Partial<Pick<ArtistIdentity, 'spotify_id' | 'spotify_url' | 'image_url'>> & { id: string | null }

/**
 * What the form needs from outside, handed in by who opens it. Add Show and Edit Show create an artist or a venue at once, as ever; the import
 * review only notes it for later. The form cannot tell the difference, so it can never save an import early.
 */
export interface ShowEditorLookups {
  searchArtists: (query: string, signal: AbortSignal) => Promise<ArtistOption[]>
  searchSpotify: (query: string) => Promise<SpotifyOption[]>
  /** Null when the person stopped at the question whether it is an artist there already. */
  createArtist: (artist: { name: string; note: string; spotify_id: string | null }) => Promise<ChosenArtist | null>
  searchVenues: (query: string, signal: AbortSignal) => Promise<VenueOption[]>
  readVenue: (id: string, signal: AbortSignal) => Promise<VenueChoice | null>
  createVenue: (venue: NewVenue) => Promise<VenueChoice>
}
