// MAINT-22 (22A, 22B): the Show Management and Venue Management directory model. Pure and client-safe: query parsing,
// labels and the row types the server returns. The database functions admin_show_directory and admin_venue_directory
// (MIG-052) do the searching, filtering, sorting and paging; nothing here reads or writes data.
import { z } from 'zod'
import { isPlaceholderVenueText } from '@/lib/entities'
import type { LifecycleStatus } from '@/lib/show-lifecycle'

export const DIRECTORY_PAGE_SIZE = 25

// ---- Shows ---------------------------------------------------------------------------------------------------------

export const SHOW_WHEN = ['all', 'upcoming', 'past'] as const
export type ShowWhen = (typeof SHOW_WHEN)[number]
export const SHOW_WHEN_LABELS: Record<ShowWhen, string> = { all: 'All', upcoming: 'Upcoming', past: 'Past' }

export const SHOW_SORTS = ['date_desc', 'date_asc', 'title', 'venue', 'added'] as const
export type ShowSort = (typeof SHOW_SORTS)[number]
export const SHOW_SORT_LABELS: Record<ShowSort, string> = {
  date_desc: 'Newest date first',
  date_asc: 'Oldest date first',
  title: 'Title A–Z',
  venue: 'Venue A–Z',
  added: 'Recently added',
}

/**
 * Completeness filters (A4). Each is derived from the data model and names something an administrator may want to
 * complete; optional fields (group, ticket link, notes, photos) are never offered as gaps.
 * 'no_headliner' is a filter only: a show without a headliner is valid, so no row is marked for it (FT-0357).
 */
/** FT-0239: what the ticket link itself shows (lib/ticket-link-review.ts). Shown as their own filter; the server works them out, not the directory function. */
export const TICKET_LINK_FLAGS = ['ticket_broken', 'ticket_check', 'ticket_old', 'ticket_missing'] as const
export type TicketLinkFlag = (typeof TICKET_LINK_FLAGS)[number]
export const isTicketLinkFlag = (flag: string | null | undefined): flag is TicketLinkFlag => TICKET_LINK_FLAGS.includes(flag as TicketLinkFlag)
/** What a row says about its link: the reasons, the site, and the link itself when it can be opened. */
export interface TicketLinkNote { reasons: string[]; site: string | null; href: string | null }

// FT-0239: 'mirror', 'placeholder', 'venue_known' and 'venue_differs' are queues Data Management links to that are not gaps shown on a row.
export const SHOW_FLAGS = ['no_poster', 'no_lineup', 'no_headliner', 'unlinked', 'no_venue', 'time', 'no_rsvp', 'no_rsvp_year', 'mirror', 'placeholder', 'clock', 'venue_known', 'venue_differs', ...TICKET_LINK_FLAGS] as const
export type ShowFlag = (typeof SHOW_FLAGS)[number]
export const SHOW_FLAG_LABELS: Record<ShowFlag, string> = {
  no_poster: 'No artwork',
  no_lineup: 'No lineup',
  no_headliner: 'No headliner',
  unlinked: 'Unlinked artists',
  no_venue: 'No venue record',
  time: 'Unusual time',
  no_rsvp: 'No RSVPs',
  no_rsvp_year: 'No RSVPs, over a year ago',
  mirror: 'Lineup copy out of step',
  placeholder: 'Placeholder venue',
  clock: 'Two start times',
  venue_known: 'Venue has a record, not linked',
  venue_differs: 'Venue text differs',
  ticket_broken: 'Link cannot open',
  ticket_check: 'Link to check',
  ticket_old: 'Link may be out of date',
  ticket_missing: 'No link yet',
}

/** FT-0362: shows nobody answered at all ("Not going" is an answer too). Shown as their own filter: it is no gap in the show's details. */
export const RSVP_FLAGS: readonly ShowFlag[] = ['no_rsvp', 'no_rsvp_year']

/** The lifecycle an administrator recorded (V2.3.4, FT-0293): a filter of its own, because it is no gap either. */
export const SHOW_STATUSES = ['postponed', 'cancelled', 'rescheduled'] as const
export type ShowStatusFilter = (typeof SHOW_STATUSES)[number]
export const SHOW_STATUS_LABELS: Record<ShowStatusFilter, string> = { postponed: 'Postponed', cancelled: 'Cancelled', rescheduled: 'New date' }

const uuid = z.string().uuid()
const intParam = (min: number, max: number) => z.coerce.number().int().min(min).max(max)

export const showDirectoryQuery = z.strictObject({
  q: z.string().trim().max(100).optional(),
  when: z.enum(SHOW_WHEN).optional(),
  year: intParam(1990, 2100).optional(),
  venue_id: uuid.optional(),
  artist_id: uuid.optional(),
  group_id: uuid.optional(),
  flag: z.enum(SHOW_FLAGS).optional(),
  status: z.enum(SHOW_STATUSES).optional(),
  sort: z.enum(SHOW_SORTS).optional(),
  offset: intParam(0, 100000).optional(),
  limit: intParam(1, 100).optional(),
})
export type ShowDirectoryQuery = z.infer<typeof showDirectoryQuery>

export interface DirectoryLineupEntry { name: string; billing: 'Headliner' | 'Support' | 'Local' | null; artist_id: string | null; artist_slug: string | null }
export interface DirectoryShow {
  id: string
  slug: string | null
  title: string
  date_time: string
  time_local: string
  venue: string
  city: string
  venue_id: string | null
  poster_url: string | null
  created_at: string | null
  upcoming: boolean
  /** Absent from a database without MIG-152. */
  lifecycle_status?: LifecycleStatus | null
  rescheduled_from?: string | null
  venue_identity: { id: string; slug: string | null; name: string; city: string } | null
  group: { id: string; slug: string | null; name: string; type: string | null } | null
  /** The first 12 entries in billing order; `lineup_count` is the full number. */
  lineup: DirectoryLineupEntry[]
  lineup_count: number
  headliner_count: number
  unlinked_count: number
  time_irregular: boolean
  /** The written time is not the stored start on the venue's clock (MIG-142); absent before that migration. */
  clock_differs?: boolean
  /** Only in a list filtered by ticket link: why the show is in it. */
  ticket_link?: TicketLinkNote
}
export interface ShowDirectoryPage { total: number; offset: number; limit: number; shows: DirectoryShow[]; years: number[] }

/** The completeness gaps of one row, in display order. */
export function showGaps(show: DirectoryShow): ShowFlag[] {
  const gaps: ShowFlag[] = []
  if (!show.poster_url) gaps.push('no_poster')
  if (show.lineup_count === 0) gaps.push('no_lineup')
  if (show.unlinked_count > 0) gaps.push('unlinked')
  // "TBA" is not a venue that is missing its record: it is never linked, on purpose.
  if (!show.venue_id) gaps.push(isPlaceholderVenueText(show.venue) ? 'placeholder' : 'no_venue')
  if (show.time_irregular) gaps.push('time')
  if (show.clock_differs) gaps.push('clock')
  return gaps
}

/** How a gap is marked: only a time that is wrong is a fault, and what is optional looks optional, as in Data Management (lib/data-diagnostics.ts). */
export const SHOW_GAP_TONES: Partial<Record<ShowFlag, 'danger' | 'warning' | 'outline'>> = {
  time: 'danger', clock: 'danger', no_lineup: 'warning', no_venue: 'warning', no_poster: 'outline', unlinked: 'outline', placeholder: 'outline',
}

// ---- Venues --------------------------------------------------------------------------------------------------------

// What a venue's record lacks (address, location, time zone, artwork) is a view of its own: lib/venue-details.ts.
export const VENUE_FILTERS = ['unused', 'aliases', 'duplicates'] as const
export type VenueFilter = (typeof VENUE_FILTERS)[number]
export const VENUE_FILTER_LABELS: Record<VenueFilter, string> = {
  unused: 'No shows',
  aliases: 'Has other names',
  duplicates: 'Possible duplicates',
}

export const VENUE_SORTS = ['name', 'city', 'shows', 'upcoming', 'recent'] as const
export type VenueSort = (typeof VENUE_SORTS)[number]
export const VENUE_SORT_LABELS: Record<VenueSort, string> = {
  name: 'Name A–Z',
  city: 'City A–Z',
  shows: 'Most shows',
  upcoming: 'Most upcoming',
  recent: 'Recently added',
}

export const venueDirectoryQuery = z.strictObject({
  q: z.string().trim().max(100).optional(),
  filter: z.enum(VENUE_FILTERS).optional(),
  sort: z.enum(VENUE_SORTS).optional(),
  offset: intParam(0, 100000).optional(),
  limit: intParam(1, 100).optional(),
})
export type VenueDirectoryQuery = z.infer<typeof venueDirectoryQuery>

export interface DirectoryVenue {
  id: string
  slug: string | null
  name: string
  city: string
  address: string | null
  image_url: string | null
  created_at: string | null
  /** State or province and country code (WS-J); null when not set. */
  region?: string | null
  country?: string | null
  /** Carried by the Missing details view only. */
  time_zone?: string | null
  latitude?: number | null
  longitude?: number | null
  /** Why its coordinates are probably wrong (lib/venue-guide.ts), or null. */
  coordinate_doubt?: string | null
  show_count: number
  upcoming_count: number
  past_count: number
  last_show: string | null
  aliases: string[]
  possible_duplicate: boolean
}
export interface VenueDirectoryPage { total: number; offset: number; limit: number; venues: DirectoryVenue[] }

export type DuplicateReason = 'same_name' | 'alias' | 'similar_name' | 'same_address'
export const DUPLICATE_REASON_LABELS: Record<DuplicateReason, string> = {
  same_name: 'Same name',
  alias: 'Shares another name',
  similar_name: 'Similar name',
  same_address: 'Same address',
}
export interface DuplicateVenue { id: string; slug: string | null; name: string; city: string; address: string | null; aliases: string[]; show_count: number }
export interface DuplicatePair { a: DuplicateVenue; b: DuplicateVenue; reasons: DuplicateReason[] }

export const aliasBody = z.strictObject({ alias: z.string().trim().min(1, 'Enter an alternative name.').max(200, 'Use 200 characters or fewer.') })
export const mergeBody = z.strictObject({ source_id: uuid, target_id: uuid, expected_shows: z.number().int().min(0).max(100000) })

/** Reads a URL query into a plain object for the schemas above (single values only; blanks are dropped). */
export function queryObject(params: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of params) if (value.trim() !== '') out[key] = value
  return out
}

export const countLabel = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
