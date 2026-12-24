import { normalizeSearchText } from '@/lib/search'
import type { TicketStatus } from '@/lib/tickets'
import type { Show } from '@/lib/types'

/*
 * What the Shows list filters by, as plain functions with no React in them. The hooks in lib/hooks/use-shows-*.ts hold the
 * state; app/shows/page.tsx only composes them.
 */

/** Past shows load 20 at a time. */
export const PAST_PAGE = 20
/** The most shows the past route returns in one answer. */
const PAST_REQUEST_LIMIT = 100
/** A return with Back reloads what the member had loaded, up to this many shows. */
export const MAX_RESTORED_PAST = 1000

/**
 * The requests that load past pages `loaded + 1` to `through` and nothing else: each is the largest the route allows whose
 * offset is a whole number of its own pages. One page is one request of 20; a return to two pages is one request of 40.
 */
export function pastRequests(loaded: number, through: number): { page: number; limit: number }[] {
  const requests: { page: number; limit: number }[] = []
  for (let offset = loaded * PAST_PAGE; offset < through * PAST_PAGE;) {
    let limit = Math.min(PAST_REQUEST_LIMIT, through * PAST_PAGE - offset)
    while (offset % limit !== 0) limit -= PAST_PAGE
    requests.push({ page: offset / limit + 1, limit })
    offset += limit
  }
  return requests
}

/** Where the two lists of the Shows page are read, in one place: the page that brings them and the hook that reads them ask alike. */
export const UPCOMING_LIST_URL = '/api/shows/upcoming'
export function pastListUrl({ page = 1, limit = PAST_PAGE, sort = 'latest', search = '', rsvp = 'all' }: { page?: number; limit?: number; sort?: ShowListSort; search?: string; rsvp?: string } = {}): string {
  return `/api/shows/past?page=${page}&limit=${limit}&sort=${sort}&group=1${page === 1 ? '&months=1' : ''}${search ? `&search=${encodeURIComponent(search)}` : ''}${rsvp !== 'all' ? `&rsvp=${encodeURIComponent(rsvp)}` : ''}`
}

/** My past shows without an answer, page by page (Past shows you went to). */
export const UNMARKED_PAGE = 40
export const unmarkedListUrl = (page = 1, search = '') => `/api/shows/past?page=${page}&limit=${UNMARKED_PAGE}&sort=latest&rsvp=none${search ? `&search=${encodeURIComponent(search)}` : ''}`

export type ShowListTab = 'upcoming' | 'past'
export type ShowListSort = 'soonest' | 'latest'

/**
 * The member's own ticket status as a filter (FT-0061, DEC-601): Upcoming shows only. `none` is the Unspecified state,
 * a show on which the member has recorded no status.
 */
export type TicketFilter = 'all' | TicketStatus | 'none'
export const TICKET_FILTERS: ReadonlyArray<{ value: TicketFilter; label: string }> = [
  { value: 'all', label: 'All tickets' },
  { value: 'secured', label: 'Ticket secured' },
  { value: 'not_yet', label: 'Ticket not yet secured' },
  { value: 'none', label: 'No ticket status' },
]

/** A value read back from storage: anything that is not a known filter means no filter. */
export function parseTicketFilter(value: unknown): TicketFilter {
  return TICKET_FILTERS.some((filter) => filter.value === value) ? value as TicketFilter : 'all'
}

export function matchesTicketFilter(show: Pick<Show, 'myTicket'>, filter: TicketFilter): boolean {
  if (filter === 'all') return true
  const status = show.myTicket?.status ?? null
  return filter === 'none' ? status === null : status === filter
}

export function matchesMyRsvp(show: Pick<Show, 'myStatus'>, filter: string): boolean {
  return filter === 'all' || (filter === 'none' ? !show.myStatus : show.myStatus === filter)
}

/** What a show is searched by. `matchesShowSearch` is the one rule, used on the page and by the server (FT-0345). */
export type SearchableShow = { title: string; city: string; venue: string; show_artists?: ReadonlyArray<{ artist: string }> | null }

/** The query, already normalized (accents and case dropped, trimmed), appears in the title, city, venue or a billed artist. */
export function matchesShowSearch(show: SearchableShow, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true
  return [show.title, show.city, show.venue].some(field => normalizeSearchText(field ?? '').includes(normalizedQuery)) ||
    Boolean(show.show_artists?.some(a => normalizeSearchText(a.artist ?? '').includes(normalizedQuery)))
}

export function filterBySearch(shows: Show[], query: string): Show[] {
  const q = normalizeSearchText(query)
  if (!q) return shows
  return shows.filter(show => matchesShowSearch(show, q))
}

/** The member's own answer a past list can be narrowed to (the same values as the page's filter). */
export const PAST_RSVP_FILTERS = ['all', 'none', 'going', 'maybe', 'not_going'] as const
export type PastRsvpFilter = (typeof PAST_RSVP_FILTERS)[number]

/** The next set of status chips: "all" excludes the others, and clearing the last chip goes back to "all". */
export function toggleStatusFilter(current: ReadonlySet<string>, filter: string): Set<string> {
  if (filter === 'all') return new Set(['all'])
  const next = new Set(current)
  next.delete('all')
  if (next.has(filter)) {
    next.delete(filter)
    if (next.size === 0) return new Set(['all'])
  } else {
    next.add(filter)
  }
  return next
}

/** `null` clears the people chosen. */
export function togglePersonFilter(current: ReadonlySet<string>, person: string | null): Set<string> {
  if (person === null) return new Set()
  const next = new Set(current)
  if (!next.delete(person)) next.add(person)
  return next
}

/** What the list puts back when the member returns to it with Back (FC-048, QA-011). */
export interface ShowsListState {
  tab: ShowListTab
  upcomingSearch: string
  pastSearch: string
  myRsvp: string
  /** Absent in a value saved before the ticket filter existed. */
  ticket?: TicketFilter
  upcomingSort: ShowListSort
  pastSort: ShowListSort
  status: string[]
  people: string[]
  expanded: string[]
  pastPages: number
  /** What the cards remember, such as which Compact rows are open. */
  cards?: Record<string, unknown>
  /** Items of the list that were on the page, so as many come back at once. */
  shown?: number
  scrollY: number
}
