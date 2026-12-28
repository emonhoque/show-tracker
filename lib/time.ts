import { format } from 'date-fns'
import { formatInTimeZone, toZonedTime, fromZonedTime } from 'date-fns-tz'
import { hasShowStarted } from '@/lib/attendance'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { SHOW_TIME_ZONE, zoneOfShow } from '@/lib/show-calendar'
import { remembered } from '@/lib/remembered'

export const BOSTON_TZ = SHOW_TIME_ZONE

const zonedInstant = remembered((key) => {
  const at = key.indexOf(' ')
  return toZonedTime(new Date(Number(key.slice(0, at))), key.slice(at + 1))
})
/** The wall clock of an instant in a zone, to read from only: one show's card asks for it many times. */
export const zoned = (instant: Date, zone: string): Date => zonedInstant(`${instant.getTime()} ${zone}`)

const zonedDay = remembered((key) => {
  const [instant, withYear, zone] = key.split(' ')
  return format(zoned(new Date(Number(instant)), zone), withYear ? 'EEE MMM d, yyyy' : 'EEE MMM d')
})
const zoneNames = remembered((zone) => new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' }))

/**
 * Convert a UTC timestamp to Boston time and format it
 */
export function formatBostonTime(utcDate: string | Date): string {
  try {
    const date = new Date(utcDate)
    const bostonDate = toZonedTime(date, BOSTON_TZ)
    const currentYear = new Date().getFullYear()
    const showYear = bostonDate.getFullYear()
    
    // Include year if it's different from current year
    const formatString = showYear !== currentYear 
      ? 'EEE MMM d, yyyy, h:mm a'
      : 'EEE MMM d, h:mm a'
    
    return format(bostonDate, formatString)
  } catch (error) {
    console.error('Error formatting Boston time:', error)
    return 'Invalid date'
  }
}

/**
 * Convert a UTC timestamp to Boston time and format it as "MMM d, yyyy" (always including the year).
 */
export function formatBostonDate(utcDate: string | Date): string {
  try {
    const date = new Date(utcDate)
    const bostonDate = toZonedTime(date, BOSTON_TZ)
    return format(bostonDate, 'MMM d, yyyy')
  } catch (error) {
    console.error('Error formatting Boston date:', error)
    return 'Invalid date'
  }
}

/**
 * Format time as entered by user with "(local time)" suffix
 */
export function formatUserTime(utcDate: string | Date, userTimeInput: string, venueZone?: string | null): string {
  try {
    const date = new Date(utcDate)
    // The day is the day in the venue's own zone when it has one (FT-0321); otherwise the one show zone, as always.
    const zone = isCalendarTimeZone(venueZone) ? venueZone : BOSTON_TZ
    // Include year if it's different from current year
    const withYear = zoned(date, zone).getFullYear() !== new Date().getFullYear()
    const dayOfWeek = zonedDay(`${date.getTime()} ${withYear ? 'y' : ''} ${zone}`)

    // Parse the user's time input to get the display format
    if (!userTimeInput || typeof userTimeInput !== 'string') {
      return dayOfWeek
    }
    
    const [hours, minutes] = userTimeInput.split(':')
    const hour = parseInt(hours, 10)
    const minute = parseInt(minutes, 10)
    
    // Validate parsed values
    if (isNaN(hour) || isNaN(minute)) {
      return dayOfWeek
    }
    
    // Convert to 12-hour format with AM/PM
    const displayHour = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour
    const ampm = hour >= 12 ? 'PM' : 'AM'
    const displayMinute = minute.toString().padStart(2, '0')
    
    return `${dayOfWeek}, ${displayHour}:${displayMinute} ${ampm}`
  } catch (error) {
    console.error('Error formatting user time:', error)
    return 'Invalid date'
  }
}

/** A stored clock ("20:00") as it is printed ("8:00 PM"). */
export const clock12 = (time: string) => { const hour = Number(time.slice(0, 2)); return `${hour % 12 || 12}:${time.slice(3, 5)} ${hour < 12 ? 'AM' : 'PM'}` }

/** The clock part of a show's displayed time ("8:00 PM"), or '' when the show has no usable local time. */
export function formatShowClock(utcDate: string | Date, userTimeInput: string, venueZone?: string | null): string {
  const clock = formatUserTime(utcDate, userTimeInput, venueZone).slice(formatUserTime(utcDate, '', venueZone).length + 2)
  const zone = clock && showZoneLabel(utcDate, venueZone)
  return zone ? `${clock} ${zone}` : clock
}

/** A festival day in a row of days: "Sat 24", in the venue's own zone. */
export function formatFestivalDay(instant: string | Date, venueZone?: string | null): string {
  try {
    return format(zoned(new Date(instant), isCalendarTimeZone(venueZone) ? venueZone : BOSTON_TZ), 'EEE d')
  } catch (error) {
    console.error('Error formatting a festival day:', error)
    return ''
  }
}

/** When something opens, short and in the venue's own zone: "Thu Dec 31, 6 AM"; a venue outside the show zone adds its zone ("10:30 AM PST"). */
export function formatOpening(instant: string | Date, venueZone?: string | null): string {
  try {
    const at = toZonedTime(new Date(instant), isCalendarTimeZone(venueZone) ? venueZone : BOSTON_TZ)
    const zone = showZoneLabel(instant, venueZone)
    return `${format(at, at.getMinutes() ? 'EEE MMM d, h:mm a' : 'EEE MMM d, h a')}${zone ? ` ${zone}` : ''}`
  } catch (error) {
    console.error('Error formatting an opening time:', error)
    return ''
  }
}

/** "CDT" for a venue in another zone than the show zone, so a time that is not Eastern says so; '' for the show zone or an unknown zone. */
export function showZoneLabel(utcDate: string | Date, venueZone?: string | null): string {
  if (!isCalendarTimeZone(venueZone) || venueZone === BOSTON_TZ) return ''
  try {
    return zoneNames(venueZone).formatToParts(new Date(utcDate)).find((part) => part.type === 'timeZoneName')?.value ?? ''
  } catch {
    return ''
  }
}

/**
 * Get the current time in Boston as a UTC timestamp
 */
export function getBostonNow(): Date {
  return new Date()
}

/** "Central Time": the full name of the zone a show's times are in, for a sentence that says so. Eastern when the venue has none. */
export function zoneName(instant: string | Date, venueZone?: string | null): string {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: zoneOfShow(venueZone), timeZoneName: 'longGeneric' }).formatToParts(new Date(instant))
  return part.find(({ type }) => type === 'timeZoneName')!.value
}

/**
 * Convert Boston local date and time strings to UTC timestamp
 */
/**
 * The instant of a date and clock typed for a show, read in the venue's zone when it has one (FT-0321) and in the show zone otherwise.
 * A show added before the venue had a zone keeps its stored instant: nothing re-reads it.
 */
export function showLocalToUTC(dateLocal: string, timeLocal: string, venueZone?: string | null): Date {
  if (!isCalendarTimeZone(venueZone)) return bostonToUTC(dateLocal, timeLocal)
  return fromZonedTime(`${dateLocal}T${timeLocal}`, venueZone)
}

/** An instant as the venue's calendar day and 24-hour clock: what a form or a file shows, and what showLocalToUTC reads back. */
export function showClockOf(instant: string | Date, venueZone?: string | null): { date: string; time: string } {
  const zone = zoneOfShow(venueZone)
  return { date: formatInTimeZone(instant, zone, 'yyyy-MM-dd'), time: formatInTimeZone(instant, zone, 'HH:mm') }
}

/**
 * The start to store when a show is saved again. If the day, the clock and the venue's zone are all as they were, the stored start is kept to
 * the instant: opening and saving a show never moves it, even one whose stored clock and start disagree (DR-519). Otherwise it is computed.
 */
export function savedStart(stored: { date_time: string; time_local: string; zone: string | null }, typed: { date: string; time: string; zone: string | null }): Date {
  const untouched = zoneOfShow(stored.zone) === zoneOfShow(typed.zone)
    && typed.date === showClockOf(stored.date_time, stored.zone).date
    && typed.time.padStart(5, '0') === stored.time_local.slice(0, 5)
  return untouched ? new Date(stored.date_time) : showLocalToUTC(typed.date, typed.time, typed.zone)
}

export function bostonToUTC(dateLocal: string, timeLocal: string): Date {
  // Combine date and time strings
  const dateTimeString = `${dateLocal}T${timeLocal}`
  // Create a date object treating it as Boston time
  const bostonDate = new Date(dateTimeString)
  // Convert from Boston time to UTC
  return fromZonedTime(bostonDate, BOSTON_TZ)
}

/**
 * A show is past once its stored start instant is before now (DEC-117, B-48). This is the shared
 * definition in lib/attendance.ts: an instant comparison, not a comparison of shifted wall clocks.
 */
export function isShowPast(showDateTime: string | Date): boolean {
  return hasShowStarted(showDateTime)
}

/**
 * Calculate days until a show (negative for past shows)
 */
export function getDaysUntilShow(showDateTime: string | Date): number {
  try {
    const showDate = new Date(showDateTime)
    const nowInBoston = toZonedTime(new Date(), BOSTON_TZ)
    const showInBoston = toZonedTime(showDate, BOSTON_TZ)
    
    // Set time to start of day for both dates to compare only the date part
    const nowStartOfDay = new Date(nowInBoston.getFullYear(), nowInBoston.getMonth(), nowInBoston.getDate())
    const showStartOfDay = new Date(showInBoston.getFullYear(), showInBoston.getMonth(), showInBoston.getDate())
    
    // Calculate difference in days
    const diffTime = showStartOfDay.getTime() - nowStartOfDay.getTime()
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24))
    
    return diffDays
  } catch (error) {
    console.error('Error calculating days until show:', error)
    return 0
  }
}

/** A show starting before this hour belongs to the evening before it (a 1 AM set is the end of Friday night). */
const NIGHT_ENDS_HOUR = 5
/** From this hour a show today is "Tonight" rather than "Today". */
const EVENING_BEGINS_HOUR = 17

/**
 * The relative label on an upcoming show (FT-0335): Tonight, Today, Tomorrow or In N days, counted in Boston calendar days. The
 * date and time stay on the card beside it. An after-midnight start counts as the night before it, so a 1 AM Saturday show is
 * "Tonight" on Friday and "Tomorrow" on Thursday, and one that starts within the next hours of the same early morning still
 * reads "Tonight" rather than a day that has already gone. A show that has started says how long ago it was.
 * With the venue's own zone (FT-0321), the days and the evening are the venue's; without one, the show zone, as always.
 */
export function formatDaysUntilShow(showDateTime: string | Date, now: Date = new Date(), venueZone?: string | null): string {
  try {
    const zone = isCalendarTimeZone(venueZone) ? venueZone : BOSTON_TZ
    const start = new Date(showDateTime)
    const show = zoned(start, zone)
    const night = show.getHours() < NIGHT_ENDS_HOUR
    const evening = night || show.getHours() >= EVENING_BEGINS_HOUR
    // The day alone is read from it, which is the same all through a minute.
    const today = zoned(new Date(Math.floor(now.getTime() / 60_000) * 60_000), zone)
    const showDay = new Date(show.getFullYear(), show.getMonth(), show.getDate() - (night ? 1 : 0))
    const nowDay = new Date(today.getFullYear(), today.getMonth(), today.getDate())
    const days = Math.round((showDay.getTime() - nowDay.getTime()) / 86_400_000)
    const started = hasShowStarted(start, now)

    if (started) {
      const ago = Math.abs(Math.round((new Date(show.getFullYear(), show.getMonth(), show.getDate()).getTime() - nowDay.getTime()) / 86_400_000))
      return ago === 0 ? 'Today' : `${ago} day${ago === 1 ? '' : 's'} ago`
    }
    if (days <= 0) return evening ? 'Tonight' : 'Today'
    if (days === 1) return 'Tomorrow'
    return `In ${days} days`
  } catch (error) {
    console.error('Error formatting days until show:', error)
    return 'Today'
  }
}