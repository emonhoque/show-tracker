import { formatInTimeZone } from 'date-fns-tz'
import { showPlace, type VenuePlace } from '@/lib/place-label'
import { showDay, zoneOfShow } from '@/lib/show-calendar'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { showZoneLabel } from '@/lib/time'
import { clip, LIMITS } from '@/lib/notifications/text'
import type { NotificationCategory } from '@/lib/notifications/categories'
import { PRESALE_TYPE_LABELS, type PresaleType } from '@/lib/presales'

/*
 * What a notification says. Text is written once, here, when the notification is created, so the Notification Center and
 * the push show exactly the same words. A notification names a show by its title, date, time and venue (information every
 * member of the group can already see) and never anything private: no expenses, ticket details, names of other members or
 * anything a member entered only for themselves. That is what makes it safe on a lock screen; a member can also hide even
 * the show's name there (notification_settings.lock_screen_details).
 */

export interface ShowSnapshot {
  title: string
  date_time: string
  venue: string
  city: string
  /** The venue's time zone: every time below is the venue's clock and names its zone when that is not Eastern. */
  venue_time_zone?: string | null
  /** The venue's region and country: the place is written as the pages write it (FT-0368), or as typed without them. */
  venue_place?: VenuePlace | null
  /** Postponed or cancelled (FT-0293), and when that last changed; the change itself names a state for good. */
  lifecycle_status?: LifecycleStatus | null
  lifecycle_changed_at?: string | null
}

type Zone = string | null | undefined
const written = (instant: string, zone: Zone, pattern: string) => formatInTimeZone(instant, zoneOfShow(zone), pattern)
const clock = (instant: string, zone: Zone, pattern = 'h:mm a') => [written(instant, zone, pattern), showZoneLabel(instant, zone)].filter(Boolean).join(' ')
const when = (instant: string, zone: Zone) => clock(instant, zone, 'EEE, MMM d, h:mm a')
const place = (show: Pick<ShowSnapshot, 'venue' | 'city' | 'venue_place'>) => [show.venue, showPlace(show)].filter(Boolean).join(', ')

/** The words for a show that was postponed or cancelled. Its records stay, which is the first thing a member with a ticket asks. */
function offContent(after: ShowSnapshot, status: LifecycleStatus, answer: 'going' | 'maybe') {
  const planned = `It was planned for ${when(after.date_time, after.venue_time_zone)} at ${place(after)}.`
  return {
    title: clip(`${clip(after.title, 80)} was ${status}`, LIMITS.title),
    body: clip(`${planned} ${status === 'postponed' ? 'The new date is not known yet. ' : ''}Your answer, ticket and expenses are kept.`, LIMITS.body),
    reason: answer === 'going' ? 'You answered Going for this show.' : 'You answered Maybe for this show.',
  }
}

/** The words for a changed status, start, venue or city of a show. `before` holds only the fields that were different. */
export function showChangeContent(before: Partial<ShowSnapshot>, after: ShowSnapshot, answer: 'going' | 'maybe') {
  const statusChanged = before.lifecycle_status !== undefined
  if (statusChanged && after.lifecycle_status) return offContent(after, after.lifecycle_status, answer)
  const timeChanged = before.date_time !== undefined && new Date(before.date_time).getTime() !== new Date(after.date_time).getTime()
  const zone = after.venue_time_zone
  const dayChanged = timeChanged && showDay(before.date_time!, zone) !== showDay(after.date_time, zone)
  const placeChanged = (before.venue !== undefined && before.venue !== after.venue) || (before.city !== undefined && before.city !== after.city)
  const name = clip(after.title, 80)

  let title: string
  if (statusChanged) title = dayChanged ? `${name} has a new date: ${written(after.date_time, zone, 'EEE, MMM d')}` : `${name} takes place after all`
  else if (dayChanged && !placeChanged) title = `${name} moved to ${written(after.date_time, zone, 'EEE, MMM d')}`
  else if (timeChanged && !placeChanged) title = `${name} has a new start time`
  else if (!timeChanged && placeChanged) title = `${name} has a new venue`
  else title = `${name} has changed`

  const lines: string[] = []
  if (timeChanged) lines.push(`Starts ${when(after.date_time, zone)} (was ${when(before.date_time!, zone)}).`)
  else if (statusChanged) lines.push(`Starts ${when(after.date_time, zone)} at ${place(after)}.`)
  if (placeChanged) {
    // The earlier place is written as it was typed: the venue it belonged to is not known here.
    const previous = place({ venue: before.venue ?? after.venue, city: before.city ?? after.city })
    lines.push(`At ${place(after)} (was ${previous}).`)
  }
  // Another day may not suit everybody who answered. The answer stays as it is; the show's page has the question and the buttons.
  const ask = dayChanged ? `Your ${answer === 'going' ? 'Going' : 'Maybe'} answer is kept. Open the show to confirm or change it.` : ''
  return {
    title: clip(title, LIMITS.title),
    body: [clip(lines.join(' '), LIMITS.body - ask.length - 1), ask].filter(Boolean).join(' '),
    reason: answer === 'going' ? 'You are going to this show.' : 'You answered Maybe for this show.',
  }
}

/** "today", "tomorrow" or the date, as seen from `at`, for the show's calendar day at the venue. */
function dayWord(showStart: string, at: Date, zone: Zone) {
  const day = showDay(showStart, zone)
  const today = showDay(at, zone)
  if (day === today) return 'today'
  const next = new Date(`${today}T12:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return day === next.toISOString().slice(0, 10) ? 'tomorrow' : `on ${written(showStart, zone, 'EEE, MMM d')}`
}

export function showReminderContent(show: ShowSnapshot, visibleAt: Date) {
  const time = clock(show.date_time, show.venue_time_zone)
  return {
    title: clip(`${clip(show.title, 80)} is ${dayWord(show.date_time, visibleAt, show.venue_time_zone)} at ${time}`, LIMITS.title),
    body: clip(place(show) || 'Open the show for details.', LIMITS.body),
    reason: 'You are going to this show and asked for a reminder.',
  }
}

/** The post-show review prompt (FT-0074): the shows are over, the question is which sets the member saw. Names only what every member sees. */
export function attendanceReviewContent(shows: ReadonlyArray<{ title: string; date_time: string }>, festival: boolean) {
  const first = shows[0]
  const name = clip(first.title, 80)
  const days = shows.length
  const title = festival && days > 1 ? `Which sets did you see at ${name} and ${days - 1} more ${days - 1 === 1 ? 'day' : 'days'}?` : `Which sets did you see at ${name}?`
  return {
    title: clip(title, LIMITS.title),
    body: 'Optional, and it takes a minute. Your Going answer stays as it is.',
    reason: festival && days > 1 ? 'You were going to these festival days.' : 'You were going to this show.',
  }
}

export function achievementContent(item: { name: string; accomplishment: string }) {
  return {
    title: clip(`You unlocked ${item.name}`, LIMITS.title),
    body: item.accomplishment ? clip(item.accomplishment, LIMITS.body) : null,
    reason: 'You earned this achievement.',
  }
}

/** The stage-change reminder (FT-0174): the next planned set is on another stage. Names the set, the stage and the start, nothing private. */
export function festivalStageChangeContent(set: { label: string; stage: string; prev_stage: string; starts_at: string; venue_time_zone?: string | null }, leadMinutes: number) {
  return {
    title: clip(`${set.label} is next, on ${set.stage}`, LIMITS.title),
    body: clip(`Starts ${clock(set.starts_at, set.venue_time_zone)}. You are coming from ${set.prev_stage}; head over in the next ${leadMinutes === 1 ? 'minute' : `${leadMinutes} minutes`}.`, LIMITS.body),
    reason: 'You planned this set and it is on a different stage than your previous one.',
  }
}

/**
 * A presale that is about to start (FT-0314): the show, the sale and its start on the clock the presale was entered in. Never the code or the link, which are
 * on the show's page.
 */
export function presaleReminderContent(presale: { title: string; presale_type: PresaleType; provider: string; starts_at: string; time_zone: string; answer: 'going' | 'maybe' }) {
  const name = clip(presale.title, 80)
  const time = formatInTimeZone(presale.starts_at, presale.time_zone, 'h:mm a zzz')
  const general = presale.presale_type === 'general_sale'
  const sale = general ? 'General sale' : presale.presale_type === 'other' ? 'Presale' : `${PRESALE_TYPE_LABELS[presale.presale_type]} presale`
  return {
    title: clip(general ? `${name} goes on sale at ${time}` : `${name}: presale at ${time}`, LIMITS.title),
    body: clip(`${sale} at ${presale.provider}.`, LIMITS.body),
    reason: presale.answer === 'going' ? 'You are going and have no ticket yet.' : 'You answered Maybe for this show.',
  }
}

/** The optional bucket list alert (FT-0140): a listed artist is on an upcoming show. Public show facts only; the list itself is never named beyond the member's own reason line. */
type Dated = Pick<ShowSnapshot, 'title' | 'venue' | 'city' | 'venue_time_zone' | 'venue_place'> & { starts_at: string }
const dayAndPlace = (show: Dated) => `${written(show.starts_at, show.venue_time_zone, 'EEE, MMM d')} at ${place(show)}.`

export function bucketListContent(show: Dated & { artist_name: string }) {
  return {
    title: clip(`${show.artist_name} is playing ${show.title}`, LIMITS.title),
    body: clip(dayAndPlace(show), LIMITS.body),
    reason: 'This artist is on your bucket list and you turned on alerts for them.',
  }
}

/** Shows somebody added (FT-0403): one is named with its day and place, several are counted and listed. Never who added them. */
export function newShowsContent(shows: readonly Dated[]) {
  const reason = 'New shows are announced to every member.'
  if (shows.length === 1) return { title: clip(`New show: ${shows[0].title}`, LIMITS.title), body: clip(dayAndPlace(shows[0]), LIMITS.body), reason }
  const named = shows.slice(0, 3).map((show) => clip(show.title, 80))
  const more = shows.length - named.length
  const list = more > 0 ? `${named.join(', ')} and ${more} more.` : `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}.`
  return { title: `${shows.length} new shows`, body: clip(list, LIMITS.body), reason }
}

export const TEST_CONTENT = {
  kind: 'system.test',
  title: 'Notifications are working',
  body: 'This is a test you sent yourself. Change what you receive under Settings, Notifications.',
  reason: 'You sent yourself a test.',
  url: '/profile/settings/notifications',
} as const

const GENERIC: Partial<Record<NotificationCategory, string>> = {
  show_changes: 'A show you are going to has changed.',
  show_reminders: 'You have a show coming up.',
  presales: 'A presale is about to start.',
  achievements: 'You unlocked an achievement.',
  attendance_review: 'Tell us which sets you saw.',
  festival_schedule: 'A set you planned is coming up.',
  bucket_list: 'An artist you want to see was announced.',
  new_shows: 'A show was added.',
}

/**
 * The text of a push. With lock-screen details on it is the notification itself; off, it is generic (no show, venue or time)
 * and the link still opens the right page once the member unlocks and taps. Short enough for any push service.
 */
export function pushText(notification: { category: string; title: string; body: string | null }, details: boolean) {
  if (details) return { title: clip(notification.title, 100), body: notification.body ? clip(notification.body, 160) : '' }
  return { title: 'Show Tracker', body: GENERIC[notification.category as NotificationCategory] ?? 'You have a new notification.' }
}
