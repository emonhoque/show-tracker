// Time zones in calendar files (FT-0321, DEC-662, DEC-693). Pure and dependency free: offsets come from the platform's own zone data
// (Intl), so daylight saving follows the zone and nothing here keeps a table of rules. A venue whose zone is unknown or invalid has no
// zone here and its events stay in UTC, exactly as before.

const formatters = new Map<string, Intl.DateTimeFormat | null>()

function formatter(zone: string): Intl.DateTimeFormat | null {
  if (formatters.has(zone)) return formatters.get(zone) ?? null
  let made: Intl.DateTimeFormat | null = null
  try {
    made = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
  } catch {
    made = null
  }
  formatters.set(zone, made)
  return made
}

/** A zone name the platform knows. Abbreviations such as EST and empty or malformed names are not zones here. */
export function isCalendarTimeZone(zone: unknown): zone is string {
  return typeof zone === 'string' && /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){1,2}$/.test(zone) && formatter(zone) !== null
}

interface Wall { year: number; month: number; day: number; hour: number; minute: number; second: number }

function wallClock(zone: string, ms: number): Wall {
  const parts = Object.fromEntries((formatter(zone) as Intl.DateTimeFormat).formatToParts(new Date(ms)).map((part) => [part.type, part.value]))
  return { year: +parts.year, month: +parts.month, day: +parts.day, hour: +parts.hour % 24, minute: +parts.minute, second: +parts.second }
}

/** Offset from UTC in whole minutes at an instant (positive east of Greenwich). */
export function zoneOffsetMinutes(zone: string, ms: number): number {
  const wall = wallClock(zone, Math.floor(ms / 1000) * 1000)
  return Math.round((Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second) - Math.floor(ms / 1000) * 1000) / 60000)
}

const pad = (value: number, width = 2) => String(value).padStart(width, '0')

/** The local date and time at an instant in the zone, as an iCalendar floating value: 20261224T193000. */
export function localCalendarStamp(zone: string, date: Date): string {
  const wall = wallClock(zone, date.getTime())
  return `${pad(wall.year, 4)}${pad(wall.month)}${pad(wall.day)}T${pad(wall.hour)}${pad(wall.minute)}${pad(wall.second)}`
}

function offsetText(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  return `${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`
}

interface Transition { at: number; from: number; to: number }

/** Every offset change in [start, end): scanned a day at a time, then narrowed to the minute. */
function transitions(zone: string, start: number, end: number): Transition[] {
  const found: Transition[] = []
  const day = 86_400_000
  let previous = zoneOffsetMinutes(zone, start)
  for (let t = start + day; t <= end + day; t += day) {
    const current = zoneOffsetMinutes(zone, t)
    if (current === previous) continue
    let low = t - day
    let high = t
    while (high - low > 60_000) {
      const mid = Math.floor((low + high) / 2 / 60_000) * 60_000
      if (mid <= low) break
      if (zoneOffsetMinutes(zone, mid) === previous) low = mid
      else high = mid
    }
    found.push({ at: high, from: previous, to: current })
    previous = current
  }
  return found
}

/**
 * The VTIMEZONE component for a zone, covering the calendar years of the events that use it (and the year either side, so an
 * application that looks a little beyond them still finds the rule). Each offset change in that range is written as its own
 * STANDARD or DAYLIGHT observance, with the local onset time in the offset in force before it. A zone with no change in range is
 * one STANDARD observance. Lines are returned unfolded; the serializer folds them.
 */
export function vtimezoneLines(zone: string, firstYear: number, lastYear: number): string[] {
  const start = Date.UTC(firstYear - 1, 0, 1)
  const end = Date.UTC(lastYear + 2, 0, 1)
  const changes = transitions(zone, start, end)
  const lines = ['BEGIN:VTIMEZONE', 'TZID:' + zone]
  const standardOf = (year: number) => {
    let lowest = Infinity
    for (let month = 0; month < 12; month++) lowest = Math.min(lowest, zoneOffsetMinutes(zone, Date.UTC(year, month, 15)))
    return lowest
  }
  if (changes.length === 0) {
    const offset = zoneOffsetMinutes(zone, start)
    lines.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:' + offsetText(offset), 'TZOFFSETTO:' + offsetText(offset), 'END:STANDARD')
  } else {
    // The first observance states what applied from the start of the range, so an event before the first change resolves.
    const initial = changes[0].from
    const initialYear = new Date(start).getUTCFullYear()
    lines.push(initial > standardOf(initialYear) ? 'BEGIN:DAYLIGHT' : 'BEGIN:STANDARD', 'DTSTART:' + pad(initialYear, 4) + '0101T000000',
      'TZOFFSETFROM:' + offsetText(initial), 'TZOFFSETTO:' + offsetText(initial), initial > standardOf(initialYear) ? 'END:DAYLIGHT' : 'END:STANDARD')
    for (const change of changes) {
      const year = new Date(change.at).getUTCFullYear()
      const daylight = change.to > standardOf(year)
      const wall = new Date(change.at + change.from * 60_000)
      const onset = `${pad(wall.getUTCFullYear(), 4)}${pad(wall.getUTCMonth() + 1)}${pad(wall.getUTCDate())}T${pad(wall.getUTCHours())}${pad(wall.getUTCMinutes())}${pad(wall.getUTCSeconds())}`
      lines.push(daylight ? 'BEGIN:DAYLIGHT' : 'BEGIN:STANDARD', 'DTSTART:' + onset, 'TZOFFSETFROM:' + offsetText(change.from),
        'TZOFFSETTO:' + offsetText(change.to), daylight ? 'END:DAYLIGHT' : 'END:STANDARD')
    }
  }
  lines.push('END:VTIMEZONE')
  return lines
}
