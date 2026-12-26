// V2.2 WS-J (FT-0201): personal concert goals. Pure rules, no database: what a goal is, how its period reads, and how
// its progress is counted from the member's attended shows. Progress is never stored; it is computed on every read from the
// same attendance facts as the Recap (lib/goal-facts.ts reads them with the Recap's own rules), so Home, Recap and Goals
// cannot disagree.
//
// Counting rules, one place:
//   * A show counts when it is attended (Going and already started) and its Eastern calendar day (lib/show-calendar.ts, the
//     Recap's year rule) falls inside the goal's period, both ends included. A year is 1 January to 31 December, written out,
//     so 31 December and 1 January belong to the year they are in.
//   * shows: attended shows in the period.
//   * unique_artists: distinct artists seen in the period. An artist counts once however often they were seen.
//   * new_artists: artists whose FIRST EVER attended show is in the period (never seen before the period starts).
//   * new_venues: the same, for venues.
//   * cities: distinct cities of the attended shows in the period.
//   * festivals: distinct festival groups attended in the period. A festival of several days counts once.
//   * bucket_list: distinct artists from the member's bucket list seen in the period, at a show inside one of their listings
//     (lib/bucket-list.ts). An artist counts once, however many times they were listed and seen.
//   * artist: the number of attended shows in the period where that one artist was seen.
//   * a member's artist figures include only the artists they saw (the artist selection of a show), exactly as the Recap.

export const GOAL_KINDS = ['shows', 'unique_artists', 'new_artists', 'new_venues', 'cities', 'festivals', 'bucket_list', 'artist'] as const
export type GoalKind = (typeof GOAL_KINDS)[number]
export const PERIOD_KINDS = ['year', 'lifetime', 'custom'] as const
export type PeriodKind = (typeof PERIOD_KINDS)[number]

/** A member may keep at most this many goals. */
export const GOAL_MAX = 12
export const GOAL_TARGET_MAX = 10000

export interface GoalRow {
  id: string
  kind: GoalKind
  target: number
  artist_id: string | null
  period_kind: PeriodKind
  /** Eastern calendar days, `yyyy-MM-dd`, both included. Null for a lifetime goal. */
  period_start: string | null
  period_end: string | null
  created_at: string
  celebrated_at: string | null
}

export interface GoalPeriod { period_kind: PeriodKind; period_start: string | null; period_end: string | null }

export const yearPeriod = (year: number): GoalPeriod => ({ period_kind: 'year', period_start: `${year}-01-01`, period_end: `${year}-12-31` })
export const lifetimePeriod = (): GoalPeriod => ({ period_kind: 'lifetime', period_start: null, period_end: null })

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
/** True for a real calendar day written `yyyy-MM-dd`. */
export function isCalendarDay(value: unknown): value is string {
  const match = typeof value === 'string' ? DAY.exec(value) : null
  if (!match) return false
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

/** The first problem with a period, or null when it is usable. A year goal is exactly one calendar year. */
export function periodProblem(period: GoalPeriod): string | null {
  if (period.period_kind === 'lifetime') return period.period_start === null && period.period_end === null ? null : 'A lifetime goal has no dates.'
  if (!isCalendarDay(period.period_start) || !isCalendarDay(period.period_end)) return 'Choose a start and an end date.'
  if (period.period_start > period.period_end) return 'The end date comes before the start date.'
  if (period.period_kind === 'year') {
    const year = period.period_start.slice(0, 4)
    return period.period_start === `${year}-01-01` && period.period_end === `${year}-12-31` ? null : 'A year goal covers one calendar year.'
  }
  return null
}

export const inPeriod = (period: GoalPeriod, day: string) =>
  (period.period_start === null || day >= period.period_start) && (period.period_end === null || day <= period.period_end)

/** What a goal needs to count one attended show. Built by lib/goal-facts.ts from the Recap's own rules. */
export interface AttendedFact {
  id: string
  /** The show's Eastern calendar day. */
  day: string
  /** The venue identity (Recap rule), or null for a placeholder or empty venue. */
  venue: string | null
  /** The normalized city, or null when none is stored. */
  city: string | null
  /** The festival group, or null when the show is not part of one. */
  festival: string | null
  /** The artists the member saw (distinct keys), and the identities among them. */
  artists: readonly string[]
  artistIds: readonly string[]
  /** The sets the member saw at the show (lib/performances.ts), for the Profile figures. Goals never count by it. */
  sets?: number
  /** When the show starts (an instant), for the bucket list rule: only a show after the artist was listed counts. */
  startsAt: string
  /** Where the show was, as shown on the Passport (WS-J, FT-0202). Goals never read it. */
  place?: { venueName: string | null; city: string | null; region: string | null; country: string | null; stampDesign?: number | null }
  /** The show itself, as a Passport stamp and the Goals page show it. Goals never count by it. */
  show?: { title: string; slug: string | null; venue?: string | null; city?: string | null; poster_url?: string | null; time_zone?: string | null }
  /** The names of `artists`, for the Goals page. Goals never count by them. */
  people?: ReadonlyArray<{ key: string; name: string; artistId: string | null }>
}

/** One listing of an artist: from its date until the member listed them again, or still open. */
export interface BucketWindow { from: string; until: string | null }

export interface GoalContext {
  facts: readonly AttendedFact[]
  /** The member's bucket list: each artist with their listings. One removed from the list is not in it. */
  bucketList: ReadonlyMap<string, readonly BucketWindow[]>
}

/** One thing a goal counted, with the show it counted at. `key` is what is counted once: the artist, venue, city or festival. */
export interface GoalPiece { fact: AttendedFact; key: string | null }

/** Whether a show falls in one of an artist's listings: at or after its date, before the next one. Between a removal and a new listing nothing counts. */
export const inListing = (windows: readonly BucketWindow[] | undefined, startsAt: string) => Boolean(windows?.some(({ from, until }) =>
  Date.parse(startsAt) >= Date.parse(from) && (until === null || Date.parse(startsAt) < Date.parse(until))))

/**
 * What a goal has counted, oldest first: the one rule behind its number and its pictures. Something counted once counts at the first
 * show that qualifies; a new artist or venue only when that was the member's first ever encounter (over every show, not just the period's).
 */
export function goalPieces(goal: Pick<GoalRow, 'kind' | 'artist_id'> & GoalPeriod, context: GoalContext): GoalPiece[] {
  const facts = [...context.facts].sort((a, b) => a.day.localeCompare(b.day) || Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id))
  const inside = facts.filter((fact) => inPeriod(goal, fact.day))
  const once = (from: readonly AttendedFact[], keys: (fact: AttendedFact) => readonly (string | null)[]) => {
    const first = new Map<string, GoalPiece>()
    for (const fact of from) for (const key of keys(fact)) if (key !== null && !first.has(key)) first.set(key, { fact, key })
    return [...first.values()]
  }
  const everFirst = (keys: (fact: AttendedFact) => readonly (string | null)[]) => once(facts, keys).filter((piece) => inPeriod(goal, piece.fact.day))
  switch (goal.kind) {
    case 'shows': return inside.map((fact) => ({ fact, key: null }))
    case 'artist': return goal.artist_id ? inside.filter((fact) => fact.artistIds.includes(goal.artist_id!)).map((fact) => ({ fact, key: null })) : []
    case 'unique_artists': return once(inside, (fact) => fact.artists)
    case 'cities': return once(inside, (fact) => [fact.city])
    case 'festivals': return once(inside, (fact) => [fact.festival])
    case 'bucket_list': return once(inside, (fact) => fact.artistIds.filter((id) => inListing(context.bucketList.get(id), fact.startsAt)))
    case 'new_artists': return everFirst((fact) => fact.artists)
    case 'new_venues': return everFirst((fact) => [fact.venue])
  }
}

/** How far a goal has come: a whole number, never negative. */
export const goalCount = (goal: Pick<GoalRow, 'kind' | 'artist_id'> & GoalPeriod, context: GoalContext): number => goalPieces(goal, context).length

/** A goal as the API returns it: the row, the artist's name, its progress and where its period stands. */
export interface GoalView extends GoalRow {
  artist_name: string | null
  /** Only where the page draws the artist. */
  artist_image?: string | null
  current: number
  reached: boolean
  state: 'upcoming' | 'active' | 'ended'
}

export interface GoalProgress { current: number; target: number; reached: boolean }

export function goalProgress(goal: Pick<GoalRow, 'kind' | 'artist_id' | 'target'> & GoalPeriod, context: GoalContext): GoalProgress {
  const current = goalCount(goal, context)
  return { current, target: goal.target, reached: current >= goal.target }
}

// ---- Wording --------------------------------------------------------------------------------------------------

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** The goal as a sentence, without its period. The artist's name is needed for an artist goal. */
export function goalTitle(goal: Pick<GoalRow, 'kind' | 'target'>, artistName?: string | null): string {
  const n = goal.target
  switch (goal.kind) {
    case 'shows': return `Attend ${plural(n, 'show', 'shows')}`
    case 'unique_artists': return `See ${plural(n, 'unique artist', 'unique artists')}`
    case 'new_artists': return `Discover ${plural(n, 'new artist', 'new artists')}`
    case 'new_venues': return `Visit ${plural(n, 'new venue', 'new venues')}`
    case 'cities': return `Attend shows in ${plural(n, 'city', 'different cities')}`
    case 'festivals': return `Attend ${plural(n, 'festival', 'festivals')}`
    case 'bucket_list': return `See ${plural(n, 'artist', 'artists')} from my bucket list`
    case 'artist': return n === 1 ? `See ${artistName || 'an artist'}` : `See ${artistName || 'an artist'} ${n} times`
  }
}

const MONTH_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
const monthDay = (day: string) => MONTH_DAY.format(new Date(`${day}T12:00:00Z`))

/** The period as it reads beside the goal: "This year", "2026", "All time" or "Mar 1 to Apr 30, 2027". */
export function periodLabel(period: GoalPeriod, currentYear: number): string {
  if (period.period_kind === 'lifetime') return 'All time'
  if (period.period_kind === 'year') {
    const year = Number(period.period_start?.slice(0, 4))
    return year === currentYear ? 'This year' : String(year)
  }
  const start = period.period_start!, end = period.period_end!
  const years = start.slice(0, 4) === end.slice(0, 4) ? end.slice(0, 4) : null
  return years ? `${monthDay(start)} to ${monthDay(end)}, ${years}` : `${monthDay(start)}, ${start.slice(0, 4)} to ${monthDay(end)}, ${end.slice(0, 4)}`
}

/** Where a goal's period stands on a given Eastern day. */
export function periodState(period: GoalPeriod, today: string): 'upcoming' | 'active' | 'ended' {
  if (period.period_start && today < period.period_start) return 'upcoming'
  if (period.period_end && today > period.period_end) return 'ended'
  return 'active'
}

// ---- Templates (the Create goal flow only) -----------------------------------------------------------------------

/**
 * Starting points offered inside the Create goal flow. Selecting one only pre-fills the form; nothing is created until the member
 * confirms, and everything is editable. The year is always the current Eastern year, never a fixed one.
 */
export interface GoalTemplate { label: string; kind: GoalKind; target: number; period_kind: PeriodKind }
export const GOAL_TEMPLATES: readonly GoalTemplate[] = [
  { label: 'Attend 10 shows this year', kind: 'shows', target: 10, period_kind: 'year' },
  { label: 'See 20 unique artists this year', kind: 'unique_artists', target: 20, period_kind: 'year' },
  { label: 'Discover 10 new artists this year', kind: 'new_artists', target: 10, period_kind: 'year' },
  { label: 'Visit 3 new venues this year', kind: 'new_venues', target: 3, period_kind: 'year' },
  { label: 'Attend 2 festivals this year', kind: 'festivals', target: 2, period_kind: 'year' },
  { label: 'Attend shows in 3 different cities', kind: 'cities', target: 3, period_kind: 'year' },
  { label: 'See a specific artist this year', kind: 'artist', target: 1, period_kind: 'year' },
  { label: 'See 3 artists from my bucket list', kind: 'bucket_list', target: 3, period_kind: 'year' },
]

/** The form a goal is created from. */
export interface GoalDraft { kind: GoalKind; target: string; period_kind: PeriodKind; period_start: string; period_end: string; artist_id: string | null }

export function draftFromTemplate(template: GoalTemplate | null, year: number): GoalDraft {
  const base = template ?? { kind: 'shows' as GoalKind, target: 10, period_kind: 'year' as PeriodKind }
  const period = base.period_kind === 'year' ? yearPeriod(year) : lifetimePeriod()
  return { kind: base.kind, target: String(base.target), period_kind: base.period_kind, period_start: period.period_start ?? '', period_end: period.period_end ?? '', artist_id: null }
}
