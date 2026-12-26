// The time zone of a venue and the start times of its shows, corrected together (FT-0404, DR-519, DEC-957). A show stored while its venue had
// no zone was read on New York's clock, so the zone alone would print another time, or another day. For each show an administrator therefore
// says what is right: the time that was written, or the stored start. Pure.
import { zoneOfShow } from '@/lib/show-calendar'
import { showClockOf, showLocalToUTC } from '@/lib/time'

export interface VenueShow { id: string; title: string; date_time: string; time_local: string }
export type Answer = 'written' | 'start'
/** One show as stored, or as it would be: its start, and the day and time printed at the venue. */
export interface ShowMoment { start: string; date: string; time: string }

export interface ShowCorrection {
  id: string
  title: string
  now: ShowMoment
  /** Exactly as stored: saving compares it. */
  stored: { date_time: string; time_local: string }
  /** The clock of the stored start when it is not the written time: one of the two is wrong already (DR-519). */
  storedClock: string | null
  written: ShowMoment
  start: ShowMoment
  /** Null: this show has to be answered. */
  answer: Answer | null
}

/**
 * Whether naming this zone would move the clock its shows are read on. Such a change is made on the venue in Administration, where the start
 * times are checked with it (MIG-127 refuses it everywhere else). A venue without shows, and naming the clock it is read on already, moves nothing.
 */
export const movesClock = (from: string | null | undefined, to: string | null | undefined, hasShows: boolean) => hasShows && zoneOfShow(from) !== zoneOfShow(to)
export const MOVES_CLOCK = 'This venue has shows. Change its time zone in Administration, Venues, where their start times are checked with it.'

const CLOCK = /^([01]?\d|2[0-3]):[0-5]\d/
const iso = (value: string) => new Date(value).toISOString()

/** Every show of the venue with both ways of reading it on the new clock. `answers` holds what was chosen; a show whose two times agree is suggested as written. */
export function planCorrection(shows: readonly VenueShow[], from: string | null, to: string | null, answers: Readonly<Record<string, Answer>> = {}): ShowCorrection[] {
  return [...shows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id)).map((show) => {
    const stored = showClockOf(show.date_time, from)
    const written = CLOCK.exec(show.time_local)?.[0].padStart(5, '0') ?? stored.time
    const start = iso(show.date_time)
    const agrees = written === stored.time
    return {
      id: show.id, title: show.title,
      now: { start, date: stored.date, time: written },
      stored: { date_time: show.date_time, time_local: show.time_local },
      storedClock: agrees ? null : stored.time,
      written: { start: showLocalToUTC(stored.date, written, to).toISOString(), date: stored.date, time: written },
      start: { start, ...showClockOf(start, to) },
      answer: answers[show.id] ?? (agrees ? 'written' : null),
    }
  })
}

export const isAnswered = (plan: readonly ShowCorrection[]) => plan.every((show) => show.answer !== null)
/** The show as it would be saved. An unanswered show stays as it is. */
export const outcomeOf = (show: ShowCorrection): ShowMoment => (show.answer ? show[show.answer] : show.now)
/** Whether saving changes the stored start or the written time of this show. */
export const isChanged = (show: ShowCorrection) => { const next = outcomeOf(show); return next.start !== show.now.start || next.time !== show.now.time }
