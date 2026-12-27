import { fromZonedTime } from 'date-fns-tz'
import { combinedWindow, festivalEditions, showWindow, type CompanionWindow, type TimedEntry } from '@/lib/show-lifecycle'
import { SHOW_TIME_ZONE, shiftDay, appDay } from '@/lib/show-calendar'

/*
 * The post-show attendance review trigger contract (V2.1 Task 6, FT-0074). Pure: it decides WHEN a review is due and WHAT one
 * is, and sends nothing. Two readers share it: the notification producer (lib/notifications/consumers/attendance-review.ts, a step
 * of the existing notification job, which delivers `editionKey` through the engine as `attendance-review:<show>`) uses
 * `isReviewDue`, and the Home card (components/home/ReviewCard.tsx), which needs no push support, uses `isReviewOpen`.
 *
 * What is reviewed. A review is optional and never required (DEC-117 stands: attendance is the member's Going RSVP, and a
 * review changes none of it). A prompt exists for a show the member was Going to, whose Event Companion window has closed
 * (the show is over, grace included), and which has no review record (attendance_reviews). A festival is ONE prompt per
 * edition, due when its last day closes, listing the member's Going days of that edition that are not reviewed yet.
 *
 * When. The card shows from the moment the show is over until REVIEW_CARD_DAYS later. A notification waits for the next
 * REVIEW_HOUR in the show time zone, so nobody is pinged at 1 a.m. after a late show (10:00 is outside any quiet hours), and
 * stops REVIEW_NOTIFY_DAYS after it was due: one nudge per prompt, never a series.
 */

export const REVIEW_HOUR = 10
export const REVIEW_NOTIFY_DAYS = 7
export const REVIEW_CARD_DAYS = 14

const DAY = 86_400_000

export interface ReviewShow {
  id: string
  date_time: string
  /** The venue's own zone, when it has one. */
  venue_time_zone?: string
  title?: string | null
  /** The Festival group the show belongs to, when it has one; each festival is reviewed per edition. */
  festivalId?: string | null
  /** The published timetable of the show, when it has one: a set's end decides when the show is over. */
  schedule?: readonly TimedEntry[]
}

export interface ReviewPrompt {
  /** The shows to review, in time order: one for an ordinary show, the unreviewed Going days of a festival edition. */
  shows: ReviewShow[]
  /** The festival edition, when the prompt is about one. */
  festival: boolean
  /** The companion window of the whole prompt; it closes when the last day is over. */
  window: CompanionWindow
  /** The instant a notification becomes due. Never before the show is over. */
  dueAt: string
  /** The instant after which no notification is sent (the card stays a while longer). */
  notifyUntil: string
  /** The instant after which the card is no longer shown. */
  cardUntil: string
  /** The show the prompt is keyed on: the show itself, or the edition's first day for a festival. */
  editionKey: string
  /** Idempotency key for delivery: `attendance-review:<editionKey>`, unique per member (the notification engine scopes keys by member). */
  dedupeKey: string
}

/** The next REVIEW_HOUR:00 in the show time zone at or after the instant. */
export function reviewDueAt(closesAt: string): string {
  const closes = new Date(closesAt)
  const sameDay = fromZonedTime(`${appDay(closes)}T${String(REVIEW_HOUR).padStart(2, '0')}:00:00`, SHOW_TIME_ZONE)
  if (sameDay.getTime() >= closes.getTime()) return sameDay.toISOString()
  return fromZonedTime(`${shiftDay(appDay(closes), 1)}T${String(REVIEW_HOUR).padStart(2, '0')}:00:00`, SHOW_TIME_ZONE).toISOString()
}

function promptOf(shows: ReviewShow[], windows: CompanionWindow[], festival: boolean): ReviewPrompt {
  const window = combinedWindow(windows)!
  const dueAt = reviewDueAt(window.closesAt)
  const due = new Date(dueAt).getTime()
  return {
    shows,
    festival,
    window,
    dueAt,
    notifyUntil: new Date(due + REVIEW_NOTIFY_DAYS * DAY).toISOString(),
    cardUntil: new Date(new Date(window.closesAt).getTime() + REVIEW_CARD_DAYS * DAY).toISOString(),
    editionKey: shows[0].id,
    dedupeKey: `attendance-review:${shows[0].id}`,
  }
}

/**
 * The prompts for one member (the caller passes only that member's shows): `going` are the shows they were Going to, `reviewed` the ids with a review record (confirmed
 * or dismissed). `edition` decides festival grouping: `festivalDays` are every day of the festival group in the data, Going or
 * not, so an edition is judged by all its days: the prompt is due only when the last day of the edition is over.
 *
 * Returns every prompt whose show is over, whether or not it is still inside its notification or card window; callers
 * choose with `isReviewDue` / `isReviewOpen`.
 */
export function reviewPrompts(
  going: readonly ReviewShow[],
  reviewed: ReadonlySet<string>,
  festivalDays: readonly ReviewShow[] = going,
  now: Date = new Date(),
): ReviewPrompt[] {
  const prompts: ReviewPrompt[] = []
  const festivals = new Map<string, ReviewShow[]>()
  const windowOf = (show: ReviewShow) => showWindow(show.date_time, show.schedule ?? [])

  for (const show of going) {
    if (show.festivalId) festivals.set(show.festivalId, [...(festivals.get(show.festivalId) ?? []), show])
    else if (!reviewed.has(show.id) && new Date(windowOf(show).closesAt) <= now) prompts.push(promptOf([show], [windowOf(show)], false))
  }

  for (const [festivalId, days] of festivals) {
    const everyDay = festivalDays.filter((day) => day.festivalId === festivalId)
    const editions = festivalEditions(everyDay.length ? everyDay : days)
    for (const edition of editions) {
      const ids = new Set(edition.map((day) => day.id))
      const mine = days.filter((day) => ids.has(day.id)).sort((a, b) => a.date_time.localeCompare(b.date_time))
      if (mine.length === 0) continue
      // The edition is over when its last day's companion has closed, whichever days the member went to.
      const window = combinedWindow(edition.map(windowOf))!
      if (new Date(window.closesAt) > now) continue
      const open = mine.filter((day) => !reviewed.has(day.id))
      if (open.length === 0) continue
      // Keyed on the edition's first day, so the key does not change when the member's Going days or reviews do.
      prompts.push({ ...promptOf(open, [window], true), editionKey: edition[0].id, dedupeKey: `attendance-review:${edition[0].id}` })
    }
  }
  return prompts.sort((a, b) => a.window.closesAt.localeCompare(b.window.closesAt))
}

/** A notification for this prompt is due now: after its due time, before it expires. */
export function isReviewDue(prompt: ReviewPrompt, now: Date = new Date()): boolean {
  return new Date(prompt.dueAt) <= now && now < new Date(prompt.notifyUntil)
}

/** The Home card shows this prompt now: the show is over and not older than the card window. */
export function isReviewOpen(prompt: ReviewPrompt, now: Date = new Date()): boolean {
  return new Date(prompt.window.closesAt) <= now && now < new Date(prompt.cardUntil)
}
