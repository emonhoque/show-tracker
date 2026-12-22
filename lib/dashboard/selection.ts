import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { festivalTicketLine } from '@/lib/companion/festival-ticket-line'
import {
  combinedWindow, companionPhase, festivalEditions, isWindowOpen, launchWindow, showWindow, type TimedEntry,
} from '@/lib/companion/lifecycle'
import { festivalCompanionPath, openCompanions, showCompanionPath, type CompanionNavEvent } from '@/lib/companion/navigation'
import { displayPerformances, performanceText } from '@/lib/lineup-display'
import { SHOW_TIME_ZONE, shiftDay } from '@/lib/show-calendar'
import { showMonthKey } from '@/lib/show-months'
import { seriesPath, showPath } from '@/lib/show-share'
import { ticketAction, type TicketAction } from '@/lib/tickets'
import { formatDaysUntilShow, showZoneLabel } from '@/lib/time'
import type { ShowArtist } from '@/lib/types'
import { formatClock } from './format'
import type { DashboardShow, LaterPlan, Plan, PlanDay } from './types'

/*
 * The rules of Home's plans: which shows are still plans, which one leads, and how each is written. Pure and client-safe: the server
 * draws the page with them, and the page applies them again when a show opens, starts or ends while it is on screen (HomePlans).
 *
 * When a plan is over. A show stays until its Concert Day window closes, and a festival until Festival Mode closes for the member's
 * own days (lib/companion/lifecycle.ts): the published timetable when there is one, else the default length, always with the grace.
 * It no longer disappears at its start. Nothing here changes what counts as attended (lib/attendance.ts).
 */

export const SIDE_PLAN_LIMIT = 4
/** Home's recent badges; chosen by lib/achievements/present.ts recentAwards (highest tier per track). */
export const RECENT_BADGE_LIMIT = 3
/** More published entries than this are a timetable, not a line on a card: Concert Day has them all. */
const TIMETABLE_LIMIT = 8
const ACTS_NAMED = 3

const time = (value: string) => Date.parse(value)
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const zoneOf = (day: { zone: string | null }) => day.zone ?? SHOW_TIME_ZONE
/** The calendar day a show is on, in the venue's own zone when it has one. */
export const planDate = (day: Pick<PlanDay, 'startsAt' | 'zone'>) => formatInTimeZone(day.startsAt, zoneOf(day), 'yyyy-MM-dd')

// ---- Building plans --------------------------------------------------------------------------------------------------

const list = (names: readonly string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** "with Lowtide Kids": who else plays. An act the title already names is not repeated; without one, the acts stand alone. */
export function actsLine(title: string, artists: readonly ShowArtist[], festival = false): string | null {
  const named = title.toLocaleLowerCase('en-US')
  const rank = { Headliner: 0, Support: 1, Local: 2 } as const
  const performances = displayPerformances(artists)
  const others = performances.filter(({ entries }) => !entries.every((entry) => named.includes(entry.artist.trim().toLocaleLowerCase('en-US'))))
  const names = [...new Set((festival ? [...others].sort((a, b) => rank[a.position] - rank[b.position]) : others).map(performanceText))]
  if (names.length === 0) return null
  const shown = names.slice(0, names.length === ACTS_NAMED + 1 ? ACTS_NAMED + 1 : ACTS_NAMED), more = names.length - shown.length
  return `${festival || others.length < performances.length ? 'with ' : ''}${more > 0 ? `${shown.join(', ')} and ${more} more` : list(shown)}`
}

/** One date of a plan from a stored show and its published timetable. */
export function toPlanDay(show: DashboardShow, schedule: readonly (TimedEntry & { label: string })[] = []): PlanDay {
  const { series, artists, ...day } = show
  void series; void artists
  const timetable = schedule.length > 0 && schedule.length <= TIMETABLE_LIMIT
    ? [...schedule].sort((a, b) => time(a.starts_at) - time(b.starts_at)).map(({ label, starts_at }) => ({ label, startsAt: starts_at })) : undefined
  return { ...day, window: showWindow(show.startsAt, schedule), launch: launchWindow(show.startsAt, schedule), ...(timetable ? { timetable } : {}) }
}

/**
 * The member's shows as plans: one for each show, and one for the dates of a festival edition, whichever of them they answered. A
 * festival with a single answered date keeps that date's own title and page; its companion is still Festival Mode.
 */
export function toPlans(shows: readonly DashboardShow[], schedules: ReadonlyMap<string, readonly (TimedEntry & { label: string })[]> = new Map()): Plan[] {
  const day = (show: DashboardShow) => toPlanDay(show, schedules.get(show.id))
  const single = (show: DashboardShow, festival: DashboardShow['series'] = null): Plan => ({
    id: show.id, festival: Boolean(festival), title: show.title, href: showPath(show),
    companionHref: festival ? festivalCompanionPath(festival) : showCompanionPath(show),
    artworkUrl: show.artworkUrl, acts: actsLine(show.title, show.artists), days: [day(show)],
  })
  const festivals = new Map<string, DashboardShow[]>()
  const plans: Plan[] = []
  for (const show of shows) {
    if (show.series?.type === 'festival') festivals.set(show.series.id, [...(festivals.get(show.series.id) ?? []), show])
    else plans.push(single(show))
  }
  for (const dates of festivals.values()) {
    for (const edition of festivalEditions(dates.map((show) => ({ date_time: show.startsAt, show })))) {
      const days = edition.map(({ show }) => show), group = days[0].series!
      if (days.length === 1) { plans.push(single(days[0], group)); continue }
      plans.push({
        id: `${group.id}:${days[0].id}`, festival: true, title: group.name, href: seriesPath(group), companionHref: festivalCompanionPath(group),
        artworkUrl: group.artwork_url ?? days.find((show) => show.artworkUrl)?.artworkUrl ?? null,
        acts: actsLine(group.name, festivalArtists(days), true), days: days.map(day),
      })
    }
  }
  return plans
}
/** Every act of a festival's dates. A back-to-back number only means something inside one show, so each date gets its own numbers. */
function festivalArtists(days: readonly DashboardShow[]): ShowArtist[] {
  return days.flatMap((show, index) => show.artists.map((artist) => ({
    ...artist, entry_id: undefined, b2b_group: typeof artist.b2b_group === 'number' ? index * 1000 + artist.b2b_group : null,
  })))
}

// ---- Choosing --------------------------------------------------------------------------------------------------------

/** The dates that are not over yet. */
export const remainingDays = (plan: Plan, now: Date) => plan.days.filter((day) => time(day.window.closesAt) > now.getTime())
/** The date a plan is about now: the one that is on, else the next one. Undefined once the plan is over. */
export const currentDay = (plan: Plan, now: Date): PlanDay | undefined => remainingDays(plan, now)[0]

/** Going once any date still ahead is Going; the other dates keep their own answer (planAnswers). */
export function planStatus(plan: Plan, now: Date): PlanDay['status'] {
  const answers = remainingDays(plan, now).map((day) => day.status)
  return answers.includes('going') ? 'going' : answers.includes('maybe') ? 'maybe' : answers[0] ?? null
}

function companionEvent(plan: Plan): CompanionNavEvent | null {
  const going = plan.days.filter((day) => day.status === 'going')
  const window = combinedWindow(going.map((day) => day.window))
  return window && { kind: plan.festival ? 'festival' : 'show', id: plan.id, title: plan.title, href: plan.companionHref, ...window, launch: going.map((day) => day.launch) }
}

/** Whether Concert Day or Festival Mode is open for a show the member is Going to: the navigation's own rule. */
export function companionOpen(plan: Plan, now: Date): boolean {
  const event = companionEvent(plan)
  return !!event && isWindowOpen(event, now)
}

/**
 * The plan that leads, and the others in time order. An event that is open now and that the member is Going to leads (the one the
 * navigation would open, when there are several); then the first Going; then the first Maybe; then nothing. An earlier Maybe stays in
 * the others. Order is the start instant, then the id: a displayed time never reorders two shows.
 */
export function selectPlans(plans: readonly Plan[], now: Date): { lead: Plan | null; others: Plan[] } {
  const open = plans.flatMap((plan) => { const day = currentDay(plan, now); return day ? [{ plan, at: time(day.startsAt) }] : [] })
    .sort((a, b) => a.at - b.at || compareText(a.plan.id, b.plan.id)).map(({ plan }) => plan)
  const events = open.flatMap((plan) => companionEvent(plan) ?? [])
  const active = openCompanions(events, now)[0]
  const lead = (active && open.find((plan) => plan.id === active.id))
    ?? open.find((plan) => planStatus(plan, now) === 'going') ?? open[0] ?? null
  return { lead, others: open.filter((plan) => plan !== lead) }
}

/** How many plans each later month holds, in time order. */
export function planMonths(plans: readonly Plan[], later: readonly LaterPlan[], now: Date): Array<{ month: string; count: number }> {
  const counts = new Map<string, number>()
  const starts = [...plans.flatMap((plan) => currentDay(plan, now) ?? []), ...later]
  for (const { startsAt, zone } of starts) {
    const month = showMonthKey({ date_time: startsAt, venue_time_zone: zone })
    if (month) counts.set(month, (counts.get(month) ?? 0) + 1)
  }
  return [...counts].sort(([a], [b]) => compareText(a, b)).map(([month, count]) => ({ month, count }))
}

/** Every instant at which the plans read differently: a show opens, starts or ends, and midnight, when the days count down. */
export function planBoundaries(plans: readonly Plan[], now: Date): number[] {
  const days = plans.flatMap((plan) => plan.days)
  const midnights = [...new Set([SHOW_TIME_ZONE, ...days.map(zoneOf)])]
    .map((zone) => fromZonedTime(`${shiftDay(formatInTimeZone(now, zone, 'yyyy-MM-dd'), 1)}T00:00:00`, zone).getTime())
  const moments = days.flatMap((day) => [day.window.opensAt, day.startsAt, day.window.closesAt].map(time))
  return [...new Set([...moments, ...midnights])].filter((at) => at > now.getTime()).sort((a, b) => a - b)
}

// ---- Wording ---------------------------------------------------------------------------------------------------------

/** "On now", "Tonight", "Today", "Tomorrow" or "In 3 days", for the date the plan is about now. */
export function planTiming(plan: Plan, now: Date): string {
  const day = currentDay(plan, now)
  if (!day) return ''
  return companionPhase(day.startsAt, day.window, now) === 'live' ? 'On now' : formatDaysUntilShow(day.startsAt, now, day.zone)
}

const written = (day: Pick<PlanDay, 'startsAt' | 'zone'>, pattern: string) => formatInTimeZone(day.startsAt, zoneOf(day), pattern)
const yearMark = (day: Pick<PlanDay, 'startsAt' | 'zone'>, now: Date) => (written(day, 'yyyy') === formatInTimeZone(now, zoneOf(day), 'yyyy') ? '' : ', yyyy')

/** The start time as entered for the show ("8:00 PM"), with the zone's name when it is not Eastern. */
export function planClock(day: PlanDay): string | null {
  const clock = formatClock(day.time), zone = showZoneLabel(day.startsAt, day.zone)
  return clock && (zone ? `${clock} ${zone}` : clock)
}

/** One entry per calendar day, in order. */
function calendarDays(days: readonly PlanDay[]): PlanDay[] {
  const seen = new Set<string>()
  return days.filter((day) => { const date = planDate(day); return !seen.has(date) && !!seen.add(date) })
}

/** "Saturday, December 26", or "Fri, Apr 23 to Sun, Apr 25" for a festival, with the year when it is another one. */
export function planDates(plan: Plan, now: Date, long = false): string {
  const days = calendarDays(plan.days), first = days[0], last = days[days.length - 1]
  if (days.length < 2) return written(first, `${long ? 'EEEE, MMMM d' : 'EEE, MMM d'}${yearMark(first, now)}`)
  const each = days.map((day) => written(day, 'EEE, MMM d'))
  const run = days.every((day, index) => planDate(day) === shiftDay(planDate(first), index))
  const year = yearMark(last, now) ? written(last, ', yyyy') : ''
  return `${run && days.length > 2 ? `${each[0]} to ${each.at(-1)}` : list(each)}${year}`
}

export const planDayCount = (plan: Plan) => calendarDays(plan.days).length

/** A festival's own answers by day, when they differ: "Going Fri and Sat, maybe Sun". Null when one word covers them all. */
export function planAnswers(plan: Plan, now: Date): string | null {
  const days = calendarDays(remainingDays(plan, now))
  if (new Set(days.map((day) => day.status)).size < 2) return null
  const on = (status: PlanDay['status']) => list(days.filter((day) => day.status === status).map((day) => written(day, 'EEE')))
  const parts = ([['going', 'going'], ['maybe', 'maybe'], ['not_going', 'not going'], [null, 'no answer']] as const).flatMap(([status, word]) => (on(status) ? [`${word} ${on(status)}`] : []))
  return parts.join(', ').replace(/^./, (letter) => letter.toUpperCase())
}

/** The member's ticket, only when they recorded one way or the other. A festival says how many of its Going days are covered. */
export function planTicket(plan: Plan, now: Date): { secured: boolean; label: string } | null {
  const going = remainingDays(plan, now).filter((day) => day.status === 'going')
  const statuses = (going.length ? going : remainingDays(plan, now)).map((day) => day.myTicket?.status ?? null)
  if (statuses.includes('secured')) {
    const line = going.length > 1 ? festivalTicketLine(going.map((day) => ({ show: { myStatus: day.status, myTicket: day.myTicket } }))) : null
    return { secured: true, label: line?.label ?? 'Ticket secured' }
  }
  return going.length > 0 && statuses.includes('not_yet') ? { secured: false, label: 'No ticket yet' } : null
}

/** The existing ticket action, for the first date that still needs one, else the date the plan is about. */
export function planTicketAction(plan: Plan, now: Date, options: { mobile: boolean }): TicketAction | null {
  const days = remainingDays(plan, now)
  const act = (day: PlanDay | undefined) => day && ticketAction({ ticket_url: day.ticketUrl, ticket_provider: day.ticketProvider }, day.myTicket, options)
  return act(days.find((day) => day.status === 'going' && day.myTicket?.status !== 'secured' && day.ticketUrl)) ?? act(days[0]) ?? null
}
