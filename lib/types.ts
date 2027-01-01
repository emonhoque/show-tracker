import type { MyTicket, TicketStatus } from '@/lib/tickets'
import type { ShowSelfDelete } from '@/lib/show-self-delete'
import type { VenuePlace } from '@/lib/place-label'
import type { LifecycleStatus } from '@/lib/show-lifecycle'

export interface ShowArtist {
  artist: string
  position: 'Headliner' | 'Support' | 'Local'
  image_url?: string
  spotify_id: string
  spotify_url: string
  /** The artist identity this billing links to (Phase 6); absent or null for an unresolved entry. */
  artist_id?: string | null
  /** The stored lineup entry this is (MAINT-09); absent for an entry that has not been saved yet. */
  entry_id?: string
  /** Editor only: whether a renamed or relinked entry is still the same act, so artist selections follow it. */
  same_act?: boolean
  /** The linked identity's readable address (MAINT-15), added by the show reads; absent when not linked. */
  artist_slug?: string | null
  /** The linked artist's own name where this billing is written differently (FT-0371); absent when it is the same or not linked. Never saved. */
  artist_name?: string
  /** A specialty or alter-ego set label such as Detox (V2.1 Task 6, FT-0068); absent for a regular set. */
  set_tag?: string | null
  /** Entries of one show sharing this number are one back-to-back performance (FT-0066); absent otherwise. */
  b2b_group?: number | null
}

export const SERIES_TYPES = ['tour', 'festival', 'other'] as const
export type SeriesType = (typeof SERIES_TYPES)[number]

/** The shared information of a series (Phase 5C). A series is a display and navigation container only. */
export interface SeriesRef {
  id: string
  /** Readable address (MAINT-15, MIG-043). */
  slug?: string | null
  name: string
  type: SeriesType | null
  description?: string | null
  artwork_url?: string | null
}

export interface Show {
  id: string
  /** Readable address (MAINT-15, MIG-043); links fall back to the UUID, which redirects. */
  slug?: string | null
  title: string
  date_time: string
  /** Present in Upcoming for a show already in progress. */
  ongoingUntil?: string
  time_local: string
  /** Postponed or cancelled by an administrator; null or absent means the show takes place (lib/show-lifecycle.ts, FT-0293). */
  lifecycle_status?: LifecycleStatus | null
  /** The start first announced, on a show that was moved to another day. */
  rescheduled_from?: string | null
  /** The show was moved after the member's Going or Maybe, and they have not answered since. Only the single show read says so. */
  reconfirm?: boolean
  city: string
  venue: string
  ticket_url?: string | null
  /** Registry key of the official ticketing provider (lib/ticket-providers.ts); null is unspecified. */
  ticket_provider?: string | null
  spotify_url?: string | null
  apple_music_url?: string | null
  google_photos_url?: string | null
  poster_url?: string | null
  notes?: string | null
  show_artists?: ShowArtist[]
  /** Increases with every lineup change; a save that changes the lineup sends the value it started from. */
  lineup_revision?: number
  /** Present only for the viewer's customized past Going shows with unreviewed additions. */
  artistsSeenReview?: boolean
  /** The one series this show belongs to (assigned manually), or null. */
  series_id?: string | null
  /** The venue identity (Phase 6), or null when the venue text is not linked to one. */
  venue_id?: string | null
  /** The venue identity's readable address (MAINT-15), added by the show reads. */
  venue_slug?: string | null
  /** The venue's IANA time zone when an administrator has set one (FT-0321); absent or null means the show zone. */
  venue_time_zone?: string | null
  /** The region and country of the venue record, when set (FT-0368); lib/place-label.ts writes the place from it. */
  venue_place?: VenuePlace | null
  /** The venue is in a city a forecast can be asked for (FT-0393); only the single show read says so. */
  forecast_place?: boolean
  /** The series' shared information, embedded by the list and show reads. */
  series?: SeriesRef | null
  created_at: string
  // Set by /api/shows/upcoming and /api/shows/past from the session user's
  // own RSVP row; never trust a client-supplied name for this (P1-25).
  myStatus?: 'going' | 'maybe' | 'not_going' | null
  /** The session member's own private ticket record (Phase 4A); set by /api/shows/upcoming only. */
  myTicket?: MyTicket
  /** The member's own guest count for this show (FT-0315); absent or 0 for none. */
  myGuests?: number
  /** Present only for a show the session member added and may still delete themselves (FT-0058); see lib/show-self-delete.ts. */
  selfDelete?: ShowSelfDelete
}

export interface RSVP {
  show_id: string
  name: string
  status: 'going' | 'maybe' | 'not_going'
  updated_at: string
}

export interface MemberIdentity {
  /** Null for unclaimed historical responses. */
  userId: string | null
  displayName: string
  avatarUrl: string | null
  /** The member's username, for the profile link (MAINT-01); absent for unclaimed historical responses. */
  username?: string | null
  /** Community-visible ticket status (Phase 4A); absent means unspecified. Set for Going and Maybe only. */
  ticketStatus?: TicketStatus
  /** Guests this Going member is bringing (FT-0315): a count only, set when it is 1 or more. Never attendance. */
  guests?: number
}

export type RSVPSummary = Record<RSVP['status'], MemberIdentity[]>

export interface Artist {
  id: string
  artist_name: string
  spotify_id: string
  spotify_url?: string | null
  /** MAINT-20: the optional Apple Music profile, independent of Spotify. */
  apple_music_artist_id?: string | null
  apple_music_url?: string | null
  soundcloud_url?: string | null
  image_url?: string | null
  genres?: string[] | null
  popularity?: number | null
  followers_count?: number | null
  last_checked: string
  created_at: string
  created_by?: string | null
  is_active: boolean
}

export interface Release {
  id: string
  artist_id: string
  spotify_id: string
  name: string
  release_type: 'album' | 'single' | 'compilation' | 'ep'
  release_date: string
  spotify_url?: string | null
  image_url?: string | null
  total_tracks?: number | null
  external_urls?: Record<string, string> | null
  artists?: Array<{
    id: string
    name: string
  }> | null
  created_at: string
  /** Each credited artist and where its name leads (MAINT-15 part D), resolved by the server from exact Spotify IDs. */
  credits?: ReleaseCredit[]
  /**
   * MAINT-21 (MIG-051): the optional Apple Music release (album, single or EP, or one song on it). All three or none; a
   * release without them is complete. Absent on rows read before MIG-051 is applied.
   */
  apple_music_id?: string | null
  apple_music_url?: string | null
  apple_music_kind?: 'album' | 'song' | null
}

/**
 * One credited artist of a release. `artistId`/`slug`: the artist record with exactly this Spotify ID (its profile);
 * otherwise `spotifyId` alone opens the in-app Spotify artist view; with neither, the name is plain text.
 */
export interface ReleaseCredit {
  name: string
  artistId: string | null
  slug: string | null
  spotifyId: string | null
}

export interface SpotifyArtist {
  id: string
  name: string
  external_urls: {
    spotify: string
  }
  images: Array<{
    url: string
    height: number
    width: number
  }>
  genres: string[]
  /** B-91 hint from the search route: unlinked Show Tracker artists with a similar name. */
  possible_existing?: Array<{ id: string; slug: string | null; artist_name: string; disambiguation: string | null }>
  // Feb 2026: popularity and followers removed from Spotify API responses
  popularity?: number
  followers?: {
    total: number
  }
}

export interface SpotifyRelease {
  id: string
  name: string
  album_type: string
  release_date: string
  external_urls: {
    spotify: string
  }
  images: Array<{
    url: string
    height: number
    width: number
  }>
  total_tracks: number
  artists: Array<{
    id: string
    name: string
  }>
}

// Merch Tracking types
export type MerchCategory =
  | 'shirt'
  | 'hoodie'
  | 'vinyl'
  | 'poster'
  | 'hat'
  | 'pin'
  | 'sticker'
  | 'flag'
  | 'jersey'
  | 'jacket'
  | 'accessory'
  | 'other'

export type MerchCondition = 'new' | 'good' | 'worn' | 'sealed'

export type PurchaseSource = 'concert' | 'online' | 'resale' | 'gift' | 'other'

export interface MerchItem {
  id: string
  user_id: string
  artist_name: string
  artist_id?: string | null
  show_id?: string | null
  name: string
  category: MerchCategory
  variant?: string | null
  quantity: number
  condition: MerchCondition
  purchase_date?: string | null
  purchase_price_minor?: number | null
  currency: string
  purchase_source?: PurchaseSource | null
  is_signed: boolean
  is_limited_edition: boolean
  is_custom: boolean
  notes?: string | null
  created_at: string
  updated_at: string
  // Joined data
  images?: MerchItemImage[]
  show?: Pick<Show, 'id' | 'title' | 'date_time' | 'venue'> & { zone?: { time_zone: string | null } | null } | null
  artist?: Pick<Artist, 'id' | 'artist_name' | 'image_url'> | null
}

export interface MerchItemImage {
  id: string
  merch_item_id: string
  image_url: string
  display_order: number
  created_at: string
}

export interface MerchStats {
  totalItems: number
  totalQuantity: number
  totalSpent: number
  categoryBreakdown: Record<string, number>
  topArtist: { name: string; count: number } | null
  signedCount: number
  limitedEditionCount: number
  customCount: number
}
