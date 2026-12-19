import { formatInTimeZone } from 'date-fns-tz'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { clockOf, sortSchedule, type ScheduleItem } from '@/lib/companion/schedule'

// Set times as plain text for a message (FT-0334): a Concert Day's schedule, one festival day's, and a member's own festival plan.
// Pure and client-safe. Times are read in the show time zone like every other show time; nothing is invented, so an entry without an
// end has none, and a day without entries yields null (there is nothing to copy).

type TimedItem = Pick<ScheduleItem, 'id' | 'kind' | 'label' | 'stage' | 'starts_at' | 'ends_at'>

const dayName = (start: string) => formatInTimeZone(start, SHOW_TIME_ZONE, 'EEE, MMM d')

/** "7:00 PM – 7:45 PM  Artist (Main Stage)", "Doors 6:00 PM" or "9:00 PM  Other entry". */
function scheduleLine(item: TimedItem, withStage: boolean): string {
  const stage = withStage && item.stage ? ` (${item.stage})` : ''
  if (item.kind === 'doors') return `${item.label && item.label !== 'Doors' ? item.label : 'Doors'} ${clockOf(item.starts_at)}`
  const span = item.ends_at ? `${clockOf(item.starts_at)} – ${clockOf(item.ends_at)}` : clockOf(item.starts_at)
  return `${span}  ${item.label}${stage}`
}

/** One day's timetable, in time order: its heading (title and date) and a line per entry. Null when it has no entries. */
export function formatScheduleText({ title, start, items }: { title: string; start: string; items: readonly TimedItem[] }): string | null {
  if (items.length === 0) return null
  return [`${title} · ${dayName(start)}`, '', ...sortSchedule(items).map((item) => scheduleLine(item, true))].join('\n')
}

/**
 * A member's own festival plan: only the sets they picked, day by day, with the day's doors for orientation. Days with no pick
 * are left out. Null when nothing is planned at all.
 */
export function formatPlanText({ festival, days, picks }: {
  festival: string
  days: readonly { start: string; items: readonly TimedItem[] }[]
  picks: ReadonlySet<string>
}): string | null {
  const blocks: string[] = []
  for (const day of days) {
    const planned = sortSchedule(day.items.filter((item) => item.kind === 'set' && picks.has(item.id)))
    if (planned.length === 0) continue
    blocks.push([dayName(day.start), ...planned.map((item) => scheduleLine(item, true))].join('\n'))
  }
  return blocks.length ? [`My ${festival} plan`, '', blocks.join('\n\n')].join('\n') : null
}
