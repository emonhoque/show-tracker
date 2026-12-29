// FT-0374: what the Profile page says about the member's own sections, and how it is worded. Pure: the reads are in
// lib/profile-overview.server.ts. Everything here is the signed-in member's own; none of it is on their community profile.

import type { SecretArtwork } from '@/lib/achievements/image'
import type { AttendedFact, GoalKind, GoalView, PeriodKind } from '@/lib/goals'
import { appYear } from '@/lib/show-calendar'

export interface LifetimeFigures {
  shows: number
  /** Performances seen: a back-to-back set is one, two sets by one artist are two (lib/performances.ts). */
  sets: number
  artists: number
  venues: number
  /** The Eastern calendar year of the first attended show, null before it: My Shows offers the years from here. */
  since: number | null
}

/** One entry per section of the phone list. A section that could not be read is null: its row still opens it, without a fact. */
export interface ProfileSummaries {
  passport: { venues: number; cities: number } | null
  badges: { discovered: number; total: number; latest: { name: string; artKey: string; secret: boolean; artwork?: SecretArtwork } | null } | null
  goals: {
    count: number
    reached: number
    /** The running goal closest to done. */
    next: { kind: GoalKind; target: number; current: number; period: PeriodKind; artist: string | null } | null
  } | null
  bucketList: { open: number; seen: number; image: string | null; next: { artist: string; startsAt: string; timeZone: string | null } | null } | null
  recap: { year: number; current: boolean; shows: number; image: string | null } | null
  merch: { items: number; image: string | null } | null
  /** How much is recorded, never an amount: the shows with an expense of their own and the festivals with one for the whole festival. */
  spending: { shows: number; festivals: number } | null
  /** How many cards. Read only while the Journal is on for this member. */
  journal: { cards: number } | null
  /** The same for Studio's own two; the cards of the Journal are counted above. */
  studio: { stubs: number; festivals: number } | null
}

export interface ProfileOverview {
  figures: LifetimeFigures | null
  /** Only for the phone list; wide screens have the tabs and ask for the figures alone. */
  sections: ProfileSummaries | null
}

/** From this width the Profile page has tabs in place of its list of sections. */
export const TABS_QUERY = '(min-width: 760px)'

/** Where the Profile page reads its figures, with the facts of the phone list or without. */
export const profileOverviewUrl = (sections: boolean) => `/api/profile/overview${sections ? '?sections=1' : ''}`

export type SectionKey = keyof ProfileSummaries

export function lifetimeFigures(facts: readonly AttendedFact[]): LifetimeFigures {
  return {
    shows: facts.length,
    sets: facts.reduce((total, fact) => total + (fact.sets ?? 0), 0),
    artists: new Set(facts.flatMap((fact) => fact.artists)).size,
    venues: new Set(facts.flatMap((fact) => (fact.venue ? [fact.venue] : []))).size,
    since: facts.length ? Math.min(...facts.map((fact) => Number(fact.day.slice(0, 4)))) : null,
  }
}

/** This year's Recap, or the latest year with a show while this one has none; null before the first attended show. */
export function recapYear(facts: readonly AttendedFact[], now: Date): { year: number; current: boolean; shows: number; topArtistId: string | null } | null {
  const last = facts.reduce((day, fact) => (fact.day > day ? fact.day : day), '')
  if (!last) return null
  const year = Number(last.slice(0, 4))
  const shows = facts.filter((fact) => fact.day.startsWith(`${year}-`))
  const seen = new Map<string, number>()
  for (const fact of shows) for (const id of new Set(fact.artistIds)) seen.set(id, (seen.get(id) ?? 0) + 1)
  // Most seen; on a tie the one seen first that year, as the facts are in date order.
  let topArtistId: string | null = null
  for (const [id, count] of seen) if (topArtistId === null || count > seen.get(topArtistId)!) topArtistId = id
  return { year, current: year === appYear(now), shows: shows.length, topArtistId }
}

export function goalsSummary(goals: readonly GoalView[]): NonNullable<ProfileSummaries['goals']> {
  const running = goals.filter((goal) => goal.state === 'active' && !goal.reached)
    .sort((a, b) => b.current / b.target - a.current / a.target || a.created_at.localeCompare(b.created_at))
  const next = running[0]
  return {
    count: goals.length,
    reached: goals.filter((goal) => goal.reached).length,
    next: next ? { kind: next.kind, target: next.target, current: next.current, period: next.period_kind, artist: next.artist_name } : null,
  }
}

interface BucketRow { artist_name: string; image_url: string | null; completed_at: string | null; upcoming: ReadonlyArray<{ date_time: string; venue_time_zone: string | null }> }

export function bucketSummary({ entries, earlier }: { entries: readonly BucketRow[]; earlier: readonly unknown[] }): NonNullable<ProfileSummaries['bucketList']> {
  const open = entries.filter((entry) => !entry.completed_at)
  const next = open.filter((entry) => entry.upcoming.length > 0)
    .sort((a, b) => Date.parse(a.upcoming[0].date_time) - Date.parse(b.upcoming[0].date_time))[0]
  return {
    open: open.length,
    seen: entries.length - open.length + earlier.length,
    image: (next ?? open.find((entry) => entry.image_url) ?? entries.find((entry) => entry.image_url))?.image_url ?? null,
    next: next ? { artist: next.artist_name, startsAt: next.upcoming[0].date_time, timeZone: next.upcoming[0].venue_time_zone } : null,
  }
}

// ---- Wording --------------------------------------------------------------------------------------------------

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

const GOAL_UNITS: Record<Exclude<GoalKind, 'artist'>, [string, string]> = {
  shows: ['show', 'shows'],
  unique_artists: ['artist', 'artists'],
  new_artists: ['new artist', 'new artists'],
  new_venues: ['new venue', 'new venues'],
  cities: ['city', 'cities'],
  festivals: ['festival', 'festivals'],
  bucket_list: ['bucket list artist', 'bucket list artists'],
}

function goalFact({ kind, target, current, period, artist }: NonNullable<NonNullable<ProfileSummaries['goals']>['next']>): string {
  const [one, many] = kind === 'artist' ? [`show with ${artist || 'an artist'}`, `shows with ${artist || 'an artist'}`] : GOAL_UNITS[kind]
  return `${current.toLocaleString('en-US')} of ${target.toLocaleString('en-US')} ${target === 1 ? one : many}${period === 'year' ? ' this year' : ''}`
}

function shortDay(iso: string, timeZone: string | null): string {
  const format = (zone: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: zone })
  try { return format(timeZone || 'America/New_York') } catch { return format('America/New_York') }
}

/** The one line under a section's name. Null when that section could not be read. */
export function sectionFact<K extends SectionKey>(key: K, summaries: ProfileSummaries): string | null {
  switch (key as SectionKey) {
    case 'passport': {
      const own = summaries.passport
      return own && (own.venues === 0 ? 'No stamps yet' : `${count(own.venues, 'venue')}, ${count(own.cities, 'city', 'cities')}`)
    }
    case 'badges': {
      const own = summaries.badges
      if (!own) return null
      if (!own.latest) return 'Nothing earned yet'
      return `${own.discovered} of ${own.total}, latest ${own.latest.name}`
    }
    case 'goals': {
      const own = summaries.goals
      if (!own) return null
      if (own.count === 0) return 'No goals yet'
      if (own.next) return goalFact(own.next)
      return own.reached === own.count ? (own.count === 1 ? 'Reached' : `All ${own.count} reached`) : `${own.reached} of ${own.count} reached`
    }
    case 'bucketList': {
      const own = summaries.bucketList
      if (!own) return null
      if (own.open === 0) return own.seen === 0 ? 'No artists yet' : own.seen === 1 ? 'Seen' : `All ${own.seen} seen`
      return `${own.open} still to see${own.next ? `, ${own.next.artist} on ${shortDay(own.next.startsAt, own.next.timeZone)}` : ''}`
    }
    case 'recap': {
      const own = summaries.recap
      return own && (own.shows === 0 ? 'No shows yet' : `${own.year}${own.current ? ' so far' : ''}: ${count(own.shows, 'show')}`)
    }
    case 'journal': {
      const own = summaries.journal
      return own && (own.cards === 0 ? 'No cards yet' : count(own.cards, 'card'))
    }
    case 'studio': {
      const own = summaries.studio
      if (!own) return null
      const parts = [...(summaries.journal?.cards ? [count(summaries.journal.cards, 'card')] : []), ...(own.stubs ? [count(own.stubs, 'ticket stub')] : []), ...(own.festivals ? [count(own.festivals, 'festival')] : [])]
      return parts.join(', ') || 'Nothing made yet'
    }
    case 'merch': {
      const own = summaries.merch
      return own && (own.items === 0 ? 'Nothing added yet' : count(own.items, 'item'))
    }
    case 'spending': {
      const own = summaries.spending
      if (!own) return null
      const parts = [...(own.shows ? [count(own.shows, 'show')] : []), ...(own.festivals ? [count(own.festivals, 'festival')] : [])]
      return parts.length ? `Recorded for ${parts.join(' and ')}` : 'Nothing recorded yet'
    }
  }
}
