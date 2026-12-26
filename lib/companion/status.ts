import { formatInTimeZone } from 'date-fns-tz'
import { venueDay, zoneOfShow } from '@/lib/show-calendar'
import { companionPhase, type CompanionWindow } from '@/lib/show-lifecycle'
import { clockOf, nowAndNext, type ScheduleItem } from '@/lib/companion/schedule'

/*
 * The words at the top of a companion (FT-0172): when the show is, relative to today, and what is happening now. Pure, so
 * the same clock gives the same words on the server, in tests and in the browser.
 */

const MINUTE = 60_000

/** "in 2 h 15 min", "in 45 min", "in under a minute". */
export function untilText(ms: number): string {
  if (ms < MINUTE) return 'in under a minute'
  const minutes = Math.round(ms / MINUTE)
  if (minutes < 60) return `in ${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours >= 24) {
    const days = Math.round(hours / 24)
    return `in ${days} ${days === 1 ? 'day' : 'days'}`
  }
  return rest ? `in ${hours} h ${rest} min` : `in ${hours} h`
}

/**
 * "Tonight", "Today", "Tomorrow", "Yesterday" or "Fri, Dec 18", at the venue. `active` is true while the event is on
 * (the companion window is open and the show has started): a concert that runs past midnight is then still "Tonight", never
 * "Yesterday" (V2.1.3). The show's real date is untouched; only the word changes.
 */
export function dayWord(start: string, now: Date = new Date(), active = false, zone: string | null | undefined): string {
  const day = venueDay(start, zone)
  const today = venueDay(now, zone)
  const offset = (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000
  const evening = Number(formatInTimeZone(start, zoneOfShow(zone), 'H')) >= 17
  if (offset === 0 || (active && offset === -1)) return evening ? 'Tonight' : 'Today'
  if (offset === 1) return 'Tomorrow'
  if (offset === -1) return 'Yesterday'
  return formatInTimeZone(start, zoneOfShow(zone), 'EEE, MMM d')
}

export interface CompanionHeadline {
  /** One short sentence for the status line. */
  text: string
  tone: 'neutral' | 'live' | 'ended'
}

/**
 * What the status line says, or null before the window opens (the page already names the day and time, so a status line
 * would only repeat it). On the day it counts down to the doors or the start (whichever comes next); once the show has
 * started it names what is on, or what is next, when a timetable says so.
 */
export function companionHeadline(start: string, window: CompanionWindow, schedule: readonly ScheduleItem[], now: Date = new Date(), zone: string | null | undefined): CompanionHeadline | null {
  const phase = companionPhase(start, window, now)
  const at = now.getTime()
  if (phase === 'ended') return { text: 'This show is over. Thanks for going.', tone: 'ended' }
  const doors = schedule.find((item) => item.kind === 'doors')
  if (phase === 'upcoming') return null
  if (phase === 'today') {
    const doorsAt = doors ? Date.parse(doors.starts_at) : null
    if (doorsAt !== null && doorsAt > at) return { text: `Doors open ${untilText(doorsAt - at)}`, tone: 'neutral' }
    if (doorsAt !== null) return { text: `Doors are open. The show starts ${untilText(Date.parse(start) - at)}.`, tone: 'live' }
    return { text: `Starts ${untilText(Date.parse(start) - at)}`, tone: 'neutral' }
  }
  const { current, next } = nowAndNext([...schedule], now)
  const where = (item: ScheduleItem) => (item.stage ? ` (${item.stage})` : '')
  if (current.length) return { text: `On now: ${current.map((item) => `${item.label}${where(item)}`).join(', ')}`, tone: 'live' }
  if (next.length) return { text: `Next: ${next.map((item) => `${item.label}${where(item)}`).join(', ')} at ${clockOf(next[0].starts_at, zone)}`, tone: 'live' }
  return { text: 'The show is on.', tone: 'live' }
}
