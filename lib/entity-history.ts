// The viewer's own history on an artist or venue page (FT-0377), derived from the shows the page already holds: which shows
// count, their numbers ("23rd"), the next plan, and every sentence. Pure and client-safe, so the summary, the "Seen by me" and
// "I went" filters and the show cards can never disagree.
//
//   * an artist page counts the shows where the viewer's own Artists Seen includes the artist (`seenByMe`, decided by the server);
//   * a venue page counts the shows attended there (Going and already started, lib/attendance.ts);
//   * a planned show is only ever "next": it is never counted as seen or visited.

import { formatInTimeZone } from 'date-fns-tz'
import { hasShowStarted, isAttended } from '@/lib/attendance'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { periodLabel, type GoalPeriod } from '@/lib/goals'
import { SHOW_TIME_ZONE, showDay } from '@/lib/show-calendar'
import type { CommunityStats, PersonalStats } from '@/lib/entity-stats'
import type { Show } from '@/lib/types'

export type EntityKind = 'artist' | 'venue'

/** `seenByMe`: artist pages only. True or false for a show the viewer attended, absent for any other. */
export type HistoryShow = Pick<Show, 'id' | 'slug' | 'title' | 'date_time' | 'venue' | 'venue_id' | 'venue_slug' | 'venue_time_zone' | 'city' | 'poster_url' | 'myStatus'> & { seenByMe?: boolean }

export interface PersonalHistory<T> {
  /** The shows that count, oldest first: the nth is the viewer's nth time. */
  seen: T[]
  /** The viewer's nearest upcoming Going show. */
  next: T | null
  /** The nearest upcoming show, whatever the viewer answered. */
  soonest: T | null
  /** An artist page: the latest show the viewer attended without seeing the artist. */
  missed: T | null
}

const byDate = (a: HistoryShow, b: HistoryShow) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id)

/** Whether a show counts as seen (an artist page) or visited (a venue page). */
export function countsAsSeen(kind: EntityKind, show: HistoryShow, now: Date = new Date()): boolean {
  return isAttended(show.date_time, show.myStatus, now) && (kind === 'venue' || show.seenByMe === true)
}

export function personalHistory<T extends HistoryShow>(kind: EntityKind, shows: readonly T[], now: Date = new Date()): PersonalHistory<T> {
  const ordered = [...new Map(shows.map((show) => [show.id, show])).values()].sort(byDate)
  const upcoming = ordered.filter((show) => !hasShowStarted(show.date_time, now))
  return {
    seen: ordered.filter((show) => countsAsSeen(kind, show, now)),
    next: upcoming.find((show) => show.myStatus === 'going') ?? null,
    soonest: upcoming[0] ?? null,
    missed: kind === 'artist' ? ordered.filter((show) => show.seenByMe === false && isAttended(show.date_time, show.myStatus, now)).at(-1) ?? null : null,
  }
}

export interface HistoryHighlights<T> {
  /** The first show and the latest ones, each with its number; at most `room` of them with the next plan. */
  shown: Array<{ show: T; nth: number }>
  /** How many shows stand between the first and the latest ones. */
  folded: number
  /** The next plan and the number it would be; null without a history (the sentence says it then). */
  next: { show: T; nth: number } | null
}

/** The first, the latest and the next show, in the places there is room for. */
export function historyHighlights<T>(history: PersonalHistory<T>, room: number): HistoryHighlights<T> {
  const numbered = history.seen.map((show, index) => ({ show, nth: index + 1 }))
  const next = history.next && numbered.length > 0 ? { show: history.next, nth: numbered.length + 1 } : null
  const places = Math.max(2, room - (next ? 1 : 0))
  if (numbered.length <= places) return { shown: numbered, folded: 0, next }
  const shown = [numbered[0], ...numbered.slice(-(places - 1))]
  return { shown, folded: numbered.length - shown.length, next }
}

// ---- Wording ---------------------------------------------------------------------------------------------------------

export function ordinal(value: number): string {
  const tens = value % 100
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][value % 10] ?? 'th'
  return `${value.toLocaleString('en-US')}${suffix}`
}

export const times = (count: number) => (count === 1 ? 'once' : count === 2 ? 'twice' : `${count.toLocaleString('en-US')} times`)

const zoneOf = (show: Pick<HistoryShow, 'venue_time_zone'>) => (isCalendarTimeZone(show.venue_time_zone) ? show.venue_time_zone : SHOW_TIME_ZONE)

/** The show's day written out, "Friday, January 22", with its year when that is not the current one. */
export function writtenDay(show: Pick<HistoryShow, 'date_time' | 'venue_time_zone'>, now: Date = new Date()): string {
  const zone = zoneOf(show)
  const sameYear = formatInTimeZone(show.date_time, zone, 'yyyy') === formatInTimeZone(now, zone, 'yyyy')
  return formatInTimeZone(show.date_time, zone, sameYear ? 'EEEE, MMMM d' : 'EEEE, MMMM d, yyyy')
}

/** The day as it stands under a highlight, always with its year: "Mar 14, 2026". */
export const shortDay = (show: Pick<HistoryShow, 'date_time' | 'venue_time_zone'>) => formatInTimeZone(show.date_time, zoneOf(show), 'MMM d, yyyy')

/** The sentence that opens the page. */
export function historySentence(kind: EntityKind, name: string, history: PersonalHistory<HistoryShow>, now: Date = new Date()): string {
  const count = history.seen.length
  if (count > 0) return kind === 'artist' ? `You’ve seen ${name} ${times(count)}` : `You’ve been here ${times(count)}`
  if (history.next) return `${kind === 'artist' ? `Your first time seeing ${name}` : 'Your first night here'} is ${writtenDay(history.next, now)}`
  return kind === 'artist' ? `You haven’t seen ${name} yet` : 'You haven’t been here yet'
}

/**
 * The viewer's sets of one artist, only when they say more than the number of shows: an artist can play twice at a show, share a
 * back-to-back set or play a labelled one. Null otherwise, so the page never repeats a number.
 */
export function setsLine(sets: PersonalStats['sets']): string | null {
  if (!sets || sets.sets <= 0 || (sets.sets === sets.shows && sets.b2bSets === 0 && sets.tags.length === 0)) return null
  return [
    `${sets.sets.toLocaleString('en-US')} ${sets.sets === 1 ? 'set' : 'sets'} in all`,
    sets.b2bSets > 0 ? `${sets.b2bSets} back-to-back` : '',
    ...sets.tags.map(({ tag, count }) => `${tag}${count > 1 ? ` ×${count}` : ''}`),
  ].filter(Boolean).join(' · ')
}

/** A goal the viewer set for one artist, with its progress. */
export interface ArtistGoal extends GoalPeriod { id: string; target: number; current: number; reached: boolean }

/** "Your 2026 goal: see them 5 times. 4 so far." */
export function goalLine(goal: ArtistGoal, now: Date = new Date()): string {
  const which = goal.period_kind === 'year' ? `Your ${goal.period_start?.slice(0, 4)} goal`
    : goal.period_kind === 'lifetime' ? 'Your all-time goal'
      : `Your goal for ${periodLabel(goal, Number(showDay(now).slice(0, 4)))}`
  return `${which}: see them ${times(goal.target)}. ${goal.reached ? `Reached, with ${goal.current} so far.` : `${goal.current} so far.`}`
}

export interface CommunityFact { label: string; value: string }
export interface Billing { Headliner: number; Support: number; Local: number; Unspecified: number }

/**
 * Everyone's figures, quietly, with nothing for a zero. An artist page counts the people who saw the artist: it includes names from
 * before accounts existed, so they are "people", not "members". A venue page counts members only.
 */
export function communityFacts(kind: EntityKind, community: CommunityStats, billing?: Billing): CommunityFact[] {
  const facts: Array<[string, number]> = [
    ['Past shows', community.pastShows],
    ['Upcoming', community.upcomingShows],
    [kind === 'artist' ? 'People who saw them' : 'Members who visited', community.membersAttended],
    [kind === 'artist' ? 'Total attendances' : 'Total visits', community.attendances],
  ]
  const billed = billing ? [[billing.Headliner, 'headliner'], [billing.Support, 'support'], [billing.Local, 'local support']] as const : []
  const roles = billed.filter(([count]) => count > 0).map(([count, role]) => `${role} ${count.toLocaleString('en-US')}`).join(', ')
  return [
    ...facts.filter(([, value]) => value > 0).map(([label, value]) => ({ label, value: value.toLocaleString('en-US') })),
    ...(roles ? [{ label: 'Billed as', value: roles }] : []),
  ]
}
