// Every sentence of the Goals page (FT-0201). Pure and client-safe. A sentence about a plan names only shows the member already said
// Going to, and says what they would add; it never predicts anything.
import { formatInTimeZone } from 'date-fns-tz'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import type { GoalPageGoal, PageShow } from '@/lib/goal-page'
import { periodLabel, type GoalKind, type GoalPeriod } from '@/lib/goals'
import { SHOW_TIME_ZONE, showDay, showYear } from '@/lib/show-calendar'

type Dated = { date_time: string; time_zone: string | null }
const zoneOf = (show: Dated) => (isCalendarTimeZone(show.time_zone) ? show.time_zone : SHOW_TIME_ZONE)
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

/** "Dec 31", or with its year when that is not the current one: "Apr 9, 2027"; with `weekday`, "Thu Dec 31". The day is the one at the venue. */
export function nearDay(show: Dated, now: Date, weekday = false): string {
  const zone = zoneOf(show)
  const sameYear = formatInTimeZone(show.date_time, zone, 'yyyy') === formatInTimeZone(now, zone, 'yyyy')
  return formatInTimeZone(show.date_time, zone, `${weekday ? 'EEE ' : ''}${sameYear ? 'MMM d' : 'MMM d, yyyy'}`)
}
export const fullDay = (show: Dated) => formatInTimeZone(show.date_time, zoneOf(show), 'MMM d, yyyy')

/** A show as it is said in a sentence: "Night Bureau: The Overnight Tour" is Night Bureau. */
export const shortTitle = (title: string) => title.split(': ')[0].trim() || title

/** The period and, where it matters, how much of it is left: "This year, 9 days left", "2027, starts in 10 days". */
export function periodNote(period: GoalPeriod, now: Date): string {
  const label = periodLabel(period, showYear(now)), today = showDay(now)
  if (period.period_start && today < period.period_start) {
    const days = daysBetween(today, period.period_start)
    return `${label}, starts ${days === 1 ? 'tomorrow' : days < 60 ? `in ${days} days` : `in ${Math.round(days / 30.4)} months`}`
  }
  if (!period.period_end) return label
  const days = daysBetween(today, period.period_end)
  return days < 0 ? `${label}, ended` : days > 60 ? label : `${label}, ${days === 0 ? 'last day' : `${count(days, 'day')} left`}`
}

const UNITS: Record<GoalKind, [string, string]> = {
  shows: ['show', 'shows'], unique_artists: ['artist', 'artists'], new_artists: ['new artist', 'new artists'], new_venues: ['new venue', 'new venues'],
  cities: ['city', 'cities'], festivals: ['festival', 'festivals'], bucket_list: ['artist', 'artists'], artist: ['more time', 'more times'],
}

/** A sentence with at most one show in it, which the page makes a link. */
export interface GoalSentence { before: string; show: { id: string; slug: string | null; name: string } | null; after: string }
const say = (before: string): GoalSentence => ({ before, show: null, after: '' })

/** What the member's own plans mean for a goal that is not reached. */
export function aheadSentence(goal: Pick<GoalPageGoal, 'kind' | 'target' | 'current' | 'state' | 'ahead' | 'chance'>, shows: Readonly<Record<string, PageShow>>, now: Date): GoalSentence {
  const plans = [...new Set(goal.ahead.map((piece) => piece.show))].map((id) => shows[id]).filter(Boolean)
  const left = goal.target - goal.current
  if (plans.length === 0 && goal.chance) {
    const { id, slug, venue, maybe } = goal.chance
    return { before: 'They play ', show: { id, slug, name: venue || 'a show' }, after: ` on ${nearDay(goal.chance, now)}. ${maybe ? 'You answered Maybe.' : 'You haven’t said you’re going.'}` }
  }
  if (goal.state === 'upcoming') return say(plans.length === 0 ? 'Nothing you’re going to falls in it yet.' : `${count(plans.length, 'show')} you’re going to already ${plans.length === 1 ? 'falls' : 'fall'} in it.`)
  if (plans.length === 0) return say(`${goal.kind === 'artist' && goal.target === 1 ? '' : `${count(left, ...UNITS[goal.kind])} to go. `}Nothing you’re going to adds to it yet.`)
  const last = plans.at(-1)!, finishes = goal.ahead.length === left
  const result = finishes ? 'would finish it' : `would make it ${(goal.current + goal.ahead.length).toLocaleString('en-US')}`
  if (plans.length === 1) return { before: '', show: { id: last.id, slug: last.slug, name: shortTitle(last.title) }, after: ` on ${nearDay(last, now)} ${result}.` }
  return say(`${count(plans.length, 'show')} you’re going to ${result}${finishes ? `, the last on ${nearDay(last, now)}` : ''}.`)
}

/** "Juniper & Ash, The Lantern Room": the night that reached a goal. */
export const nightLine = (show: PageShow) => [shortTitle(show.title), show.venue].filter(Boolean).join(', ')

/** Where a new goal would start, in its form and beside each suggestion. */
export function startNote(current: number, target: number): string {
  if (target > 0 && current >= target) return 'You’ve already reached this.'
  return current > 0 ? `You’re already at ${current.toLocaleString('en-US')}.` : 'You’ll start from zero.'
}

/** The year an ended goal can be set for again: from November on, the next one. */
export function againYear(now: Date): number {
  const [year, month] = showDay(now).split('-').map(Number)
  return month > 10 ? year + 1 : year
}
