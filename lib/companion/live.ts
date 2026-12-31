import { clockOf, knownEnd, performanceEnd, sortSchedule, type ScheduleItem } from '@/lib/companion/schedule'
import { LIVE_STORAGE_PREFIX } from '@/lib/this-member'
import type { ShowArtist } from '@/lib/types'

/*
 * Live Mode, as data (FT-0320, V2.1.3): what the live performance block says, which artwork a set carries, whether the
 * full schedule's clock line is drawn, and how long a check-in is remembered on the device. Pure, so the same clock
 * gives the same words in tests and in the browser, and so the offline copy (FT-0275) can compute everything from the
 * schedule it already saved: nothing here reads the network.
 *
 * Live Mode is never started by the clock: the member presses "I'm Here". Everything below only describes the show once
 * the member is in Live Mode, or draws the schedule's clock line.
 */

const MINUTE = 60_000

export interface Artwork { name: string; url: string | null }

export interface LivePerformance {
  id: string
  label: string
  stage: string | null
  startsAt: string
  endsAt: string | null
  /** Whole minutes left (rounded up), or null when the set has no published end. */
  minutesRemaining: number | null
  /** 0 to 1, or null when the set has no published end. */
  progress: number | null
  /** One image for a solo set, several (overlapping) for a back-to-back set. */
  artwork: Artwork[]
}

export type LiveState =
  /** No set time is published for this show or day: the page offers adding them, never a farewell. */
  | { kind: 'noschedule' }
  /** The first set has not started. */
  | { kind: 'before'; next: LivePerformance; minutes: number }
  /** One or several (festival stages) sets are on; `final` when nothing is left after them. */
  | { kind: 'live'; current: LivePerformance[]; next: LivePerformance | null; final: boolean }
  /** Between two sets (or two festival blocks). */
  | { kind: 'between'; next: LivePerformance; minutes: number }
  /** Every published set has ended. */
  | { kind: 'finished' }

/** The sets and other timed entries of a day, without the doors (a moment, not a performance). */
export const performancesOf = (schedule: readonly ScheduleItem[]) => sortSchedule(schedule.filter((item) => item.kind !== 'doors'))

const BACK_TO_BACK = /\s+b2b\s+/i

/**
 * The artwork of one set: the artist its lineup entry links to, all of the artists of its back-to-back group, and for a
 * set that names no entry (or an entry without artwork) the artists its label names. A name without artwork keeps its
 * place with a null url, so a joint set always draws one picture per act and the caller chooses the fallback.
 */
export function artworkOf(item: Pick<ScheduleItem, 'label' | 'entry_id'>, lineup: readonly ShowArtist[] | undefined): Artwork[] {
  const entries = lineup ?? []
  const own = item.entry_id ? entries.find((entry) => entry.entry_id === item.entry_id) : undefined
  if (own) {
    const group = typeof own.b2b_group === 'number' ? entries.filter((entry) => entry.b2b_group === own.b2b_group) : [own]
    return group.map((entry) => ({ name: entry.artist, url: entry.image_url ?? null }))
  }
  const byName = new Map(entries.map((entry) => [entry.artist.trim().toLowerCase(), entry]))
  const names = item.label.split(BACK_TO_BACK).map((name) => name.trim()).filter(Boolean)
  return (names.length ? names : [item.label]).map((name) => ({ name, url: byName.get(name.toLowerCase())?.image_url ?? null }))
}

function shape(item: ScheduleItem, performances: readonly ScheduleItem[], lineup: readonly ShowArtist[] | undefined, at: number): LivePerformance {
  const start = Date.parse(item.starts_at)
  // A set with no published end ends where the next set on its stage begins (a start-times-only timetable).
  const end = knownEnd(performances, item)
  const known = end !== null && end > start
  return {
    id: item.id, label: item.label, stage: item.stage, startsAt: item.starts_at, endsAt: known ? new Date(end).toISOString() : item.ends_at,
    minutesRemaining: known ? Math.max(0, Math.ceil((end - at) / MINUTE)) : null,
    progress: known ? Math.min(1, Math.max(0, (at - start) / (end - start))) : null,
    artwork: artworkOf(item, lineup),
  }
}

/**
 * Where the performance stands for one show or one festival day. Festival days pass every stage's sets (or only the
 * member's own plan, `only`), so two stages on at once are two current sets and one stage closing never ends the day:
 * the day is finished only when the latest set of every considered stage has ended.
 */
export function liveStateOf(schedule: readonly ScheduleItem[], lineup: readonly ShowArtist[] | undefined, now: Date, only?: ReadonlySet<string>): LiveState {
  const all = performancesOf(schedule)
  const performances = only ? all.filter((item) => only.has(item.id)) : all
  if (performances.length === 0) return { kind: 'noschedule' }
  const at = now.getTime()
  const endOf = (item: ScheduleItem) => performanceEnd(all, item)
  const current = performances.filter((item) => Date.parse(item.starts_at) <= at && at < endOf(item))
  const upcoming = performances.filter((item) => Date.parse(item.starts_at) > at)
  const next = upcoming.length ? shape(upcoming[0], all, lineup, at) : null
  if (current.length) return { kind: 'live', current: current.map((item) => shape(item, all, lineup, at)), next, final: next === null }
  if (next) {
    const minutes = Math.max(0, Math.ceil((Date.parse(next.startsAt) - at) / MINUTE))
    const started = performances.some((item) => endOf(item) <= at)
    return started ? { kind: 'between', next, minutes } : { kind: 'before', next, minutes }
  }
  return { kind: 'finished' }
}

/** "64 min remaining · Ends 2:00 AM", or "Ends 2:00 AM" when the minutes are not known, or "" without an end. */
export function remainingText(performance: Pick<LivePerformance, 'minutesRemaining' | 'endsAt'>, zone: string | null | undefined): string {
  return remainingParts(performance, zone).join(' · ')
}

/** The same text as separate pieces ("64 min remaining", "Ends 2:00 AM"), for a line that wraps between them (MetaLine). */
export function remainingParts(performance: Pick<LivePerformance, 'minutesRemaining' | 'endsAt'>, zone: string | null | undefined): string[] {
  const parts: string[] = []
  if (performance.minutesRemaining !== null) parts.push(`${performance.minutesRemaining} min remaining`)
  if (performance.endsAt) parts.push(`Ends ${clockOf(performance.endsAt, zone)}`)
  return parts
}

/** Keeps "Ends 2:00 AM" on one line when the sentence wraps, so a time never splits from its AM or PM. */
export const keepEndTogether = (text: string): string => text.replace(/Ends (\d{1,2}:\d{2}) (AM|PM)/g, 'Ends\u00a0$1\u00a0$2')

/** "in 12 min" / "in 1 h 5 min" for the countdown to the next set. */
export function countdownText(minutes: number): string {
  if (minutes < 1) return 'any moment now'
  if (minutes < 60) return `in ${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `in ${hours} h ${rest} min` : `in ${hours} h`
}

/**
 * Whether the schedule's clock line is drawn: from the moment the show starts (and not before the first entry the line can
 * be placed on) until the last performance has ended. Hidden before the show, hidden after it, and following the real
 * time in between. `showStart` is the show's own start instant; overnight sets need no special case because every
 * instant is absolute.
 */
export function showsTimelineNow(schedule: readonly ScheduleItem[], showStart: string, now: Date): boolean {
  const performances = performancesOf(schedule)
  if (performances.length === 0) return false
  const at = now.getTime()
  const first = Math.min(...sortSchedule(schedule).map((item) => Date.parse(item.starts_at)))
  const last = Math.max(...performances.map((item) => performanceEnd(performances, item)))
  return at >= Date.parse(showStart) && at >= first && at < last
}

// ---- Remembering a check-in on this device ------------------------------------------------------------------------------

/*
 * Live Mode is a layout the member chose, remembered across navigation, closing the app and reopening it for as long as the
 * event is on (the companion window). The server holds the shared arrival; this copy is what lets the compact layout work
 * offline (V2.1.2), where nothing is sent and nothing is queued. A copy never outlives its window.
 */

export const liveStorageKey = (showId: string) => `${LIVE_STORAGE_PREFIX}${showId}`

export interface LiveRecord { showId: string; since: string; until: string }

export function encodeLive(showId: string, now: Date, windowClosesAt: string): string {
  return JSON.stringify({ showId, since: now.toISOString(), until: windowClosesAt } satisfies LiveRecord)
}

/** The remembered check-in, or null when none is stored, it is malformed, or its event is over. */
export function decodeLive(raw: string | null, showId: string, now: Date): LiveRecord | null {
  if (!raw) return null
  try {
    const record = JSON.parse(raw) as Partial<LiveRecord>
    if (record.showId !== showId || typeof record.since !== 'string' || typeof record.until !== 'string') return null
    const until = Date.parse(record.until)
    return Number.isFinite(until) && now.getTime() < until ? (record as LiveRecord) : null
  } catch {
    return null
  }
}
