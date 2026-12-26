// The start times Add Show and Edit Show offer: every half hour from 3:00 PM to 2:30 PM the next
// day, so an evening reads top to bottom and a set after midnight stands below it. Pure and client-safe.

export interface StartTime { value: string; label: string }

const FIRST_MINUTE = 15 * 60
const DAY = 24 * 60
const CLOCK = /^(\d{1,2}):([0-5]\d)$/

const label = (minute: number) => {
  const hour = Math.floor(minute / 60)
  return `${hour % 12 || 12}:${String(minute % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`
}
const minuteOf = (value: string) => {
  const [, hour, minute] = CLOCK.exec(value) ?? []
  return hour !== undefined && Number(hour) < 24 ? Number(hour) * 60 + Number(minute) : null
}
/** A clock as it is read: "20:15" is "8:15 PM". Other text stays as it is. */
export const clockLabel = (value: string): string => {
  const minute = minuteOf(value)
  return minute === null ? value : label(minute)
}
/** How far down the evening a time stands. */
const place = (minute: number) => (minute - FIRST_MINUTE + DAY) % DAY

const START_TIMES: StartTime[] = Array.from({ length: 48 }, (_, index) => {
  const minute = (FIRST_MINUTE + index * 30) % DAY
  return { value: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`, label: label(minute) }
})

/** A stored clock without its seconds ("19:30:00"), which the save would refuse; any other text is left as it is. */
export const withoutSeconds = (stored: string) => stored.replace(/^(\d{1,2}:[0-5]\d):[0-5]\d$/, '$1')

/**
 * The list for a show whose time is `own`. A time between the half hours (an imported 7:45 PM) is listed in its place, with the
 * exact text that is stored, so opening and saving a show never rounds it.
 */
export function startTimes(own: string): StartTime[] {
  const minute = minuteOf(own)
  if (minute === null || START_TIMES.some((time) => time.value === own)) return START_TIMES
  const mine = { value: own, label: label(minute) }
  const others = START_TIMES.filter((time) => time.label !== mine.label)
  const at = others.findIndex((time) => place(minuteOf(time.value)!) > place(minute))
  return at < 0 ? [...others, mine] : [...others.slice(0, at), mine, ...others.slice(at)]
}
