import { isAttended } from '@/lib/attendance'

/**
 * `emoji` is kept only because GET /api/costs/summary has always returned it
 * (`spend_by_category[].emoji`), so the response contract is unchanged. The
 * application UI never renders it: categories use CostCategoryIcon
 * (components/CategoryIcon.tsx; no decorative emoji in chrome, DESIGN.md §12).
 */
export const COST_CATEGORIES = [
  { value: 'ticket', label: 'Ticket', emoji: '🎫' },
  { value: 'travel', label: 'Travel', emoji: '✈️' },
  { value: 'merch', label: 'Merch', emoji: '👕' },
  { value: 'food_drink', label: 'Food & Drink', emoji: '🍔' },
  { value: 'lodging', label: 'Lodging', emoji: '🏨' },
  { value: 'parking', label: 'Parking', emoji: '🅿️' },
  { value: 'rideshare', label: 'Rideshare', emoji: '🚗' },
  { value: 'other', label: 'Other', emoji: '📦' },
] as const

export type CostCategory = typeof COST_CATEGORIES[number]['value']

export function getCategoryLabel(category: string): string {
  return COST_CATEGORIES.find(c => c.value === category)?.label || category
}

export function getCategoryEmoji(category: string): string {
  return COST_CATEGORIES.find(c => c.value === category)?.emoji || '📦'
}

/** The largest single expense, in cents ($10,000,000.00): the editor, the batch route and MIG-047 share it. */
export const MAX_AMOUNT_MINOR = 1_000_000_000

export function parseAmountToMinorUnits(amountString: string): number | null {
  if (!amountString || typeof amountString !== 'string') return null

  const cleaned = amountString.replace(/,/g, '').replace(/\s/g, '').trim()
  if (!cleaned) return null
  if (!/^\d+(\.\d*)?$/.test(cleaned)) return null

  const num = parseFloat(cleaned)
  if (isNaN(num) || num <= 0 || !isFinite(num)) return null

  const cents = Math.round(num * 100)
  if (cents > MAX_AMOUNT_MINOR) return null

  return cents
}

export function formatMinorUnits(amountMinor: number): string {
  const dollars = amountMinor / 100
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(dollars)
  return `$${formatted}`
}

export function formatMinorToDecimal(amountMinor: number): string {
  return (amountMinor / 100).toFixed(2)
}

export function minorToDollars(amountMinor: number): number {
  return amountMinor / 100
}

export interface ShowCost {
  id: string
  show_id: string
  user_id: string
  category: CostCategory
  amount_minor: number
  currency: string
  note: string | null
  created_at: string
  updated_at: string
}

/** A member on a My Shows card: enough to open their community profile (UX-B); an unclaimed historical name has no userId. */
export interface ShowMemberRef {
  userId: string | null
  displayName: string
  username?: string | null
}

/** One artist billing as My Shows reads it; the identity and slug (added by the lineup overlay) let the chip open the profile. */
export interface ShowCardArtist {
  artist: string
  position: string
  image_url?: string
  artist_id?: string | null
  artist_slug?: string | null
}

export interface ShowWithCosts {
  id: string
  title: string
  date_time: string
  /** The start time as entered for the venue ("20:00"). */
  time_local: string
  venue: string
  city: string
  poster_url?: string | null
  show_artists?: ShowCardArtist[]
  costs: ShowCost[]
  total_cents: number
  /** The member's own RSVP, so a missed, upcoming or RSVP-less show is labelled as what it is. */
  my_status: MyShowStatus
  rsvps: {
    going: ShowMemberRef[]
    maybe: ShowMemberRef[]
    not_going: ShowMemberRef[]
  }
}

/** The member's own RSVP status for a show, or null when they have none. */
export type MyShowStatus = 'going' | 'maybe' | 'not_going' | null

/**
 * Financial definitions (B-43, B-44). Recorded expenses belong to the member and do not depend on
 * RSVP or attendance; attendance is a past show with a Going RSVP (lib/attendance.ts).
 *
 * - `totalCents`: every recorded expense on the shows given (attended, missed, upcoming, no RSVP).
 * - `attendedShows`: past shows with a Going RSVP.
 * - `attendedSpendCents`: expenses on those attended shows only.
 * - `averageCents`: attendedSpendCents / attendedShows, 0 when nothing was attended. Upcoming and
 *   missed shows are in neither part.
 * Annual attribution is by the show's Eastern year: the caller passes only that year's shows.
 */
export interface SpendingTotals {
  totalCents: number
  showsWithCosts: number
  attendedShows: number
  attendedShowsWithCosts: number
  attendedSpendCents: number
  averageCents: number
}

export function spendingTotals(
  shows: ReadonlyArray<{ id: string; date_time: string }>,
  statusByShow: ReadonlyMap<string, string>,
  costs: ReadonlyArray<{ show_id: string; amount_minor: number }>,
  now: Date,
): SpendingTotals {
  const attended = new Set(
    shows.filter((show) => isAttended(show.date_time, statusByShow.get(show.id), now)).map((show) => show.id),
  )
  const inScope = new Set(shows.map((show) => show.id))
  let totalCents = 0
  let attendedSpendCents = 0
  const withCosts = new Set<string>()
  for (const cost of costs) {
    if (!inScope.has(cost.show_id)) continue
    totalCents += cost.amount_minor
    withCosts.add(cost.show_id)
    if (attended.has(cost.show_id)) attendedSpendCents += cost.amount_minor
  }
  return {
    totalCents,
    showsWithCosts: withCosts.size,
    attendedShows: attended.size,
    attendedShowsWithCosts: [...withCosts].filter((id) => attended.has(id)).length,
    attendedSpendCents,
    averageCents: attended.size > 0 ? Math.round(attendedSpendCents / attended.size) : 0,
  }
}

/** The figures along the foot of the My Shows masthead, read from the year's lists the page already loaded. */
export interface YearFigures {
  /** Past shows with a Going RSVP. */
  attended: number
  /** Distinct artists across those shows. */
  artists: number
  /** Distinct venues across those shows. */
  venues: number
  /** Upcoming shows the member is Going to. */
  planned: number
}

export function yearFigures(
  past: ReadonlyArray<Pick<ShowWithCosts, 'date_time' | 'venue' | 'city' | 'show_artists' | 'my_status'>>,
  upcoming: ReadonlyArray<Pick<ShowWithCosts, 'my_status'>>,
): YearFigures {
  const attended = past.filter((show) => isAttended(show.date_time, show.my_status))
  const artists = new Set<string>()
  const venues = new Set<string>()
  for (const show of attended) {
    for (const artist of show.show_artists ?? []) artists.add(artist.artist_id ?? artist.artist.trim().toLowerCase())
    venues.add(`${show.venue.trim().toLowerCase()}|${show.city.trim().toLowerCase()}`)
  }
  return {
    attended: attended.length,
    artists: artists.size,
    venues: venues.size,
    planned: upcoming.filter((show) => show.my_status === 'going').length,
  }
}

export interface CostsSummary {
  year: number | 'all'
  /** Total recorded spending: every recorded expense on the period's shows, whatever the RSVP. */
  total_spend: number
  /** Shows (of any kind) with at least one recorded expense. */
  total_shows_with_costs: number
  /** Shows attended: past shows with a Going RSVP. */
  total_attended_shows: number
  /** Attended shows with at least one recorded expense. */
  attended_shows_with_costs: number
  /** Spending on attended shows only. */
  attended_spend: number
  /** attended_spend divided by total_attended_shows; 0 with no attended show. */
  average_per_show: number
  spend_by_category: Array<{
    category: CostCategory
    label: string
    emoji: string
    total: number // dollars
  }>
  most_expensive_show: {
    show_id: string
    title: string
    total: number // dollars
  } | null
  cheapest_show: {
    show_id: string
    title: string
    total: number // dollars
  } | null
  cost_per_artist: number | null // attended dollars / spending credits (distinct artists/show; estimate one for missing lineup); null without divisor/positive spend
}
