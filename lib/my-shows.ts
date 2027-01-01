import type { ShowCardArtist, ShowMemberRef } from '@/lib/costs'
import type { VenuePlace } from '@/lib/place-label'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import type { TicketStatus } from '@/lib/tickets'

// FT-0385: My Shows is the member's own concert history. What each night was to them comes from attendance alone; nothing here knows an
// amount, so the page is the same with and without Spending and its answer may stay on the device (lib/kept/policy.ts).

/** What a show was, or would be, to the member. `first` marks a first time, which the page sets apart. */
export interface NightNote { text: string; first: boolean }

export interface MyShow {
  id: string
  slug: string | null
  title: string
  date_time: string
  ongoingUntil?: string
  lifecycle_status?: LifecycleStatus | null
  rescheduled_from?: string | null
  /** The start time as entered for the venue ("20:00"). */
  time_local: string
  venue: string
  city: string
  venue_place: VenuePlace | null
  /** The venue's own zone, when it has one: the show is dated there (FT-0404). */
  venue_time_zone?: string
  poster_url: string | null
  show_artists: ShowCardArtist[]
  /** A Maybe is listed only while the show is still ahead (DEC-943). */
  status: 'going' | 'maybe'
  /** The member's own ticket, while the show is ahead. */
  ticket: TicketStatus | null
  /** Everybody who answered Going, the member too, in the order they answered. */
  going: ShowMemberRef[]
  /** The festival this show is a day of. */
  festival: { id: string; slug: string | null; name: string } | null
  note: NightNote | null
}

export interface MyShows {
  upcoming: MyShow[]
  past: MyShow[]
  /** Postponed, or cancelled before their day: no plan and no night, but still what the member answered (FT-0293). Absent in an answer kept on the device before 2.3.4. */
  pending?: MyShow[]
}

export const myShowsUrl = (year: number | 'all') => `/api/my-shows?year=${year}`
