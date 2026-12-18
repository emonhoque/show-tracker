import { companionPhase, type CompanionWindow } from '@/lib/companion/lifecycle'
import { nowAndNext, type ScheduleItem } from '@/lib/companion/schedule'

/*
 * What the big "now" block of a companion says, as data (FT-0172): the page draws it, this decides it, so the same clock
 * gives the same words in tests and in the browser. It never invents anything: a countdown needs the doors or the start
 * the show already has, and "on now" needs a published timetable.
 *
 *   upcoming  before the day: no countdown yet
 *   countdown the day of, before the start: minutes to the doors, or to the show once the doors are open
 *   live      a published set is on; its elapsed and total minutes when it has an end
 *   between   the show is on but no published set is on right now
 *   ended     the companion window has closed
 */

export type Board =
  | { kind: 'upcoming' }
  | { kind: 'countdown'; label: string; minutes: number; target: 'doors' | 'show'; next: NextUp | null }
  | { kind: 'live'; current: LiveSet[]; next: NextUp | null }
  | { kind: 'between'; next: NextUp | null }
  | { kind: 'ended' }

export interface NextUp {
  label: string
  stage: string | null
  startsAt: string
}

export interface LiveSet {
  label: string
  stage: string | null
  endsAt: string | null
  /** Minutes since the set started and its total length; null when it has no published end. */
  elapsed: number | null
  total: number | null
}

const MINUTE = 60_000
const minutesTo = (instant: number, at: number) => Math.max(0, Math.ceil((instant - at) / MINUTE))
const nextOf = (items: readonly ScheduleItem[]): NextUp | null => (items[0] ? { label: items[0].label, stage: items[0].stage, startsAt: items[0].starts_at } : null)

export function boardOf(start: string, window: CompanionWindow, schedule: readonly ScheduleItem[], now: Date): Board {
  const phase = companionPhase(start, window, now)
  const at = now.getTime()
  if (phase === 'upcoming') return { kind: 'upcoming' }
  if (phase === 'ended') return { kind: 'ended' }
  const { current, next } = nowAndNext([...schedule], now)
  if (phase === 'today') {
    const doors = schedule.find((item) => item.kind === 'doors')
    const doorsAt = doors ? Date.parse(doors.starts_at) : null
    const first = nextOf(next)
    if (doorsAt !== null && doorsAt > at) return { kind: 'countdown', label: 'Doors open in', minutes: minutesTo(doorsAt, at), target: 'doors', next: first }
    return {
      kind: 'countdown',
      label: doorsAt !== null ? 'Doors are open. The show starts in' : 'The show starts in',
      minutes: minutesTo(Date.parse(start), at),
      target: 'show',
      next: first,
    }
  }
  if (current.length) {
    return {
      kind: 'live',
      next: nextOf(next),
      current: current.map((item) => {
        const total = item.ends_at ? Math.round((Date.parse(item.ends_at) - Date.parse(item.starts_at)) / MINUTE) : null
        const elapsed = total === null ? null : Math.min(total, Math.max(0, Math.round((at - Date.parse(item.starts_at)) / MINUTE)))
        return { label: item.label, stage: item.stage, endsAt: item.ends_at, elapsed, total }
      }),
    }
  }
  return { kind: 'between', next: nextOf(next) }
}

/** "1 hr 5 min" or "40 min" for the big clock, as the parts the page sets in two sizes. */
export function clockParts(minutes: number): { hours: number; minutes: number } {
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 }
}
