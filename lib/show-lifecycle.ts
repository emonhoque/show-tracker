import { fromZonedTime } from 'date-fns-tz'
import { serverNow } from '@/lib/server-clock'
import { SHOW_TIME_ZONE, appDay } from '@/lib/show-calendar'

/*
 * The lifecycle of a show (FT-0171, FT-0293, DEC-624): when it is over, and when Concert Day Mode or Festival Mode opens and closes.
 * It is computed from what is stored (the show's start instant and its published timetable), never stored itself, and it
 * changes nothing else: a show is still "past" the moment its start instant passes (DEC-117, lib/attendance.ts), and
 * attendance is still the member's RSVP. Every rule reads the show time zone (America/New_York, lib/show-calendar.ts).
 *
 *   opens   06:00 on the show's calendar day; for an early-morning start (before 08:00) 12 hours before the start instead
 *   ends    the last published end (a set or other entry; a start without an end counts one hour), else start + 6 hours
 *   closes  the end plus a 2-hour grace, so a show past midnight keeps its companion until it is over
 *
 * A festival is open from its first day's opening to its last day's closing, overnight gaps included, so the plan for the
 * next day stays one tap away.
 */


// ---- Postponed, cancelled, rescheduled (V2.3.4, FT-0293) ----------------------------------------------------------------

/**
 * The one thing about a show's lifecycle that is stored, because only an administrator can know it (shows.lifecycle_status, MIG-152).
 * Nothing stored means that the show takes place, and then its state follows from time, as described above. Written by
 * public.set_show_lifecycle alone.
 */
export type LifecycleStatus = 'postponed' | 'cancelled'

/** What the rules below need of a show. A read that does not ask for the status says nothing about it, so every read of shows asks. */
export interface ShowLifecycle {
  date_time: string
  lifecycle_status?: LifecycleStatus | null
}
/** With the first announced start, for the words on a show that was moved. */
export interface RescheduledShow extends ShowLifecycle {
  rescheduled_from?: string | null
}

/** The columns of a `shows` read that shows what became of a show. */
export const LIFECYCLE_COLUMNS = 'lifecycle_status, rescheduled_from'

/** The show takes place (or took place) at its date. A postponed show has no date, only an old one; a cancelled show never happens. */
export const goesAhead = (show: Pick<ShowLifecycle, 'lifecycle_status'>): boolean => !show.lifecycle_status

/**
 * The state of a show in one word:
 *   upcoming, active, completed   computed from its start and timetable
 *   postponed, cancelled          as stored, whatever its date says
 * A rescheduled show is an upcoming (or active, or completed) one; `wasRescheduled` says that it had another day before.
 */
export type ShowState = 'upcoming' | 'active' | 'completed' | LifecycleStatus

export function showState(show: ShowLifecycle, now: Date = new Date(), entries: readonly TimedEntry[] = []): ShowState {
  if (show.lifecycle_status) return show.lifecycle_status
  if (now.getTime() < time(show.date_time)) return 'upcoming'
  return now.getTime() < showEnd(show.date_time, entries, DEFAULT_SHOW_HOURS) ? 'active' : 'completed'
}

/** It takes place on another day than the one first announced. */
export const wasRescheduled = (show: RescheduledShow): boolean => goesAhead(show) && Boolean(show.rescheduled_from)

/**
 * Whether a member is asked if their answer holds for the new day of a show that was moved: they had said Going or Maybe before the change, and
 * the show is still to come. Any answer after it, the same one included, settles the question for good, so there is nothing else to store. The
 * answer itself is never changed or cleared.
 */
export function asksToReconfirm(show: RescheduledShow & { lifecycle_changed_at?: string | null }, answer: { status: string; updated_at: string } | null, now: Date = new Date()): boolean {
  return wasRescheduled(show) && time(show.date_time) > now.getTime() && (answer?.status === 'going' || answer?.status === 'maybe')
    && !!show.lifecycle_changed_at && time(answer.updated_at) < time(show.lifecycle_changed_at)
}

/**
 * A postponed or cancelled show is told about beside the plans while that is news: a postponed one until it has a date, a cancelled one until
 * it would have started. After that a cancelled show is history, listed with the past and marked.
 */
export const isPending = (show: ShowLifecycle, now: Date = new Date()): boolean =>
  show.lifecycle_status === 'postponed' || (show.lifecycle_status === 'cancelled' && now.getTime() <= time(show.date_time))

// ---- Concert Day Mode and Festival Mode ----------------------------------------------------------------------------------

export const COMPANION_OPENING_HOUR = 6
export const COMPANION_MIN_LEAD_HOURS = 12
/** A start this close to (or before) the day's opening is an early-morning start, opened the evening before. */
const EARLY_START_HOURS = 2
export const DEFAULT_SHOW_HOURS = 6
export const COMPANION_GRACE_HOURS = 2

const HOUR = 3_600_000
export const LATEST_END_HOURS = 36 + 24

export interface TimedEntry {
  kind: 'doors' | 'set' | 'other'
  starts_at: string
  ends_at?: string | null
}

export interface CompanionWindow {
  opensAt: string
  closesAt: string
}

const time = (value: string) => new Date(value).getTime()

/** When the published timetable says the show is over, or null when it publishes nothing after the doors. */
export function scheduledEnd(entries: readonly TimedEntry[]): number | null {
  let end: number | null = null
  for (const entry of entries) {
    if (entry.kind === 'doors') continue
    const candidate = entry.ends_at ? time(entry.ends_at) : time(entry.starts_at) + HOUR
    if (Number.isFinite(candidate) && (end === null || candidate > end)) end = candidate
  }
  return end
}

const LIST_FALLBACK_HOURS = 4

/** The first start that could still belong in Upcoming at this instant. */
export function ongoingListCutoff(now: Date): string {
  return new Date(now.getTime() - LATEST_END_HOURS * HOUR).toISOString()
}

/**
 * Until when a started show stays in Upcoming, or null when it has not started, is over, or does not take place. Attendance and companion
 * access use their own existing clocks.
 *
 * The timetable decides only when it says how the evening ends: the performance that starts last has an end. Then the latest end counts, on
 * whatever stage. Otherwise (no performances, or the last one without an end) the show stays for four hours after its start, and never less
 * than the timetable already promises: the latest end it does give, and an hour for a last performance that starts late, as everywhere else.
 * Only sets are performances here: the end of the doors or of a meet and greet is not the end of the show. An end that cannot belong to its
 * set counts as none, and so do entries left behind when a show was moved.
 */
export function ongoingListEnd(show: ShowLifecycle, entries: readonly TimedEntry[], now: Date): string | null {
  if (!goesAhead(show)) return null
  const start = time(show.date_time)
  const current = now.getTime()
  if (!Number.isFinite(start) || start > current) return null

  const sets = entries
    .filter(({ kind }) => kind === 'set')
    .map((entry) => {
      const from = time(entry.starts_at)
      const until = entry.ends_at ? time(entry.ends_at) : NaN
      return { from, until: until > Math.max(start, from) && until <= from + 24 * HOUR ? until : null }
    })
    .filter(({ from }) => from >= start - 24 * HOUR && from <= start + 36 * HOUR)
  const lastStart = Math.max(...sets.map(({ from }) => from))
  const complete = sets.length > 0 && sets.every(({ from, until }) => from < lastStart || until !== null)
  const ends = sets.flatMap(({ until }) => until ?? [])
  const end = complete ? Math.max(...ends) : Math.max(start + LIST_FALLBACK_HOURS * HOUR, lastStart + HOUR, ...ends)
  return current < end ? new Date(end).toISOString() : null
}

/** Upcoming or Past, as the server sorted it: by the server's clock, also on a device whose own is wrong. */
export function isUpcomingListShow(show: ShowLifecycle & { ongoingUntil?: string }, now: Date = new Date(serverNow())): boolean {
  const current = now.getTime()
  return goesAhead(show) && (time(show.date_time) >= current || Boolean(show.ongoingUntil && time(show.ongoingUntil) > current))
}

/**
 * When a show is over, as an instant in milliseconds: the end its timetable gives, else `defaultHours` after the start.
 * A timetable that ends before the start (a data slip) never ends the show before it begins, and one left behind when the
 * show was moved to a later or earlier date never keeps it going for days: the database accepts entries up to 36 hours
 * after the start, each up to 24 hours long.
 */
export function showEnd(start: string, entries: readonly TimedEntry[], defaultHours: number): number {
  const startAt = time(start)
  return Math.min(Math.max(scheduledEnd(entries) ?? startAt + defaultHours * HOUR, startAt + HOUR), startAt + LATEST_END_HOURS * HOUR)
}

/** The companion window of one show. */
export function showWindow(start: string, entries: readonly TimedEntry[] = []): CompanionWindow {
  const startAt = time(start)
  const dayOpening = fromZonedTime(`${appDay(start)}T${String(COMPANION_OPENING_HOUR).padStart(2, '0')}:00:00`, SHOW_TIME_ZONE).getTime()
  const opens = dayOpening <= startAt - EARLY_START_HOURS * HOUR ? dayOpening : startAt - COMPANION_MIN_LEAD_HOURS * HOUR
  const end = showEnd(start, entries, DEFAULT_SHOW_HOURS)
  return { opensAt: new Date(opens).toISOString(), closesAt: new Date(end + COMPANION_GRACE_HOURS * HOUR).toISOString() }
}

/** When opening the installed app lands on the concert: from the doors until an hour after the show is over (V2.1.3). */
export interface LaunchWindow {
  from: string
  until: string
}

export const LAUNCH_AFTER_END_HOURS = 1

/**
 * The span in which opening the installed app goes straight to this show (FT-0331). It starts at the doors (the earliest
 * doors entry, or the start when none is published or the entry sits after the start) and ends an hour after the show is
 * over, which is inside the companion window: the companion's own grace is two hours. Never before the companion opens.
 */
export function launchWindow(start: string, entries: readonly TimedEntry[] = []): LaunchWindow {
  const window = showWindow(start, entries)
  const startAt = time(start)
  const doors = entries.filter((entry) => entry.kind === 'doors').map((entry) => time(entry.starts_at)).filter((at) => Number.isFinite(at) && at <= startAt)
  const from = Math.max(doors.length ? Math.min(...doors) : startAt, time(window.opensAt))
  const until = time(window.closesAt) - (COMPANION_GRACE_HOURS - LAUNCH_AFTER_END_HOURS) * HOUR
  return { from: new Date(from).toISOString(), until: new Date(until).toISOString() }
}

/** The window spanning several days (a festival): first opening to last closing. Null for no days. */
export function combinedWindow(windows: readonly CompanionWindow[]): CompanionWindow | null {
  if (windows.length === 0) return null
  let opens = Infinity
  let closes = -Infinity
  for (const window of windows) {
    opens = Math.min(opens, time(window.opensAt))
    closes = Math.max(closes, time(window.closesAt))
  }
  return { opensAt: new Date(opens).toISOString(), closesAt: new Date(closes).toISOString() }
}

export function isWindowOpen(window: CompanionWindow, now: Date = new Date()): boolean {
  const at = now.getTime()
  return time(window.opensAt) <= at && at < time(window.closesAt)
}

/**
 * Where a show stands for its companion:
 *   upcoming  before the window opens
 *   today     the window is open and the show has not started (doors may be open)
 *   live      the show has started and the window is still open
 *   ended     the window has closed
 */
export type CompanionPhase = 'upcoming' | 'today' | 'live' | 'ended'

export function companionPhase(start: string, window: CompanionWindow, now: Date = new Date()): CompanionPhase {
  const at = now.getTime()
  if (at < time(window.opensAt)) return 'upcoming'
  if (at >= time(window.closesAt)) return 'ended'
  return at < time(start) ? 'today' : 'live'
}

/**
 * The start instants the shell reads: every show whose companion is open now or opens within the next 24 hours, so the
 * browser can open the tab on time without asking again.
 */
export function candidateStartRange(now: Date = new Date()): { from: string; to: string } {
  // A window opens at most 18 hours before the start (06:00 for a start just before midnight; an early-morning start opens
  // 12 hours before) and closes at most 36 + 24 + 2
  // hours after it (the database accepts entries up to 36 hours after the start, each up to 24 hours long).
  return {
    from: new Date(now.getTime() - 62 * HOUR).toISOString(),
    to: new Date(now.getTime() + (18 + 24) * HOUR).toISOString(),
  }
}

// ---- Festival editions -----------------------------------------------------------------------------------------------

/**
 * A festival group holds every year's days (MAINT-10): this year's Saturday and Sunday and last year's. An edition is a run
 * of days with at most EDITION_GAP_DAYS calendar days between one day and the next, so Festival Mode, its window, its
 * ticket line and its checklist are about one edition, never about the group's whole history. (A festival over two
 * weekends a week apart is two editions; DEC-624.)
 */
export const EDITION_GAP_DAYS = 3
/**
 * How far from now the navigation looks for a member's Going day of a festival: Going on any day of the current edition
 * qualifies the whole edition (DEC-624), so a Going day later in a long edition must still be found. An edition longer than
 * two weeks either side of now is not expected; its farther days alone would not open the tab.
 */
export const FESTIVAL_REACH_DAYS = 14

const dayNumber = (instant: string) => Date.parse(`${appDay(instant)}T00:00:00Z`) / 86_400_000

/** The editions of a festival, each in time order, the editions in time order. */
export function festivalEditions<T extends { date_time: string }>(days: readonly T[]): T[][] {
  const sorted = [...days].sort((a, b) => time(a.date_time) - time(b.date_time))
  const editions: T[][] = []
  for (const day of sorted) {
    const current = editions.at(-1)
    if (current && dayNumber(day.date_time) - dayNumber(current[current.length - 1].date_time) <= EDITION_GAP_DAYS) current.push(day)
    else editions.push([day])
  }
  return editions
}

/**
 * The edition a festival's companion is about now: the first whose last day could still have its companion open (its
 * start is less than 60 hours ago), else the most recent one. Empty for a festival without days.
 */
export function currentEdition<T extends { date_time: string }>(days: readonly T[], now: Date = new Date()): T[] {
  const editions = festivalEditions(days)
  return editions.find((edition) => time(edition[edition.length - 1].date_time) + LATEST_END_HOURS * HOUR > now.getTime()) ?? editions.at(-1) ?? []
}

