import { isAttended } from '@/lib/attendance'
import type { LifecycleStatus, ShowLifecycle } from '@/lib/show-lifecycle'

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

/** One save of the expense editor: the expenses it had loaded, and what it changes. */
export interface CostBatch {
  expected: readonly { id: string; updated_at: string }[]
  inserts: readonly CostContent[]
  updates: readonly ({ id: string } & CostContent)[]
  deletes: readonly string[]
}
interface CostContent { category: string; amount_minor: number; note: string | null }

/**
 * Whether the expenses are already what this save would make them. The answer to a save can be lost, and the member sends the same one again:
 * the database refuses it, because the expenses are no longer those that the editor had loaded, but nothing is left to do and nobody else changed them.
 */
export function costsAlreadySaved(batch: CostBatch, now: readonly ({ id: string; updated_at: string } & CostContent)[]): boolean {
  const content = ({ category, amount_minor, note }: CostContent) => JSON.stringify([category, amount_minor, note || null])
  const changed = new Map(batch.updates.map((cost) => [cost.id, content(cost)])), gone = new Set(batch.deletes), loaded = new Map(batch.expected.map((cost) => [cost.id, Date.parse(cost.updated_at)]))
  if (now.filter((cost) => loaded.has(cost.id)).length !== loaded.size - gone.size) return false
  const added: string[] = []
  for (const cost of now) {
    const before = loaded.get(cost.id)
    if (before === undefined) added.push(content(cost))
    else if (gone.has(cost.id)) return false
    else if (changed.has(cost.id) ? changed.get(cost.id) !== content(cost) : Date.parse(cost.updated_at) !== before) return false
  }
  return JSON.stringify(added.sort()) === JSON.stringify(batch.inserts.map(content).sort())
}

export function getCategoryLabel(category: string): string {
  return COST_CATEGORIES.find(c => c.value === category)?.label || category
}

export function getCategoryEmoji(category: string): string {
  return COST_CATEGORIES.find(c => c.value === category)?.emoji || '📦'
}

/** The largest single expense, in cents ($10,000,000.00): the editor, the batch route and MIG-047 share it. */
export const MAX_AMOUNT_MINOR = 1_000_000_000

/** The smallest expense of a category, in cents: a ticket may be free (MIG-144), nothing else is worth recording at zero. */
export const leastAmount = (category: string): number => (category === 'ticket' ? 0 : 1)

/** What was typed, in cents, or null when it is no amount. Zero is refused unless `least` allows it (see leastAmount). */
export function parseAmountToMinorUnits(amountString: string, least = 1): number | null {
  if (!amountString || typeof amountString !== 'string') return null

  const cleaned = amountString.replace(/,/g, '').replace(/\s/g, '').trim()
  if (!cleaned) return null
  if (!/^\d+(\.\d*)?$/.test(cleaned)) return null

  const num = parseFloat(cleaned)
  if (isNaN(num) || num < 0 || !isFinite(num)) return null

  const cents = Math.round(num * 100)
  if (cents > MAX_AMOUNT_MINOR || cents < least) return null
  // "0.001" is not a free ticket: only a typed zero is zero.
  if (cents === 0 && num > 0) return null

  return cents
}

// Made once: making a formatter costs far more than writing an amount with it, and a list writes hundreds.
const AMOUNT = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function formatMinorUnits(amountMinor: number): string {
  return `$${AMOUNT.format(amountMinor / 100)}`
}

export function formatMinorToDecimal(amountMinor: number): string {
  return (amountMinor / 100).toFixed(2)
}

export function minorToDollars(amountMinor: number): number {
  return amountMinor / 100
}

/** The part of an expense the editor needs, whichever level it belongs to. */
export interface CostRecord {
  id: string
  user_id: string
  category: CostCategory
  amount_minor: number
  currency: string
  note: string | null
  created_at: string
  updated_at: string
}

/** One day's expense (public.show_costs). */
export interface ShowCost extends CostRecord {
  show_id: string
}

/** An expense for a whole festival (public.festival_costs, FT-0097): counted once at festival level, never split across days. */
export interface FestivalCost extends CostRecord {
  series_id: string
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
  spotify_id?: string | null
  artist_id?: string | null
  artist_slug?: string | null
  /** The stored lineup entry, its set label and its back-to-back group (FT-0066), as the show's lineup carries them. */
  entry_id?: string
  set_tag?: string | null
  b2b_group?: number | null
}

export interface ShowWithCosts {
  id: string
  title: string
  date_time: string
  /** Postponed or cancelled: the expenses stay and count as spent, the show counts as attended by nobody. */
  lifecycle_status?: LifecycleStatus | null
  rescheduled_from?: string | null
  venue_time_zone?: string | null
  /** The start time as entered for the venue ("20:00"). */
  time_local: string
  venue: string
  city: string
  /** The venue record's region and country, for writing the place (lib/place-label.ts). */
  venue_place?: { region: string | null; country: string | null } | null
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
 * - `totalCents`: every recorded expense on the shows given (attended, missed, upcoming, no RSVP), plus festival-wide expenses
 *   once each (FT-0097).
 * - `attendedShows`: past shows with a Going RSVP.
 * - `attendedSpendCents`: expenses on those attended shows only, plus festival-wide expenses of a festival with an attended day.
 * - `averageCents`: attendedSpendCents / attendedShows, 0 when nothing was attended. Upcoming and
 *   missed shows are in neither part.
 * Annual attribution is by the show's Eastern year: the caller passes only that year's shows.
 */
export interface SpendingTotals {
  totalCents: number
  /** The part of `totalCents` that is festival-wide (counted once at festival level, FT-0097); day expenses are the rest. */
  festivalCents: number
  showsWithCosts: number
  attendedShows: number
  attendedShowsWithCosts: number
  attendedSpendCents: number
  averageCents: number
}

/**
 * A festival whose festival-wide expenses fall in the period (see lib/festival-costs.ts). `days` are all of its shows, so the
 * festival counts as attended when the member attended any one of them.
 */
export interface FestivalSpend {
  days: ReadonlyArray<ShowLifecycle & { id: string }>
  costs: ReadonlyArray<{ amount_minor: number }>
}

export function spendingTotals(
  shows: ReadonlyArray<ShowLifecycle & { id: string }>,
  statusByShow: ReadonlyMap<string, string>,
  costs: ReadonlyArray<{ show_id: string; amount_minor: number }>,
  now: Date,
  festivals: ReadonlyArray<FestivalSpend> = [],
): SpendingTotals {
  const attended = new Set(
    shows.filter((show) => isAttended(show, statusByShow.get(show.id), now)).map((show) => show.id),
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
  // Festival-wide expenses are added once each, at festival level: they are never copied into a day, so they cannot be counted
  // again by any day's total, and they are attended spending only when the member attended one of the festival's days.
  let festivalCents = 0
  for (const festival of festivals) {
    const amount = festival.costs.reduce((sum, cost) => sum + cost.amount_minor, 0)
    if (amount === 0) continue
    festivalCents += amount
    totalCents += amount
    if (festival.days.some((day) => isAttended(day, statusByShow.get(day.id), now))) attendedSpendCents += amount
  }
  return {
    totalCents,
    festivalCents,
    showsWithCosts: withCosts.size,
    attendedShows: attended.size,
    attendedShowsWithCosts: [...withCosts].filter((id) => attended.has(id)).length,
    attendedSpendCents,
    averageCents: attended.size > 0 ? Math.round(attendedSpendCents / attended.size) : 0,
  }
}

export interface CostsSummary {
  year: number | 'all'
  /** FT-0198: the member's own merchandise counts for the period (units; owner-only); null or absent when there are none. */
  merch?: { items: number; signed: number; limited: number } | null
  /** Total recorded spending: every recorded expense on the period's shows, whatever the RSVP. */
  total_spend: number
  /** The part of `total_spend` that is festival-wide, each expense counted once (FT-0097); 0 when there are none. */
  festival_spend: number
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

/** True when the summary holds any recorded expense: on a show, or festival-wide (FT-0097), a free ticket included. */
export function hasRecordedSpending(summary: Pick<CostsSummary, 'total_shows_with_costs' | 'festival_spend' | 'spend_by_category'>): boolean {
  return summary.total_shows_with_costs > 0 || summary.festival_spend > 0 || summary.spend_by_category.length > 0
}

/** One festival on My Shows with the member's festival-wide expenses (FT-0097); the days keep their own expenses. */
export interface FestivalWithCosts {
  series_id: string
  slug: string | null
  name: string
  /** The festival's first live day, or null when none is left. */
  first_day: string | null
  /** How many live days the festival has. */
  day_count: number
  /** Its live days, so My Shows can show the festival's expenses inside the row of a day that is listed. */
  show_ids: string[]
  costs: FestivalCost[]
  total_cents: number
}

/** Where the Spending page reads one year of shows with the member's expenses and the summary, or every year. */
export const yearHistoryUrl = (year: number | 'all') => `/api/costs/shows?year=${year}&include=summary`
